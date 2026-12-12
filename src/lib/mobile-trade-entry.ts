import { isSupportedSearchQuoteId } from '../shared/eastmoney-stock-search'
import {
  currencyForMarket,
  marketFromQuoteId,
  marketLabelForQuoteId,
  stockMarketIdentity,
  type StockMarket
} from '../shared/stock-market'
import { watchlistAddedDate } from '../shared/watchlist-date'
import { getActiveStockTBatches, getStockTBatches } from '../shared/stock-t-batches'
import { upsertIndependentBaseTrade } from './base-trades'
import { upsertStockTradingBook } from '../shared/stock-accounts'
import {
  withLedgerTradeRecords,
  type AppState,
  type SearchResult,
  type StockQuote,
  type StockTradingBook,
  type TradeLedgerEntry,
  type TTrade,
  type TTradeRecord,
  type TTradingAccount,
  type TTradingBatch,
  type WatchStock
} from '../shared/types'
import { exchangeRateForCurrency } from '../shared/exchange-rates'
import {
  estimateSettlementDate,
  marketTradeQuantityError,
  settlementRuleForTradeDate
} from './market-trades'
import { activePortfolioLedgerEntries, calculatePortfolioLedgerPosition } from './portfolio-ledger'
import { createInitialPositionAccount } from './position-ledger'
import {
  deleteStockTTrade,
  reconcileStockTBatches,
  settleStockTBatch,
  toStockTradingBook
} from './stock-t-trading'
import { handleTriggeredTPlanAlertsForTrade } from './t-alerts'
import { applyAlertEdit, prepareAlertEdit, type MobileAlertEdit } from './mobile-alert-edit'
import {
  calculateTBatchMetrics,
  createTPlanLevelsFromDefaults,
  roundMoney,
  totalRecordedTradeFees
} from './t-trading'
import {
  getBatchTrades,
  getTradeAllocations,
  isIndependentBaseTrade,
  toTradeRecord,
  upsertTradeRecord
} from './trade-records'

export const MOBILE_TRADE_FILE_PREFIX = 'jianzhang-mobile-trades-'

export interface MobileTradeDraft {
  action?: never
  id: string
  quoteId: string
  accountId: string
  side: 'buy' | 'sell'
  purpose: 'base' | 't'
  batchId?: string
  price: number
  quantity: number
  fees: number
  tradedAt: string
  recordedAt: string
  note: string
}

export interface MobileTrade extends MobileTradeDraft {
  baseFingerprint: string
  exchangeRate?: number
  exchangeRateDate?: string
}

type TradeChanges = Pick<
  MobileTradeDraft,
  'side' | 'price' | 'quantity' | 'fees' | 'tradedAt' | 'note'
>

type LedgerActionDraft = Pick<MobileTradeDraft, 'id' | 'quoteId' | 'recordedAt'> &
  (
    | { action: 'edit'; accountId: string; tradeId: string; changes: TradeChanges }
    | { action: 'withdraw'; accountId: string; tradeId: string }
    | { action: 'settle'; batchId: string; note: string }
  )

export type MobileWatchlistAdd = Pick<MobileTradeDraft, 'id' | 'quoteId' | 'recordedAt'> & {
  action: 'watchlist-add'
  stock: Pick<SearchResult, 'quoteId' | 'code' | 'name' | 'instrumentType'>
}

export type MobileWatchlistPriority = Pick<MobileTradeDraft, 'id' | 'quoteId' | 'recordedAt'> & {
  action: 'watchlist-priority'
  isPriority: boolean
}

export type MobileLedgerDraft =
  | MobileTradeDraft
  | LedgerActionDraft
  | MobileWatchlistAdd
  | MobileWatchlistPriority
  | MobileAlertEdit
export type MobileLedgerChange =
  | MobileTrade
  | (LedgerActionDraft & { baseFingerprint: string })
  | MobileWatchlistAdd
  | MobileWatchlistPriority
  | MobileAlertEdit

