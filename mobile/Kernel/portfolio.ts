import { scrypt } from '@noble/hashes/scrypt.js'
import { evaluateMobileAlerts } from './alerts'
import { batchAlertSettings, isAlertCondition } from '../../src/lib/mobile-alert-edit'
import { normalizeStopLoss } from '../../src/shared/stop-loss'
import { projectStockResearch, readStockFundsFlow } from './research'
import { stockFundsFlowURL } from '../../src/shared/stock-funds-flow'
import {
  portfolioLedgerEntries,
  profitCalendar,
  profitCalendarPlan,
  readMarketDistribution,
  readMarketFunds,
  readEastmoneyDailyTurnover,
  readTencentMarketTurnover,
  marketTurnoverHistory,
  summarizeStockLedgers
} from './portfolio-phase-two'
import {
  A_SHARE_TURNOVER_QUOTE_IDS,
  EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS,
  MARKET_TURNOVER_LIMIT,
  MARKET_TURNOVER_RANGES
} from '../../src/shared/market-funds-flow'
import { chartRefreshSeconds, readStockChart } from './charts'
import {
  applyMobileTrade,
  applyMobileTrades,
  prepareMobileTrade,
  mobileTradeCanChange,
  mobileTradeQuantityLocked,
  type MobileLedgerChange,
  type MobileLedgerDraft
} from '../../src/lib/mobile-trade-entry'
import { positionRecordLedgerEntries } from '../../src/lib/position-ledger'
import { toStockTradingBook } from '../../src/lib/stock-t-trading'
import { createPortfolioSelector } from '../../src/lib/data-center/portfolio-selectors'
import {
  EASTMONEY_QUOTE_FIELDS,
  toEastmoneyQuote,
  type EastmoneyQuoteItem
} from '../../src/shared/eastmoney-quote'
import { toTencentQuote } from '../../src/shared/tencent-quote'
import {
  eastmoneyStockSearchURL,
  readEastmoneyStockSearch,
  type EastmoneyStockSearchResponse
} from '../../src/shared/eastmoney-stock-search'
import { stockTOverview } from '../../src/lib/stock-accounts'
import { getPositionHoldingCalendarDays } from '../../src/lib/portfolio'
import { stockQuoteDataState } from '../../src/lib/quote-state'
import { isMarketOpen } from '../../src/shared/market-hours'
import { getTPlanRows, type TAlertSide } from '../../src/lib/t-alerts'
import {
  getTradeBatchAllocationAmounts,
  roundMoney,
  totalRecordedTradeFees
} from '../../src/lib/t-trading'
import { getBatchTrades, getTradeAllocations } from '../../src/lib/trade-records'
import { listAccountsForMarket, listStockAccountBooks } from '../../src/shared/stock-accounts'
import { currencyForMarket, marketCapabilitiesForQuoteId, marketFromQuoteId } from '../../src/shared/stock-market'
import { batchCalibrationProfit, getStockTBatches } from '../../src/shared/stock-t-batches'
import { updateMobileBackup } from './gist-backup'
import {
  applyWatchlistOrder,
  orderWatchlistIds,
  type WatchlistOrder
} from '../../src/shared/watchlist-order'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_MARKET_INDEX_IDS,
  MARKET_INDEX_OPTIONS,
  type AppState,
  type KlineBar,
  type StockQuote,
  type TTradeRecord,
  type WatchStock
} from '../../src/shared/types'
import {
  parseUserDataBackupDocument,
  type JianzhangUserDataBackupDocument
} from '../../src/shared/user-data-backup'

const selectPortfolio = createPortfolioSelector()
let ledgerSummary:
  | { ledger: string; pending: string; value: ReturnType<typeof summarizeStockLedgers> }
  | undefined
const selectStock = ({
  quoteId,
  name,
  code,
  market = marketFromQuoteId(quoteId),
  currency = currencyForMarket(market),
  position,
  isPriority,
  alertRules,
  stopLoss
}: WatchStock) => {
  const holding = position && position.quantity > 0
    ? {
        quantity: position.quantity,
        cost: position.cost,
        currency: position.currency ?? currency,
        holdingDays: getPositionHoldingCalendarDays(position, market)
      }
    : undefined
  return {
    quoteId,
    name,
    code,
    market,
    isPriority: Boolean(isPriority),
    hasPosition: Boolean(holding),
    position: holding,
    profitAlertSupported: marketCapabilitiesForQuoteId(quoteId).profitAlert,
    alertConditions: (alertRules ?? []).filter(isAlertCondition),
    stopLossRule: normalizeStopLoss(stopLoss)
  }
}

