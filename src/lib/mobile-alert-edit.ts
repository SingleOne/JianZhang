import {
  createStopLossRule,
  normalizeStopLoss,
  withStopLoss,
  type StopLossRule
} from '../shared/stop-loss'
import { marketCapabilitiesForQuoteId, marketFromQuoteId } from '../shared/stock-market'
import { getActiveStockTBatches } from '../shared/stock-t-batches'
import {
  DEFAULT_T_FLOATING_PROFIT_ALERT_THRESHOLD,
  type AppState,
  type StockAlertRule,
  type StockQuote,
  type TTradingBatch,
  type WatchStock
} from '../shared/types'
import {
  setTAlertEnabled,
  setTFloatingProfitAlertEnabled,
  setTFloatingProfitAlertThreshold,
  updateTPlanLevel
} from './t-alerts'
import { toStockTradingBook, updateStockTBatch } from './stock-t-trading'

export type AlertCondition = Pick<
  StockAlertRule,
  'id' | 'metric' | 'operator' | 'target' | 'enabled'
>
type StopLossSettings = Pick<StopLossRule, 'mode' | 'percent'>

export interface BatchAlertSettings {
  priceEnabled: boolean
  floatingEnabled: boolean
  floatingThreshold: number
  buyTargets: number[]
  sellTargets: number[]
}

export interface MobileAlertEdit {
  action: 'alert-edit'
  id: string
  quoteId: string
  recordedAt: string
  change:
    | { kind: 'condition'; beforeCondition?: AlertCondition; condition?: AlertCondition }
    | {
        kind: 'stopLoss'
        beforeStopLoss?: StopLossRule
        stopLoss?: StopLossSettings
        preparedStopLoss?: StopLossRule
      }
    | { kind: 'batch'; batchId: string; beforeBatch: BatchAlertSettings; batch: BatchAlertSettings }
}

export function isAlertCondition(value: AlertCondition): boolean {
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    (value.metric === 'price' ||
      value.metric === 'changePercent' ||
      value.metric === 'profitPercent') &&
    (value.operator === 'gte' || value.operator === 'lte') &&
    Number.isFinite(value.target) &&
    (value.metric !== 'price' || value.target > 0) &&
    typeof value.enabled === 'boolean'
  )
}

export function batchAlertSettings(batch: TTradingBatch): BatchAlertSettings {
  return {
    priceEnabled: batch.alertEnabled ?? false,
    floatingEnabled: batch.floatingProfitAlert?.enabled ?? false,
    floatingThreshold:
      batch.floatingProfitAlert?.threshold ?? DEFAULT_T_FLOATING_PROFIT_ALERT_THRESHOLD,
    buyTargets: (batch.buyLevels ?? []).map((level) => level.targetPercent),
    sellTargets: batch.sellLevels.map((level) => level.targetPercent)
  }
}

function conditionKey(value: AlertCondition | undefined) {
  return value
    ? JSON.stringify([value.id, value.metric, value.operator, value.target, value.enabled])
    : ''
}

function stopLossKey(value: StopLossRule | undefined) {
  return value ? JSON.stringify([value.mode, value.percent, value.resetId]) : ''
}

function batchKey(value: BatchAlertSettings) {
  return JSON.stringify([
    value.priceEnabled,
    value.floatingEnabled,
    value.floatingThreshold,
    value.buyTargets,
    value.sellTargets
  ])
}

export function prepareAlertEdit(
  state: AppState,
  edit: MobileAlertEdit,
  quotes: readonly StockQuote[]
): MobileAlertEdit {
  const change = edit.change
  if (change.kind !== 'stopLoss' || !change.stopLoss) return edit
  const stock = state.watchlist.find(({ quoteId }) => quoteId === edit.quoteId)
  if (!stock) throw new Error('股票已移出自选')
  if (stock.stopLoss?.mode === change.stopLoss.mode) return edit
  const { mode, percent } = change.stopLoss
  const market = marketFromQuoteId(stock.quoteId)
  const quote = quotes.find(({ quoteId }) => quoteId === stock.quoteId)
  const preparedStopLoss = createStopLossRule(
    stock,
    quote,
    mode,
    percent,
    new Date(edit.recordedAt),
    state.settings.tradingCalendar.markets[market],
    edit.id
  )
  if (!preparedStopLoss) throw new Error('请先取得有效的行情或持仓成本，再设置止损')
  return { ...edit, change: { ...change, preparedStopLoss } }
}