export interface MobileTradeConflict {
  id: string
  quoteId: string
  reason: string
}

export interface MobileTradeImportResult {
  imported: number
  marketIndexSettingsUpdated?: boolean
  watchlistOrderUpdated?: boolean
  alreadyRecorded: number
  conflicts: MobileTradeConflict[]
}

function fingerprint(book: StockTradingBook): string {
  const state = JSON.stringify(
    {
      accounts: Object.values(book.accounts)
        .sort((a, b) => (a.accountId ?? '').localeCompare(b.accountId ?? ''))
        .map(({ accountId, position, ledger }) => ({ accountId, position, ledger })),
      batches: getStockTBatches(book).map(({ id, direction, settlement }) => ({
        id,
        direction,
        settledAt: settlement?.settledAt
      }))
    },
    (_key, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value
  )
  // This digest only detects ledger changes. The Gist envelope authenticates the command itself.
  let digest = 0xcbf29ce484222325n
  for (let index = 0; index < state.length; index += 1) {
    digest = BigInt.asUintN(64, (digest ^ BigInt(state.charCodeAt(index))) * 0x100000001b3n)
  }
  return digest.toString(16).padStart(16, '0')
}

function validateChange(change: Pick<MobileLedgerDraft, 'id' | 'recordedAt'>) {
  if (!/^[a-f0-9-]{36}$/.test(change.id) || !Number.isFinite(Date.parse(change.recordedAt)))
    throw new Error('手机账本变更的编号或记录时间有误')
}

function validateTradeFields(trade: TradeChanges, market: StockMarket, previous?: TTrade) {
  if (
    (trade.tradedAt !== previous?.tradedAt &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trade.tradedAt) ||
        !Number.isFinite(Date.parse(trade.tradedAt + 'Z')))) ||
    (trade.side !== 'buy' && trade.side !== 'sell') ||
    !Number.isFinite(trade.price) ||
    trade.price <= 0 ||
    !Number.isFinite(trade.fees) ||
    trade.fees < 0 ||
    typeof trade.note !== 'string'
  )
    throw new Error('请核对成交方向、时间、价格和实际费用')
  if (trade.quantity !== previous?.quantity) {
    const quantityError = marketTradeQuantityError(market, trade.quantity)
    if (quantityError) throw new Error(quantityError)
  }
}

function actualFees(
  market: StockMarket,
  fees: number
): Pick<TTrade, 'fees' | 'feeItems' | 'feeSource' | 'feeTemplate' | 'accountFeeSnapshot'> {
  const total = roundMoney(fees)
  return {
    fees: {
      commission: market === 'CN' ? total : 0,
      handling: 0,
      regulatory: 0,
      transfer: 0,
      stampDuty: 0
    },
    feeItems:
      market === 'CN' ? undefined : [{ code: 'manual', label: '券商实际费用', amount: total }],
    feeSource: 'actual',
    feeTemplate: undefined,
    accountFeeSnapshot: undefined
  }
}

export function mobileTradeCanChange(entry: TradeLedgerEntry) {
  return (
    entry.record.origin !== 'opening-balance' &&
    !entry.corporateActionId &&
    entry.source !== 'corporateAction'
  )
}

export function mobileTradeQuantityLocked(trade: TTrade) {
  return Boolean(trade.splitSource) || getTradeAllocations(trade).length > 1
}

