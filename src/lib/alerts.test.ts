import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluateMobileAlerts } from '../../mobile/Kernel/alerts'
import {
  DEFAULT_APP_SETTINGS,
  type AppState,
  type StockQuote,
  type TPlanLevel,
  type TTrade,
  type TTradingBatch,
  type WatchStock
} from '../shared/types'
import { toTradeRecord } from './trade-records'
import {
  applyTFloatingProfitAlert,
  applyTAlertTriggers,
  getTriggeredTAlertBadges,
  getTriggeredTFloatingProfitAlert
} from './t-alerts'
import { applyStockAlertTriggers } from './stock-alerts'

const EMPTY_FEES = {
  commission: 0,
  handling: 0,
  regulatory: 0,
  transfer: 0,
  stampDuty: 0
}

function levels(): TPlanLevel[] {
  return [1, 2, 3, 4, 5].map((targetPercent) => ({
    targetPercent,
    quantity: 100,
    alertStatus: 'armed'
  }))
}

function tTrade(): TTrade {
  return {
    id: 'buy',
    side: 'buy',
    purpose: 't',
    tradedAt: '2026-07-31T01:30:00.000Z',
    price: 10,
    quantity: 1_000,
    fees: EMPTY_FEES,
    note: ''
  }
}

function tBatch(): TTradingBatch {
  return {
    id: 'batch-1',
    sequence: 1,
    openedAt: '2026-07-31T01:30:00.000Z',
    direction: 'forward',
    buyLevels: levels(),
    sellLevels: levels(),
    alertEnabled: true
  }
}

function quote(latest: number): StockQuote {
  return {
    code: '600000',
    name: '浦发银行',
    quoteId: '1.600000',
    latest,
    change: null,
    changePercent: null,
    open: null,
    high: null,
    low: null,
    previousClose: 10,
    volume: null,
    amount: null,
    turnoverRate: null,
    updatedAt: '2026-07-31T07:00:00.000Z'
  }
}

describe('T plan alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-31T08:00:00+08:00'))
  })

  afterEach(() => vi.useRealTimers())

  it('triggers buy and sell alerts at their rounded two-decimal target prices', () => {
    const batch = {
      ...tBatch(),
      buyLevels: [{ quantity: 100, targetPercent: 3, alertStatus: 'armed' as const }],
      sellLevels: [{ quantity: 100, targetPercent: 3, alertStatus: 'armed' as const }]
    }
    const trade = {
      ...tTrade(),
      price: 16.21,
      quantity: 200,
      fees: { ...EMPTY_FEES, commission: 1 }
    }

    const sell = applyTAlertTriggers(batch, [trade], 16.7, { market: 'CN' }).batch
    const buy = applyTAlertTriggers(batch, [trade], 15.73, { market: 'CN' }).batch

    expect(sell.sellLevels[0].alertStatus).toBe('triggered')
    expect(buy.buyLevels?.[0].alertStatus).toBe('triggered')
    expect(getTriggeredTAlertBadges(sell, [trade])[0].targetPrice).toBe(16.7)
    expect(getTriggeredTAlertBadges(buy, [trade])[0].targetPrice).toBe(15.73)
  })

  it('shows only the highest triggered sell level and rearms levels after price falls', () => {
    const first = applyTAlertTriggers(tBatch(), [tTrade()], 10.31)
    expect(first.batch.sellLevels.slice(0, 3).map((level) => level.alertStatus)).toEqual([
      'triggered',
      'triggered',
      'triggered'
    ])
    expect(getTriggeredTAlertBadges(first.batch, [tTrade()])).toMatchObject([
      {
        side: 'sell',
        index: 2,
        label: 'T3'
      }
    ])

    const second = applyTAlertTriggers(first.batch, [tTrade()], 10.15)
    expect(second.batch.sellLevels.map((level) => level.alertStatus)).toEqual([
      'triggered',
      'armed',
      'armed',
      'armed',
      'armed'
    ])
    expect(getTriggeredTAlertBadges(second.batch, [tTrade()])[0].label).toBe('T1')
  })

  it('triggers buy levels below their target and clears sell levels', () => {
    const sellTriggered = applyTAlertTriggers(tBatch(), [tTrade()], 10.31).batch
    const buyTriggered = applyTAlertTriggers(sellTriggered, [tTrade()], 9.69).batch

    expect(buyTriggered.buyLevels?.slice(0, 3).map((level) => level.alertStatus)).toEqual([
      'triggered',
      'triggered',
      'triggered'
    ])
    expect(buyTriggered.sellLevels.every((level) => level.alertStatus === 'armed')).toBe(true)
    expect(getTriggeredTAlertBadges(buyTriggered, [tTrade()])).toMatchObject([
      {
        side: 'buy',
        index: 2,
        label: 'T3'
      }
    ])
  })

  it('triggers T5 at the exact target and clears every level after leaving the range', () => {
    const triggered = applyTAlertTriggers(tBatch(), [tTrade()], 10.5).batch
    expect(getTriggeredTAlertBadges(triggered, [tTrade()])[0].label).toBe('T5')

    const cleared = applyTAlertTriggers(triggered, [tTrade()], 10).batch
    expect(cleared.sellLevels.every((level) => level.alertStatus === 'armed')).toBe(true)
    expect(getTriggeredTAlertBadges(cleared, [tTrade()])).toEqual([])
  })

  it('does not change levels while the master switch is disabled', () => {
    const batch = { ...tBatch(), alertEnabled: false }
    const result = applyTAlertTriggers(batch, [tTrade()], 11)
    expect(result.changed).toBe(false)
    expect(result.batch).toBe(batch)
  })
})

