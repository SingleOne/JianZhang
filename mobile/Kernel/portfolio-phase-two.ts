import {
  MARKET_CHANGE_BUCKETS,
  parseMarketChangeDistribution,
  type EastmoneyMarketChangeData
} from '../../src/shared/market-change-distribution'
import {
  parseMarketFundsFlow,
  readTencentDailyTurnover,
  combineMarketTurnoverHistory,
  type EastmoneyMarketFundsFlowItem,
  type MarketTurnoverHistory,
  type MarketTurnoverPoint,
  type TencentDailyTurnoverPayload
} from '../../src/shared/market-funds-flow'
import { toHistoricalKlineResult } from '../../src/shared/stock-chart-data'
import { beijingDateKey, marketDateKey, marketDateTimeInput } from '../../src/shared/market-hours'
import { currencyForMarket, marketFromQuoteId } from '../../src/shared/stock-market'
import { listStockAccountBooks } from '../../src/shared/stock-accounts'
import type {
  AppState,
  KlineBar,
  PortfolioLedgerEntry,
  StockMarket,
  StockQuote
} from '../../src/shared/types'
import { activePortfolioLedgerEntries } from '../../src/lib/portfolio-ledger'
import {
  calculatePortfolioPerformanceReport,
  hasClosedPortfolioPerformanceCycle
} from '../../src/lib/portfolio-performance'
import { getStockTBatches } from '../../src/shared/stock-t-batches'
import { positionRecordLedgerEntries } from '../../src/lib/position-ledger'
import {
  calculatePortfolioDailyProfits,
  preparePortfolioProfitDays,
  summarizePortfolioProfits
} from '../../src/lib/portfolio-profit-calendar'
import { getTradeAllocations } from '../../src/lib/trade-records'
import { totalRecordedTradeFees } from '../../src/lib/t-trading'

export function readMarketDistribution(payload: string) {
  const { rc, data } = JSON.parse(payload) as { rc?: number; data?: EastmoneyMarketChangeData }
  if (rc !== 0 || !data?.qdate || !data.fenbu?.length) {
    throw new Error('东方财富未返回涨跌分布数据')
  }
  const distribution = parseMarketChangeDistribution(data, new Date().toISOString())
  return JSON.stringify({
    ...distribution,
    buckets: MARKET_CHANGE_BUCKETS.map(({ label, range, direction }, index) => ({
      label,
      range,
      direction,
      count: distribution.counts[index]
    }))
  })
}

export function readMarketFunds(payload: string) {
  const { rc, data } = JSON.parse(payload) as {
    rc?: number
    data?: { diff?: EastmoneyMarketFundsFlowItem[] | Record<string, EastmoneyMarketFundsFlowItem> }
  }
  const items = Object.values(data?.diff ?? {})
  if (rc !== 0 || !items.length) throw new Error('东方财富未返回沪深主力资金数据')
  return JSON.stringify(parseMarketFundsFlow(items, new Date().toISOString()))
}

export function readEastmoneyDailyTurnover(payload: string, quoteId: string) {
  const { data } = JSON.parse(payload) as { data?: { klines?: string[] } }
  const { bars } = toHistoricalKlineResult(quoteId, undefined, data?.klines ?? [])
  const points = bars.flatMap(({ time, amount }) =>
    Number.isFinite(amount) && amount > 0 ? [{ date: time.slice(0, 10), amount }] : []
  )
  if (!points.length) throw new Error('东方财富历史行情未返回成交额')
  return JSON.stringify(points)
}

export function readTencentMarketTurnover(payload: string, symbol: string) {
  return JSON.stringify(
    readTencentDailyTurnover(JSON.parse(payload) as TencentDailyTurnoverPayload, symbol)
  )
}

export function marketTurnoverHistory(
  shanghai: string,
  shenzhen: string,
  source: MarketTurnoverHistory['source'],
  asOf: number
) {
  return combineMarketTurnoverHistory(
    JSON.parse(shanghai) as MarketTurnoverPoint[],
    JSON.parse(shenzhen) as MarketTurnoverPoint[],
    source,
    new Date(asOf)
  )
}

