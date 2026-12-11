import type { JianzhangUserDataBackupDocument } from '../../src/shared/user-data-backup'
import type { CompanyReportSummary } from '../../src/shared/types'
import { marketFromQuoteId } from '../../src/shared/stock-market'
import { mobileCorporateAction } from '../../src/shared/mobile-corporate-action'
import {
  officialResearchURL,
  type MobileCorporateActionList
} from '../../src/shared/mobile-research'
import { parseStockFundsFlow, type StockFundsFlowPayload } from '../../src/shared/stock-funds-flow'

type ReportSection = { title: string; content: string }

function reportSections(summary: CompanyReportSummary): ReportSection[] {
  const sections = [
    ['管理层讨论', summary.managementDiscussion],
    ['审计意见', summary.auditOpinion],
    ['财务报表附注', summary.financialStatementNotes],
    ['AI 总结', summary.aiConclusion]
  ].flatMap(([title, content]) =>
    title && typeof content === 'string' && content.trim() ? [{ title, content }] : []
  )
  if (!sections.length && typeof summary.content === 'string' && summary.content.trim()) {
    sections.push({ title: '财报摘要', content: summary.content })
  }
  return sections
}

function reportQuoteID(
  summary: CompanyReportSummary,
  document: JianzhangUserDataBackupDocument
): string | undefined {
  if (summary.quoteId) return summary.quoteId
  const market = summary.reportId.startsWith('sec:')
    ? 'US'
    : summary.reportId.startsWith('hkex:')
      ? 'HK'
      : 'CN'
  const matches = document.state.watchlist.filter(
    (stock) =>
      stock.code.toUpperCase() === summary.code.toUpperCase() &&
      (stock.market ?? marketFromQuoteId(stock.quoteId)) === market
  )
  return matches.length === 1 ? matches[0].quoteId : undefined
}

function reportSummaries(document: JianzhangUserDataBackupDocument) {
  const reports: Record<
    string,
    Array<{
      id: string
      title: string
      publishedAt?: string
      generatedAt: string
      sections: ReportSection[]
      url?: string
    }>
  > = {}
  const file = document.files.find((item) => item.path === 'company-reports/summaries.json')
  if (!file) return reports
  let summaries: Record<string, CompanyReportSummary>
  try {
    summaries = JSON.parse(file.content)
  } catch {
    return reports
  }
  if (!summaries || typeof summaries !== 'object') return reports
  const seen = new Set<string>()
  for (const summary of Object.values(summaries)) {
    if (
      !summary ||
      typeof summary.reportId !== 'string' ||
      typeof summary.code !== 'string' ||
      typeof summary.generatedAt !== 'string' ||
      seen.has(summary.reportId)
    )
      continue
    const quoteId = reportQuoteID(summary, document)
    const sections = reportSections(summary)
    if (!quoteId || !sections.length) continue
    seen.add(summary.reportId)
    const rows = (reports[quoteId] ??= [])
    rows.push({
      id: summary.reportId,
      title:
        summary.reportTitle ?? (summary.reportYear ? summary.reportYear + '年财报' : '财报摘要'),
      publishedAt: summary.publishedAt,
      generatedAt: summary.generatedAt,
      url: officialResearchURL(document.mobileResearch?.reportLinks?.[summary.reportId]),
      sections
    })
  }
  for (const rows of Object.values(reports)) {
    rows.sort((a, b) =>
      (b.publishedAt ?? b.generatedAt).localeCompare(a.publishedAt ?? a.generatedAt)
    )
  }
  return reports
}

function actionLists(document: JianzhangUserDataBackupDocument) {
  const actions: Record<string, MobileCorporateActionList> = {
    ...document.mobileResearch?.actionLists
  }
  for (const record of Object.values(document.state.corporateActionApplications ?? {})) {
    const list = actions[record.quoteId] ?? { fetchedAt: '', rows: [] }
    const id = JSON.stringify([record.id, record.accountId])
    const account = record.accountId
      ? (document.state.securitiesAccounts?.[record.accountId]?.name ?? record.accountId)
      : undefined
    const row = mobileCorporateAction(record, account)
    list.rows = list.rows.filter((candidate) => candidate.id !== record.id && candidate.id !== id)
    list.rows.push({ ...row, id })
    actions[record.quoteId] = list
  }
  for (const list of Object.values(actions)) {
    list.rows.sort((a, b) => b.announcementDate.localeCompare(a.announcementDate))
  }
  return actions
}

export function projectStockResearch(document: JianzhangUserDataBackupDocument) {
  return {
    scan: document.mobileResearch?.scan,
    fundamental: document.mobileResearch?.fundamental,
    dividend: document.mobileResearch?.dividend,
    reports: reportSummaries(document),
    actions: actionLists(document)
  }
}

export function readStockFundsFlow(quoteId: string, payload: string) {
  return JSON.stringify(parseStockFundsFlow(quoteId, JSON.parse(payload) as StockFundsFlowPayload))
}
