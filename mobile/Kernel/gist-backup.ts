import { applyMobileTrades, type MobileLedgerChange } from '../../src/lib/mobile-trade-entry'
import { applyWatchlistOrder, type WatchlistOrder } from '../../src/shared/watchlist-order'
import type { MarketIndexId } from '../../src/shared/types'
import {
  canonicalUserDataArchiveContent,
  parseUserDataBackupDocument,
  type JianzhangUserDataBackupDocument
} from '../../src/shared/user-data-backup'

export function updateMobileBackup(backup: string, changes: string) {
  const source = JSON.parse(backup) as JianzhangUserDataBackupDocument
  const { state: base } = parseUserDataBackupDocument(source)
  const { trades, marketIndexIds, watchlistOrder } = JSON.parse(changes) as {
    trades: MobileLedgerChange[]
    marketIndexIds?: MarketIndexId[]
    watchlistOrder?: WatchlistOrder
  }
  const { state: ledger } = applyMobileTrades(base, trades)
  const ordered = applyWatchlistOrder(ledger, watchlistOrder)
  const marketIndicesChanged =
    marketIndexIds !== undefined &&
    marketIndexIds.join(',') !== base.settings.marketIndexIds.join(',')
  if (ordered === base && !marketIndicesChanged) return 'null'

  const document = {
    ...source,
    exportedAt: new Date().toISOString(),
    state: {
      ...source.state,
      ...(ordered.watchlist !== base.watchlist ? { watchlist: ordered.watchlist } : {}),
      ...(ordered.stockTradingBooks !== base.stockTradingBooks
        ? { stockTradingBooks: ordered.stockTradingBooks }
        : {}),
      ...(ledger.mobileTradeReceipts !== base.mobileTradeReceipts
        ? { mobileTradeReceipts: ledger.mobileTradeReceipts }
        : {}),
      settings: {
        ...source.state.settings,
        ...(marketIndicesChanged ? { marketIndexIds } : {}),
        ...(ordered.settings.watchlistOrderChangedAt !== base.settings.watchlistOrderChangedAt
          ? { watchlistOrderChangedAt: ordered.settings.watchlistOrderChangedAt }
          : {}),
        ...(ordered.settings.lastUsedAccountIdByMarket !== base.settings.lastUsedAccountIdByMarket
          ? { lastUsedAccountIdByMarket: ordered.settings.lastUsedAccountIdByMarket }
          : {})
      }
    }
  }
  return JSON.stringify({
    content: JSON.stringify(document),
    canonicalContent: canonicalUserDataArchiveContent(document),
    generatedAt: document.exportedAt
  })
}
