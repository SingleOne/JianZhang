import { getAccountTradeFeeContext } from '../../src/lib/account-trade-fees'
import { formatMoneyProfit } from '../../src/lib/format'
import { stockQuoteDataState } from '../../src/lib/quote-state'
import {
  applyStockAlertTriggers,
  formatStockAlertNotification,
  formatStockAlertValue,
  STOCK_ALERT_METRIC_LABELS
} from '../../src/lib/stock-alerts'
import {
  applyTAlertTriggers,
  applyTFloatingProfitAlert,
  formatTFloatingProfitAlertNotification,
  tPlanTargetPrice,
  type TAlertSide
} from '../../src/lib/t-alerts'
import { calculateTBatchMetrics } from '../../src/lib/t-trading'
import { getBatchTrades } from '../../src/lib/trade-records'
import { resolveAccountSelection } from '../../src/shared/stock-accounts'
import { currencyForMarket, marketFromQuoteId } from '../../src/shared/stock-market'
import { getActiveStockTBatches } from '../../src/shared/stock-t-batches'
import {
  evaluateStopLoss,
  normalizeStopLoss,
  updateStopLossReferences,
  type StopLossRule
} from '../../src/shared/stop-loss'
import type {
  AppState,
  StockAlertRule,
  StockQuote,
  StockTradingBook,
  TAlertStatus,
  TFloatingProfitAlertStatus,
  TPlanLevel,
  TTradingAccount,
  TTradingBatch,
  WatchStock
} from '../../src/shared/types'

type AlertStatus = TAlertStatus | TFloatingProfitAlertStatus | 'disabled'
type AlertDirection = 'up' | 'down'

interface RuleState {
  signature: string
  status: AlertStatus
  triggeredAt?: string
  stopLoss?: StopLossRule
}

type AlertState = Record<string, RuleState>

interface AlertRule {
  id: string
  quoteId: string
  title: string
  detail: string
  status: AlertStatus
  direction?: AlertDirection
  triggeredAt?: string
}

interface AlertEvent {
  id: string
  quoteId: string
  title: string
  body: string
  triggeredAt: string
}

interface AlertQuote {
  quote: StockQuote
  dataTime: number
  canTrigger: boolean
}

interface Evaluation {
  previous: AlertState
  runtime: AlertState
  rules: AlertRule[]
  events: AlertEvent[]
  now: Date
}

function previousRule(run: Evaluation, id: string, signature: string) {
  const previous = run.previous[id]
  return previous?.signature === signature ? previous : undefined
}

function showRule(
  run: Evaluation,
  id: string,
  quoteId: string,
  title: string,
  detail: string,
  state: RuleState,
  direction?: AlertDirection
) {
  if (state.status !== 'disabled' && state.status !== 'handled') run.runtime[id] = state
  run.rules.push({
    id,
    quoteId,
    title,
    detail,
    status: state.status,
    direction,
    triggeredAt: state.triggeredAt
  })
}

function notify(run: Evaluation, id: string, quoteId: string, title: string, body: string) {
  const triggeredAt = run.now.toISOString()
  run.events.push({ id: JSON.stringify([id, triggeredAt]), quoteId, title, body, triggeredAt })
}

type TriggerState = Pick<RuleState, 'status' | 'triggeredAt'>

function evaluateTransition(
  sample: AlertQuote | undefined,
  previous: TriggerState,
  next: TriggerState
): TriggerState {
  if (!sample) return previous
  if (sample.canTrigger || previous.status === next.status) return next
  // A cached or closing quote may clear an alert, but cannot start a new episode.
  if (previous.triggeredAt && sample.dataTime < Date.parse(previous.triggeredAt)) return previous
  return { status: 'armed' }
}