export function prepareMobileTrade(
  state: AppState,
  draft: MobileLedgerDraft,
  quotes: readonly StockQuote[] = []
): MobileLedgerChange {
  validateChange(draft)
  if (draft.action === 'alert-edit') return prepareAlertEdit(state, draft, quotes)
  if (draft.action === 'watchlist-add' || draft.action === 'watchlist-priority') return draft
  const book = toStockTradingBook(state.stockTradingBooks[draft.quoteId], draft.quoteId)
  const baseFingerprint = fingerprint(book)
  if (draft.action) return { ...draft, baseFingerprint }
  const market = marketFromQuoteId(draft.quoteId)
  validateTradeFields(draft, market)
  const currency = currencyForMarket(market)
  const rates = state.settings.exchangeRates
  const exchangeRate = exchangeRateForCurrency(rates, currency) ?? undefined
  return {
    ...draft,
    baseFingerprint,
    exchangeRate,
    exchangeRateDate:
      currency === 'CNY' || exchangeRate === undefined
        ? undefined
        : rates.manualOverrides[currency] === undefined
          ? (rates.rateDate ?? draft.tradedAt.slice(0, 10))
          : draft.tradedAt.slice(0, 10)
  }
}

function reviseTrade(
  state: AppState,
  book: StockTradingBook,
  input: Extract<LedgerActionDraft, { action: 'edit' | 'withdraw' }>
): StockTradingBook {
  const account = book.accounts[input.accountId]
  const entry =
    account &&
    activePortfolioLedgerEntries(account).find(
      (item): item is TradeLedgerEntry => item.kind === 'trade' && item.record.id === input.tradeId
    )
  if (!entry) throw new Error('找不到原成交')
  if (!mobileTradeCanChange(entry)) throw new Error('该成交由建仓或公司行动生成')
  const record = entry.record
  const defaults = state.settings.tPlanDefaults
  if (input.action === 'withdraw')
    return deleteStockTTrade(book, { ...record, accountId: input.accountId }, defaults)

  const market = account.market ?? marketFromQuoteId(book.quoteId)
  const currency = account.currency ?? currencyForMarket(market)
  const changes = input.changes
  validateTradeFields(changes, market, record)
  if (
    (mobileTradeQuantityLocked(record) && changes.quantity !== record.quantity) ||
    (record.splitSource && changes.side !== record.side)
  )
    throw new Error('拆分或分配到多处的成交需保留原有分配')

  const marketDate = changes.tradedAt.slice(0, 10)
  if (record.actualSettlementDate && record.actualSettlementDate < marketDate)
    throw new Error('成交日期不能晚于已记录的实际交收日')
  const dateChanged = marketDate !== record.tradedAt.slice(0, 10)
  const feesChanged =
    roundMoney(changes.fees) !== totalRecordedTradeFees(record) || changes.side !== record.side
  const nextTrade: TTradeRecord = {
    ...record,
    side: changes.side,
    price: changes.price,
    quantity: changes.quantity,
    tradedAt: changes.tradedAt,
    note: changes.note.trim(),
    marketDate,
    allocations:
      record.allocations?.length === 1 && record.quantity !== changes.quantity
        ? record.allocations.map((item) => ({ ...item, quantity: changes.quantity }))
        : record.allocations,
    ...(dateChanged && {
      estimatedSettlementDate: estimateSettlementDate(
        market,
        marketDate,
        state.settings.tradingCalendar
      ),
      settlementRule: settlementRuleForTradeDate(market, marketDate)
    }),
    ...(feesChanged && actualFees(market, changes.fees))
  }
  const updated = isIndependentBaseTrade(nextTrade)
    ? upsertIndependentBaseTrade(account, nextTrade, market, currency, account.position)
    : (() => {
        const updatedAccount = withLedgerTradeRecords(
          account,
          upsertTradeRecord(account.tradeRecords, nextTrade)
        )
        return {
          account: updatedAccount,
          ...calculatePortfolioLedgerPosition(updatedAccount, market, currency)
        }
      })()
  if (updated.error) throw new Error(updated.error)
  return reconcileStockTBatches(
    {
      ...book,
      accounts: {
        ...book.accounts,
        [input.accountId]: { ...updated.account, position: updated.position }
      }
    },
    defaults,
    book
  )
}