export function applyAlertEdit(
  state: AppState,
  stock: WatchStock,
  edit: MobileAlertEdit
): AppState {
  const change = edit.change
  const replaceStock = (next: WatchStock): AppState => ({
    ...state,
    watchlist: state.watchlist.map((item) => (item === stock ? next : item))
  })
  switch (change.kind) {
    case 'condition': {
      const { beforeCondition, condition } = change
      const id = beforeCondition?.id ?? condition?.id
      if (!id || (condition && (!isAlertCondition(condition) || condition.id !== id))) {
        throw new Error('提醒条件无效')
      }
      if (
        condition?.metric === 'profitPercent' &&
        !marketCapabilitiesForQuoteId(stock.quoteId).profitAlert
      ) {
        throw new Error('该市场不支持持仓收益率提醒')
      }
      const rules = stock.alertRules ?? []
      const old = rules.find((rule) => rule.id === id)
      if (conditionKey(old) !== conditionKey(beforeCondition))
        throw new Error('提醒条件已变更，请重新编辑')
      if (conditionKey(old) === conditionKey(condition)) return state
      const next = condition && { ...condition, status: 'armed' as const }
      const alertRules = old
        ? rules.flatMap((rule) => (rule !== old ? [rule] : next ? [next] : []))
        : [...rules, next!]
      return replaceStock({ ...stock, alertRules })
    }
    case 'stopLoss': {
      const { beforeStopLoss, stopLoss, preparedStopLoss } = change
      if (stopLossKey(stock.stopLoss) !== stopLossKey(beforeStopLoss)) {
        throw new Error('止损规则已变更，请重新编辑')
      }
      if (!stopLoss) return replaceStock(withStopLoss(stock, undefined))
      if (!((stock.position?.quantity ?? 0) > 0)) throw new Error('需要持仓才能设置止损')
      const rule = normalizeStopLoss(
        stock.stopLoss?.mode === stopLoss.mode
          ? { ...stock.stopLoss, percent: stopLoss.percent }
          : preparedStopLoss
      )
      if (!rule || rule.mode !== stopLoss.mode || rule.percent !== stopLoss.percent) {
        throw new Error('止损比例须大于 0 且小于 100，并且需要有效的止损基准')
      }
      return replaceStock(withStopLoss(stock, rule))
    }
    case 'batch': {
      const book = toStockTradingBook(state.stockTradingBooks[stock.quoteId], stock.quoteId)
      const original = getActiveStockTBatches(book).find(({ id }) => id === change.batchId)
      if (!original) throw new Error('T 批次已结算或已删除')
      const current = batchAlertSettings(original)
      const next = change.batch
      if (!change.beforeBatch || batchKey(change.beforeBatch) !== batchKey(current)) {
        throw new Error('T 仓提醒已变更，请重新编辑')
      }
      if (
        !next ||
        typeof next.priceEnabled !== 'boolean' ||
        typeof next.floatingEnabled !== 'boolean' ||
        !Number.isFinite(next.floatingThreshold) ||
        next.floatingThreshold < 1 ||
        !Array.isArray(next.buyTargets) ||
        !Array.isArray(next.sellTargets) ||
        next.buyTargets.length !== current.buyTargets.length ||
        next.sellTargets.length !== current.sellTargets.length ||
        [...next.buyTargets, ...next.sellTargets].some(
          (target) => !Number.isFinite(target) || target < 0
        )
      ) {
        throw new Error('T 仓提醒阈值或档位无效')
      }
      let updated = original
      if (next.priceEnabled !== current.priceEnabled)
        updated = setTAlertEnabled(updated, next.priceEnabled)
      if (
        next.floatingEnabled !== current.floatingEnabled ||
        next.floatingThreshold !== current.floatingThreshold
      ) {
        if (!updated.floatingProfitAlert) {
          updated = {
            ...updated,
            floatingProfitAlert: {
              enabled: false,
              threshold: DEFAULT_T_FLOATING_PROFIT_ALERT_THRESHOLD,
              status: 'armed'
            }
          }
        }
        updated = setTFloatingProfitAlertEnabled(updated, next.floatingEnabled)
        updated = setTFloatingProfitAlertThreshold(updated, next.floatingThreshold)
      }
      for (const [side, targets, previous] of [
        ['buy', next.buyTargets, current.buyTargets],
        ['sell', next.sellTargets, current.sellTargets]
      ] as const) {
        targets.forEach((target, index) => {
          if (target !== previous[index])
            updated = updateTPlanLevel(updated, side, index, 'targetPercent', target)
        })
      }
      if (updated === original) return state
      return {
        ...state,
        stockTradingBooks: {
          ...state.stockTradingBooks,
          [stock.quoteId]: updateStockTBatch(book, updated)
        }
      }
    }
    default:
      throw new Error('无法识别提醒变更')
  }
}