export function summarizeStockLedgers(state: AppState) {
  const history = new Map(
    state.watchlist.map((stock) => {
      const book = state.stockTradingBooks[stock.quoteId]
      const accounts = listStockAccountBooks(book)
      return [
        stock.quoteId,
        {
          tradeRecordCount: accounts.reduce(
            (total, account) =>
              total +
              activePortfolioLedgerEntries(account).filter(({ kind }) => kind === 'trade').length,
            0
          ),
          hasBatchHistory: getStockTBatches(book).some(({ settlement }) => Boolean(settlement))
        }
      ] as const
    })
  )
  const closed = state.watchlist.filter(
    (stock) =>
      !(stock.position && stock.position.quantity > 0) &&
      listStockAccountBooks(state.stockTradingBooks[stock.quoteId]).some(
        hasClosedPortfolioPerformanceCycle
      )
  )
  const report = calculatePortfolioPerformanceReport(
    closed,
    [],
    state.stockTradingBooks,
    state.settings.exchangeRates,
    state.portfolioPerformanceAdjustments,
    state.securitiesAccounts
  )
  const closedProfit = new Map(
    report.stockRows.map((row) => [row.id, row.cumulative.cny.totalProfit])
  )
  return { history, closedProfit }
}

function ledgerFields(entry: Exclude<PortfolioLedgerEntry, { kind: 'reversal' }>) {
  switch (entry.kind) {
    case 'trade': {
      const { record } = entry
      const purposes = getTradeAllocations(record).map(({ purpose }) =>
        purpose === 't' ? '做 T' : '底仓'
      )
      return {
        title:
          record.origin === 'opening-balance'
            ? '初始持仓'
            : record.side === 'buy'
              ? '买入'
              : '卖出',
        price: record.price,
        quantity: record.quantity,
        fees: totalRecordedTradeFees(record),
        purpose: [...new Set(purposes)].join('／')
      }
    }
    case 'cashDividend':
      return { title: '现金分红', cash: entry.amount }
    case 'withholdingTax':
      return { title: '缴税', cash: -entry.amount }
    case 'cashAdjustment':
      return { title: '现金调整', cash: entry.amount }
    case 'corporateActionFee':
      return { title: '公司行动费用', cash: -entry.amount }
    case 'rightsSubscription':
      return { title: '配股认购', quantity: entry.quantity, price: entry.price, fees: entry.fees }
    case 'shareAdjustment':
      return { title: '股本变动', before: entry.quantityBefore, after: entry.quantityAfter }
    case 'positionAdjustment':
      return { title: '持仓校准', before: entry.quantityBefore, after: entry.quantityAfter }
    case 'securityConversion':
      return { title: '证券转换', before: entry.quantityBefore, after: entry.quantityAfter }
  }
}

function ledgerInstant(time: string, market: StockMarket) {
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(time)) return Date.parse(time)
  const minute = time.length === 10 ? time + 'T00:00' : time.replace(' ', 'T').slice(0, 16)
  const local = Date.parse(minute + 'Z')
  if (!Number.isFinite(local)) return 0
  let instant = local
  for (let pass = 0; pass < 2; pass += 1) {
    const represented = Date.parse(marketDateTimeInput(market, new Date(instant)) + 'Z')
    instant += local - represented
  }
  return instant
}