function stockAlerts(run: Evaluation, state: AppState, stock: WatchStock, sample?: AlertQuote) {
  const rules = stock.alertRules?.filter(
    (rule) =>
      Object.hasOwn(STOCK_ALERT_METRIC_LABELS, rule.metric) &&
      (rule.operator === 'gte' || rule.operator === 'lte')
  )
  if (!rules?.length) return
  const currency = stock.currency ?? currencyForMarket(marketFromQuoteId(stock.quoteId))
  const configured = rules.map((rule) => {
    const id = JSON.stringify(['stock', stock.quoteId, rule.id])
    const signature = JSON.stringify([rule.metric, rule.operator, rule.target, rule.enabled])
    const previous = previousRule(run, id, signature)
    const initial: StockAlertRule = previous
      ? {
          ...rule,
          status: previous.status === 'triggered' ? 'triggered' : 'armed',
          triggeredAt: previous.triggeredAt
        }
      : rule
    return { id, signature, initial }
  })
  const update =
    sample &&
    applyStockAlertTriggers(
      [{ ...stock, alertRules: configured.map(({ initial }) => initial) }],
      [sample.quote],
      state.stockTradingBooks,
      state.settings.exchangeRates,
      state.portfolioPerformanceAdjustments ?? {}
    )

  configured.forEach(({ id, signature, initial }, index) => {
    const rule = update ? update.watchlist[0].alertRules![index] : initial
    const applicable = rule.metric !== 'profitPercent' || (stock.position?.quantity ?? 0) > 0
    const alert: TriggerState = !rule.enabled
      ? { status: 'disabled' }
      : applicable
        ? evaluateTransition(
            sample,
            { status: initial.status ?? 'armed', triggeredAt: initial.triggeredAt },
            { status: rule.status ?? 'armed', triggeredAt: rule.triggeredAt }
          )
        : { status: 'armed' }
    const label = STOCK_ALERT_METRIC_LABELS[rule.metric]
    const operator = rule.operator === 'gte' ? '≥' : '≤'
    showRule(
      run,
      id,
      stock.quoteId,
      label,
      operator + ' ' + formatStockAlertValue(rule.metric, rule.target, currency),
      { signature, ...alert },
      rule.operator === 'gte' ? 'up' : 'down'
    )
    const event =
      sample?.canTrigger &&
      alert.status === 'triggered' &&
      update &&
      update.triggered.find((item) => item.rule === rule)
    if (event) {
      const message = formatStockAlertNotification(event)
      notify(run, id, stock.quoteId, message.title, message.body)
    }
  })
}

const STOP_LOSS_LABELS = {
  fixedCost: '成本止损',
  trailingClose: '收盘价跟踪止损',
  trailingHigh: '最高价跟踪止损'
} as const

function stopLossAlert(
  run: Evaluation,
  state: AppState,
  stock: WatchStock,
  fresh?: StockQuote,
  sample?: AlertQuote
) {
  const rule = normalizeStopLoss(stock.stopLoss)
  if (!rule || (stock.position?.quantity ?? 0) <= 0) return
  const market = marketFromQuoteId(stock.quoteId)
  const currency = stock.currency ?? currencyForMarket(market)
  const id = JSON.stringify(['stop', stock.quoteId])
  const signature = JSON.stringify([
    rule.mode,
    rule.percent,
    rule.resetId,
    rule.startedAt,
    rule.mode === 'fixedCost' ? rule.referencePrice : undefined
  ])
  const previous = previousRule(run, id, signature)
  const cachedRule = run.previous[id]?.stopLoss
  const cached =
    cachedRule?.mode === rule.mode &&
    cachedRule.resetId === rule.resetId &&
    cachedRule.startedAt === rule.startedAt
      ? cachedRule
      : undefined
  const merged: StopLossRule =
    cached && rule.mode !== 'fixedCost'
      ? {
          ...rule,
          referencePrice: Math.max(rule.referencePrice, cached.referencePrice),
          quoteDate: [rule.quoteDate, cached.quoteDate].sort().filter(Boolean).at(-1)
        }
      : rule
  const input = { ...stock, stopLoss: merged }
  const watched = fresh
    ? updateStopLossReferences({ ...state, watchlist: [input] }, [fresh], run.now)[0]
    : input
  const snapshot = evaluateStopLoss(
    watched,
    sample?.quote,
    run.now,
    state.settings.tradingCalendar.markets[market]
  )
  if (!snapshot) return

  const initial: TriggerState = {
    status: previous?.status ?? 'armed',
    triggeredAt: previous?.triggeredAt
  }
  const next: TriggerState =
    snapshot.reached === null
      ? initial
      : snapshot.reached
        ? { status: 'triggered', triggeredAt: initial.triggeredAt ?? run.now.toISOString() }
        : { status: 'armed' }
  const alert = evaluateTransition(sample, initial, next)
  const label = STOP_LOSS_LABELS[rule.mode]
  const price = formatStockAlertValue('price', snapshot.stopPrice, currency)
  showRule(
    run,
    id,
    stock.quoteId,
    label,
    '≤ ' + price,
    {
      signature,
      ...alert,
      stopLoss: watched.stopLoss
    },
    'down'
  )
  if (
    sample?.canTrigger &&
    alert.status === 'triggered' &&
    initial.status !== 'triggered' &&
    snapshot.latest !== null
  ) {
    notify(
      run,
      id,
      stock.quoteId,
      stock.name + ' ' + label,
      '现价 ' + formatStockAlertValue('price', snapshot.latest, currency) + ' 已达到止损价 ' + price
    )
  }
}

