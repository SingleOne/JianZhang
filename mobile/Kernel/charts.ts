import { INTRADAY_REFRESH_MILLISECONDS, marketSessionsForDate } from '../../src/shared/market-hours'
import { marketFromQuoteId } from '../../src/shared/stock-market'
import {
  toHistoricalKlineResult,
  toIntradayKlineResult,
  toTencentKlineResult,
  toTencentMinuteTrendResult,
  type TencentKlineRow,
  type TencentMinuteTrendData
} from '../../src/shared/stock-chart-data'
import type {
  AppState,
  KlineAdjustment,
  KlineBar,
  KlinePeriod,
  StockQuoteSource
} from '../../src/shared/types'

type ChartPeriod = Exclude<KlinePeriod, 'fiveDay'>
type Feed =
  'eastmoneyTrend' | 'eastmoneyKline' | 'eastmoneyFiveMinute' | 'tencentKline' | 'tencentMinute'
type ChartRequest = { quoteId: string; period: ChartPeriod; adjustment: KlineAdjustment }

type TencentChart = TencentMinuteTrendData & Partial<Record<string, TencentKlineRow[]>>

function positivePrice(value: number | string | undefined | null) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function normalizeBars(rows: readonly KlineBar[], intraday: boolean): KlineBar[] {
  const byTime = new Map<string, KlineBar>()
  for (const bar of rows) {
    const time = bar.time.replace('T', ' ').slice(0, intraday ? 16 : 10)
    if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(time) || (intraday && time.length !== 16))
      continue
    if (
      ![bar.open, bar.high, bar.low, bar.close].every((price) => positivePrice(price) !== undefined)
    )
      continue
    if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close))
      continue
    byTime.set(time, {
      ...bar,
      time,
      volume: Number.isFinite(bar.volume) ? Math.max(0, bar.volume) : 0,
      averagePrice: positivePrice(bar.averagePrice)
    })
  }
  return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time))
}

function intradayPlot(
  bars: KlineBar[],
  quoteId: string,
  date: string,
  calendar: AppState['settings']['tradingCalendar']['markets']
) {
  const market = marketFromQuoteId(quoteId)
  const sessions = marketSessionsForDate(market, date, calendar[market])
  const slots = sessions.flatMap(({ start, end }) =>
    Array.from({ length: end - start + 1 }, (_, index) => {
      const minute = start + index
      const hh = String(Math.floor(minute / 60)).padStart(2, '0')
      const mm = String(minute % 60).padStart(2, '0')
      return hh + ':' + mm
    })
  )
  const positions = new Map(slots.map((time, x) => [time, x]))
  const points = bars.flatMap((bar) => {
    const x = bar.time.startsWith(date) ? positions.get(bar.time.slice(11, 16)) : undefined
    return x === undefined ? [] : [{ ...bar, x }]
  })
  const middle =
    sessions.length === 2 ? sessions[0].end - sessions[0].start : Math.floor((slots.length - 1) / 2)
  return {
    bars: points,
    axis: [0, middle, slots.length - 1].map((x) => ({ x, title: slots[x] })),
    lastX: slots.length - 1
  }
}

function historicalPlot(bars: KlineBar[], period: ChartPeriod) {
  const lastX = bars.length - 1
  const ticks = new Set([0, Math.round(lastX / 3), Math.round((lastX * 2) / 3), lastX])
  return {
    bars: bars.map((bar, x) => ({ ...bar, x })),
    axis: [...ticks].map((x) => ({
      x,
      title: period === 'daily' ? bars[x].time.slice(5, 10) : bars[x].time.slice(0, 7)
    })),
    lastX
  }
}

function parseFeed(payload: string, request: ChartRequest, feed: Feed, symbol: string) {
  const { quoteId, period } = request
  const isTrend = period === 'intraday'
  if (feed === 'tencentKline' || feed === 'tencentMinute') {
    const response = JSON.parse(payload) as { code?: number; data?: Record<string, TencentChart> }
    if (response.code !== 0) throw new Error('腾讯行情未返回图表数据')
    const stock = response.data?.[symbol]
    const quote = stock?.qt?.[symbol]
    const previousClose = isTrend ? positivePrice(quote?.[4]) : undefined
    if (feed === 'tencentMinute') {
      const result = toTencentMinuteTrendResult(quoteId, symbol, stock)
      return { ...result, previousClose }
    }
    const key = period === 'daily' ? 'day' : period === 'weekly' ? 'week' : 'month'
    const prefix =
      request.adjustment === 'forward' ? 'qfq' : request.adjustment === 'backward' ? 'hfq' : ''
    const adjusted = !isTrend && prefix ? stock?.[prefix + key] : undefined
    const rows = isTrend ? stock?.m1 : adjusted?.length ? adjusted : stock?.[key]
    const result = toTencentKlineResult(quoteId, quote?.[1], rows ?? [])
    return {
      ...result,
      intervalMinutes: isTrend ? (1 as const) : undefined,
      adjustment: adjusted?.length ? request.adjustment : ('none' as const),
      previousClose
    }
  }

  const { data } = JSON.parse(payload) as {
    data?: null | {
      name?: string
      trends?: string[]
      klines?: string[]
      preClose?: number | string
      prePrice?: number | string
    }
  }
  const result =
    feed === 'eastmoneyTrend'
      ? toIntradayKlineResult(
          quoteId,
          data?.name,
          (data?.trends ?? []).filter((line) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2},/.test(line))
        )
      : toHistoricalKlineResult(quoteId, data?.name, data?.klines ?? [])
  return {
    ...result,
    intervalMinutes:
      feed === 'eastmoneyTrend'
        ? (1 as const)
        : feed === 'eastmoneyFiveMinute'
          ? (5 as const)
          : undefined,
    adjustment: isTrend ? ('none' as const) : request.adjustment,
    previousClose:
      feed === 'eastmoneyTrend'
        ? (positivePrice(data?.preClose) ?? positivePrice(data?.prePrice))
        : undefined
  }
}

export function readStockChart(
  payload: string,
  requestJson: string,
  feed: Feed,
  source: StockQuoteSource,
  symbol: string,
  calendarJson: string
) {
  const request = JSON.parse(requestJson) as ChartRequest
  const parsed = parseFeed(payload, request, feed, symbol)
  const intraday = request.period === 'intraday'
  const bars = normalizeBars(parsed.bars, intraday)
  const last = bars.at(-1)
  if (!last) throw new Error('行情源没有返回有效图表数据')
  const date = last.time.slice(0, 10)
  const chart = intraday
    ? intradayPlot(bars, request.quoteId, date, JSON.parse(calendarJson))
    : historicalPlot(bars, request.period)
  if (!chart.bars.length) throw new Error('行情源没有返回交易时段内的有效数据')
  return JSON.stringify({
    ...chart,
    quoteId: request.quoteId,
    source,
    tradingDate: date,
    adjustment: parsed.adjustment,
    previousClose: parsed.previousClose,
    intervalMinutes: parsed.intervalMinutes
  })
}

export function chartRefreshSeconds(period: ChartPeriod): number {
  return period === 'intraday' ? INTRADAY_REFRESH_MILLISECONDS / 1000 : 300
}
