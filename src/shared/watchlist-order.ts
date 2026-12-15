import type { AppState } from './types'

export interface WatchlistOrder {
  quoteIds: string[]
  updatedAt: number
}

export function orderWatchlistIds(existing: readonly string[], requested: readonly string[]) {
  const available = new Set(existing)
  const order = [...new Set(requested)].filter((id) => available.has(id))
  const matched = new Set(order)
  let index = 0
  return existing.map((id) => (matched.has(id) ? order[index++] : id))
}

export function applyWatchlistOrder(state: AppState, order: WatchlistOrder | undefined): AppState {
  const revision = state.settings.watchlistOrderChangedAt ?? 0
  if (!order || order.updatedAt < revision) return state

  const current = state.watchlist.map((stock) => stock.quoteId)
  const ids = orderWatchlistIds(current, order.quoteIds)
  const changed = ids.some((id, index) => id !== current[index])
  if (!changed && order.updatedAt === revision) return state

  const stocks = new Map(state.watchlist.map((stock) => [stock.quoteId, stock]))
  return {
    ...state,
    watchlist: changed ? ids.map((id) => stocks.get(id)!) : state.watchlist,
    settings: { ...state.settings, watchlistOrderChangedAt: order.updatedAt }
  }
}

export function moveWatchlistStock(state: AppState, sourceId: string, targetId: string): AppState {
  const source = state.watchlist.findIndex((stock) => stock.quoteId === sourceId)
  const target = state.watchlist.findIndex((stock) => stock.quoteId === targetId)
  if (source < 0 || target < 0 || source === target) return state

  const watchlist = [...state.watchlist]
  const [moved] = watchlist.splice(source, 1)
  watchlist.splice(target, 0, moved)
  return {
    ...state,
    watchlist,
    settings: {
      ...state.settings,
      watchlistOrderChangedAt: Math.max(
        Date.now(),
        (state.settings.watchlistOrderChangedAt ?? 0) + 1
      )
    }
  }
}