function tBatchAlerts(
  run: Evaluation,
  state: AppState,
  stock: WatchStock,
  book: StockTradingBook | TTradingAccount,
  batch: TTradingBatch,
  sample?: AlertQuote
) {
  if (!batch.alertEnabled && !batch.floatingProfitAlert?.enabled) return
  const market = marketFromQuoteId(stock.quoteId)
  const currency = stock.currency ?? currencyForMarket(market)
  const priceRule = { market, instrumentType: stock.instrumentType }
  const batchTitle = (batch.direction === 'reverse' ? '反 T' : '正 T') + ' #' + batch.sequence
  const trades = getBatchTrades(book, batch)
  const latest = sample?.quote.latest
  const cost = calculateTBatchMetrics(batch, trades).averageCost

  function planKey(side: TAlertSide, index: number, level: TPlanLevel) {
    return {
      id: JSON.stringify(['plan', stock.quoteId, batch.id, side, index]),
      signature: JSON.stringify([
        batch.openedAt,
        batch.direction,
        level.targetPercent,
        level.quantity
      ])
    }
  }

  function restoreLevels(side: TAlertSide, levels: TPlanLevel[]) {
    return levels.map((level, index) => {
      if (level.alertStatus === 'handled') return level
      const { id, signature } = planKey(side, index, level)
      const previous = previousRule(run, id, signature)
      return previous
        ? {
            ...level,
            alertStatus:
              previous.status === 'triggered' ? ('triggered' as const) : ('armed' as const),
            triggeredAt: previous.triggeredAt
          }
        : level
    })
  }

  if (batch.alertEnabled) {
    const input = {
      ...batch,
      buyLevels: restoreLevels('buy', batch.buyLevels ?? []),
      sellLevels: restoreLevels('sell', batch.sellLevels)
    }
    const output = sample ? applyTAlertTriggers(input, trades, latest, priceRule).batch : input
    for (const side of ['buy', 'sell'] as const) {
      const before = side === 'buy' ? input.buyLevels : input.sellLevels
      const after = side === 'buy' ? (output.buyLevels ?? []) : output.sellLevels
      after.forEach((level, index) => {
        if (level.quantity <= 0) return
        const { id, signature } = planKey(side, index, level)
        const target = tPlanTargetPrice(cost, side, level.targetPercent, priceRule)
        const initial: TriggerState = {
          status: before[index]?.alertStatus ?? 'armed',
          triggeredAt: before[index]?.triggeredAt
        }
        const alert: TriggerState =
          target === null && initial.status === 'triggered'
            ? { status: 'armed' }
            : evaluateTransition(sample, initial, {
                status: level.alertStatus ?? 'armed',
                triggeredAt: level.triggeredAt
              })
        const label =
          batchTitle + ' · ' + (side === 'buy' ? '买入' : '卖出') + '第 ' + (index + 1) + ' 档'
        const price = target === null ? '待计算' : formatStockAlertValue('price', target, currency)
        showRule(
          run,
          id,
          stock.quoteId,
          label,
          price + ' · ' + level.quantity + ' 股',
          { signature, ...alert },
          side === 'buy' ? 'down' : 'up'
        )
        if (
          sample?.canTrigger &&
          latest != null &&
          target !== null &&
          alert.status === 'triggered' &&
          initial.status !== 'triggered'
        ) {
          notify(
            run,
            id,
            stock.quoteId,
            stock.name + ' ' + label,
            '现价 ' + formatStockAlertValue('price', latest, currency) + ' 已达到目标价 ' + price
          )
        }
      })
    }
  }

  const floating = batch.floatingProfitAlert
  if (!floating?.enabled) return
  const id = JSON.stringify(['floating', stock.quoteId, batch.id])
  const signature = JSON.stringify([batch.openedAt, batch.direction, floating.threshold])
  const previous = previousRule(run, id, signature)
  const previousStatus = previous?.status
  const input =
    previousStatus === 'armed' ||
    previousStatus === 'profit-triggered' ||
    previousStatus === 'loss-triggered'
      ? { ...floating, status: previousStatus, triggeredAt: previous?.triggeredAt }
      : floating
  const accountId = sample && (resolveAccountSelection(state, market) || trades[0]?.accountId)
  const account = accountId ? state.securitiesAccounts?.[accountId] : undefined
  const scheme = account && state.feeSchemes?.[account.feeSchemeId]
  const fees =
    account && scheme?.market === market && account.market === market
      ? getAccountTradeFeeContext(state, account.id, stock.quoteId)
      : undefined
  const update =
    sample &&
    applyTFloatingProfitAlert(
      { ...batch, floatingProfitAlert: input },
      trades,
      latest,
      fees,
      stock.instrumentType === 'etf'
    )
  const result = update ? update.batch.floatingProfitAlert! : input
  const alert: TriggerState =
    cost === null
      ? { status: 'armed' }
      : evaluateTransition(
          sample,
          { status: input.status, triggeredAt: input.triggeredAt },
          { status: result.status, triggeredAt: result.triggeredAt }
        )
  showRule(
    run,
    id,
    stock.quoteId,
    batchTitle + ' · T仓浮动盈亏',
    formatMoneyProfit(floating.threshold, currency) +
      ' / ' +
      formatMoneyProfit(-floating.threshold, currency),
    { signature, ...alert }
  )
  if (sample?.canTrigger && update && update.triggered) {
    const message = formatTFloatingProfitAlertNotification({
      quoteId: stock.quoteId,
      name: stock.name,
      currency,
      ...update.triggered
    })
    notify(run, id, stock.quoteId, message.title, message.body)
  }
}

