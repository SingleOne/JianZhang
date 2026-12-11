import type {
  AppState,
  CompanyReportLibraryResult,
  CorporateActionListResult,
  DailyMarketScanResult,
  DividendFinancingSnapshot,
  FundamentalSnapshot
} from '../../src/shared/types'
import { DAILY_MARKET_SCAN_SIGNAL_LABELS } from '../../src/lib/daily-market-scan'
import {
  DEFAULT_FUNDAMENTAL_SCREENING_CRITERIA,
  screenFundamentalCompanies
} from '../../src/lib/fundamental-screening'
import { mobileCorporateAction } from '../../src/shared/mobile-corporate-action'
import { officialResearchURL, type MobileResearchSnapshot } from '../../src/shared/mobile-research'

interface ResearchSources {
  scan: DailyMarketScanResult | null
  fundamental: FundamentalSnapshot | null
  dividend: DividendFinancingSnapshot | null
  reports: (quoteId: string) => CompanyReportLibraryResult | null
  actions: (quoteId: string) => CorporateActionListResult | null
}

export function projectMobileResearch(
  state: AppState,
  sources: ResearchSources,
  previous: MobileResearchSnapshot | undefined
): MobileResearchSnapshot {
  const result: MobileResearchSnapshot = {
    schemaVersion: 1,
    scan: previous?.scan,
    fundamental: previous?.fundamental,
    dividend: previous?.dividend
  }
  const scan = sources.scan
  if (scan && (!result.scan || scan.generatedAt >= result.scan.generatedAt)) {
    result.scan = {
      date: scan.tradingDate,
      generatedAt: scan.generatedAt,
      basis:
        scan.source +
        ' · 扫描 ' +
        scan.activeCount +
        ' 只 · ' +
        scan.rows.length +
        ' 只命中 · ' +
        scan.signalCount +
        ' 条信号',
      rows: scan.rows.map((row) => ({
        quoteId: row.quoteId,
        code: row.code,
        name: row.name,
        context: row.marketLabel,
        tags: row.signals.map((signal) => DAILY_MARKET_SCAN_SIGNAL_LABELS[signal]),
        metrics: [
          { label: '涨跌幅', value: row.changePercent, unit: 'percent', signed: true },
          { label: '量比', value: row.volumeRatio, unit: 'multiple' },
          { label: '收盘价', value: row.latest }
        ]
      }))
    }
  }
  const fundamental = sources.fundamental
  if (
    fundamental &&
    (!result.fundamental || fundamental.generatedAt >= result.fundamental.generatedAt)
  ) {
    const criteria = DEFAULT_FUNDAMENTAL_SCREENING_CRITERIA
    const passed = screenFundamentalCompanies(fundamental, criteria)
      .filter((evaluation) => evaluation.passed)
      .sort(
        (left, right) =>
          (right.minimumRoe ?? 0) - (left.minimumRoe ?? 0) ||
          left.company.code.localeCompare(right.company.code)
      )
    result.fundamental = {
      date: fundamental.snapshotDate,
      generatedAt: fundamental.generatedAt,
      basis:
        '桌面默认条件 · 近五年加权 ROE 均高于 ' +
        criteria.roeThreshold +
        '% · 累计经营现金流高于净利润 · 负债率低于行业 ' +
        criteria.debtIndustryPercentile +
        '% 分位',
      rows: passed.map(({ company, minimumRoe, cumulativeCashConversion }) => ({
        quoteId: company.quoteId,
        code: company.code,
        name: company.name,
        context: company.industryName,
        metrics: [
          { label: '五年最低 ROE', value: minimumRoe, unit: 'percent' },
          { label: '累计现金转化率', value: cumulativeCashConversion, unit: 'percent' },
          {
            label: '负债率行业分位',
            value: company.latestBalanceSheet.industryPercentile,
            unit: 'percent'
          }
        ]
      }))
    }
  }
  const dividend = sources.dividend
  if (dividend && (!result.dividend || dividend.generatedAt >= result.dividend.generatedAt)) {
    const ranking = [...dividend.rows].sort(
      (a, b) => (b.qualityScore ?? -1) - (a.qualityScore ?? -1) || a.rank - b.rank
    )
    result.dividend = {
      date: dividend.snapshotDate,
      generatedAt: dividend.generatedAt,
      basis: '按质量评分排序',
      rows: ranking.map((row) => ({
        quoteId: (row.market === 'SH' ? '1.' : '0.') + row.code,
        code: row.code,
        name: row.name,
        rank: row.scoreRank,
        metrics: [
          { label: '质量评分', value: row.qualityScore ?? null },
          { label: '分红融资比', value: row.ratio, unit: 'percent' },
          {
            label: '净回报',
            value: row.netReturnYi ?? row.dividendYi - row.financingYi,
            unit: 'hundredMillion',
            signed: true
          }
        ]
      }))
    }
  }
  const actionLists = { ...previous?.actionLists }
  const reportLinks = { ...previous?.reportLinks }
  for (const { quoteId } of state.watchlist) {
    try {
      const actions = sources.actions(quoteId)
      const saved = actionLists[quoteId]
      if (actions && (!saved || actions.fetchedAt >= saved.fetchedAt)) {
        actionLists[quoteId] = {
          fetchedAt: actions.fetchedAt,
          rows: actions.candidates.map((candidate) => mobileCorporateAction(candidate))
        }
      }
    } catch {
      // A damaged or unfinished provider cache does not invalidate the backup.
    }
    try {
      for (const report of sources.reports(quoteId)?.reports ?? []) {
        const url = officialResearchURL(report.url)
        if (url) reportLinks[report.id] = url
      }
    } catch {
      // Individual report links are optional in a snapshot.
    }
  }
  if (Object.keys(actionLists).length) result.actionLists = actionLists
  if (Object.keys(reportLinks).length) result.reportLinks = reportLinks
  return result
}
