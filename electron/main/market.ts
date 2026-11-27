import { net } from 'electron'
import {
  parseMarketChangeDistribution,
  type EastmoneyMarketChangeData,
  type MarketChangeDistribution
} from '../../src/shared/market-change-distribution'
import {
  A_SHARE_TURNOVER_QUOTE_IDS,
  EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS,
  MARKET_TURNOVER_RANGES,
  parseMarketFundsFlow,
  type EastmoneyMarketFundsFlowItem,
  type IndustryFundsFlow,
  type MarketFundsFlow,
  type MarketTurnoverHistory,
  type MarketTurnoverPoint
} from '../../src/shared/market-funds-flow'
import { get as httpsGet } from 'node:https'
import type {
  FundsFlowResult,
  KlineAdjustment,
  KlineBar,
  KlineDateRange,
  KlinePeriod,
  KlineResult,
  OrderBookLevel,
  SearchResult,
  StockOrderBook,
  StockQuote,
  StockQuoteSource,
  StockRadarSignal,
  WatchStock
} from '../../src/shared/types'
import {
  calculateAverageTradePrice,
  marketCapabilitiesForQuoteId,
  marketFromQuoteId,
  marketLabelForQuoteId,
  stockMarketIdentity,
  type StockMarket
} from '../../src/shared/stock-market'
import {
  beijingDateKey,
  isAfterMarketClose,
  marketDateTimeInput
} from '../../src/shared/market-hours'
import type { MarketRequestLogger } from './market-request-logger'
import type { SectorBinding } from './sector-market-cache'
import { eastmoneyHistorySession } from './eastmoney-history-session'
import { fetchEastmoney, parseEastmoneyJson, readEastmoneyJson } from './eastmoney-request'
import { hasEastmoneyChallenge, isEastmoneyUrl } from './eastmoney-verification'
import {
  EASTMONEY_FIELDS,
  EASTMONEY_FIXED_PARAMS,
  EASTMONEY_HEADERS,
  EASTMONEY_RADAR_TOKEN,
  EASTMONEY_SEARCH_TOKEN,
  MARKET_INDEX_QUOTE_IDS,
  RADAR_LABELS,
  RADAR_TYPES,
  SINA_HEADERS,
  TENCENT_HEADERS
} from './market-constants'

interface EastmoneySearchItem {
  Code?: string
  Name?: string
  QuoteID?: string
  SecurityTypeName?: string
  SecurityType?: string | number
  TypeUS?: string | number
}

interface EastmoneyQuoteItem {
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

interface EastmoneyOrderBookData {
  f11?: number | '-'
  f12?: number | '-'
  f13?: number | '-'
  f14?: number | '-'
  f15?: number | '-'
  f16?: number | '-'
  f17?: number | '-'
  f18?: number | '-'
  f19?: number | '-'
  f20?: number | '-'
  f31?: number | '-'
  f32?: number | '-'
  f33?: number | '-'
  f34?: number | '-'
  f35?: number | '-'
  f36?: number | '-'
  f37?: number | '-'
  f38?: number | '-'
  f39?: number | '-'
  f40?: number | '-'
  f43?: number | '-'
  f58?: string
  f60?: number | '-'
}

interface EastmoneyRadarItem {
  tm: number
  c: string
  m: number
  t: number
  i: string
}

type RadarSignalMap = Map<string, StockRadarSignal[]>

type RadarSignalsUpdated = () => void

interface RadarCache {
  cachedAt: number
  date: string
  watchlistKey: string
  signals: RadarSignalMap
}

let todayRadarCache: RadarCache | undefined
let historyRadarCache: RadarCache | undefined
let todayRadarRefresh: Promise<void> | undefined
let historyRadarRefresh: Promise<void> | undefined

let marketRequestLogger: MarketRequestLogger | null = null

export interface QuoteBatchResult {
  quotes: StockQuote[]
  source: string
  warning?: string
}

export interface DailyMarketActiveQuote extends StockQuote {
  tradingDate: string
}

export interface DailyMarketActiveQuotesResult {
  quotes: DailyMarketActiveQuote[]
  source: string
  universeCount: number
}

interface MarketRequestOptions<T> {
  dataType: string
  caller: string
  source: string
  fallbackFrom?: string
  requestedCount?: number
  maxAttempts?: number
  attempt?: number
  headers?: Record<string, string>
  returnedCount?: (value: T) => number
}

interface MarketTextRequestOptions {
  dataType: string
  caller: string
  source: string
  fallbackFrom?: string
  requestedCount?: number
  headers?: Record<string, string>
  encoding?: string
  returnedCount?: (value: string) => number
}

export function setMarketRequestLogger(logger: MarketRequestLogger): void {
  marketRequestLogger = logger
}

function trackedRequest<T>(
  options: Pick<
    MarketRequestOptions<T>,
    'dataType' | 'caller' | 'source' | 'fallbackFrom' | 'requestedCount'
  > & { attempt?: number },
  operation: () => Promise<T>,
  returnedCount?: (value: T) => number
): Promise<T> {
  const details = {
    dataType: options.dataType,
    caller: options.caller,
    source: options.source,
    fallbackFrom: options.fallbackFrom,
    requestedCount: options.requestedCount,
    attempt: options.attempt
  }
  return marketRequestLogger
    ? marketRequestLogger.track(details, operation, returnedCount)
    : operation()
}

async function requestJson<T>(url: string, options: MarketRequestOptions<T>): Promise<T> {
  let lastError: unknown
  const maxAttempts = options.maxAttempts ?? 2

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await trackedRequest(
        { ...options, attempt: (options.attempt ?? 1) + attempt },
        async () => {
          const init: RequestInit = {
            headers: options.headers ?? EASTMONEY_HEADERS,
            signal: AbortSignal.timeout(12_000)
          }
          const response = isEastmoneyUrl(url)
            ? await fetchEastmoney(url, init)
            : await net.fetch(url, init)

          if (isEastmoneyUrl(url)) {
            const checkEmpty =
              options.dataType !== 'stock-search' && !options.dataType.startsWith('radar-')
            return readEastmoneyJson<T>(response, url, checkEmpty)
          }
          if (!response.ok) throw new Error(`行情服务返回 ${response.status}`)
          return (await response.json()) as T
        },
        options.returnedCount
      )
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error ? lastError : new Error('行情服务暂时不可用')
}

async function requestJsonWithHost<T>(
  url: string,
  host: string,
  options: MarketRequestOptions<T>
): Promise<T> {
  const cookieUrl = new URL(url)
  cookieUrl.hostname = host
  if (eastmoneyHistorySession.verification.required) {
    throw new Error('东方财富正在等待手动安全验证')
  }
  const cookieHeaders = await eastmoneyHistorySession.getCookieHeader(cookieUrl.toString())
  try {
    return await trackedRequest(
      { ...options, attempt: 1 },
      () =>
        new Promise((resolve, reject) => {
          const request = httpsGet(
            url,
            {
              headers: { ...cookieHeaders, ...(options.headers ?? EASTMONEY_HEADERS), Host: host },
              timeout: 12_000
            },
            (response) => {
              const chunks: Buffer[] = []
              response.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
              response.on('end', () => {
                const status = response.statusCode ?? 0
                try {
                  resolve(
                    parseEastmoneyJson<T>(
                      cookieUrl.toString(),
                      status,
                      Buffer.concat(chunks).toString('utf8')
                    )
                  )
                } catch (error) {
                  reject(error)
                }
              })
            }
          )
          request.on('timeout', () => request.destroy(new Error('行情服务请求超时')))
          request.on('error', reject)
        }),
      options.returnedCount
    )
  } catch (error) {
    eastmoneyHistorySession.verification.check(cookieUrl.toString())
    throw error
  }
}

async function requestText(url: string, options: MarketTextRequestOptions): Promise<string> {
  return trackedRequest(
    { ...options, attempt: 1 },
    async () => {
      const fetcher = isEastmoneyUrl(url) ? fetchEastmoney : net.fetch
      const response = await fetcher(url, {
        headers: options.headers ?? EASTMONEY_HEADERS,
        signal: AbortSignal.timeout(12_000)
      })

      const text = new TextDecoder(options.encoding ?? 'utf-8').decode(await response.arrayBuffer())
      if (isEastmoneyUrl(url) && hasEastmoneyChallenge(text)) {
        eastmoneyHistorySession.verification.check(url, true, response.url)
        throw new Error('东方财富需要手动安全验证')
      }
      if (!response.ok) {
        if (isEastmoneyUrl(url)) eastmoneyHistorySession.verification.check(url)
        throw new Error(`行情服务返回 ${response.status}`)
      }
      return text
    },
    options.returnedCount
  )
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

function rawNumber(value: number | '-' | undefined): number | null {
  return typeof value === 'number' ? value : null
}

function toEastmoneyQuote(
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
  if (!item.Code || !item.Name || !item.QuoteID) return false
  const market = marketFromQuoteId(item.QuoteID)
  const marketId = item.QuoteID.split('.')[0]
  if (market === 'CN') {
    return (
      (marketId === '0' || marketId === '1') &&
      ['1', '2', '8'].includes(String(item.SecurityType ?? ''))
    )
  }
  if (market === 'HK') {
    return marketId === '116' && ['1', '3'].includes(String(item.TypeUS ?? ''))
  }
  return (
    ['105', '106', '107'].includes(marketId) && ['1', '3', '5'].includes(String(item.TypeUS ?? ''))
  )
}

export async function searchStocks(query: string): Promise<SearchResult[]> {
  const normalized = query.trim()
  if (!normalized) return []

  const url = new URL('https://searchapi.eastmoney.com/api/suggest/get')
  url.searchParams.set('input', normalized)
  url.searchParams.set('type', EASTMONEY_FIXED_PARAMS.search.type)
  url.searchParams.set('token', EASTMONEY_SEARCH_TOKEN)
  url.searchParams.set('count', EASTMONEY_FIXED_PARAMS.search.count)

  const payload = await requestJson<{
    QuotationCodeTable?: { Data?: EastmoneySearchItem[] }
  }>(url.toString(), {
    dataType: 'stock-search',
    caller: 'search-bar',
    source: 'eastmoney-search',
    requestedCount: 1,
    returnedCount: (value) => value.QuotationCodeTable?.Data?.length ?? 0
  })

  return (payload.QuotationCodeTable?.Data ?? []).filter(isSupportedSearchItem).map((item) => {
    const quoteId = item.QuoteID!
    return {
      code: item.Code!,
      name: item.Name!,
      quoteId,
      marketLabel: marketLabelForQuoteId(quoteId),
      ...stockMarketIdentity(quoteId, searchInstrumentType(item))
    }
  })
}

function quoteNumber(value: string | undefined): number | null {
  if (!value) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function zonedDateTimeToIso(value: string | undefined, market: StockMarket): string | undefined {
  const match = value?.trim().match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/)
  if (!match) return undefined
  const [, year, month, day, hour, minute, second] = match
  const timeZone = market === 'US' ? 'America/New_York' : 'Asia/Shanghai'
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })
  const requested = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  )
  let timestamp = requested
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = formatter.formatToParts(new Date(timestamp))
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((item) => item.type === type)?.value ?? 0)
    const represented = Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second')
    )
    timestamp += requested - represented
  }
  return new Date(timestamp).toISOString()
}