function applyLedgerAction(state: AppState, book: StockTradingBook, input: LedgerActionDraft) {
  switch (input.action) {
    case 'edit':
    case 'withdraw':
      return reviseTrade(state, book, input)
    case 'settle': {
      const batch = getActiveStockTBatches(book).find((item) => item.id === input.batchId)
      if (!batch) throw new Error('T 批次已结算或已删除')
      return settleStockTBatch(book, batch, input.note.trim(), input.recordedAt)
    }
    default:
      throw new Error('无法识别手机账本变更')
  }
}

function applyMobileWatchlistAdd(state: AppState, input: MobileWatchlistAdd): AppState {
  const { quoteId, stock } = input
  if (
    !stock ||
    stock.quoteId !== quoteId ||
    !isSupportedSearchQuoteId(quoteId) ||
    typeof stock.code !== 'string' ||
    !stock.code.trim() ||
    typeof stock.name !== 'string' ||
    !stock.name.trim() ||
    (stock.instrumentType !== 'stock' && stock.instrumentType !== 'etf')
  ) {
    throw new Error('手机新增股票的证券信息无效')
  }

  const exists = state.watchlist.some((item) => item.quoteId === quoteId)
  const added: WatchStock = {
    quoteId,
    code: stock.code.trim(),
    name: stock.name.trim(),
    marketLabel: marketLabelForQuoteId(quoteId),
    ...stockMarketIdentity(quoteId, stock.instrumentType),
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true,
    groupIds: [],
    addedAt: watchlistAddedDate(new Date(input.recordedAt))
  }
  return {
    ...state,
    watchlist: exists ? state.watchlist : [...state.watchlist, added],
    mobileTradeReceipts: [...(state.mobileTradeReceipts ?? []), input.id]
  }
}

export function applyMobileTrade(state: AppState, input: MobileLedgerChange): AppState {
  if (state.mobileTradeReceipts?.includes(input.id)) return state
  validateChange(input)
  if (input.action === 'watchlist-add') return applyMobileWatchlistAdd(state, input)
  const stock = state.watchlist.find((item) => item.quoteId === input.quoteId)
  if (!stock) throw new Error('股票已移出自选')
  if (input.action === 'alert-edit') {
    const next = applyAlertEdit(state, stock, input)
    return { ...next, mobileTradeReceipts: [...(next.mobileTradeReceipts ?? []), input.id] }
  }
  if (input.action === 'watchlist-priority') {
    if (typeof input.isPriority !== 'boolean') throw new Error('手机重点关注设置无效')
    const isPriority = Boolean(stock.position || input.isPriority)
    return {
      ...state,
      watchlist: state.watchlist.map((item) => (item === stock ? { ...item, isPriority } : item)),
      mobileTradeReceipts: [...(state.mobileTradeReceipts ?? []), input.id]
    }
  }
  const book = toStockTradingBook(state.stockTradingBooks[input.quoteId], input.quoteId)
  if (fingerprint(book) !== input.baseFingerprint) throw new Error('桌面账本已变化，请核对成交')
  const nextBook = input.action
    ? applyLedgerAction(state, book, input)
    : recordTrade(state, stock, book, input)
  return upsertStockTradingBook(
    {
      ...state,
      mobileTradeReceipts: [...(state.mobileTradeReceipts ?? []), input.id]
    },
    nextBook
  )
}