function projectLedger(document: JianzhangUserDataBackupDocument) {
  const state = document.state

  return JSON.stringify({
    exportedAt: document.exportedAt,
    watchlist: state.watchlist,
    securitiesAccounts: state.securitiesAccounts,
    feeSchemes: state.feeSchemes,
    fixedFeeDefaults: state.fixedFeeDefaults,
    portfolioSchemaVersion: state.portfolioSchemaVersion,
    mobileTradeReceipts: state.mobileTradeReceipts ?? [],
    stockTradingBooks: state.stockTradingBooks,
    portfolioPerformanceAdjustments: state.portfolioPerformanceAdjustments,
    settings: {
      autoRefreshQuotes: state.settings.autoRefreshQuotes,
      autoRefreshQuoteScope: state.settings.autoRefreshQuoteScope,
      priorityRefreshSeconds: state.settings.priorityRefreshSeconds,
      regularRefreshSeconds: state.settings.regularRefreshSeconds,
      marketIndexIds: state.settings.marketIndexIds,
      watchlistOrderChangedAt: state.settings.watchlistOrderChangedAt,
      exchangeRates: state.settings.exchangeRates,
      tTradingFees: state.settings.tTradingFees,
      marketTradeFees: state.settings.marketTradeFees,
      tradingCalendar: state.settings.tradingCalendar,
      tPlanDefaults: state.settings.tPlanDefaults,
      lastUsedAccountIdByMarket: state.settings.lastUsedAccountIdByMarket
    }
  })
}

function readLedger(backup: string) {
  return projectLedger(parseUserDataBackupDocument(JSON.parse(backup)))
}

function readMobileBackup(backup: string) {
  const document = parseUserDataBackupDocument(JSON.parse(backup))
  return JSON.stringify({
    ledger: projectLedger(document),
    research: JSON.stringify(projectStockResearch(document))
  })
}

function readEastmoneyQuotes(payload: string, source: 'eastmoney-primary' | 'eastmoney-mirror') {
  const { data } = JSON.parse(payload) as {
    data?: { diff?: EastmoneyQuoteItem[] | Record<string, EastmoneyQuoteItem> } | null
  }
  const items = Object.values(data?.diff ?? {})
  const fetchedAt = new Date().toISOString()
  return JSON.stringify(items.map((item) => toEastmoneyQuote(item, fetchedAt, source)))
}

function readStockSearch(payload: string) {
  const response = JSON.parse(payload) as EastmoneyStockSearchResponse
  if (!response?.QuotationCodeTable) throw new Error('东方财富未返回有效的搜索结果')
  return JSON.stringify(readEastmoneyStockSearch(response))
}

function readTencentQuotes(payload: string) {
  const items = JSON.parse(payload) as Array<
    Pick<WatchStock, 'quoteId' | 'name' | 'code'> & { fields: string[]; dataAt?: string }
  >
  const fetchedAt = new Date().toISOString()
  return JSON.stringify(
    items.map((item) => toTencentQuote(item.fields, item, fetchedAt, item.dataAt))
  )
}

