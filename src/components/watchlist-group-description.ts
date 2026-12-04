import {
  isHoldingWatchlistGroup,
  isPriorityWatchlistGroup,
  isTrackingWatchlistGroup,
  type WatchlistGroup
} from '../shared/types'

export function getAutomaticWatchlistGroupDescription(group: WatchlistGroup): string | undefined {
  if (isTrackingWatchlistGroup(group)) return '由追踪状态自动维护'
  if (isHoldingWatchlistGroup(group)) return '由持仓数量自动维护'
  if (isPriorityWatchlistGroup(group)) return '随股票的重点关注状态自动更新'
  return undefined
}