describe('T floating profit alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-31T08:00:00+08:00'))
  })

  afterEach(() => vi.useRealTimers())

  it('triggers profit at the positive boundary and rearms after returning to the range', () => {
    const batch = {
      ...tBatch(),
      floatingProfitAlert: {
        enabled: true,
        threshold: 100,
        status: 'armed' as const
      }
    }
    const triggered = applyTFloatingProfitAlert(batch, [tTrade()], 10.1)
    expect(triggered.triggered?.direction).toBe('profit')
    expect(triggered.batch.floatingProfitAlert?.status).toBe('profit-triggered')
    expect(getTriggeredTFloatingProfitAlert(triggered.batch)).toBe('profit')

    const repeated = applyTFloatingProfitAlert(triggered.batch, [tTrade()], 10.2)
    expect(repeated.changed).toBe(false)
    expect(repeated.triggered).toBeUndefined()

    const rearmed = applyTFloatingProfitAlert(triggered.batch, [tTrade()], 10)
    expect(rearmed.batch.floatingProfitAlert?.status).toBe('armed')
    expect(getTriggeredTFloatingProfitAlert(rearmed.batch)).toBeNull()
  })

  it('triggers loss at the negative boundary and can switch direction after crossing over', () => {
    const batch = {
      ...tBatch(),
      floatingProfitAlert: {
        enabled: true,
        threshold: 100,
        status: 'armed' as const
      }
    }
    const loss = applyTFloatingProfitAlert(batch, [tTrade()], 9.9)
    expect(loss.triggered?.direction).toBe('loss')
    expect(loss.batch.floatingProfitAlert?.status).toBe('loss-triggered')

    const profit = applyTFloatingProfitAlert(loss.batch, [tTrade()], 10.1)
    expect(profit.triggered?.direction).toBe('profit')
    expect(profit.batch.floatingProfitAlert?.status).toBe('profit-triggered')
  })
})

describe('stock alerts', () => {
  const stock: WatchStock = {
    code: '600000',
    name: '浦发银行',
    quoteId: '1.600000',
    marketLabel: '沪A',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true,
    alertRules: [
      {
        id: 'price-target',
        metric: 'price',
        operator: 'gte',
        target: 10,
        enabled: true,
        status: 'armed'
      }
    ]
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-31T08:00:00+08:00'))
  })

  afterEach(() => vi.useRealTimers())

  it('triggers at the exact boundary and rearms below the boundary', () => {
    const triggered = applyStockAlertTriggers([stock], [quote(10)], {})
    expect(triggered.changed).toBe(true)
    expect(triggered.triggered).toHaveLength(1)
    expect(triggered.watchlist[0].alertRules?.[0].status).toBe('triggered')

    const rearmed = applyStockAlertTriggers(triggered.watchlist, [quote(9.99)], {})
    expect(rearmed.watchlist[0].alertRules?.[0]).toMatchObject({
      status: 'armed',
      triggeredAt: undefined
    })
  })

  it('ignores zero-price quotes without triggering a below-price alert', () => {
    const stockWithBelowPriceAlert: WatchStock = {
      ...stock,
      alertRules: [{ ...stock.alertRules![0], operator: 'lte', target: 10 }]
    }

    const result = applyStockAlertTriggers([stockWithBelowPriceAlert], [quote(0)], {})

    expect(result.changed).toBe(false)
    expect(result.triggered).toEqual([])
    expect(result.watchlist[0]).toBe(stockWithBelowPriceAlert)
  })
})