function createEastmoneyQuotesUrl(origin: string, stocks: WatchStock[]): URL {
  const url = new URL('/api/qt/ulist.np/get', origin)
  url.searchParams.set('secids', stocks.map((stock) => stock.quoteId).join(','))
  url.searchParams.set('fields', EASTMONEY_FIELDS.quotes)
  return url
}

async function fetchEastmoneyQuotes(
  stocks: WatchStock[],
  useDelayNode: boolean,
  caller: string
): Promise<StockQuote[]> {
  type EastmoneyQuotePayload = { data?: { diff?: EastmoneyQuoteItem[] } }
  const primaryHost = 'push2.eastmoney.com'
  const url = createEastmoneyQuotesUrl(
    `https://${useDelayNode ? 'push2delay.eastmoney.com' : primaryHost}`,
    stocks
  )
  const payload = useDelayNode
    ? await requestJsonWithHost<EastmoneyQuotePayload>(url.toString(), primaryHost, {
        dataType: 'quotes',
        caller,
        source: 'eastmoney-delay',
        fallbackFrom: 'eastmoney-primary',
        requestedCount: stocks.length,
        returnedCount: (value) => value.data?.diff?.length ?? 0
      })
    : await requestJson<EastmoneyQuotePayload>(url.toString(), {
        dataType: 'quotes',
        caller,
        source: 'eastmoney-primary',
        requestedCount: stocks.length,
        maxAttempts: 1,
        returnedCount: (value) => value.data?.diff?.length ?? 0
      })
  const now = new Date().toISOString()
  const source: StockQuoteSource = useDelayNode ? 'eastmoney-mirror' : 'eastmoney-primary'

  return (payload.data?.diff ?? []).map((item) => toEastmoneyQuote(item, now, source))
}

interface EastmoneyMarketListPayload {
  data?: {
    total?: number
    diff?: EastmoneyQuoteItem[]
  }
}

function createDailyMarketScanQuotesUrl(origin: string, page: number): URL {
  const url = new URL('/api/qt/clist/get', origin)
  url.searchParams.set('pn', String(page))
  url.searchParams.set('pz', EASTMONEY_FIXED_PARAMS.dailyMarketScan.pageSize)
  url.searchParams.set('po', '1')
  url.searchParams.set('np', '1')
  url.searchParams.set('fid', 'f6')
  url.searchParams.set('fs', EASTMONEY_FIXED_PARAMS.dailyMarketScan.universe)
  url.searchParams.set('fields', EASTMONEY_FIELDS.dailyMarketScanQuotes)
  return url
}

async function fetchDailyMarketScanQuotesPage(
  page: number,
  useDelayNode: boolean
): Promise<EastmoneyMarketListPayload> {
  const primaryHost = 'push2.eastmoney.com'
  const source = useDelayNode ? 'eastmoney-delay' : 'eastmoney-primary'
  const url = createDailyMarketScanQuotesUrl(
    `https://${useDelayNode ? 'push2delay.eastmoney.com' : primaryHost}`,
    page
  )
  const options = {
    dataType: 'daily-market-scan:quotes',
    caller: 'daily-market-scan',
    source,
    fallbackFrom: useDelayNode ? 'eastmoney-primary' : undefined,
    requestedCount: Number(EASTMONEY_FIXED_PARAMS.dailyMarketScan.pageSize),
    maxAttempts: 1,
    returnedCount: (value: EastmoneyMarketListPayload) => value.data?.diff?.length ?? 0
  }
  return useDelayNode
    ? requestJsonWithHost(url.toString(), primaryHost, options)
    : requestJson(url.toString(), options)
}

let marketChangeCache: MarketChangeDistribution | null = null
let marketChangeTask: Promise<MarketChangeDistribution> | null = null

async function loadMarketChangeDistribution(): Promise<MarketChangeDistribution> {
  const url = new URL('https://push2ex.eastmoney.com/getTopicZDFenBu')
  url.searchParams.set('ut', EASTMONEY_RADAR_TOKEN)
  url.searchParams.set('dpt', 'wz.ztzt')
  const payload = await requestJson<{ rc?: number; data?: EastmoneyMarketChangeData }>(
    url.toString(),
    {
      dataType: 'market-change-distribution',
      caller: 'market-change-distribution',
      source: 'eastmoney-push2ex',
      maxAttempts: 1
    }
  )
  if (payload.rc !== 0 || !payload.data?.qdate || !payload.data.fenbu?.length) {
    throw new Error('行情服务未返回涨跌分布数据')
  }
  return parseMarketChangeDistribution(payload.data, new Date().toISOString())
}

export function fetchMarketChangeDistribution(
  forceRefresh = false
): Promise<MarketChangeDistribution> {
  if (marketChangeTask) return marketChangeTask
  if (
    !forceRefresh &&
    marketChangeCache &&
    Date.now() - Date.parse(marketChangeCache.fetchedAt) < 60_000
  ) {
    return Promise.resolve(marketChangeCache)
  }
  const task = loadMarketChangeDistribution()
    .then((result) => {
      marketChangeCache = result
      return result
    })
    .finally(() => {
      marketChangeTask = null
    })
  marketChangeTask = task
  return task
}

let marketFundsFlowCache: MarketFundsFlow | null = null
let marketFundsFlowTask: Promise<MarketFundsFlow> | null = null

async function loadMarketFundsFlow(): Promise<MarketFundsFlow> {
  const fetchFrom = async (origin: string, source: string, fallbackFrom?: string) => {
    const url = new URL('/api/qt/ulist.np/get', origin)
    url.searchParams.set('fltt', '2')
    url.searchParams.set('secids', EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS.join(','))
    url.searchParams.set('fields', 'f5,f6,f12,f13,f62,f64,f65,f70,f71,f124')
    const payload = await requestJson<{
      rc?: number
      data?: { diff?: EastmoneyMarketFundsFlowItem[] }
    }>(url.toString(), {
      dataType: 'market-funds-flow',
      caller: 'market-funds-flow',
      source,
      fallbackFrom,
      requestedCount: EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS.length,
      maxAttempts: 1,
      returnedCount: (value) => value.data?.diff?.length ?? 0
    })
    if (payload.rc !== 0 || !payload.data?.diff?.length) {
      throw new Error('行情服务未返回沪深主力资金数据')
    }
    return parseMarketFundsFlow(payload.data.diff, new Date().toISOString())
  }
  try {
    return await fetchFrom('https://push2.eastmoney.com', 'eastmoney-primary')
  } catch {
    return fetchFrom('https://push2delay.eastmoney.com', 'eastmoney-delay', 'eastmoney-primary')
  }
}

export function fetchMarketFundsFlow(forceRefresh = false): Promise<MarketFundsFlow> {
  if (marketFundsFlowTask) return marketFundsFlowTask
  if (
    !forceRefresh &&
    marketFundsFlowCache &&
    Date.now() - Date.parse(marketFundsFlowCache.fetchedAt) < 60_000
  ) {
    return Promise.resolve(marketFundsFlowCache)
  }
  const task = loadMarketFundsFlow()
    .then((result) => {
      marketFundsFlowCache = result
      return result
    })
    .finally(() => {
      marketFundsFlowTask = null
    })
  marketFundsFlowTask = task
  return task
}