function activeTBatches(stock: WatchStock, state: AppState, latest: number | null | undefined) {
  const book = state.stockTradingBooks[stock.quoteId]
  if (!book) return []
  const market = stock.market ?? marketFromQuoteId(stock.quoteId)
  const currency = stock.currency ?? currencyForMarket(market)
  const accounts = new Map(
    listStockAccountBooks(book).map((account) => [account.accountId, account])
  )

  const { summaries } = stockTOverview(book, latest, {
    market,
    instrumentType: stock.instrumentType,
    feeState: state.securitiesAccounts && state.feeSchemes ? state : undefined
  })
  return summaries.map(({ batch, trades, metrics, feeContext }) => {
    const { direction, remainingQuantity, averageCost, realizedProfit, floatingProfit } = metrics
    const accountNames = [...new Set(trades.map((trade) => trade.accountId))]
      .flatMap((id) => {
        const name = accounts.get(id)?.accountName
        return name ? [name] : []
      })
      .sort((a, b) => a.localeCompare(b, 'zh-CN'))
    const rows = (side: TAlertSide) =>
      getTPlanRows(batch, trades, side, state.settings.tTradingFees, stock.marketLabel, {
        market,
        marketTradeFees: state.settings.marketTradeFees,
        accountFeeContext: feeContext,
        stampDutyExempt: stock.instrumentType === 'etf',
        instrumentType: stock.instrumentType
      }).map(({ index, targetPercent, quantity, targetPrice, expectedProfit }) => ({
        id: index + 1,
        targetPercent,
        quantity,
        targetPrice,
        expectedProfit
      }))

    return {
      id: batch.id,
      sequence: batch.sequence,
      tradeCount: trades.length,
      accountNames,
      currency,
      direction,
      remainingQuantity,
      averageCost,
      realizedProfit,
      floatingProfit,
      canSettle: trades.length > 0 && remainingQuantity <= 0.000001,
      settlementProfit: roundMoney(realizedProfit + batchCalibrationProfit(batch)),
      alertSettings: batchAlertSettings(batch),
      buyLevels: rows('buy'),
      sellLevels: rows('sell')
    }
  })
}

function parseMobileState(ledger: string): AppState & {
  exportedAt: string
  hasDesktopRefreshSettings: boolean
  hasTradingFeeSettings: boolean
  hasMarketIndexSettings: boolean
} {
  const value = JSON.parse(ledger)
  return {
    ...value,
    hasDesktopRefreshSettings: typeof value.settings?.autoRefreshQuotes === 'boolean',
    hasTradingFeeSettings: Boolean(value.settings?.tTradingFees && value.settings?.marketTradeFees),
    hasMarketIndexSettings: Array.isArray(value.settings?.marketIndexIds),
    settings: { ...DEFAULT_APP_SETTINGS, ...value.settings },
    watchlistGroups: [],
    stockTrackingProfiles: {},
    corporateActionApplications: {}
  }
}

type CalendarPeriod = { start: string; months: number; now: string }

function readPortfolioLedger(ledger: string, pending: string) {
  const { state } = applyMobileTrades(parseMobileState(ledger), JSON.parse(pending))
  return JSON.stringify(portfolioLedgerEntries(state))
}

function readProfitCalendarPlan(ledger: string, pending: string, period: string) {
  const { state } = applyMobileTrades(parseMobileState(ledger), JSON.parse(pending))
  const { start, months, now } = JSON.parse(period) as CalendarPeriod
  return JSON.stringify(profitCalendarPlan(state, start, months, new Date(now)))
}

function readProfitCalendar(ledger: string, pending: string, period: string, quotes: string, history: string) {
  const { state } = applyMobileTrades(parseMobileState(ledger), JSON.parse(pending))
  const { start, months, now } = JSON.parse(period) as CalendarPeriod
  return JSON.stringify(profitCalendar(
    state, start, months, new Date(now),
    JSON.parse(quotes) as StockQuote[], JSON.parse(history) as Record<string, KlineBar[]>
  ))
}

function queueTrade(ledger: string, pending: string, draft: string, quotes = '[]') {
  const { state } = applyMobileTrades(parseMobileState(ledger), JSON.parse(pending))
  const trade = prepareMobileTrade(state, JSON.parse(draft) as MobileLedgerDraft, JSON.parse(quotes))
  applyMobileTrade(state, trade)
  return JSON.stringify(trade)
}

