import { calculateAverageTradePrice, stockMarketIdentity } from './stock-market'
import type { StockQuote, WatchStock } from './types'

function quoteNumber(value: string | undefined): number | null {
  if (!value) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function toTencentQuote(
  fields: readonly string[],
  stock: Pick<WatchStock, 'quoteId' | 'code' | 'name' | 'instrumentType'>,
  updatedAt: string,
  dataAt?: string
): StockQuote {
  const summary = fields[35]?.split('/') ?? []
  const identity = stockMarketIdentity(stock.quoteId, stock.instrumentType)
  const totalMarketValueYi = quoteNumber(fields[45])
  const volume = quoteNumber(fields[36] || fields[6])
  const amount = quoteNumber(identity.market === 'CN' ? summary[2] : fields[37])
  const averagePriceIndex = { CN: 51, HK: 73, US: 67 }[identity.market]
  const averagePrice = quoteNumber(fields[averagePriceIndex])
  return {
    code: stock.code,
    name: fields[1] || stock.name,
    quoteId: stock.quoteId,
    market: identity.market,
    currency: identity.currency,
    volumeUnit: identity.volumeUnit,
    source: 'tencent',
    latest: quoteNumber(fields[3]),
    averagePrice:
      averagePrice !== null && averagePrice > 0
        ? averagePrice
        : calculateAverageTradePrice(amount, volume, identity.volumeUnit),
    changePercent: quoteNumber(fields[32]),
    change: quoteNumber(fields[31]),
    open: quoteNumber(fields[5]),
    high: quoteNumber(fields[33]),
    low: quoteNumber(fields[34]),
    previousClose: quoteNumber(fields[4]),
    volume,
    amount,
    turnoverRate: quoteNumber(fields[38]),
    // Tencent reports market value in hundreds of millions of the market currency.
    totalMarketValue: totalMarketValueYi === null ? null : totalMarketValueYi * 100_000_000,
    priceEarningsRatioTtm: quoteNumber(fields[39]),
    priceBookRatio: quoteNumber(fields[46]),
    updatedAt,
    dataAt
  }
}