const INDUSTRY_FUNDS_FLOW_PAGE_SIZE = 100
let industryFundsFlowCache: IndustryFundsFlow | null = null
let industryFundsFlowTask: Promise<IndustryFundsFlow> | null = null

async function loadIndustryFundsFlow(useDelayNode: boolean): Promise<IndustryFundsFlow> {
  type Payload = {
    rc?: number
    data?: {
      total: number
      diff: {
        f12?: string
        f14?: string
        f62?: number | '-'
        f124?: number | '-'
      }[]
    }
  }

  const primaryHost = 'push2.eastmoney.com'
  const host = useDelayNode ? 'push2delay.eastmoney.com' : primaryHost
  const fetchPage = async (page: number) => {
    const url = new URL('/api/qt/clist/get', 'https://' + host)
    // Use the industry classification from https://data.eastmoney.com/bkzj/hy.html.
    // Sort by board code to keep page boundaries stable as the amounts change.
    url.search = new URLSearchParams({
      pn: String(page),
      pz: String(INDUSTRY_FUNDS_FLOW_PAGE_SIZE),
      po: '1',
      np: '1',
      fltt: '2',
      fid: 'f12',
      fs: 'm:90+s:4',
      fields: 'f12,f14,f62,f124'
    }).toString()
    const options = {
      dataType: 'industry-funds-flow',
      caller: 'industry-funds-flow',
      source: useDelayNode ? 'eastmoney-delay' : 'eastmoney-primary',
      fallbackFrom: useDelayNode ? 'eastmoney-primary' : undefined,
      maxAttempts: 1,
      returnedCount: (value: Payload) => value.data?.diff?.length ?? 0
    }
    const payload = useDelayNode
      ? await requestJsonWithHost(url.toString(), primaryHost, options)
      : await requestJson(url.toString(), options)
    if (payload.rc !== 0 || !payload.data?.diff?.length) {
      throw new Error('行情服务未返回行业资金流数据')
    }
    return payload.data
  }

  const firstPage = await fetchPage(1)
  const remainingPages = Math.ceil(firstPage.total / INDUSTRY_FUNDS_FLOW_PAGE_SIZE) - 1
  const pages = await Promise.all(
    Array.from({ length: remainingPages }, (_, index) => fetchPage(index + 2))
  )
  const industries = new Map<string, IndustryFundsFlow['industries'][number]>()
  let latestTimestamp = 0
  for (const { diff } of [firstPage, ...pages]) {
    for (const item of diff) {
      const amount = rawNumber(item.f62)
      if (!item.f12 || !item.f14 || amount === null || !Number.isFinite(amount)) continue
      industries.set(item.f12, { code: item.f12, name: item.f14, mainNetInflow: amount })
      latestTimestamp = Math.max(latestTimestamp, rawNumber(item.f124) ?? 0)
    }
  }
  if (!industries.size) throw new Error('行情服务未返回有效的行业净流入金额')
  return {
    fetchedAt: new Date().toISOString(),
    tradingDate: latestTimestamp ? beijingDateKey(new Date(latestTimestamp * 1000)) : null,
    source: useDelayNode ? 'eastmoney-mirror' : 'eastmoney-primary',
    industries: [...industries.values()].sort((a, b) => b.mainNetInflow - a.mainNetInflow)
  }
}

export function fetchIndustryFundsFlow(forceRefresh = false): Promise<IndustryFundsFlow> {
  if (industryFundsFlowTask) return industryFundsFlowTask
  if (
    !forceRefresh &&
    industryFundsFlowCache &&
    Date.now() - Date.parse(industryFundsFlowCache.fetchedAt) < 60_000
  ) {
    return Promise.resolve(industryFundsFlowCache)
  }
  industryFundsFlowTask = loadIndustryFundsFlow(false)
    .catch(() => loadIndustryFundsFlow(true))
    .then((result) => {
      industryFundsFlowCache = result
      return result
    })
    .finally(() => {
      industryFundsFlowTask = null
    })
  return industryFundsFlowTask
}

export async function fetchDailyMarketActiveQuotes(
  minimumAmount: number
): Promise<DailyMarketActiveQuotesResult> {
  let useDelayNode = false
  let firstPage: EastmoneyMarketListPayload
  try {
    firstPage = await fetchDailyMarketScanQuotesPage(1, false)
  } catch {
    useDelayNode = true
    firstPage = await fetchDailyMarketScanQuotesPage(1, true)
  }

  const quotes: DailyMarketActiveQuote[] = []
  const updatedAt = new Date().toISOString()
  let page = 1
  let payload = firstPage
  while (true) {
    const items = payload.data?.diff
    if (!items) throw new Error('行情服务未返回全市场行情')
    quotes.push(
      ...items
        .filter((item) => typeof item.f6 === 'number' && item.f6 > minimumAmount)
        .map((item) => ({
          ...toEastmoneyQuote(
            item,
            updatedAt,
            useDelayNode ? 'eastmoney-mirror' : 'eastmoney-primary'
          ),
          tradingDate:
            typeof item.f124 === 'number'
              ? new Date((item.f124 + 8 * 60 * 60) * 1000).toISOString().slice(0, 10)
              : ''
        }))
        .filter((quote) => Boolean(quote.quoteId && quote.code && quote.name))
    )

    const lastAmount = rawNumber(items.at(-1)?.f6)
    if (
      items.length < Number(EASTMONEY_FIXED_PARAMS.dailyMarketScan.pageSize) ||
      lastAmount === null ||
      lastAmount <= minimumAmount
    ) {
      break
    }
    page += 1
    try {
      payload = await fetchDailyMarketScanQuotesPage(page, useDelayNode)
    } catch (reason) {
      if (useDelayNode) throw reason
      useDelayNode = true
      payload = await fetchDailyMarketScanQuotesPage(page, true)
    }
  }

  return {
    quotes,
    universeCount: firstPage.data?.total ?? quotes.length,
    source: useDelayNode ? 'eastmoney-delay' : 'eastmoney-primary'
  }
}

async function fetchTencentQuotes(stocks: WatchStock[], caller: string): Promise<StockQuote[]> {
  const stockBySymbol = new Map(stocks.map((stock) => [toTencentSymbol(stock.quoteId), stock]))
  const symbols = [...stockBySymbol.keys()]
  const text = await requestText(`https://qt.gtimg.cn/q=${symbols.join(',')}`, {
    dataType: 'quotes',
    caller,
    source: 'tencent',
    fallbackFrom: 'eastmoney-delay',
    requestedCount: stocks.length,
    headers: TENCENT_HEADERS,
    encoding: 'gbk',
    returnedCount: (value) => [...value.matchAll(/v_([^=]+)="([^"]*)"/g)].length
  })
  const now = new Date().toISOString()

  return [...text.matchAll(/v_([^=]+)="([^"]*)"/g)].flatMap((match) => {
    const stock = stockBySymbol.get(match[1])
    if (!stock) return []
    const fields = match[2].split('~')
    const summary = fields[35]?.split('/') ?? []
    const identity = stockMarketIdentity(stock.quoteId, stock.instrumentType)
    const totalMarketValueYi = quoteNumber(fields[45])
    const volume = quoteNumber(fields[36] || fields[6])
    const amount = quoteNumber(identity.market === 'CN' ? summary[2] : fields[37])
    const averagePriceIndex = { CN: 51, HK: 73, US: 67 }[identity.market]
    const averagePrice = quoteNumber(fields[averagePriceIndex])
    return [
      {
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
        updatedAt: now,
        dataAt: zonedDateTimeToIso(fields[30], identity.market)
      }
    ]
  })
}

async function fetchSinaQuotes(stocks: WatchStock[], caller: string): Promise<StockQuote[]> {
  const stockBySymbol = new Map(stocks.map((stock) => [toTencentSymbol(stock.quoteId), stock]))
  const symbols = [...stockBySymbol.keys()]
  const text = await requestText(`https://hq.sinajs.cn/list=${symbols.join(',')}`, {
    dataType: 'quotes',
    caller,
    source: 'sina',
    fallbackFrom: 'tencent',
    requestedCount: stocks.length,
    headers: SINA_HEADERS,
    encoding: 'gbk',
    returnedCount: (value) => [...value.matchAll(/var hq_str_([^=]+)="([^"]*)"/g)].length
  })
  const now = new Date().toISOString()

  return [...text.matchAll(/var hq_str_([^=]+)="([^"]*)"/g)].flatMap((match) => {
    const stock = stockBySymbol.get(match[1])
    if (!stock || !match[2]) return []
    const fields = match[2].split(',')
    const latest = quoteNumber(fields[3])
    const previousClose = quoteNumber(fields[2])
    const change = latest !== null && previousClose !== null ? latest - previousClose : null
    const rawVolume = quoteNumber(fields[8])
    const identity = stockMarketIdentity(stock.quoteId, stock.instrumentType)
    const amount = quoteNumber(fields[9])
    return [
      {
        code: stock.code,
        name: fields[0] || stock.name,
        quoteId: stock.quoteId,
        market: identity.market,
        currency: identity.currency,
        volumeUnit: identity.volumeUnit,
        source: 'sina',
        latest,
        averagePrice: calculateAverageTradePrice(amount, rawVolume, 'share'),
        changePercent: change !== null && previousClose ? (change / previousClose) * 100 : null,
        change,
        open: quoteNumber(fields[1]),
        high: quoteNumber(fields[4]),
        low: quoteNumber(fields[5]),
        previousClose,
        volume:
          rawVolume !== null && !MARKET_INDEX_QUOTE_IDS.has(stock.quoteId)
            ? rawVolume / 100
            : rawVolume,
        amount,
        turnoverRate: null,
        updatedAt: now,
        dataAt: zonedDateTimeToIso(`${fields[30]} ${fields[31]}`, 'CN')
      }
    ]
  })
}