describe('mobile alert rearming', () => {
  const stock: WatchStock = {
    ...quote(10),
    marketLabel: '沪A',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true,
    position: { quantity: 1_000, cost: 10, openedToday: false },
    alertRules: [
      { id: 'below-target', metric: 'price', operator: 'lte', target: 9.5, enabled: true }
    ],
    stopLoss: { mode: 'fixedCost', referencePrice: 10, percent: 5 }
  }
  const batch: TTradingBatch = {
    ...tBatch(),
    buyLevels: levels().slice(0, 1),
    sellLevels: [],
    floatingProfitAlert: { enabled: true, threshold: 100, status: 'armed' }
  }
  const state: AppState = {
    watchlist: [stock],
    watchlistGroups: [],
    stockTrackingProfiles: {},
    columnOrder: [],
    corporateActionApplications: {},
    settings: DEFAULT_APP_SETTINGS,
    stockTradingBooks: {
      [stock.quoteId]: {
        quoteId: stock.quoteId,
        code: stock.code,
        name: stock.name,
        activeBatch: batch,
        history: [],
        ledger: { schemaVersion: 1, entries: [] },
        tradeRecords: [toTradeRecord(tTrade(), batch)]
      }
    }
  }

  function evaluate(latest: number, at: string, previous = '{}', fresh = true, dataAt = at) {
    const now = new Date(at)
    vi.setSystemTime(now)
    return evaluateMobileAlerts(
      state,
      new Map([[stock.quoteId, { ...quote(latest), dataAt }]]),
      new Set(fresh ? [stock.quoteId] : []),
      previous,
      now
    )
  }

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stops stock, stop-loss and T alerts after prices recover and notifies on the next crossing', () => {
    const triggered = evaluate(9.4, '2026-07-31T02:00:00Z')
    expect(triggered.alertEvents).toHaveLength(4)
    const held = evaluate(9.4, '2026-07-31T02:00:10Z', triggered.alertState)
    expect(held.alertEvents).toEqual([])

    const recovered = evaluate(10, '2026-07-31T02:01:00Z', held.alertState, false)
    expect(recovered.alertRules).toHaveLength(4)
    expect(recovered.alertRules.every((rule) => rule.status === 'armed')).toBe(true)
    expect(recovered.alertEvents).toEqual([])

    const crossing = evaluate(9.4, '2026-07-31T02:02:00Z', recovered.alertState)
    expect(crossing.alertEvents).toHaveLength(4)
  })

  it('uses a newer closing quote to clear alerts without enabling alerts from old or cached prices', () => {
    const triggered = evaluate(9.4, '2026-07-31T02:00:00Z')
    const older = evaluate(
      10,
      '2026-07-31T07:10:00Z',
      triggered.alertState,
      true,
      '2026-07-31T01:59:00Z'
    )
    expect(older.alertRules.map((rule) => rule.status)).toEqual(
      triggered.alertRules.map((rule) => rule.status)
    )

    const restored = evaluate(
      10,
      '2026-07-31T07:10:00Z',
      triggered.alertState,
      false,
      '2026-07-31T07:00:00Z'
    )
    expect(restored.alertState).toBe(triggered.alertState)

    const closed = evaluate(
      10,
      '2026-07-31T07:10:00Z',
      triggered.alertState,
      true,
      '2026-07-31T07:00:00Z'
    )
    expect(closed.alertRules.every((rule) => rule.status === 'armed')).toBe(true)
    expect(closed.alertEvents).toEqual([])

    const cached = evaluate(
      9.4,
      '2026-07-31T07:10:00Z',
      closed.alertState,
      false,
      '2026-07-31T07:00:00Z'
    )
    expect(cached.alertRules.every((rule) => rule.status === 'armed')).toBe(true)
    expect(cached.alertEvents).toEqual([])
  })
})
