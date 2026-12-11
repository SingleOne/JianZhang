import { beijingDateKey, isAfterMarketClose, marketDateKey } from './market-hours'

const FUNDS_FLOW_QUOTE_IDS = ['1.000001', '0.399001']
export const A_SHARE_TURNOVER_QUOTE_IDS = ['1.000002', '0.399107'] as const
export const EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS = [
  ...FUNDS_FLOW_QUOTE_IDS,
  ...A_SHARE_TURNOVER_QUOTE_IDS
]

export interface EastmoneyMarketFundsFlowItem {
  f5?: number | '-'
  f6?: number | '-'
  f12?: string
  f13?: number
  f62?: number | '-'
  f64?: number | '-'
  f65?: number | '-'
  f70?: number | '-'
  f71?: number | '-'
  f124?: number | '-'
}

export interface MarketFundsFlow {
  fetchedAt: string
  dataAt: string
  tradingDate: string
  totalVolumeLots: number | null
  totalTurnoverAmount: number | null
  mainInflow: number
  mainOutflow: number
  mainNetInflow: number
}

export interface IndustryFundsFlowItem {
  code: string
  name: string
  mainNetInflow: number
}

export interface IndustryFundsFlow {
  fetchedAt: string
  tradingDate: string | null
  source: 'eastmoney-primary' | 'eastmoney-mirror'
  industries: IndustryFundsFlowItem[]
}

export const MARKET_TURNOVER_RANGES = [20, 60] as const
export const [, MARKET_TURNOVER_LIMIT] = MARKET_TURNOVER_RANGES

export interface MarketTurnoverPoint {
  date: string
  amount: number
}

export interface MarketTurnoverHistory {
  fetchedAt: string
  source: 'eastmoney-primary' | 'eastmoney-mirror' | 'tencent'
  points: MarketTurnoverPoint[]
}

export interface TencentDailyTurnoverPayload {
  code?: number
  data?: Record<string, { data?: { date: string; data: string[] }[] }>
}

export function readTencentDailyTurnover(
  payload: TencentDailyTurnoverPayload,
  symbol: string
): MarketTurnoverPoint[] {
  if (payload.code !== 0) throw new Error('腾讯行情未返回成交额')
  // The 15:00 row contains the cumulative turnover for each completed session.
  return (payload.data?.[symbol]?.data ?? []).flatMap(({ date, data }) => {
    const [time, , , amount] = (data.at(-1) ?? '').trim().split(/\s+/)
    if (time !== '1500') return []
    return [
      {
        date: date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
        amount: Number(amount)
      }
    ]
  })
}

export function combineMarketTurnoverHistory(
  shanghai: MarketTurnoverPoint[],
  shenzhen: MarketTurnoverPoint[],
  source: MarketTurnoverHistory['source'],
  now = new Date()
): MarketTurnoverHistory {
  const today = beijingDateKey(now)
  const includeToday = isAfterMarketClose('CN', now)
  const validPoints = (points: MarketTurnoverPoint[]) =>
    new Map(
      points
        .filter(
          ({ date, amount }) =>
            /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(amount) && amount > 0
        )
        .map(({ date, amount }) => [date, amount])
    )
  const shenzhenByDate = validPoints(shenzhen)
  const points = [...validPoints(shanghai)]
    .flatMap(([date, amount]) => {
      if (date > today || (date === today && !includeToday)) return []
      const shenzhenAmount = shenzhenByDate.get(date)
      return shenzhenAmount === undefined ? [] : [{ date, amount: amount + shenzhenAmount }]
    })
    .sort((left, right) => left.date.localeCompare(right.date))
    .slice(-MARKET_TURNOVER_LIMIT)
  if (!points.length) throw new Error('行情服务未返回同日的沪深成交额')
  return { source, points, fetchedAt: now.toISOString() }
}

function readAmount(value: number | '-' | undefined, signed = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (!signed && value < 0)) {
    throw new Error('主力资金数据不完整，请稍后刷新重试')
  }
  return value
}

function readQuoteDate(timestamp: EastmoneyMarketFundsFlowItem['f124']): Date | null {
  if (typeof timestamp !== 'number' || timestamp <= 0) return null
  const date = new Date(timestamp * 1000)
  return Number.isFinite(date.getTime()) ? date : null
}

function sumTurnoverField(
  quotes: (EastmoneyMarketFundsFlowItem | undefined)[],
  field: 'f5' | 'f6'
): number | null {
  let total = 0
  for (const quote of quotes) {
    const value = quote?.[field]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    total += value
  }
  return total
}

export function parseMarketFundsFlow(
  items: EastmoneyMarketFundsFlowItem[],
  fetchedAt: string
): MarketFundsFlow {
  const quotes = new Map(items.map((item) => [`${item.f13}.${item.f12}`, item]))
  // Match the official Shanghai/Shenzhen page, without double-counting
  // constituent indices. Main funds comprise super-large and large orders; amounts are yuan.
  // Source: https://data.eastmoney.com/zjlx/dpzjlx.html
  const markets = FUNDS_FLOW_QUOTE_IDS.map((quoteId) => {
    const item = quotes.get(quoteId)
    if (!item) throw new Error('沪深资金数据不完整，请稍后刷新重试')
    const date = readQuoteDate(item.f124)
    if (!date) throw new Error('主力资金数据时间无效，请稍后刷新重试')
    return {
      timestamp: date.getTime(),
      tradingDate: marketDateKey(date, 'CN'),
      inflow: readAmount(item.f64) + readAmount(item.f70),
      outflow: readAmount(item.f65) + readAmount(item.f71),
      netInflow: readAmount(item.f62, true)
    }
  })
  if (markets[0].tradingDate !== markets[1].tradingDate) {
    throw new Error('沪深资金数据日期不一致，请稍后刷新重试')
  }
  const tradingDate = markets[0].tradingDate
  // Use the same Shanghai/Shenzhen A-share quotes for f5 (lots) and f6 (yuan).
  const turnoverQuotes = A_SHARE_TURNOVER_QUOTE_IDS.map((quoteId) => {
    const item = quotes.get(quoteId)
    const date = readQuoteDate(item?.f124)
    return date && marketDateKey(date, 'CN') === tradingDate ? item : undefined
  })
  return {
    fetchedAt,
    dataAt: new Date(Math.min(...markets.map((market) => market.timestamp))).toISOString(),
    tradingDate,
    totalVolumeLots: sumTurnoverField(turnoverQuotes, 'f5'),
    totalTurnoverAmount: sumTurnoverField(turnoverQuotes, 'f6'),
    mainInflow: markets.reduce((sum, market) => sum + market.inflow, 0),
    mainOutflow: markets.reduce((sum, market) => sum + market.outflow, 0),
    mainNetInflow: markets.reduce((sum, market) => sum + market.netInflow, 0)
  }
}