export async function fetchQuotes(
  stocks: WatchStock[],
  radarStocks: WatchStock[] = stocks,
  caller = 'quotes',
  onRadarSignalsUpdated?: RadarSignalsUpdated
): Promise<QuoteBatchResult> {
  if (stocks.length === 0) return { quotes: [], source: 'none' }

  const radarSignals = currentRadarSignals(
    radarStocks.filter((stock) => marketCapabilitiesForQuoteId(stock.quoteId).radar),
    onRadarSignalsUpdated
  )
  const withRadarSignals = (quotes: StockQuote[]) =>
    quotes.map((quote) => ({
      ...quote,
      radarSignals: radarSignals.get(quote.quoteId)
    }))
  const stocksByGroup = new Map<StockMarket | 'sector', WatchStock[]>()
  for (const stock of stocks) {
    const group = stock.quoteId.startsWith('90.') ? 'sector' : marketFromQuoteId(stock.quoteId)
    stocksByGroup.set(group, [...(stocksByGroup.get(group) ?? []), stock])
  }
  const groupedStocks = [...stocksByGroup]
  const validateQuoteBatch = (
    marketStocks: readonly WatchStock[],
    quotes: readonly StockQuote[]
  ) => {
    const returnedQuoteIds = new Set(quotes.map((quote) => quote.quoteId))
    const missing = marketStocks.filter((stock) => !returnedQuoteIds.has(stock.quoteId))
    if (missing.length > 0) {
      throw new Error(`缺少 ${missing.map((stock) => stock.code).join('、')} 的行情数据`)
    }
  }
  const groupResults = await Promise.allSettled(
    groupedStocks.map(async ([group, marketStocks]) => {
      const sources: Array<[string, string, () => Promise<StockQuote[]>]> = [
        [
          '东方财富主节点',
          'eastmoney-primary',
          () => fetchEastmoneyQuotes(marketStocks, false, caller)
        ],
        [
          '东方财富镜像节点',
          'eastmoney-delay',
          () => fetchEastmoneyQuotes(marketStocks, true, caller)
        ]
      ]
      if (group !== 'sector') {
        sources.push(['腾讯行情', 'tencent', () => fetchTencentQuotes(marketStocks, caller)])
      }
      if (group === 'CN') {
        sources.push(['新浪行情', 'sina', () => fetchSinaQuotes(marketStocks, caller)])
      }
      const failures: string[] = []
      for (const [name, source, fetchSource] of sources) {
        try {
          const quotes = await fetchSource()
          validateQuoteBatch(marketStocks, quotes)
          return { quotes, source }
        } catch (error) {
          failures.push(`${name}：${error instanceof Error ? error.message : '请求失败'}`)
        }
      }
      const label = group === 'sector' ? '行业板块' : `${group} `
      throw new Error(`${label}行情数据源均不可用（${failures.join('；')}）`)
    })
  )
  const successful = groupResults.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : []
  )
  const failures = groupResults.flatMap((result) =>
    result.status === 'rejected'
      ? [result.reason instanceof Error ? result.reason.message : '行情请求失败']
      : []
  )
  if (successful.length === 0) throw new Error(failures.join('；'))
  return {
    quotes: withRadarSignals(successful.flatMap((result) => result.quotes)),
    source: [...new Set(successful.map((result) => result.source))].join('+'),
    warning: failures.length > 0 ? failures.join('；') : undefined
  }
}

export async function fetchOrderBook(
  quoteId: string,
  caller = 'order-book'
): Promise<StockOrderBook> {
  const fetchEastmoney = async (origin: string, source: string, fallbackFrom?: string) => {
    const url = new URL('/api/qt/stock/get', origin)
    url.searchParams.set('secid', quoteId)
    url.searchParams.set('invt', EASTMONEY_FIXED_PARAMS.orderBook.invt)
    url.searchParams.set('fltt', EASTMONEY_FIXED_PARAMS.orderBook.fltt)
    url.searchParams.set('fields', EASTMONEY_FIELDS.orderBook)

    const payload = await requestJson<{ data?: EastmoneyOrderBookData }>(url.toString(), {
      dataType: 'order-book',
      caller,
      source,
      fallbackFrom,
      requestedCount: 1,
      maxAttempts: 1,
      returnedCount: (value) => (value.data ? 1 : 0)
    })
    if (!payload.data) throw new Error('行情服务未返回五档数据')
    const data = payload.data
    const result: StockOrderBook = {
      quoteId,
      name: data.f58 ?? '',
      latest: rawNumber(data.f43),
      previousClose: rawNumber(data.f60),
      bids: [
        { price: rawNumber(data.f19), volume: rawNumber(data.f20) },
        { price: rawNumber(data.f17), volume: rawNumber(data.f18) },
        { price: rawNumber(data.f15), volume: rawNumber(data.f16) },
        { price: rawNumber(data.f13), volume: rawNumber(data.f14) },
        { price: rawNumber(data.f11), volume: rawNumber(data.f12) }
      ],
      asks: [
        { price: rawNumber(data.f39), volume: rawNumber(data.f40) },
        { price: rawNumber(data.f37), volume: rawNumber(data.f38) },
        { price: rawNumber(data.f35), volume: rawNumber(data.f36) },
        { price: rawNumber(data.f33), volume: rawNumber(data.f34) },
        { price: rawNumber(data.f31), volume: rawNumber(data.f32) }
      ],
      updatedAt: new Date().toISOString()
    }
    if (![...result.bids, ...result.asks].some((level) => level.price !== null)) {
      throw new Error('行情服务未返回买卖五档数据')
    }
    return result
  }

  const fetchTencent = async () => {
    const symbol = toTencentSymbol(quoteId)
    const text = await requestText(`https://qt.gtimg.cn/q=${symbol}`, {
      dataType: 'order-book',
      caller,
      source: 'tencent',
      fallbackFrom: 'eastmoney-delay',
      requestedCount: 1,
      headers: TENCENT_HEADERS,
      encoding: 'gbk',
      returnedCount: (value) => [...value.matchAll(/v_([^=]+)="([^"]*)"/g)].length
    })
    const match = [...text.matchAll(/v_([^=]+)="([^"]*)"/g)].find((item) => item[1] === symbol)
    if (!match?.[2]) throw new Error('腾讯行情未返回五档数据')
    const fields = match[2].split('~')
    if (fields.length <= 28) throw new Error('腾讯行情返回的五档字段不完整')

    const levels = (start: number): OrderBookLevel[] =>
      Array.from({ length: 5 }, (_, index) => ({
        price: quoteNumber(fields[start + index * 2]),
        volume: quoteNumber(fields[start + index * 2 + 1])
      }))
    return {
      quoteId,
      name: fields[1] ?? '',
      latest: quoteNumber(fields[3]),
      previousClose: quoteNumber(fields[4]),
      bids: levels(9),
      asks: levels(19),
      updatedAt: new Date().toISOString()
    }
  }

  const sources: Array<[string, () => Promise<StockOrderBook>]> = [
    ['东方财富主节点', () => fetchEastmoney('https://push2.eastmoney.com', 'eastmoney-primary')],
    [
      '东方财富Delay节点',
      () =>
        fetchEastmoney('https://push2delay.eastmoney.com', 'eastmoney-delay', 'eastmoney-primary')
    ],
    ['腾讯盘口', fetchTencent]
  ]
  const failures: string[] = []
  for (const [name, fetchSource] of sources) {
    try {
      return await fetchSource()
    } catch (error) {
      failures.push(`${name}：${error instanceof Error ? error.message : '请求失败'}`)
    }
  }
  throw new Error(`盘口数据源均不可用（${failures.join('；')}）`)
}

function compactDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, '0')))
    .join('')
}

function recentRadarDates(): { startDate: string; endDate: string } {
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - 4)
  return { startDate: compactDate(start), endDate: compactDate(end) }
}

function radarSignal(
  item: Pick<EastmoneyRadarItem, 'tm' | 't' | 'i'>,
  date: string
): StockRadarSignal | null {
  const meta = RADAR_LABELS[item.t]
  if (!meta) return null
  const rawTime = String(item.tm).padStart(6, '0')
  return {
    type: String(item.t),
    label: meta.label,
    date,
    time: `${rawTime.slice(0, 2)}:${rawTime.slice(2, 4)}:${rawTime.slice(4, 6)}`,
    info: item.i?.split(',')[0] ?? '',
    direction: meta.direction
  }
}