export function portfolioLedgerEntries(state: AppState) {
  const watchlist = new Map(state.watchlist.map((stock) => [stock.quoteId, stock]))
  const rows = Object.entries(state.stockTradingBooks).flatMap(([quoteId, book]) => {
    const stock = watchlist.get(quoteId)
    return listStockAccountBooks(book).flatMap((account) => {
      const market = stock?.market ?? account.market ?? marketFromQuoteId(quoteId)
      const boundaries = new Map(
        positionRecordLedgerEntries(account).map((entry) => [entry.id, entry.positionBoundary])
      )
      return activePortfolioLedgerEntries(account).flatMap((entry) => {
        if (entry.kind === 'reversal') return []
        const accountId = account.accountId ?? entry.accountId
        return [
          {
            instant: ledgerInstant(entry.occurredAt, market),
            recordedAt: entry.recordedAt === entry.occurredAt ? '' : (entry.recordedAt ?? ''),
            row: {
              id: JSON.stringify([quoteId, accountId, entry.id]),
              quoteId,
              stockName: stock?.name ?? account.name,
              stockCode: stock?.code ?? account.code,
              accountId,
              accountName:
                state.securitiesAccounts?.[accountId]?.name ?? account.accountName ?? accountId,
              currency:
                entry.currency ??
                (entry.kind === 'trade' ? entry.record.currency : undefined) ??
                stock?.currency ??
                account.currency ??
                currencyForMarket(market),
              market,
              occurredAt: entry.occurredAt,
              isTrade: entry.kind === 'trade' && entry.record.origin !== 'opening-balance',
              note: entry.note ?? (entry.kind === 'trade' ? entry.record.note : undefined),
              boundary: boundaries.get(entry.id),
              ...ledgerFields(entry)
            }
          }
        ]
      })
    })
  })
  return rows
    .sort(
      (a, b) =>
        b.instant - a.instant ||
        b.recordedAt.localeCompare(a.recordedAt) ||
        b.row.id.localeCompare(a.row.id)
    )
    .map(({ row }) => row)
}

const DAY_MS = 86_400_000

function calendarInput(state: AppState, start: string, months: number, now: Date) {
  if (!/^\d{4}-\d{2}-01$/.test(start) || ![1, 12].includes(months)) {
    throw new Error('收益日历期间无效')
  }
  const first = new Date(start + 'T00:00:00.000Z')
  if (!Number.isFinite(first.getTime())) throw new Error('收益日历期间无效')
  const end = new Date(first)
  end.setUTCMonth(first.getUTCMonth() + months)
  const dates = Array.from({ length: (end.getTime() - first.getTime()) / DAY_MS }, (_, index) =>
    new Date(first.getTime() + index * DAY_MS).toISOString().slice(0, 10)
  )
  const today = beijingDateKey(now)
  const { tradingCalendar, exchangeRates } = state.settings
  const stocks = preparePortfolioProfitDays(
    state.watchlist,
    state.stockTradingBooks,
    dates,
    { CN: today, HK: today, US: marketDateKey(now, 'US') },
    tradingCalendar,
    exchangeRates
  )
  return { dates, today, stocks, tradingCalendar, exchangeRates }
}

export function profitCalendarPlan(state: AppState, start: string, months: number, now: Date) {
  const { stocks, today } = calendarInput(state, start, months, now)
  const historyDays = (Date.parse(today) - Date.parse(start)) / DAY_MS
  return {
    quoteIds: stocks.map(({ quoteId }) => quoteId),
    limit: Math.max(120, Math.ceil((historyDays + 14) / 120) * 120)
  }
}

export function profitCalendar(
  state: AppState,
  start: string,
  months: number,
  now: Date,
  quotes: readonly StockQuote[],
  history: Record<string, KlineBar[]>
) {
  const { dates, today, stocks, tradingCalendar, exchangeRates } = calendarInput(
    state,
    start,
    months,
    now
  )
  const profits = calculatePortfolioDailyProfits(
    stocks,
    new Map(Object.entries(history)),
    new Map(quotes.map((quote) => [quote.quoteId, quote])),
    now,
    tradingCalendar,
    exchangeRates
  )
  const summary = summarizePortfolioProfits(profits)
  return {
    today,
    days: dates.map((date) => ({ date, value: profits.get(date), hasRecord: profits.has(date) })),
    months: Array.from(new Set(dates.map((date) => date.slice(0, 7)))).map((month) => ({
      month,
      ...summary.months.get(month)
    })),
    total: summary.total
  }
}