export function evaluateMobileAlerts(
  state: AppState,
  quotes: ReadonlyMap<string, StockQuote>,
  freshIDs: ReadonlySet<string>,
  previousJson: string,
  now: Date
) {
  const run: Evaluation = {
    previous: JSON.parse(previousJson),
    runtime: {},
    rules: [],
    events: [],
    now
  }
  for (const stock of state.watchlist) {
    const quote = quotes.get(stock.quoteId)
    const isFresh = freshIDs.has(stock.quoteId)
    const market = marketFromQuoteId(stock.quoteId)
    const latest = quote?.latest ?? 0
    const dataTime = Date.parse(quote?.dataAt ?? '')
    const dataState = stockQuoteDataState(
      quote,
      now,
      state.settings.tradingCalendar.markets[market]
    )
    const sample =
      quote &&
      Number.isFinite(latest) &&
      latest > 0 &&
      (dataState === 'live' || (isFresh && dataState === 'closed' && dataTime <= now.getTime()))
        ? { quote, dataTime, canTrigger: isFresh && dataState === 'live' }
        : undefined
    stockAlerts(run, state, stock, sample)
    stopLossAlert(run, state, stock, isFresh ? quote : undefined, sample)

    const book = state.stockTradingBooks[stock.quoteId]
    if (!book) continue
    for (const batch of getActiveStockTBatches(book)) {
      tBatchAlerts(run, state, stock, book, batch, sample)
    }
  }
  return { alertState: JSON.stringify(run.runtime), alertRules: run.rules, alertEvents: run.events }
}