function normalizeRadarSignals(signals: StockRadarSignal[]): StockRadarSignal[] {
  const uniqueSignals = new Map<string, StockRadarSignal>()
  for (const signal of signals) {
    const key = `${signal.date}:${signal.type}`
    const current = uniqueSignals.get(key)
    if (!current || signal.time > current.time) uniqueSignals.set(key, signal)
  }
  return [...uniqueSignals.values()].sort((left, right) =>
    `${right.date}${right.time}`.localeCompare(`${left.date}${left.time}`)
  )
}

function radarSignalMapsEqual(left: RadarSignalMap | undefined, right: RadarSignalMap): boolean {
  if (!left || left.size !== right.size) return false
  for (const [quoteId, rightSignals] of right) {
    const leftSignals = left.get(quoteId)
    if (!leftSignals || leftSignals.length !== rightSignals.length) return false
    if (
      leftSignals.some((signal, index) => {
        const rightSignal = rightSignals[index]
        return (
          signal.type !== rightSignal.type ||
          signal.label !== rightSignal.label ||
          signal.date !== rightSignal.date ||
          signal.time !== rightSignal.time ||
          signal.info !== rightSignal.info ||
          signal.direction !== rightSignal.direction
        )
      })
    )
      return false
  }
  return true
}

function mergeRadarSignals(...maps: Array<RadarSignalMap | undefined>): RadarSignalMap {
  const merged = new Map<string, StockRadarSignal[]>()
  for (const map of maps) {
    for (const [quoteId, signals] of map ?? []) {
      merged.set(quoteId, normalizeRadarSignals([...(merged.get(quoteId) ?? []), ...signals]))
    }
  }
  return merged
}

