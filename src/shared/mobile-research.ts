export interface MobileResearchMetric {
  label: string
  value: number | null
  unit?: 'percent' | 'multiple' | 'hundredMillion'
  signed?: boolean
}

export interface MobileResearchRow {
  quoteId: string
  code: string
  name: string
  context?: string
  tags?: string[]
  rank?: number
  metrics: MobileResearchMetric[]
}

export interface MobileResearchList {
  date: string
  generatedAt: string
  basis?: string
  rows: MobileResearchRow[]
}

export interface MobileCorporateAction {
  id: string
  title: string
  type: string
  status: string
  announcementDate: string
  exDate?: string
  payableDate?: string
  effectiveDate?: string
  recordDate?: string
  electionDeadline?: string
  account?: string
  terms?: string
  source?: string
  url?: string
  warning?: string
}

export interface MobileCorporateActionList {
  fetchedAt: string
  rows: MobileCorporateAction[]
}

export interface MobileResearchSnapshot {
  schemaVersion: 1
  scan?: MobileResearchList
  fundamental?: MobileResearchList
  dividend?: MobileResearchList
  actionLists?: Record<string, MobileCorporateActionList>
  reportLinks?: Record<string, string>
}

export function parseMobileResearchSnapshot(value: unknown): MobileResearchSnapshot | undefined {
  if (!value || typeof value !== 'object') return undefined
  const snapshot = value as MobileResearchSnapshot
  if (snapshot.schemaVersion !== 1) return undefined
  const { scan, fundamental, dividend, actionLists, reportLinks } = snapshot
  const validActions = Object.entries(actionLists ?? {})
    .filter(([, list]) => list && typeof list.fetchedAt === 'string' && Array.isArray(list.rows))
    .map(
      ([quoteId, list]) =>
        [
          quoteId,
          {
            ...list,
            rows: list.rows.filter(
              (row) =>
                row &&
                typeof row.id === 'string' &&
                typeof row.title === 'string' &&
                typeof row.type === 'string' &&
                typeof row.status === 'string' &&
                typeof row.announcementDate === 'string'
            )
          }
        ] as const
    )
  return {
    schemaVersion: 1,
    scan: Array.isArray(scan?.rows) ? scan : undefined,
    fundamental: Array.isArray(fundamental?.rows) ? fundamental : undefined,
    dividend: Array.isArray(dividend?.rows) ? dividend : undefined,
    actionLists: validActions.length ? Object.fromEntries(validActions) : undefined,
    reportLinks: reportLinks && typeof reportLinks === 'object' ? reportLinks : undefined
  }
}

export function officialResearchURL(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined
  // JavaScriptCore does not supply the browser's URL class.
  const host = url.match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i)?.[1]?.toLowerCase()
  if (!host) return undefined
  const domains = ['cninfo.com.cn', 'hkexnews.hk', 'sec.gov']
  return domains.some((domain) => host === domain || host.endsWith('.' + domain)) ? url : undefined
}
