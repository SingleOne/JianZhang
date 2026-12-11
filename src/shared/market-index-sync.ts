import { normalizeMarketIndexIds, type AppSettings, type MarketIndexId } from './types'

export const MARKET_INDEX_SETTINGS_FILE = 'jianzhang-market-indices.json'

export interface MarketIndexSelection {
  version: 1
  gistId: string
  marketIndexIds: MarketIndexId[]
  updatedAt: number
}

export function parseMarketIndexSelection(
  content: string,
  gistId: string
): MarketIndexSelection | undefined {
  const value = JSON.parse(content) as Partial<MarketIndexSelection> | null
  if (
    value?.version !== 1 ||
    value.gistId !== gistId ||
    typeof value.updatedAt !== 'number' ||
    !Number.isSafeInteger(value.updatedAt) ||
    value.updatedAt <= 0 ||
    !Array.isArray(value.marketIndexIds)
  ) {
    return undefined
  }
  const savedIds = value.marketIndexIds
  const ids = normalizeMarketIndexIds(savedIds)
  if (ids.length !== savedIds.length || !ids.every((id, index) => id === savedIds[index])) {
    return undefined
  }
  return { version: 1, gistId, marketIndexIds: [...new Set(ids)], updatedAt: value.updatedAt }
}

export function applyMarketIndexSelection(
  settings: AppSettings,
  selection: MarketIndexSelection | undefined
): AppSettings {
  if (!selection || selection.updatedAt <= (settings.marketIndexChangedAt ?? 0)) return settings
  return {
    ...settings,
    marketIndexIds: selection.marketIndexIds,
    marketIndexChangedAt: selection.updatedAt
  }
}