export function stockLedger(ledger: string, pending: string, quoteId: string) {
  const { state } = applyMobileTrades(parseMobileState(ledger), JSON.parse(pending))
  const book = toStockTradingBook(state.stockTradingBooks[quoteId], quoteId)
  const market = marketFromQuoteId(quoteId)
  const currency =
    state.watchlist.find((stock) => stock.quoteId === quoteId)?.currency ??
    currencyForMarket(market)
  const batches = getStockTBatches(book)
  const batchByID = new Map(batches.map((batch) => [batch.id, batch]))
  const accountName = (id: string) =>
    state.securitiesAccounts?.[id]?.name ?? book.accounts[id]?.accountName ?? id

  const tradeDetails = (record: TTradeRecord, accountId: string) => ({
    id: record.id,
    accountId,
    accountName: accountName(accountId),
    side: record.side,
    price: record.price,
    quantity: record.quantity,
    fees: totalRecordedTradeFees(record),
    currency: record.currency ?? currency,
    tradedAt: record.tradedAt,
    note: record.note
  })

  const legacyAccounts = new Map<TTradeRecord, string>()
  for (const [accountId, account] of Object.entries(book.accounts)) {
    for (const trade of account.tradeRecords) {
      if (!trade.accountId) legacyAccounts.set(trade, accountId)
    }
  }

  const trades = Object.entries(book.accounts)
    .flatMap(([accountId, account]) =>
      positionRecordLedgerEntries(account).flatMap((entry) => {
        if (entry.kind !== 'trade') return []
        const record = entry.record
        const allocations = getTradeAllocations(record).map(({ purpose, quantity, batchId }) => {
          const batch = batchId ? batchByID.get(batchId) : undefined
          return { purpose, quantity, sequence: batch?.sequence, direction: batch?.direction }
        })
        return [
          {
            trade: tradeDetails(record, accountId),
            allocations,
            canChange: mobileTradeCanChange(entry),
            quantityLocked: mobileTradeQuantityLocked(record),
            sideLocked: Boolean(record.splitSource),
            openingBalance: record.origin === 'opening-balance',
            positionBoundary: entry.positionBoundary
          }
        ]
      })
    )
    .sort((a, b) => b.trade.tradedAt.localeCompare(a.trade.tradedAt))

  const batchTrades = (batch: (typeof batches)[number]) =>
    getBatchTrades(book, batch)
      .reverse()
      .map((trade) => {
        const allocation = getTradeBatchAllocationAmounts(trade, batch)
        const accountId = trade.accountId ?? legacyAccounts.get(trade) ?? 'default:' + market
        return {
          ...tradeDetails(trade, accountId),
          quantity: allocation.tQuantity,
          fees: allocation.tFees
        }
      })

  const activeBatchTrades = Object.fromEntries(
    batches.filter((batch) => !batch.settlement).map((batch) => [batch.id, batchTrades(batch)])
  )
  const history = batches
    .flatMap((batch) => {
      const settlement = batch.settlement
      if (!settlement) return []
      return [
        {
          id: batch.id,
          sequence: batch.sequence,
          direction: batch.direction ?? 'forward',
          currency,
          ...settlement,
          trades: batchTrades(batch)
        }
      ]
    })
    .sort((a, b) => b.settledAt.localeCompare(a.settledAt))

  return JSON.stringify({ trades, activeBatchTrades, history })
}

function marketOpenQuoteIds(calendarJson: string, quoteIds: string[], timestamp: number) {
  const calendar = JSON.parse(calendarJson) as AppState['settings']['tradingCalendar']['markets']
  const now = new Date(timestamp)
  const markets = new Set(quoteIds.map(marketFromQuoteId))
  const open = new Set([...markets].filter((market) => isMarketOpen(market, now, calendar[market])))
  return JSON.stringify(quoteIds.filter((quoteId) => open.has(marketFromQuoteId(quoteId))))
}

