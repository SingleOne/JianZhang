import { expect, it } from 'vitest'
import { stockLedger } from '../../mobile/Kernel/portfolio'
import { withLedgerTradeRecords, type TTradeRecord } from '../shared/types'

const quoteId = '1.600000'
const stock = { quoteId, code: '600000', name: '测试' }

function account(accountId: string, records: TTradeRecord[]) {
  return withLedgerTradeRecords(
    {
      ...stock,
      accountId,
      history: [],
      ledger: { schemaVersion: 1, entries: [] },
      tradeRecords: []
    },
    records
  )
}

it('keeps mobile batch fills newest first with their own quantities, fees and account identities', () => {
  const opening: TTradeRecord = {
    id: 'open',
    batchId: 'forward',
    purpose: 't',
    side: 'buy',
    price: 10,
    quantity: 200,
    tradedAt: '2026-12-10T09:30',
    fees: { commission: 5, handling: 0, regulatory: 0, transfer: 0, stampDuty: 0 },
    note: ''
  }
  const split: TTradeRecord = {
    ...opening,
    id: 'split',
    side: 'sell',
    batchId: undefined,
    tradedAt: '2026-12-10T10:00',
    quantity: 1000,
    allocations: [
      { purpose: 't', batchId: 'forward', quantity: 400 },
      { purpose: 't', batchId: 'reverse', quantity: 500 },
      { purpose: 'base', quantity: 100 }
    ]
  }
  const accounts = {
    first: account('first', [opening, split, { ...opening, id: 'base', purpose: 'base' }]),
    second: account('second', [{ ...opening, accountId: 'second', tradedAt: '2026-12-10T09:45' }])
  }
  const tBatches = [
    { id: 'forward', direction: 'forward', sequence: 1 },
    { id: 'reverse', direction: 'reverse', sequence: 2 },
    { id: 'past', sequence: 3, settlement: { settledAt: '2026-12-09T14:00' } }
  ]
  const ledger = JSON.stringify({
    watchlist: [stock],
    stockTradingBooks: { [quoteId]: { quoteId, accounts, tBatches } }
  })
  const result = JSON.parse(stockLedger(ledger, '[]', quoteId))
  expect(result.activeBatchTrades.forward).toMatchObject([
    { id: 'split', accountId: 'first', quantity: 400, fees: 2 },
    { id: 'open', accountId: 'second' },
    { id: 'open', accountId: 'first' }
  ])
  expect(result.activeBatchTrades.reverse).toMatchObject([
    { id: 'split', quantity: 500, fees: 2.5 }
  ])
  expect(result.trades[0].trade).toMatchObject({ id: 'split', quantity: 1000, fees: 5 })
  expect(result.activeBatchTrades.past).toBeUndefined()
  expect(result.history).toMatchObject([{ id: 'past' }])
})
