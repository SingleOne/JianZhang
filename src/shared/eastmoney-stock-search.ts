import { marketFromQuoteId, marketLabelForQuoteId, stockMarketIdentity } from './stock-market'
import type { SearchResult } from './types'

interface EastmoneySearchItem {
  Code?: string
  Name?: string
  QuoteID?: string
  SecurityTypeName?: string
  SecurityType?: string | number
  TypeUS?: string | number
}

export interface EastmoneyStockSearchResponse {
  QuotationCodeTable?: { Data?: EastmoneySearchItem[] | null }
}

export function eastmoneyStockSearchURL(query: string): string {
  const input = encodeURIComponent(query.trim())
  return `https://searchapi.eastmoney.com/api/suggest/get?input=${input}&type=14&token=D43BF722C8E33A67B1BDCC6FDED9C901&count=20`
}

export function isSupportedSearchQuoteId(quoteId: string): boolean {
  return /^(?:[01]\.\d{6}|116\.\d{5}|10[567]\.[A-Z\d][A-Z\d.-]{0,23})$/i.test(quoteId)
}

function searchInstrumentType(item: EastmoneySearchItem): 'stock' | 'etf' {
  const market = item.QuoteID ? marketFromQuoteId(item.QuoteID) : 'CN'
  return (market === 'CN' && String(item.SecurityType ?? '') === '8') ||
    (market === 'HK' && String(item.TypeUS ?? '') === '1') ||
    (market === 'US' && String(item.TypeUS ?? '') === '5') ||
    /ETF/i.test(item.SecurityTypeName ?? '')
    ? 'etf'
    : 'stock'
}

function isSupportedSearchItem(item: EastmoneySearchItem): boolean {
  const quoteId = item?.QuoteID
  if (!item?.Code || !item.Name || !quoteId || !isSupportedSearchQuoteId(quoteId)) return false
  const market = marketFromQuoteId(quoteId)
  if (market === 'CN') return ['1', '2', '8'].includes(String(item.SecurityType ?? ''))
  if (market === 'HK') return ['1', '3'].includes(String(item.TypeUS ?? ''))
  return ['1', '3', '5'].includes(String(item.TypeUS ?? ''))
}

export function readEastmoneyStockSearch(payload: EastmoneyStockSearchResponse): SearchResult[] {
  const seen = new Set<string>()
  return (payload.QuotationCodeTable?.Data ?? []).flatMap((item) => {
    if (!isSupportedSearchItem(item) || seen.has(item.QuoteID!)) return []
    const quoteId = item.QuoteID!
    seen.add(quoteId)
    return [
      {
        code: item.Code!,
        name: item.Name!,
        quoteId,
        marketLabel: marketLabelForQuoteId(quoteId),
        ...stockMarketIdentity(quoteId, searchInstrumentType(item))
      }
    ]
  })
}
