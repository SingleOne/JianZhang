import type { WatchStock } from '../shared/types'

export const TASKBAR_DISPLAY_OPTIONS = [
  { value: 'stock', label: '个股行情' },
  { value: 'profit', label: '今日总收益' }
] as const

export function getTaskbarVisibleStocks(watchlist: readonly WatchStock[]): WatchStock[] {
  return watchlist.filter((stock) => stock.showInTaskbar)
}

export function shouldShowTaskbarTicker(
  showTaskbarTicker: boolean,
  watchlist: readonly WatchStock[]
): boolean {
  return showTaskbarTicker && watchlist.some((stock) => stock.showInTaskbar)
}