function currentRadarSignals(
  stocks: WatchStock[],
  onRadarSignalsUpdated?: RadarSignalsUpdated
): RadarSignalMap {
  if (stocks.length === 0) return new Map()
  const { startDate, endDate } = recentRadarDates()
  const watchlistKey = stocks
    .map((stock) => stock.quoteId)
    .sort()
    .join(',')
  const todayCacheValid =
    todayRadarCache?.date === endDate && todayRadarCache.watchlistKey === watchlistKey
  const historyCacheValid =
    historyRadarCache?.date === endDate && historyRadarCache.watchlistKey === watchlistKey

  if (
    (!todayCacheValid || Date.now() - (todayRadarCache?.cachedAt ?? 0) >= 30_000) &&
    !todayRadarRefresh
  ) {
    const previousSignals = todayCacheValid ? todayRadarCache?.signals : undefined
    todayRadarRefresh = fetchTodayRadarSignals(stocks, endDate)
      .then((signals) => {
        todayRadarCache = { cachedAt: Date.now(), date: endDate, watchlistKey, signals }
        if (
          (previousSignals || signals.size > 0) &&
          !radarSignalMapsEqual(previousSignals, signals)
        ) {
          onRadarSignalsUpdated?.()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        todayRadarRefresh = undefined
      })
  }

  if (
    (!historyCacheValid || Date.now() - (historyRadarCache?.cachedAt ?? 0) >= 10 * 60_000) &&
    !historyRadarRefresh
  ) {
    const previousSignals = historyCacheValid ? historyRadarCache?.signals : undefined
    historyRadarRefresh = fetchHistoricalRadarSignals(stocks, startDate, endDate)
      .then((signals) => {
        historyRadarCache = { cachedAt: Date.now(), date: endDate, watchlistKey, signals }
        if (
          (previousSignals || signals.size > 0) &&
          !radarSignalMapsEqual(previousSignals, signals)
        ) {
          onRadarSignalsUpdated?.()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        historyRadarRefresh = undefined
      })
  }

  return mergeRadarSignals(
    historyCacheValid ? historyRadarCache?.signals : undefined,
    todayCacheValid ? todayRadarCache?.signals : undefined
  )
}

async function fetchTodayRadarSignals(stocks: WatchStock[], date: string): Promise<RadarSignalMap> {
  const url = new URL('https://push2ex.eastmoney.com/getAllStockChanges')
  url.searchParams.set('type', RADAR_TYPES.join(','))
  url.searchParams.set('pageindex', EASTMONEY_FIXED_PARAMS.radar.pageIndex)
  url.searchParams.set('pagesize', EASTMONEY_FIXED_PARAMS.radar.pageSize)
  url.searchParams.set('ut', EASTMONEY_RADAR_TOKEN)
  url.searchParams.set('dpt', EASTMONEY_FIXED_PARAMS.radar.dpt)

  const payload = await requestJson<{
    data?: { allstock?: EastmoneyRadarItem[] }
  }>(url.toString(), {
    dataType: 'radar-today',
    caller: 'radar:today',
    source: 'eastmoney-push2ex',
    requestedCount: stocks.length,
    returnedCount: (value) => value.data?.allstock?.length ?? 0
  })
  const watchedQuoteIds = new Set(stocks.map((stock) => stock.quoteId))
  const signals = new Map<string, StockRadarSignal[]>()

  for (const item of payload.data?.allstock ?? []) {
    const quoteId = `${item.m}.${item.c}`
    if (!watchedQuoteIds.has(quoteId)) continue
    const signal = radarSignal(item, date)
    if (signal)
      signals.set(quoteId, normalizeRadarSignals([...(signals.get(quoteId) ?? []), signal]))
  }

  return signals
}

async function mapInBatches<T, R>(
  items: T[],
  batchSize: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < items.length; index += batchSize) {
    results.push(...(await Promise.all(items.slice(index, index + batchSize).map(mapper))))
  }
  return results
}

async function fetchStockRadarHistory(
  stock: WatchStock,
  startDate: string,
  endDate: string
): Promise<StockRadarSignal[]> {
  const market = Number(stock.quoteId.split('.')[0])
  const statisticsUrl = new URL('https://push2ex.eastmoney.com/getStockStatisticsChanges')
  statisticsUrl.searchParams.set('ut', EASTMONEY_RADAR_TOKEN)
  statisticsUrl.searchParams.set('startdate', startDate)
  statisticsUrl.searchParams.set('enddate', endDate)
  statisticsUrl.searchParams.set('dpt', EASTMONEY_FIXED_PARAMS.radar.dpt)
  statisticsUrl.searchParams.set('code', stock.code)
  statisticsUrl.searchParams.set('market', String(market))

  const statistics = await requestJson<{
    data?: { data?: Array<{ d: number; ct: number }> }
  }>(statisticsUrl.toString(), {
    dataType: 'radar-history-statistics',
    caller: 'radar:history',
    source: 'eastmoney-push2ex',
    requestedCount: 1,
    returnedCount: (value) => value.data?.data?.length ?? 0
  })
  const dates = (statistics.data?.data ?? []).map((item) => String(item.d))
  const dailySignals = await Promise.all(
    dates.map(async (date) => {
      const detailUrl = new URL('https://push2ex.eastmoney.com/getStockChanges')
      detailUrl.searchParams.set('ut', EASTMONEY_RADAR_TOKEN)
      detailUrl.searchParams.set('date', date)
      detailUrl.searchParams.set('dpt', EASTMONEY_FIXED_PARAMS.radar.dpt)
      detailUrl.searchParams.set('code', stock.code)
      detailUrl.searchParams.set('market', String(market))
      const detail = await requestJson<{
        data?: { data?: Array<Pick<EastmoneyRadarItem, 'tm' | 't' | 'i'>> }
      }>(detailUrl.toString(), {
        dataType: 'radar-history-detail',
        caller: 'radar:history',
        source: 'eastmoney-push2ex',
        requestedCount: 1,
        returnedCount: (value) => value.data?.data?.length ?? 0
      })
      return (detail.data?.data ?? []).flatMap((item) => {
        const signal = radarSignal(item, date)
        return signal ? [signal] : []
      })
    })
  )
  return normalizeRadarSignals(dailySignals.flat())
}

async function fetchHistoricalRadarSignals(
  stocks: WatchStock[],
  startDate: string,
  endDate: string
): Promise<RadarSignalMap> {
  const stockSignals = await mapInBatches(stocks, 6, async (stock) => ({
    quoteId: stock.quoteId,
    signals: await fetchStockRadarHistory(stock, startDate, endDate).catch(() => [])
  }))
  return new Map(
    stockSignals
      .filter((item) => item.signals.length > 0)
      .map((item): [string, StockRadarSignal[]] => [item.quoteId, item.signals])
  )
}

function toIntradayKlineResult(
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
      averagePrice: quoteNumber(averagePrice)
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

function toHistoricalKlineResult(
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

type TencentKlineRow = [string, string, string, string, string, string, ...unknown[]]

interface TencentKlineData {
  qt?: Record<string, string[]>
  m1?: TencentKlineRow[]
  qfqday?: TencentKlineRow[]
  qfqweek?: TencentKlineRow[]
  qfqmonth?: TencentKlineRow[]
  hfqday?: TencentKlineRow[]
  hfqweek?: TencentKlineRow[]
  hfqmonth?: TencentKlineRow[]
  day?: TencentKlineRow[]
  week?: TencentKlineRow[]
  month?: TencentKlineRow[]
  m5?: TencentKlineRow[]
}

interface TencentMinuteTrendData {
  qt?: Record<string, string[]>
  data?: { date?: string; data?: string[] }
}

interface SinaMinuteKlineRow {
  day: string
  open: string
  high: string
  low: string
  close: string
  volume: string
  amount: string
}

const TENCENT_INDEX_SYMBOLS = new Map([
  ['100.HSI', 'hkHSI'],
  ['124.HSTECH', 'hkHSTECH'],
  ['100.HSCEI', 'hkHSCEI'],
  ['100.DJIA', 'usDJI'],
  ['100.NDX', 'usIXIC'],
  ['100.SPX', 'usINX']
])

function toTencentSymbol(quoteId: string): string {
  const indexSymbol = TENCENT_INDEX_SYMBOLS.get(quoteId.toUpperCase())
  if (indexSymbol) return indexSymbol
  const [market, code] = quoteId.split('.')
  if (market === '116') return `hk${code}`
  if (market === '105' || market === '106' || market === '107') return `us${code}`
  if (market === '1') return `sh${code}`
  if (/^(4|8|92)/.test(code)) return `bj${code}`
  return `sz${code}`
}

function normalizeTencentKlineTime(time: string): string {
  if (!/^\d{12}$/.test(time)) return time
  return `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)} ${time.slice(8, 10)}:${time.slice(10, 12)}`
}

function toTencentKlineResult(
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

async function fetchTencentKline(
  quoteId: string,
  period: KlinePeriod,
  limit: number,
  caller: string,
  adjustment: KlineAdjustment = 'forward'
): Promise<KlineResult> {
  const failures: string[] = []
  for (const useWebNode of [false, true]) {
    const host = useWebNode ? 'web.ifzq.gtimg.cn' : 'ifzq.gtimg.cn'
    try {
      return await fetchTencentKlineFrom(quoteId, period, limit, caller, useWebNode, adjustment)
    } catch (error) {
      failures.push(`${host}：${error instanceof Error ? error.message : '请求失败'}`)
    }
  }
  throw new Error(`腾讯行情节点均不可用（${failures.join('；')}）`)
}

async function fetchTencentKlineFrom(
  quoteId: string,
  period: KlinePeriod,
  limit: number,
  caller: string,
  useWebNode: boolean,
  adjustment: KlineAdjustment
): Promise<KlineResult> {
  const symbol = toTencentSymbol(quoteId)
  const tencentPeriod = period === 'daily' ? 'day' : period === 'weekly' ? 'week' : 'month'
  const adjustmentParam = adjustment === 'forward' ? 'qfq' : adjustment === 'backward' ? 'hfq' : ''
  const historicalKey = `${adjustmentParam}${tencentPeriod}` as const
  const historicalRows = (source: TencentKlineData | undefined): TencentKlineRow[] =>
    source?.[historicalKey] ?? source?.[tencentPeriod] ?? []
  const origin = `https://${useWebNode ? 'web.ifzq.gtimg.cn' : 'ifzq.gtimg.cn'}`
  const url = new URL(
    period === 'fiveDay' || period === 'intraday'
      ? '/appstock/app/kline/mkline'
      : '/appstock/app/fqkline/get',
    origin
  )

  if (period === 'fiveDay' || period === 'intraday') {
    const minutePeriod = period === 'intraday' ? 'm1' : 'm5'
    url.searchParams.set('param', `${symbol},${minutePeriod},,${period === 'fiveDay' ? 240 : 480}`)
  } else {
    url.searchParams.set('param', `${symbol},${tencentPeriod},,,${limit},${adjustmentParam}`)
  }

  const payload = await requestJson<{
    code?: number
    msg?: string
    data?: Record<string, TencentKlineData>
  }>(url.toString(), {
    dataType: `kline:${period}`,
    caller,
    source: useWebNode ? 'tencent-web' : 'tencent',
    fallbackFrom: useWebNode ? 'tencent' : 'eastmoney-delay',
    requestedCount: 1,
    maxAttempts: 1,
    headers: TENCENT_HEADERS,
    returnedCount: (value) => {
      const source = value.data?.[symbol]
      if (period === 'intraday') return source?.m1?.length ?? 0
      if (period === 'fiveDay') return source?.m5?.length ?? 0
      return historicalRows(source).length
    }
  })
  if (payload.code !== 0) throw new Error(payload.msg || '腾讯行情 K 线请求失败')

  const source = payload.data?.[symbol]
  const quote = source?.qt?.[symbol]
  let rows: TencentKlineRow[] = []
  if (period === 'intraday') {
    rows = source?.m1 ?? []
  } else if (period === 'fiveDay') {
    rows = source?.m5 ?? []
  } else {
    rows = historicalRows(source)
  }

  const result: KlineResult = {
    ...toTencentKlineResult(quoteId, quote?.[1], rows),
    source: 'tencent',
    adjustment: period === 'fiveDay' || period === 'intraday' ? 'none' : adjustment,
    fetchedAt: new Date().toISOString()
  }
  if (period !== 'intraday') return result

  const tradingDate = result.bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    ...result,
    intervalMinutes: 1,
    tradingDate,
    bars: result.bars.filter((bar) => bar.time.startsWith(tradingDate))
  }
}

async function fetchTencentIntradayKline(quoteId: string, caller: string): Promise<KlineResult> {
  if (marketFromQuoteId(quoteId) === 'CN') {
    return fetchTencentKline(quoteId, 'intraday', 480, caller)
  }

  const symbol = toTencentSymbol(quoteId)
  const url = new URL('https://web.ifzq.gtimg.cn/appstock/app/minute/query')
  url.searchParams.set('code', symbol)
  const payload = await requestJson<{
    code?: number
    msg?: string
    data?: Record<string, TencentMinuteTrendData>
  }>(url.toString(), {
    dataType: 'kline:intraday',
    caller,
    source: 'tencent',
    fallbackFrom: 'eastmoney-delay',
    requestedCount: 1,
    headers: TENCENT_HEADERS,
    returnedCount: (value) => value.data?.[symbol]?.data?.data?.length ?? 0
  })
  if (payload.code !== 0) throw new Error(payload.msg || '腾讯行情分时请求失败')

  const source = payload.data?.[symbol]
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

async function fetchSinaMinuteKline(
  quoteId: string,
  intervalMinutes: 1 | 5,
  caller: string
): Promise<KlineResult> {
  const symbol = toTencentSymbol(quoteId)
  const url = new URL('https://quotes.sina.cn/cn/api/openapi.php/CN_MarketDataService.getKLineData')
  url.searchParams.set('symbol', symbol)
  url.searchParams.set('scale', String(intervalMinutes))
  url.searchParams.set('ma', 'no')
  url.searchParams.set('datalen', '480')

  const payload = await requestJson<{
    result?: { status?: { code?: number; msg?: string }; data?: SinaMinuteKlineRow[] }
  }>(url.toString(), {
    dataType: 'kline:intraday',
    caller,
    source: 'sina',
    fallbackFrom: 'tencent',
    requestedCount: 1,
    maxAttempts: 1,
    headers: SINA_HEADERS,
    returnedCount: (value) => value.result?.data?.length ?? 0
  })
  if (payload.result?.status?.code !== 0) {
    throw new Error(payload.result?.status?.msg || '新浪行情分时请求失败')
  }
  const rows = payload.result.data ?? []
  if (rows.length === 0) throw new Error('新浪行情未返回分时数据')

  const volumeScale = MARKET_INDEX_QUOTE_IDS.has(quoteId) ? 1 : 100
  const bars = rows.map((row) => ({
    time: row.day.slice(0, 16),
    open: Number(row.open),
    close: Number(row.close),
    high: Number(row.high),
    low: Number(row.low),
    volume: Number(row.volume) / volumeScale,
    amount: Number(row.amount)
  }))
  const tradingDate = bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    quoteId,
    name: '',
    tradingDate,
    bars: bars.filter((bar) => bar.time.startsWith(tradingDate)),
    intervalMinutes,
    source: 'sina',
    adjustment: 'none',
    fetchedAt: new Date().toISOString()
  }
}

async function fetchIntradayTrend(
  quoteId: string,
  caller: string,
  useDelayNode = false
): Promise<KlineResult> {
  const url = new URL(
    `https://${useDelayNode ? 'push2delay.eastmoney.com' : 'push2.eastmoney.com'}/api/qt/stock/trends2/get`
  )
  url.searchParams.set('secid', quoteId)
  url.searchParams.set('ndays', EASTMONEY_FIXED_PARAMS.intraday.ndays)
  url.searchParams.set('iscr', EASTMONEY_FIXED_PARAMS.intraday.iscr)
  url.searchParams.set('iscca', EASTMONEY_FIXED_PARAMS.intraday.iscca)
  url.searchParams.set('fields1', EASTMONEY_FIELDS.intradayPrimary)
  url.searchParams.set('fields2', EASTMONEY_FIELDS.intradaySecondary)

  const payload = await requestJson<{
    data?: { name?: string; trends?: string[] }
  }>(url.toString(), {
    dataType: 'kline:intraday',
    caller,
    source: useDelayNode ? 'eastmoney-delay' : 'eastmoney-primary',
    fallbackFrom: useDelayNode ? 'eastmoney-primary' : undefined,
    requestedCount: 1,
    maxAttempts: useDelayNode ? 1 : undefined,
    returnedCount: (value) => value.data?.trends?.length ?? 0
  })

  return {
    ...toIntradayKlineResult(quoteId, payload.data?.name, payload.data?.trends ?? []),
    intervalMinutes: 1,
    source: useDelayNode ? 'eastmoney-mirror' : 'eastmoney-primary',
    adjustment: 'none',
    fetchedAt: new Date().toISOString()
  }
}

function latestTradingDayKline(
  result: KlineResult,
  intervalMinutes: 1 | 5,
  fallbackReason?: string
): KlineResult {
  const tradingDate = result.bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    ...result,
    intervalMinutes,
    fallbackReason,
    tradingDate,
    bars: result.bars.filter((bar) => bar.time.startsWith(tradingDate))
  }
}

async function fetchIntradayKline(quoteId: string, caller: string): Promise<KlineResult> {
  const market = marketFromQuoteId(quoteId)
  const sources: Array<[string, () => Promise<KlineResult>]> = [
    ['东方财富主节点', () => fetchIntradayTrend(quoteId, caller)],
    ['东方财富镜像节点', () => fetchIntradayTrend(quoteId, caller, true)],
    ['腾讯行情', () => fetchTencentIntradayKline(quoteId, caller)]
  ]
  if (market === 'CN') {
    sources.push(['新浪行情', () => fetchSinaMinuteKline(quoteId, 1, caller)])
  }

  const failures: string[] = []
  for (const [name, fetchSource] of sources) {
    try {
      const result = await fetchSource()
      return failures.length > 0
        ? { ...result, fallbackReason: `${failures.join('；')}；当前使用${name}` }
        : result
    } catch (error) {
      failures.push(`${name}：${error instanceof Error ? error.message : '请求失败'}`)
    }
  }

  const oneMinuteFailure = `1分钟分时数据源均不可用（${failures.join('；')}）`
  const fiveMinuteSources: Array<[string, () => Promise<KlineResult>]> = [
    ['东方财富5分钟行情', () => fetchHistoricalKline(quoteId, '5', 120, caller)],
    ['腾讯5分钟行情', () => fetchTencentKline(quoteId, 'fiveDay', 120, caller)]
  ]
  if (market === 'CN') {
    fiveMinuteSources.push(['新浪5分钟行情', () => fetchSinaMinuteKline(quoteId, 5, caller)])
  }

  const fiveMinuteFailures: string[] = []
  for (const [name, fetchSource] of fiveMinuteSources) {
    try {
      const result = await fetchSource()
      return latestTradingDayKline(
        result,
        5,
        [oneMinuteFailure, result.fallbackReason, ...fiveMinuteFailures, `当前使用${name}`]
          .filter(Boolean)
          .join('；')
      )
    } catch (error) {
      fiveMinuteFailures.push(`${name}：${error instanceof Error ? error.message : '请求失败'}`)
    }
  }

  throw new Error(`${oneMinuteFailure}；5分钟备用行情也不可用（${fiveMinuteFailures.join('；')}）`)
}

async function fetchHistoricalKline(
  quoteId: string,
  klt: '5' | '101' | '102' | '103',
  limit: number,
  caller: string,
  dateRange?: KlineDateRange,
  adjustment: KlineAdjustment = 'forward',
  requireAmount = false
): Promise<KlineResult> {
  const createUrl = (origin: string) => {
    const url = new URL('/api/qt/stock/kline/get', origin)
    url.searchParams.set('secid', quoteId)
    url.searchParams.set('klt', klt)
    url.searchParams.set(
      'fqt',
      klt === '5' || adjustment === 'none' ? '0' : adjustment === 'backward' ? '2' : '1'
    )
    url.searchParams.set('lmt', String(limit))
    if (dateRange) url.searchParams.set('beg', dateRange.startDate.replaceAll('-', ''))
    url.searchParams.set(
      'end',
      dateRange?.endDate.replaceAll('-', '') ?? EASTMONEY_FIXED_PARAMS.historicalKline.end
    )
    url.searchParams.set('fields1', EASTMONEY_FIELDS.historicalKlinePrimary)
    url.searchParams.set('fields2', EASTMONEY_FIELDS.historicalKlineSecondary)
    return url
  }
  let primarySessionGeneration = 0
  const fetchFrom = async (url: URL, source: string, host?: string, attempt = 1) => {
    type HistoricalKlinePayload = {
      data?: { name?: string; klines?: string[] }
    }
    if (!host) primarySessionGeneration = eastmoneyHistorySession.generation
    const payload = host
      ? await requestJsonWithHost<HistoricalKlinePayload>(url.toString(), host, {
          dataType: `kline:${klt}`,
          caller,
          source,
          fallbackFrom: 'eastmoney-history-primary',
          requestedCount: 1,
          headers: {
            ...EASTMONEY_HEADERS,
            // Mirror routing retains the primary Host, so use cookies for that origin.
            ...(await eastmoneyHistorySession.getCookieHeader(primaryUrl.toString()))
          },
          returnedCount: (value) => value.data?.klines?.length ?? 0
        })
      : await requestJson<HistoricalKlinePayload>(url.toString(), {
          dataType: `kline:${klt}`,
          caller,
          source,
          requestedCount: 1,
          maxAttempts: 1,
          attempt,
          returnedCount: (value) => value.data?.klines?.length ?? 0
        })

    const result = toHistoricalKlineResult(quoteId, payload.data?.name, payload.data?.klines ?? [])
    if (requireAmount && !result.bars.some(({ amount }) => Number.isFinite(amount) && amount > 0)) {
      throw new Error('东方财富历史行情未返回成交额')
    }
    return {
      ...result,
      source: source === 'eastmoney-delay' ? 'eastmoney-mirror' : 'eastmoney-primary',
      adjustment: klt === '5' ? 'none' : adjustment,
      fetchedAt: new Date().toISOString()
    } satisfies KlineResult
  }
  const primaryUrl = createUrl('https://push2his.eastmoney.com')

  try {
    return await fetchFrom(primaryUrl, 'eastmoney-history-primary')
  } catch (initialError) {
    let primaryError = initialError
    const message = initialError instanceof Error ? initialError.message : ''
    if (/ERR_EMPTY_RESPONSE|ECONNRESET|socket hang up|行情服务返回 (401|403)/.test(message)) {
      try {
        if (await eastmoneyHistorySession.refresh(primarySessionGeneration)) {
          return await fetchFrom(primaryUrl, 'eastmoney-history-primary', undefined, 2)
        }
      } catch (refreshError) {
        primaryError = refreshError
      }
    }
    const delayUrl = createUrl('https://push2delay.eastmoney.com')
    try {
      const result = await fetchFrom(delayUrl, 'eastmoney-delay', primaryUrl.host)
      return {
        ...result,
        fallbackReason:
          primaryError instanceof Error
            ? `东方财富历史 K 线主节点读取失败，当前使用镜像节点：${primaryError.message}`
            : '东方财富历史 K 线主节点读取失败，当前使用镜像节点'
      }
    } catch (delayError) {
      const primaryMessage = primaryError instanceof Error ? primaryError.message : '请求失败'
      const delayMessage = delayError instanceof Error ? delayError.message : '请求失败'
      throw new Error(
        `东方财富历史 K 线主节点和镜像节点均不可用（主节点：${primaryMessage}；镜像节点：${delayMessage}）`
      )
    }
  }
}

const [, MARKET_TURNOVER_LIMIT] = MARKET_TURNOVER_RANGES
const MARKET_TURNOVER_CALLER = 'market-turnover-history'
let marketTurnoverHistoryCache: MarketTurnoverHistory | null = null
let marketTurnoverHistoryTask: Promise<MarketTurnoverHistory> | null = null

async function fetchTencentDailyTurnover(quoteId: string): Promise<MarketTurnoverPoint[]> {
  const symbol = toTencentSymbol(quoteId)
  const url = new URL('https://web.ifzq.gtimg.cn/appstock/app/day/query')
  url.searchParams.set('code', symbol)
  const payload = await requestJson<{
    code: number
    data?: Record<string, { data?: { date: string; data: string[] }[] }>
  }>(url.toString(), {
    dataType: MARKET_TURNOVER_CALLER,
    caller: MARKET_TURNOVER_CALLER,
    source: 'tencent-web',
    fallbackFrom: 'eastmoney-delay',
    headers: TENCENT_HEADERS,
    maxAttempts: 1
  })
  if (payload.code !== 0) throw new Error('腾讯行情未返回成交额')
  // Each day/query row ends with the cumulative turnover in yuan.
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

async function loadMarketTurnoverHistory(): Promise<MarketTurnoverHistory> {
  const now = new Date()
  const today = beijingDateKey(now)
  const includeToday = isAfterMarketClose('CN', now)
  const combine = (
    [shanghai, shenzhen]: [MarketTurnoverPoint[], MarketTurnoverPoint[]],
    source: MarketTurnoverHistory['source']
  ): MarketTurnoverHistory => {
    const shenzhenByDate = new Map(shenzhen.map(({ date, amount }) => [date, amount]))
    const points = shanghai
      .flatMap(({ date, amount }) => {
        if (date > today || (date === today && !includeToday)) return []
        const shenzhenAmount = shenzhenByDate.get(date)
        if (
          shenzhenAmount === undefined ||
          !Number.isFinite(shenzhenAmount) ||
          !Number.isFinite(amount) ||
          shenzhenAmount <= 0 ||
          amount <= 0
        ) {
          return []
        }
        return [{ date, amount: amount + shenzhenAmount }]
      })
      .sort((left, right) => left.date.localeCompare(right.date))
      .slice(-MARKET_TURNOVER_LIMIT)
    if (!points.length) throw new Error('行情服务未返回同日的沪深成交额')
    return { source, points, fetchedAt: new Date().toISOString() }
  }

  try {
    const [shanghai, shenzhen] = await Promise.all([
      fetchHistoricalKline(
        A_SHARE_TURNOVER_QUOTE_IDS[0],
        '101',
        MARKET_TURNOVER_LIMIT + 1,
        MARKET_TURNOVER_CALLER,
        undefined,
        'none',
        true
      ),
      fetchHistoricalKline(
        A_SHARE_TURNOVER_QUOTE_IDS[1],
        '101',
        MARKET_TURNOVER_LIMIT + 1,
        MARKET_TURNOVER_CALLER,
        undefined,
        'none',
        true
      )
    ])
    const source =
      shanghai.source === 'eastmoney-mirror' || shenzhen.source === 'eastmoney-mirror'
        ? 'eastmoney-mirror'
        : 'eastmoney-primary'
    const readPoints = ({ bars }: KlineResult) =>
      bars.map(({ time, amount }) => ({ date: time.slice(0, 10), amount }))
    return combine([readPoints(shanghai), readPoints(shenzhen)], source)
  } catch {
    const results = await Promise.all(A_SHARE_TURNOVER_QUOTE_IDS.map(fetchTencentDailyTurnover))
    return combine([results[0], results[1]], 'tencent')
  }
}

export function fetchMarketTurnoverHistory(forceRefresh = false): Promise<MarketTurnoverHistory> {
  if (marketTurnoverHistoryTask) return marketTurnoverHistoryTask
  if (
    !forceRefresh &&
    marketTurnoverHistoryCache &&
    Date.now() - Date.parse(marketTurnoverHistoryCache.fetchedAt) < 60_000
  ) {
    return Promise.resolve(marketTurnoverHistoryCache)
  }
  const task = loadMarketTurnoverHistory()
    .then((result) => {
      marketTurnoverHistoryCache = result
      return result
    })
    .finally(() => {
      marketTurnoverHistoryTask = null
    })
  marketTurnoverHistoryTask = task
  return task
}

type NonIntradayKlinePeriod = Exclude<KlinePeriod, 'intraday'>

function filterKlineDateRange(result: KlineResult, dateRange: KlineDateRange): KlineResult {
  const bars = result.bars.filter((bar) => {
    const tradingDate = bar.time.slice(0, 10)
    return tradingDate >= dateRange.startDate && tradingDate <= dateRange.endDate
  })
  const firstDate = bars[0]?.time.slice(0, 10) ?? ''
  const lastDate = bars.at(-1)?.time.slice(0, 10) ?? ''
  return {
    ...result,
    tradingDate: firstDate === lastDate ? lastDate : `${firstDate} 至 ${lastDate}`,
    bars
  }
}

async function fetchEastmoneyKline(
  quoteId: string,
  period: NonIntradayKlinePeriod,
  limit?: number,
  caller = 'kline',
  dateRange?: KlineDateRange,
  adjustment: KlineAdjustment = 'forward'
): Promise<KlineResult> {
  const requestedLimit = limit === undefined ? 0 : Math.max(1, Math.round(limit))
  switch (period) {
    case 'fiveDay':
      return fetchHistoricalKline(quoteId, '5', 240, caller)
    case 'daily':
      return fetchHistoricalKline(
        quoteId,
        '101',
        requestedLimit || 120,
        caller,
        dateRange,
        adjustment
      )
    case 'weekly':
      return fetchHistoricalKline(
        quoteId,
        '102',
        requestedLimit || 104,
        caller,
        undefined,
        adjustment
      )
    case 'monthly':
      return fetchHistoricalKline(
        quoteId,
        '103',
        requestedLimit || 60,
        caller,
        undefined,
        adjustment
      )
  }
}

export async function fetchKline(
  quoteId: string,
  period: KlinePeriod = 'intraday',
  limit?: number,
  caller = 'kline',
  dateRange?: KlineDateRange,
  adjustment: KlineAdjustment = 'forward'
): Promise<KlineResult> {
  if (period === 'intraday') return fetchIntradayKline(quoteId, caller)

  const requestedLimit =
    limit === undefined
      ? period === 'weekly'
        ? 104
        : period === 'monthly'
          ? 60
          : 120
      : Math.max(1, Math.round(limit))
  let primaryError: unknown

  try {
    const result = await fetchEastmoneyKline(quoteId, period, limit, caller, dateRange, adjustment)
    return dateRange ? filterKlineDateRange(result, dateRange) : result
  } catch (error) {
    primaryError = error
  }

  if (marketFromQuoteId(quoteId) === 'US') {
    const primaryMessage = primaryError instanceof Error ? primaryError.message : '请求失败'
    throw new Error(`美股 K 线数据源不可用（东方财富：${primaryMessage}）`)
  }

  try {
    const result = await fetchTencentKline(quoteId, period, requestedLimit, caller, adjustment)
    const resolved = {
      ...result,
      fallbackReason:
        primaryError instanceof Error
          ? `东方财富行情读取失败：${primaryError.message}`
          : '东方财富行情读取失败，当前使用腾讯备用行情'
    }
    return dateRange ? filterKlineDateRange(resolved, dateRange) : resolved
  } catch (backupError) {
    const primaryMessage = primaryError instanceof Error ? primaryError.message : '请求失败'
    const backupMessage = backupError instanceof Error ? backupError.message : '请求失败'
    throw new Error(
      `K 线主备数据源均不可用（东方财富：${primaryMessage}；腾讯行情：${backupMessage}）`
    )
  }
}

export async function fetchSectorBinding(
  stockQuoteId: string,
  caller = 'sector-binding'
): Promise<SectorBinding> {
  const html = await requestText(`https://quote.eastmoney.com/unify/r/${stockQuoteId}`, {
    dataType: 'sector-binding',
    caller,
    source: 'eastmoney-quote-page',
    requestedCount: 1,
    returnedCount: (value) => (value.length > 0 ? 1 : 0)
  })
  const quotedata = html.match(/var\s+quotedata\s*=\s*(\{[^;]+\});/)
  if (!quotedata) throw new Error('暂未获取到该股票的所属板块')

  const data = JSON.parse(quotedata[1]) as { bk_id?: string; bk_name?: string }
  if (!data.bk_id || !data.bk_name) throw new Error('该股票暂无所属行业板块数据')

  const boardCode = data.bk_id.toUpperCase()
  const binding = {
    boardCode,
    boardName: data.bk_name,
    boardQuoteId: `90.${boardCode}`,
    cachedAt: Date.now()
  }
  return binding
}

export async function fetchFundsFlow(
  quoteId: string,
  caller = 'funds-flow'
): Promise<FundsFlowResult> {
  const fetchFrom = async (origin: string, source: string, fallbackFrom?: string) => {
    const url = new URL('/api/qt/stock/fflow/kline/get', origin)
    url.searchParams.set('secid', quoteId)
    url.searchParams.set('lmt', EASTMONEY_FIXED_PARAMS.fundsFlow.lmt)
    url.searchParams.set('klt', EASTMONEY_FIXED_PARAMS.fundsFlow.klt)
    url.searchParams.set('fields1', EASTMONEY_FIELDS.fundsFlowPrimary)
    url.searchParams.set('fields2', EASTMONEY_FIELDS.fundsFlowSecondary)

    const payload = await requestJson<{
      data?: { name?: string; klines?: string[] }
    }>(url.toString(), {
      dataType: 'funds-flow',
      caller,
      source,
      fallbackFrom,
      requestedCount: 1,
      maxAttempts: 1,
      returnedCount: (value) => value.data?.klines?.length ?? 0
    })
    const lines = payload.data?.klines ?? []
    if (lines.length === 0) throw new Error('行情服务未返回资金流向数据')

    const tradingDate = lines.at(-1)?.slice(0, 10) ?? ''
    const points = lines
      .filter((line) => line.startsWith(tradingDate))
      .map((line) => {
        const [time, main, small, medium, large] = line.split(',')
        const mainValue = Number(main)
        const largeValue = Number(large)
        return {
          time,
          main: mainValue,
          superLarge: mainValue - largeValue,
          large: largeValue,
          medium: Number(medium),
          small: Number(small)
        }
      })

    return { quoteId, name: payload.data?.name ?? '', tradingDate, points }
  }

  try {
    return await fetchFrom('https://push2.eastmoney.com', 'eastmoney-primary')
  } catch (primaryError) {
    try {
      return await fetchFrom(
        'https://push2delay.eastmoney.com',
        'eastmoney-delay',
        'eastmoney-primary'
      )
    } catch (delayError) {
      const primaryMessage = primaryError instanceof Error ? primaryError.message : '请求失败'
      const delayMessage = delayError instanceof Error ? delayError.message : '请求失败'
      throw new Error(
        `资金流向主备节点均不可用（主节点：${primaryMessage}；Delay节点：${delayMessage}）`
      )
    }
  }
}
