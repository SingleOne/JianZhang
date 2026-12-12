import { describe, expect, it } from 'vitest'
import { getStockTBatches } from '../shared/stock-t-batches'
import {
  DEFAULT_APP_SETTINGS,
  type AppState,
  type TTradingBatch,
  type WatchStock
} from '../shared/types'
import { batchAlertSettings, type AlertCondition, type MobileAlertEdit } from './mobile-alert-edit'
import { applyMobileTrade, applyMobileTrades, prepareMobileTrade } from './mobile-trade-entry'

const quoteId = '1.600000'
const position = { quantity: 100, cost: 10, openedToday: false }
const priceCondition = {
  id: 'price-a',
  metric: 'price',
  operator: 'gte',
  target: 12,
  enabled: true
} satisfies AlertCondition

function state(stock: Partial<WatchStock> = {}, batches: TTradingBatch[] = []): AppState {
  return {
    watchlist: [
      {
        quoteId,
        code: '600000',
        name: '测试股票',
        marketLabel: '沪 A',
        showInTaskbar: false,
        isPriority: false,
        showRadarSignals: true,
        ...stock
      }
    ],
    watchlistGroups: [],
    stockTrackingProfiles: {},
    settings: DEFAULT_APP_SETTINGS,
    columnOrder: [],
    stockTradingBooks: { [quoteId]: { quoteId, accounts: {}, tBatches: batches } },
    corporateActionApplications: {}
  }
}

function edit(change: MobileAlertEdit['change'], sequence = 1): MobileAlertEdit {
  return {
    action: 'alert-edit',
    id: '00000000-1111-2222-3333-00000000000' + sequence,
    quoteId,
    recordedAt: '2026-08-19T02:00:00.000Z',
    change
  }
}

describe('mobile alert configuration changes', () => {
  it('creates, edits, disables and removes a single rule without replacing other rules', () => {
    const other = { ...priceCondition, id: 'other', status: 'triggered' as const }
    const add = edit({ kind: 'condition', condition: priceCondition }, 1)
    const revised = { ...priceCondition, target: 13, enabled: false }
    const update = edit(
      { kind: 'condition', beforeCondition: priceCondition, condition: revised },
      2
    )
    const remove = edit({ kind: 'condition', beforeCondition: revised }, 3)
    const base = state({ alertRules: [other] })
    const added = applyMobileTrade(base, add)
    expect(applyMobileTrade(added, add)).toBe(added)
    const edited = applyMobileTrade(added, update)
    expect(edited.watchlist[0].alertRules).toEqual([other, { ...revised, status: 'armed' }])
    expect(applyMobileTrade(edited, remove).watchlist[0].alertRules).toEqual([other])
  })

  it('keeps a concurrent desktop edit and reports a conflict', () => {
    const editedOnDesktop = { ...priceCondition, target: 14 }
    const mobile = edit({
      kind: 'condition',
      beforeCondition: priceCondition,
      condition: { ...priceCondition, target: 15 }
    })
    const current = state({ alertRules: [editedOnDesktop] })
    const result = applyMobileTrades(current, [mobile])
    expect(result.state).toBe(current)
    expect(result.conflicts[0].reason).toContain('已变更')
  })

  it('prepares fixed cost stops and preserves the latest same-mode tracked high', () => {
    const base = state({ position })
    const change = edit({ kind: 'stopLoss', stopLoss: { mode: 'fixedCost', percent: 5 } })
    const prepared = prepareMobileTrade(base, change)
    expect(applyMobileTrade(base, prepared).watchlist[0].stopLoss).toMatchObject({
      mode: 'fixedCost',
      percent: 5,
      referencePrice: 10,
      resetId: change.id
    })
    const stop = {
      mode: 'trailingClose' as const,
      percent: 5,
      referencePrice: 13,
      resetId: 'reset'
    }
    const advanced = { ...stop, referencePrice: 15 }
    const update = edit({
      kind: 'stopLoss',
      beforeStopLoss: stop,
      stopLoss: { mode: stop.mode, percent: 7 }
    })
    expect(
      applyMobileTrade(state({ position, stopLoss: advanced }), update).watchlist[0].stopLoss
    ).toEqual({ ...advanced, percent: 7 })
  })

  it('updates T alerts and target percentages while preserving share quantities', () => {
    const batch: TTradingBatch = {
      id: 'test-batch',
      sequence: 1,
      openedAt: '2026-08-19T10:00:00',
      buyLevels: [{ quantity: 100, targetPercent: 3 }],
      sellLevels: [{ quantity: 200, targetPercent: 4 }]
    }
    const before = batchAlertSettings(batch)
    const change = edit({
      kind: 'batch',
      batchId: batch.id,
      beforeBatch: before,
      batch: {
        ...before,
        priceEnabled: true,
        floatingEnabled: true,
        floatingThreshold: 300,
        sellTargets: [5]
      }
    })
    const original = state({ position }, [batch])
    const result = applyMobileTrade(original, change)
    const saved = getStockTBatches(result.stockTradingBooks[quoteId])[0]
    expect(saved.buyLevels?.[0].quantity).toBe(100)
    expect(saved.sellLevels[0]).toMatchObject({ quantity: 200, targetPercent: 5 })
    expect(saved.alertEnabled).toBe(true)
    expect(saved.floatingProfitAlert).toMatchObject({ enabled: true, threshold: 300 })
    expect(result.watchlist).toBe(original.watchlist)
  })
})
