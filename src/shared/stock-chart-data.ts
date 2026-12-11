import { MARKET_INDEX_QUOTE_IDS } from './eastmoney-quote'
import { marketDateTimeInput } from './market-hours'
import { marketFromQuoteId } from './stock-market'
import type { KlineBar, KlineResult } from './types'

export function toIntradayKlineResult(
  quoteId: string,
  name: string | undefined,
  lines: string[]
): KlineResult {
  if (lines.length === 0) throw new Error('行情服务未返回分时数据')

  const market = marketFromQuoteId(quoteId)
  const bars = lines.map((line) => {
    const [time, open, close, high, low, volume, amount, averagePrice] = line.split(',')
    return {
      time:
        market === 'US'
          ? marketDateTimeInput(market, new Date(`${time.replace(' ', 'T')}:00+08:00`)).replace(
              'T',
              ' '
            )
          : time,
      open: Number(open),
      close: Number(close),
      high: Number(high),
      low: Number(low),
      volume: Number(volume),
      amount: Number(amount),
      averagePrice:
        averagePrice && Number.isFinite(Number(averagePrice)) ? Number(averagePrice) : null
    }
  })
  const tradingDate = bars.at(-1)?.time.slice(0, 10) ?? ''

  return {
    quoteId,
    name: name ?? '',
    tradingDate,
    bars: bars.filter((bar) => bar.time.startsWith(tradingDate))
  }
}

export function toHistoricalKlineResult(
  quoteId: string,
  name: string | undefined,
  lines: string[]
): KlineResult {
  if (lines.length === 0) throw new Error('行情服务未返回 K 线数据')

  const bars = lines.map((line) => {
    const [time, open, close, high, low, volume, amount, , changePercent, , turnoverRate] =
      line.split(',')
    return {
      time,
      open: Number(open),
      close: Number(close),
      high: Number(high),
      low: Number(low),
      volume: Number(volume),
      amount: Number(amount),
      changePercent: changePercent === undefined ? undefined : Number(changePercent),
      turnoverRate: turnoverRate === undefined ? undefined : Number(turnoverRate)
    }
  })
  const firstDate = bars[0]?.time.slice(0, 10) ?? ''
  const lastDate = bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    quoteId,
    name: name ?? '',
    tradingDate: firstDate === lastDate ? lastDate : `${firstDate} 至 ${lastDate}`,
    bars
  }
}

export type TencentKlineRow = [string, string, string, string, string, string, ...unknown[]]

export interface TencentMinuteTrendData {
  qt?: Record<string, string[]>
  data?: { date?: string; data?: string[] }
}

function normalizeTencentKlineTime(time: string): string {
  if (!/^\d{12}$/.test(time)) return time
  return `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)} ${time.slice(8, 10)}:${time.slice(10, 12)}`
}

export function toTencentKlineResult(
  quoteId: string,
  name: string | undefined,
  rows: TencentKlineRow[]
): KlineResult {
  if (rows.length === 0) throw new Error('腾讯行情未返回 K 线数据')

  const amountUnit =
    marketFromQuoteId(quoteId) === 'CN' && !MARKET_INDEX_QUOTE_IDS.has(quoteId) ? 100 : 1
  const bars: KlineBar[] = rows.map((row) => {
    const [time, openText, closeText, highText, lowText, volumeText] = row
    const open = Number(openText)
    const close = Number(closeText)
    const high = Number(highText)
    const low = Number(lowText)
    const volume = Number(volumeText)
    return {
      time: normalizeTencentKlineTime(time),
      open,
      close,
      high,
      low,
      volume,
      amount: ((open + close + high + low) / 4) * volume * amountUnit,
      turnoverRate: typeof row[7] === 'string' ? Number(row[7]) : undefined
    }
  })
  const firstDate = bars[0]?.time.slice(0, 10) ?? ''
  const lastDate = bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    quoteId,
    name: name ?? '',
    tradingDate: firstDate === lastDate ? lastDate : `${firstDate} 至 ${lastDate}`,
    bars
  }
}

export function toTencentMinuteTrendResult(
  quoteId: string,
  symbol: string,
  source: TencentMinuteTrendData | undefined
): KlineResult {
  const rows = source?.data?.data ?? []
  if (rows.length < 2) throw new Error('腾讯行情未返回完整分时数据')
  const date = source?.data?.date
  if (!date || !/^\d{8}$/.test(date)) throw new Error('腾讯行情未返回分时交易日期')

  const amountUnit = marketFromQuoteId(quoteId) === 'CN' ? 100 : 1
  let previousClose: number | null = null
  let previousVolume = 0
  let previousAmount = 0
  const bars = rows.map((row) => {
    const [time, closeText, cumulativeVolumeText, cumulativeAmountText] = row.split(' ')
    const close = Number(closeText)
    const cumulativeVolume = Number(cumulativeVolumeText)
    const cumulativeAmount =
      cumulativeAmountText === undefined ? null : Number(cumulativeAmountText)
    const open = previousClose ?? close
    const volume = cumulativeVolume - previousVolume
    const amount =
      cumulativeAmount === null
        ? ((open + close) / 2) * volume * amountUnit
        : cumulativeAmount - previousAmount
    previousClose = close
    previousVolume = cumulativeVolume
    if (cumulativeAmount !== null) previousAmount = cumulativeAmount
    return {
      time: normalizeTencentKlineTime(`${date}${time}`),
      open,
      close,
      high: Math.max(open, close),
      low: Math.min(open, close),
      volume,
      amount
    }
  })
  const tradingDate = bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    quoteId,
    name: source?.qt?.[symbol]?.[1] ?? '',
    tradingDate,
    bars,
    intervalMinutes: 1,
    source: 'tencent',
    adjustment: 'none',
    fetchedAt: new Date().toISOString()
  }
}
