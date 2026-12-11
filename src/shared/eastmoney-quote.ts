import { calculateAverageTradePrice, stockMarketIdentity, type StockMarket } from './stock-market'
import type { StockQuote, StockQuoteSource } from './types'

export const EASTMONEY_QUOTE_FIELDS =
  'f2,f3,f4,f5,f6,f8,f12,f13,f14,f15,f16,f17,f18,f20,f23,f115,f124,f352'

export const MARKET_INDEX_QUOTE_IDS = new Set([
  '1.000001',
  '0.399001',
  '0.399006',
  '1.000016',
  '1.000300',
  '1.000688',
  '1.000905',
  '1.000852',
  '0.899050',
  '100.HSI',
  '124.HSTECH',
  '100.HSCEI',
  '100.DJIA',
  '100.NDX',
  '100.SPX'
])

export interface EastmoneyQuoteItem {
  f2?: number | '-'
  f3?: number | '-'
  f4?: number | '-'
  f5?: number | '-'
  f6?: number | '-'
  f8?: number | '-'
  f12?: string
  f13?: number | '-'
  f14?: string
  f15?: number | '-'
  f16?: number | '-'
  f17?: number | '-'
  f18?: number | '-'
  f20?: number | '-'
  f23?: number | '-'
  f115?: number | '-'
  f124?: number | '-'
  f352?: number | '-'
}

function scaled(value: number | '-' | undefined): number | null {
  return typeof value === 'number' ? value / 100 : null
}

function scaledPrice(value: number | '-' | undefined, market: StockMarket): number | null {
  if (typeof value !== 'number') return null
  return value / (market === 'CN' ? 100 : 1_000)
}

function scaledQuotePrice(
  value: number | '-' | undefined,
  market: StockMarket,
  quoteId: string
): number | null {
  if (MARKET_INDEX_QUOTE_IDS.has(quoteId)) {
    return typeof value === 'number' ? value / 100 : null
  }
  return scaledPrice(value, market)
}

export function rawNumber(value: number | '-' | undefined): number | null {
  return typeof value === 'number' ? value : null
}

export function toEastmoneyQuote(
  item: EastmoneyQuoteItem,
  updatedAt: string,
  source: StockQuoteSource = 'eastmoney-primary'
): StockQuote {
  const quoteId = typeof item.f13 === 'number' && item.f12 ? `${item.f13}.${item.f12}` : ''
  const identity = stockMarketIdentity(quoteId)
  const amount = rawNumber(item.f6)
  const volume = rawNumber(item.f5)
  const averagePrice =
    item.f352 === 0 ? null : scaledQuotePrice(item.f352, identity.market, quoteId)
  return {
    code: item.f12 ?? '',
    name: item.f14 ?? '',
    quoteId,
    market: identity.market,
    currency: identity.currency,
    volumeUnit: identity.volumeUnit,
    source,
    latest: scaledQuotePrice(item.f2, identity.market, quoteId),
    averagePrice: averagePrice ?? calculateAverageTradePrice(amount, volume, identity.volumeUnit),
    changePercent: scaled(item.f3),
    change: scaledQuotePrice(item.f4, identity.market, quoteId),
    open: scaledQuotePrice(item.f17, identity.market, quoteId),
    high: scaledQuotePrice(item.f15, identity.market, quoteId),
    low: scaledQuotePrice(item.f16, identity.market, quoteId),
    previousClose: scaledQuotePrice(item.f18, identity.market, quoteId),
    volume,
    amount,
    turnoverRate: scaled(item.f8),
    totalMarketValue: rawNumber(item.f20),
    priceEarningsRatioTtm: scaled(item.f115),
    priceBookRatio: scaled(item.f23),
    updatedAt,
    dataAt: typeof item.f124 === 'number' ? new Date(item.f124 * 1000).toISOString() : undefined
  }
}