function recordTrade(
  state: AppState,
  stock: AppState['watchlist'][number],
  book: StockTradingBook,
  input: MobileTrade
) {
  const market = marketFromQuoteId(stock.quoteId)
  validateTradeFields(input, market)
  if (input.purpose !== 'base' && input.purpose !== 't') throw new Error('请选择成交用途')
  const owner = state.securitiesAccounts?.[input.accountId]
  if (!owner?.enabled || owner.market !== market) throw new Error('请选择已启用的同市场账户')
  const currency = stock.currency ?? currencyForMarket(market)
  const identity = {
    accountId: owner.id,
    accountName: owner.name,
    quoteId: stock.quoteId,
    code: stock.code,
    name: stock.name,
    market,
    currency
  }
  let account: TTradingAccount = book.accounts[owner.id] ?? {
    ...identity,
    history: [],
    ledger: { schemaVersion: 1, entries: [] },
    tradeRecords: []
  }
  if (
    account.position &&
    !activePortfolioLedgerEntries(account).some(
      (entry) =>
        entry.kind === 'trade' ||
        entry.kind === 'positionAdjustment' ||
        entry.kind === 'shareAdjustment' ||
        entry.kind === 'rightsSubscription' ||
        entry.kind === 'securityConversion'
    )
  ) {
    account = createInitialPositionAccount(account, identity, account.position, input.tradedAt)
  }

  const tradeDate = input.tradedAt.slice(0, 10)
  const trade: TTrade = {
    id: input.id,
    accountId: owner.id,
    side: input.side,
    purpose: input.purpose,
    tradedAt: input.tradedAt,
    recordedAt: input.recordedAt,
    price: input.price,
    quantity: input.quantity,
    ...actualFees(market, input.fees),
    market,
    currency,
    marketDate: tradeDate,
    exchangeRate: input.exchangeRate,
    exchangeRateDate: input.exchangeRateDate,
    estimatedSettlementDate: estimateSettlementDate(
      market,
      tradeDate,
      state.settings.tradingCalendar
    ),
    settlementRule: settlementRuleForTradeDate(market, tradeDate),
    origin: 'execution',
    note: input.note.trim()
  }

  const defaults = state.settings.tPlanDefaults
  const batches = getStockTBatches(book)
  let batch: TTradingBatch | undefined
  if (input.purpose === 't') {
    const active = getActiveStockTBatches(book)
    if (input.batchId) {
      batch = active.find((item) => item.id === input.batchId)
      if (!batch) throw new Error('所选 T 批次已结算或已删除')
      const existing = getBatchTrades(book, batch)
      if (existing.length && calculateTBatchMetrics(batch, existing).remainingQuantity === 0)
        throw new Error('该 T 批次已清空，请先结算')
    } else {
      if (active.length) throw new Error('请选择要记入的 T 批次')
      batch = {
        id: 'mobile-' + input.id,
        sequence: Math.max(0, ...batches.map((item) => item.sequence)) + 1,
        openedAt: input.tradedAt,
        openingPosition: account.position
          ? {
              quantity: account.position.quantity,
              cost: account.position.cost,
              openedOn: account.position.openedOn
            }
          : undefined,
        legacyCalibrationProfit: 0,
        direction: input.side === 'buy' ? 'forward' : 'reverse',
        buyLevels: createTPlanLevelsFromDefaults(defaults.buyLevels),
        sellLevels: createTPlanLevelsFromDefaults(defaults.sellLevels),
        alertEnabled: false
      }
    }
    batch = handleTriggeredTPlanAlertsForTrade(batch, input.side)
  }

  const updatedAccount = withLedgerTradeRecords(
    account,
    upsertTradeRecord(account.tradeRecords, toTradeRecord(trade, batch))
  )
  const replay = calculatePortfolioLedgerPosition(updatedAccount, market, currency)
  if (replay.error) throw new Error(replay.error)
  return reconcileStockTBatches(
    {
      ...book,
      accounts: { ...book.accounts, [owner.id]: { ...updatedAccount, position: replay.position } },
      tBatches: batch ? [...batches.filter((item) => item.id !== batch!.id), batch] : batches
    },
    defaults,
    book
  )
}

export function applyMobileTrades(state: AppState, trades: readonly MobileLedgerChange[]) {
  const result: MobileTradeImportResult = { imported: 0, alreadyRecorded: 0, conflicts: [] }
  for (const trade of trades) {
    try {
      const next = applyMobileTrade(state, trade)
      if (next === state) result.alreadyRecorded += 1
      else {
        state = next
        result.imported += 1
      }
    } catch (error) {
      result.conflicts.push({
        id: trade.id,
        quoteId: trade.quoteId,
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return { state, ...result }
}