function calculate(
  ledger: string,
  quoteData: string,
  pending = '[]',
  alertState = '{}',
  freshQuoteIds: string[] = [],
  watchlistOrderJson = 'null'
) {
  const base = parseMobileState(ledger)
  const trades = JSON.parse(pending) as MobileLedgerChange[]
  const { state: applied, conflicts } = applyMobileTrades(base, trades)
  const order = JSON.parse(watchlistOrderJson) as WatchlistOrder | null
  const state = applyWatchlistOrder(applied, order ?? undefined)
  if (!ledgerSummary || ledgerSummary.ledger !== ledger || ledgerSummary.pending !== pending) {
    ledgerSummary = { ledger, pending, value: summarizeStockLedgers(state) }
  }
  const { history, closedProfit } = ledgerSummary.value
  const receipts = new Set(base.mobileTradeReceipts)
  const quotes: StockQuote[] = JSON.parse(quoteData)
  const quotesById = new Map(quotes.map((quote) => [quote.quoteId, quote]))
  const now = new Date()
  const alerts = evaluateMobileAlerts(state, quotesById, new Set(freshQuoteIds), alertState, now)
  const { summary, metrics } = selectPortfolio({
    state,
    quotes,
    quotesById,
    trackingArchiveIndex: {},
    writes: { pendingCount: 0, activeOperation: null, lastError: null }
  })

  return JSON.stringify({
    exportedAt: base.exportedAt,
    ...alerts,
    quoteRefreshSettings: base.hasDesktopRefreshSettings
      ? {
          enabled: state.settings.autoRefreshQuotes,
          scope: state.settings.autoRefreshQuoteScope,
          prioritySeconds: state.settings.priorityRefreshSeconds,
          regularSeconds: state.settings.regularRefreshSeconds
        }
      : undefined,
    quoteMarketCalendar: JSON.stringify(state.settings.tradingCalendar.markets),
    supportsTrading: base.securitiesAccounts !== undefined,
    hasTradingFeeSettings: base.hasTradingFeeSettings,
    marketIndexIds: base.hasMarketIndexSettings ? base.settings.marketIndexIds : undefined,
    watchlistOrderChangedAt: base.settings.watchlistOrderChangedAt,
    acknowledgedTradeIDs: trades.filter(({ id }) => receipts.has(id)).map(({ id }) => id),
    tradeConflicts: conflicts,
    summary,
    stocks: state.watchlist.map((stock) => {
      const quote = quotesById.get(stock.quoteId)
      return {
        ...selectStock(stock),
        quote,
        quoteStatus: stockQuoteDataState(
          quote,
          now,
          quote?.market ? state.settings.tradingCalendar.markets[quote.market] : undefined
        ),
        metrics: metrics.get(stock.quoteId),
        tradeRecordCount: history.get(stock.quoteId)?.tradeRecordCount ?? 0,
        hasBatchHistory: history.get(stock.quoteId)?.hasBatchHistory ?? false,
        closedProfit: closedProfit.get(stock.quoteId),
        tradeAccounts: base.securitiesAccounts
          ? listAccountsForMarket(
              base.securitiesAccounts,
              stock.market ?? marketFromQuoteId(stock.quoteId)
            ).map(({ id, name }) => ({ id, name }))
          : [],
        tBatches: activeTBatches(stock, state, quote?.latest)
      }
    })
  })
}

Object.assign(globalThis, {
  jianzhang: {
    readLedger,
    readMobileBackup,
    updateMobileBackup,
    stockFundsFlowURL,
    readStockFundsFlow,
    eastmoneyQuoteFields: () => EASTMONEY_QUOTE_FIELDS,
    readEastmoneyQuotes,
    eastmoneyStockSearchURL,
    readStockSearch,
    readMarketDistribution,
    readMarketFunds,
    marketFundsQuoteIDs: () => EASTMONEY_MARKET_OVERVIEW_QUOTE_IDS.join(','),
    marketTurnoverQuery: () =>
      JSON.stringify({
        shanghai: A_SHARE_TURNOVER_QUOTE_IDS[0],
        shenzhen: A_SHARE_TURNOVER_QUOTE_IDS[1],
        limit: MARKET_TURNOVER_LIMIT + 1
      }),
    readEastmoneyDailyTurnover,
    readTencentMarketTurnover,
    marketTurnoverHistory: (
      shanghai: string,
      shenzhen: string,
      source: Parameters<typeof marketTurnoverHistory>[2],
      asOf: number
    ) =>
      JSON.stringify({
        ...marketTurnoverHistory(shanghai, shenzhen, source, asOf),
        ranges: MARKET_TURNOVER_RANGES
      }),
    readPortfolioLedger,
    readProfitCalendarPlan,
    readProfitCalendar,
    readTencentQuotes,
    marketOpenQuoteIds,
    marketIndexCatalog: () => JSON.stringify({
      defaults: DEFAULT_MARKET_INDEX_IDS,
      options: MARKET_INDEX_OPTIONS
    }),
    orderWatchlistIds: (current: string[], requested: string[]) =>
      JSON.stringify(orderWatchlistIds(current, requested)),
    readStockChart,
    chartRefreshSeconds: (period: Parameters<typeof chartRefreshSeconds>[0]) =>
      String(chartRefreshSeconds(period)),
    calculate,
    queueTrade,
    stockLedger,
    deriveBackupKey(password: number[], salt: number[]) {
      return Array.from(
        scrypt(Uint8Array.from(password), Uint8Array.from(salt), {
          N: 65_536,
          r: 8,
          p: 1,
          dkLen: 32,
          maxmem: 128 * 1024 * 1024
        })
      )
    }
  }
})
