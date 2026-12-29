import { evaluateStopLosses, updateStopLossReferences } from '../shared/stop-loss'
import { createDataCenter } from './data-center/center'
import { normalizeAccountState } from '../shared/stock-accounts'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_WATCHLIST_GROUPS,
  DEFAULT_WATCHLIST_COLUMN_ORDER,
  WATCHLIST_COLUMN_ORDER_VERSION,
  getMarketIndexStocks,
  normalizeAppSettings,
  normalizePortfolioPerformanceCache,
  normalizePortfolioPerformanceAdjustments,
  normalizeStockTrackingProfiles,
  normalizeWatchlist,
  normalizeWatchlistColumnOrder,
  normalizeWatchlistGroups,
  synchronizeWatchlistGroupMemberships,
  type AppState,
  type AppCompletionNotification,
  type BootstrapResult,
  type CacheCategoryId,
  type CacheClearResult,
  type CacheSummary,
  type CompanyReportLibraryResult,
  type ConfigImportResult,
  type DataSnapshotRuntimeState,
  type DailyMarketScanResult,
  type DividendFinancingOverview,
  type DividendFinancingSnapshot,
  type FundamentalOverview,
  type FundamentalSnapshot,
  type GlobalFundamentalSnapshot,
  type FundsFlowResult,
  type KlinePeriod,
  type KlineResult,
  type OptionalModulesState,
  type SectorIndexResult,
  type ShareholderSnapshot,
  type StockDesktopApi,
  type StockOrderBook,
  type StockQuote,
  type StockTrackingArchiveIndex,
  type StockTrackingProfile,
  type StockSectorQuote,
  type WatchStock
} from '../shared/types'
import { parseConfigDocument } from '../shared/config'
import {
  JIANZHANG_USER_DATA_BACKUP_FORMAT,
  createUserDataBackupDocument,
  parseUserDataBackupDocument
} from '../shared/user-data-backup'
import { DEMO_SECTORS, DEMO_STOCKS, DEMO_VALUES } from './demo-data'
import { createStateClient } from './state-client'
import { calculateAverageTradePrice, stockMarketIdentity } from '../shared/stock-market'
import { previewCorporateAction, reversalEntries } from './portfolio-ledger'

function normalizeDemoCompletionNotifications(
  notifications: readonly AppCompletionNotification[]
): AppCompletionNotification[] {
  return [...notifications]
    .filter((notification) => typeof notification.quoteId === 'string')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 100)
}

function makeDemoSectorQuote(stockQuoteId: string): StockSectorQuote | undefined {
  const sector = DEMO_SECTORS[stockQuoteId]
  if (!sector) return undefined
  return {
    code: sector.code,
    name: sector.name,
    quoteId: sector.quoteId,
    changePercent: DEMO_VALUES[sector.quoteId]?.changePercent ?? null
  }
}

const DEFAULT_WATCHLIST: WatchStock[] = DEMO_STOCKS.slice(0, 5).map((stock, index) => ({
  ...stock,
  showInTaskbar: index < 2,
  isPriority: false,
  showRadarSignals: true
}))

const DEFAULT_STATE: AppState = {
  revision: 0,
  watchlist: DEFAULT_WATCHLIST,
  watchlistGroups: DEFAULT_WATCHLIST_GROUPS.map((group) => ({ ...group })),
  stockTrackingProfiles: {},
  columnOrder: [...DEFAULT_WATCHLIST_COLUMN_ORDER],
  columnOrderVersion: WATCHLIST_COLUMN_ORDER_VERSION,
  settings: { ...DEFAULT_APP_SETTINGS },
  stockTradingBooks: {},
  corporateActionApplications: {},
  portfolioPerformanceAdjustments: {}
}

const DESKTOP_INITIAL_STATE: AppState = {
  revision: 0,
  watchlist: [],
  watchlistGroups: DEFAULT_WATCHLIST_GROUPS.map((group) => ({ ...group })),
  stockTrackingProfiles: {},
  columnOrder: [...DEFAULT_WATCHLIST_COLUMN_ORDER],
  columnOrderVersion: WATCHLIST_COLUMN_ORDER_VERSION,
  settings: { ...DEFAULT_APP_SETTINGS },
  stockTradingBooks: {},
  corporateActionApplications: {},
  portfolioPerformanceAdjustments: {}
}

const DEMO_TRACKING_ARCHIVES_KEY = 'jianzhang-demo-tracking-archives-v1'

function loadDemoTrackingArchives(): Record<string, StockTrackingProfile[]> {
  const saved = localStorage.getItem(DEMO_TRACKING_ARCHIVES_KEY)
  return saved ? (JSON.parse(saved) as Record<string, StockTrackingProfile[]>) : {}
}

function saveDemoTrackingArchives(archives: Record<string, StockTrackingProfile[]>): void {
  localStorage.setItem(DEMO_TRACKING_ARCHIVES_KEY, JSON.stringify(archives))
}

function demoTrackingArchiveIndex(): StockTrackingArchiveIndex {
  return Object.fromEntries(
    Object.entries(loadDemoTrackingArchives()).flatMap(([quoteId, cycles]) => {
      const latest = cycles[0]
      if (!latest) return []
      return [
        [
          quoteId,
          {
            quoteId,
            code: latest.code,
            name: latest.name,
            marketLabel: latest.marketLabel,
            cycles: cycles.flatMap((profile) =>
              profile.stoppedAt && profile.conclusion
                ? [
                    {
                      cycleId: profile.cycleId,
                      quoteId,
                      code: profile.code,
                      name: profile.name,
                      marketLabel: profile.marketLabel,
                      startedAt: profile.startedAt,
                      stoppedAt: profile.stoppedAt,
                      updatedAt: profile.updatedAt,
                      sourceTypes: [...new Set(profile.sources.map((source) => source.type))],
                      tags: [...profile.tags],
                      conclusion: profile.conclusion,
                      trackingReturn: null,
                      lastEntryContent: profile.entries[0]?.content
                    }
                  ]
                : []
            )
          }
        ]
      ]
    })
  )
}

const DEMO_DAILY_MARKET_SCAN_RESULT: DailyMarketScanResult = {
  schemaVersion: 1,
  tradingDate: '2026-08-05',
  generatedAt: '2026-08-05T07:15:00.000Z',
  source: 'demo',
  universeCount: 5_482,
  activeCount: 1_736,
  klineSuccessCount: 1_728,
  klineFailureCount: 8,
  signalCount: 7,
  rows: [
    {
      code: '600519',
      name: '贵州茅台',
      quoteId: '1.600519',
      marketLabel: '沪A',
      tradingDate: '2026-08-05',
      latest: 1488.6,
      changePercent: 5.82,
      amount: 8_620_000_000,
      volume: 584_200,
      averageVolume20d: 205_000,
      volumeRatio: 2.85,
      turnoverRate: 1.62,
      breakoutPercent: 1.36,
      breakdownPercent: null,
      previousFiveDayReturn: 1.2,
      declineDays: 2,
      signals: ['volumeSurge', 'strongGain', 'breakout20d']
    },
    {
      code: '300750',
      name: '宁德时代',
      quoteId: '0.300750',
      marketLabel: '创业板',
      tradingDate: '2026-08-05',
      latest: 268.35,
      changePercent: 2.14,
      amount: 6_730_000_000,
      volume: 312_600,
      averageVolume20d: 180_000,
      volumeRatio: 1.74,
      turnoverRate: 1.28,
      breakoutPercent: null,
      breakdownPercent: null,
      previousFiveDayReturn: -6.28,
      declineDays: 4,
      signals: ['reversal']
    },
    {
      code: '002594',
      name: '比亚迪',
      quoteId: '0.002594',
      marketLabel: '深A',
      tradingDate: '2026-08-05',
      latest: 118.72,
      changePercent: 6.31,
      amount: 5_860_000_000,
      volume: 426_000,
      averageVolume20d: 260_000,
      volumeRatio: 1.64,
      turnoverRate: 2.16,
      breakoutPercent: null,
      breakdownPercent: null,
      previousFiveDayReturn: 0.86,
      declineDays: 2,
      signals: ['strongGain']
    },
    {
      code: '688981',
      name: '中芯国际',
      quoteId: '1.688981',
      marketLabel: '科创板',
      tradingDate: '2026-08-05',
      latest: 82.36,
      changePercent: -6.18,
      amount: 7_240_000_000,
      volume: 368_000,
      averageVolume20d: 200_000,
      volumeRatio: 1.84,
      turnoverRate: 3.45,
      breakoutPercent: null,
      breakdownPercent: -1.42,
      previousFiveDayReturn: -2.36,
      declineDays: 3,
      signals: ['strongLoss', 'breakdown20d']
    }
  ]
}

function loadDemoState(): AppState {
  const saved = localStorage.getItem('jianzhang-demo-state-v1')
  if (!saved) return normalizeAccountState(structuredClone(DEFAULT_STATE))
  const parsed = JSON.parse(saved) as AppState
  const watchlistGroups = normalizeWatchlistGroups(parsed.watchlistGroups)
  const normalizedProfiles = normalizeStockTrackingProfiles(parsed.stockTrackingProfiles)
  const stoppedProfiles = Object.values(normalizedProfiles).filter(
    (profile) => profile.status === 'stopped'
  )
  if (stoppedProfiles.length > 0) {
    const archives = loadDemoTrackingArchives()
    stoppedProfiles.forEach((profile) => {
      archives[profile.quoteId] = [
        profile,
        ...(archives[profile.quoteId] ?? []).filter((cycle) => cycle.cycleId !== profile.cycleId)
      ]
    })
    saveDemoTrackingArchives(archives)
  }
  const stockTrackingProfiles = Object.fromEntries(
    Object.entries(normalizedProfiles).filter(([, profile]) => profile.status === 'tracking')
  )
  const watchlist = synchronizeWatchlistGroupMemberships(
    normalizeWatchlist(parsed.watchlist),
    watchlistGroups,
    stockTrackingProfiles
  )
  const state = normalizeAccountState({
    ...parsed,
    revision: parsed.revision,
    watchlist,
    watchlistGroups,
    stockTrackingProfiles,
    settings: normalizeAppSettings(parsed.settings),
    columnOrder: normalizeWatchlistColumnOrder(parsed.columnOrder),
    columnOrderVersion: WATCHLIST_COLUMN_ORDER_VERSION,
    stockTradingBooks: parsed.stockTradingBooks ?? parsed.tTradingAccounts ?? {},
    corporateActionApplications:
      parsed.corporateActionApplications ?? parsed.corporateActionRecords ?? {},
    portfolioPerformanceAdjustments: normalizePortfolioPerformanceAdjustments(
      parsed.portfolioPerformanceAdjustments,
      watchlist
    ),
    portfolioPerformanceCache: normalizePortfolioPerformanceCache(
      parsed.portfolioPerformanceCache,
      watchlist
    )
  })
  if (stoppedProfiles.length > 0) {
    localStorage.setItem('jianzhang-demo-state-v1', JSON.stringify(state))
  }
  return state
}

function makeDemoQuotes(watchlist: WatchStock[]): StockQuote[] {
  const now = new Date().toISOString()
  return watchlist.map((stock, index) => {
    const known = DEMO_VALUES[stock.quoteId]
    const identity = stockMarketIdentity(stock.quoteId, stock.instrumentType)
    const sector = makeDemoSectorQuote(stock.quoteId)
    const radarSignals =
      index === 0
        ? [
            {
              type: '8201',
              label: '火箭发射',
              date: new Date().toISOString().slice(0, 10).replaceAll('-', ''),
              time: '10:28:16',
              info: '',
              direction: 'up' as const
            }
          ]
        : undefined
    if (known)
      return {
        ...identity,
        ...known,
        averagePrice: calculateAverageTradePrice(known.amount, known.volume, identity.volumeUnit),
        totalMarketValue: known.latest === null ? null : known.latest * 1_000_000_000,
        sector,
        radarSignals,
        source: 'demo',
        updatedAt: now,
        dataAt: now
      }
    const base = 24 + index * 7.31
    const volume = 182300
    const amount = 486320000
    return {
      code: stock.code,
      name: stock.name,
      quoteId: stock.quoteId,
      ...identity,
      latest: base,
      averagePrice: calculateAverageTradePrice(amount, volume, identity.volumeUnit),
      change: 0.18,
      changePercent: 0.76,
      open: base - 0.22,
      high: base + 0.64,
      low: base - 0.51,
      previousClose: base - 0.18,
      volume,
      amount,
      turnoverRate: 1.26,
      totalMarketValue: base * 1_000_000_000,
      sector,
      radarSignals,
      source: 'demo',
      updatedAt: now,
      dataAt: now
    }
  })
}

function makeDemoKline(quoteId: string, period: KlinePeriod, limit?: number): KlineResult {
  const quote = DEMO_VALUES[quoteId]
  const base = quote?.open ?? 48
  const date = new Date().toISOString().slice(0, 10)
  if (period === 'daily' || period === 'weekly' || period === 'monthly') {
    const intervalDays = period === 'daily' ? 1 : period === 'weekly' ? 7 : 30
    const count = limit ?? (period === 'monthly' ? 60 : period === 'weekly' ? 104 : 120)
    const bars = Array.from({ length: count }, (_, index) => {
      const barDate = new Date()
      barDate.setDate(barDate.getDate() - (count - index - 1) * intervalDays)
      const wave = Math.sin(index / 5.4) * base * 0.045
      const drift = (index - count / 2) * base * 0.0007
      const open = base + wave + drift
      const close = open + Math.sin(index * 1.3) * base * 0.012
      return {
        time: barDate.toISOString().slice(0, 10),
        open,
        close,
        high: Math.max(open, close) + base * 0.008,
        low: Math.min(open, close) - base * 0.007,
        volume: 30_000 + ((index * 7123) % 90_000),
        amount: (30_000 + ((index * 7123) % 90_000)) * close * 100,
        turnoverRate: 0.8 + (index % 10) * 0.15
      }
    })
    return {
      quoteId,
      name: quote?.name ?? '',
      tradingDate: `${bars[0].time} 至 ${bars.at(-1)?.time ?? ''}`,
      bars,
      source: 'demo',
      adjustment: 'forward',
      fetchedAt: new Date().toISOString()
    }
  }

  const dayCount = period === 'fiveDay' ? 5 : 1
  const pointsPerDay = period === 'intraday' ? 63 : 48
  const bars = Array.from({ length: pointsPerDay * dayCount }, (_, index) => {
    const minuteIndex = index % pointsPerDay
    const dayIndex = Math.floor(index / pointsPerDay)
    const isAuction = period === 'intraday' && minuteIndex < 15
    const regularIndex = isAuction ? 0 : minuteIndex - (period === 'intraday' ? 15 : 0)
    const sessionMinutes = regularIndex < 24 ? 30 + regularIndex * 5 : (regularIndex - 24) * 5
    const hour = isAuction
      ? 9
      : regularIndex < 24
        ? 9 + Math.floor(sessionMinutes / 60)
        : 13 + Math.floor(sessionMinutes / 60)
    const minute = isAuction ? 15 + minuteIndex : sessionMinutes % 60
    const barDate = new Date()
    barDate.setDate(barDate.getDate() - (dayCount - dayIndex - 1))
    const wave = Math.sin(index / 4.2) * base * 0.0028
    const drift = (index - 20) * base * 0.000045
    const open = base + wave + drift
    const close = open + Math.sin(index * 1.7) * base * 0.0012
    return {
      time: `${barDate.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      open,
      close,
      high: Math.max(open, close) + base * (0.0008 + (index % 3) * 0.0002),
      low: Math.min(open, close) - base * (0.0007 + (index % 2) * 0.0002),
      volume: isAuction ? 0 : 850 + ((index * 173) % 2100),
      amount: isAuction ? 0 : (850 + ((index * 173) % 2100)) * close * 100
    }
  })
  return {
    quoteId,
    name: quote?.name ?? '',
    tradingDate: period === 'fiveDay' ? `${bars[0].time.slice(0, 10)} 至 ${date}` : date,
    bars,
    intervalMinutes: period === 'intraday' ? 1 : period === 'fiveDay' ? 5 : undefined,
    source: 'demo',
    adjustment: 'none',
    fetchedAt: new Date().toISOString()
  }
}

function makeDemoOrderBook(quoteId: string): StockOrderBook {
  const quote = DEMO_VALUES[quoteId]
  const latest = quote?.latest ?? 48
  const priceAt = (offset: number) => Number((latest + offset * 0.01).toFixed(2))
  return {
    quoteId,
    name: quote?.name ?? '',
    latest,
    previousClose: quote?.previousClose ?? latest,
    bids: Array.from({ length: 5 }, (_, index) => ({
      price: priceAt(-(index + 1)),
      volume: 260 + ((index * 173) % 1100)
    })),
    asks: Array.from({ length: 5 }, (_, index) => ({
      price: priceAt(index + 1),
      volume: 310 + ((index * 227) % 1200)
    })),
    updatedAt: new Date().toISOString()
  }
}

function makeDemoFundsFlow(quoteId: string): FundsFlowResult {
  const quote = DEMO_VALUES[quoteId]
  const tradingDate = new Date().toISOString().slice(0, 10)
  const points = Array.from({ length: 48 }, (_, index) => {
    const minutes = index < 24 ? 35 + index * 5 : 65 + index * 5
    const hour = index < 24 ? 9 + Math.floor(minutes / 60) : 13 + Math.floor((minutes - 185) / 60)
    const minute = index < 24 ? minutes % 60 : (minutes - 185) % 60
    const main = Math.sin(index / 5) * 38_000_000 + index * 420_000
    const large = main * 0.42 + Math.cos(index / 4) * 7_000_000
    const medium = -main * 0.48 + Math.sin(index / 3) * 5_000_000
    const small = -(main + medium)
    return {
      time: `${tradingDate} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      main,
      superLarge: main - large,
      large,
      medium,
      small
    }
  })
  return { quoteId, name: quote?.name ?? '', tradingDate, points }
}

function makeDemoSectorIndex(stockQuoteId: string): SectorIndexResult {
  const sector = DEMO_SECTORS[stockQuoteId] ?? {
    code: 'BK0727',
    name: '综合行业',
    quoteId: '90.BK0727'
  }
  const sectorStock: WatchStock = {
    ...sector,
    marketLabel: '行业板块',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: false
  }
  return {
    stockQuoteId,
    boardCode: sector.code,
    boardName: sector.name,
    boardQuoteId: sector.quoteId,
    quote: makeDemoQuotes([sectorStock])[0],
    trend: makeDemoKline(sector.quoteId, 'intraday')
  }
}

const noSubscribe = (): (() => void) => () => undefined

const DEMO_DIVIDEND_FINANCING_SNAPSHOT: DividendFinancingSnapshot = {
  schemaVersion: 3,
  scoreMethodologyVersion: 2,
  snapshotDate: '2026-08-04',
  generatedAt: '2026-08-04T12:00:00+08:00',
  thresholdPercent: 0,
  activeStockCount: 1,
  exactCandidateCount: 1,
  dualListedCount: 0,
  financingErrorCount: 0,
  dividendErrorCount: 0,
  rows: [
    {
      rank: 1,
      code: '600519',
      name: '贵州茅台',
      market: 'SH',
      dividendYi: 3200,
      financingYi: 22.44,
      dividendYield: 4.26,
      ratio: 14260.25,
      netReturnYi: 3177.56,
      lastDividendYear: 2025,
      annualDividends: [{ year: 2025, amountYi: 600, eventCount: 2, dividendPerShare: 50 }],
      financingEvents: [],
      financingCount: 0,
      qualityScore: 96,
      scoreRank: 1,
      qualityScoreBreakdown: {
        ratio: 29,
        netReturn: 24,
        continuity: 24,
        growth: 9,
        financingDiscipline: 10
      }
    }
  ]
}

const DEMO_FUNDAMENTAL_SNAPSHOT: FundamentalSnapshot = {
  schemaVersion: 1,
  snapshotDate: '2026-08-04',
  generatedAt: '2026-08-04T12:00:00+08:00',
  currency: 'CNY',
  fiscalYears: [2021, 2022, 2023, 2024, 2025],
  latestAnnualReportDate: '2025-12-31',
  sources: [],
  coverage: {
    companyCount: 0,
    completeFiveYearRoeCount: 0,
    completeFiveYearCashProfitCount: 0,
    latestDebtAssetRatioCount: 0,
    latestIndustryPercentileCount: 0,
    industryCount: 0
  },
  industries: [],
  rows: []
}

const DEMO_COMPANY_REPORTS: CompanyReportLibraryResult = {
  code: '600519',
  source: '巨潮资讯',
  periodStart: '2017-01-01',
  periodEnd: '2026-08-07',
  fetchedAt: '2026-08-07T08:00:00.000Z',
  fromCache: false,
  reports: [
    {
      id: 'demo-annual',
      code: '600519',
      title: '贵州茅台2025年年度报告',
      reportType: 'annual',
      reportYear: 2025,
      variant: 'full',
      amended: false,
      publishedAt: '2026-04-03T00:00:00.000Z',
      url: 'https://www.cninfo.com.cn/'
    },
    {
      id: 'demo-semiannual',
      code: '600519',
      title: '贵州茅台2025年半年度报告',
      reportType: 'semiannual',
      reportYear: 2025,
      variant: 'full',
      amended: false,
      publishedAt: '2025-08-13T00:00:00.000Z',
      url: 'https://www.cninfo.com.cn/'
    }
  ]
}

function demoSnapshotState(
  snapshot: DividendFinancingSnapshot | FundamentalSnapshot,
  periodLabel: string
): DataSnapshotRuntimeState {
  return {
    status: 'ready',
    progressMessage: null,
    error: null,
    snapshotDate: snapshot.snapshotDate,
    generatedAt: snapshot.generatedAt,
    recordCount: snapshot.rows.length,
    periodLabel,
    staleReason: null
  }
}

function demoConfigFileName(): string {
  return `见涨-用户数据-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.json`
}

function makeDemoShareholderSnapshot(quoteId: string): ShareholderSnapshot {
  const code = quoteId.split('.')[1] ?? quoteId
  const market = quoteId.startsWith('1.') ? 'SH' : /^[89]/.test(code) ? 'BJ' : 'SZ'
  const counts: Array<[string, number]> = [
    ['2024-03-31', 169_500],
    ['2024-06-30', 164_200],
    ['2024-09-30', 158_900],
    ['2024-12-31', 153_700],
    ['2025-03-31', 149_800],
    ['2025-06-30', 146_400],
    ['2025-09-30', 142_600],
    ['2025-12-31', 138_900],
    ['2026-03-31', 135_200]
  ]
  const holderHistory = counts.map(([reportDate, holderCount], index) => ({
    reportDate,
    holderCount,
    changePercent: index === 0 ? null : (holderCount / counts[index - 1][1] - 1) * 100,
    averageFreeShares: 5_300 + index * 160,
    averageFreeSharesChangePercent: index === 0 ? null : 2.3,
    concentration: '较分散',
    averageHoldingAmount: 680_000 + index * 45_000,
    topTenHoldingRatio: 61.8,
    topTenFreeHoldingRatio: 61.8
  }))
  const names = [
    '示例控股集团有限公司',
    '香港中央结算有限公司',
    '全国社保基金一一三组合',
    '中国证券金融股份有限公司',
    '中央汇金资产管理有限责任公司'
  ]
  const holdings = names.map((name, index) => ({
    reportDate: '2026-03-31',
    rank: index + 1,
    name,
    holderType: index === 0 ? '其它' : '机构',
    sharesType: '流通A股',
    holdingShares: 580_000_000 / (index + 1),
    holdingRatio: 48 / (index + 1),
    changeShares: index === 1 ? 1_260_000 : null,
    changeLabel: index === 0 ? '不变' : index > 1 ? '新进' : null,
    changeRatio: index === 1 ? 1.25 : null
  }))
  return {
    schemaVersion: 1,
    quoteId,
    code,
    market,
    reportDate: '2026-03-31',
    fetchedAt: '2026-08-10T08:00:00.000Z',
    source: 'eastmoney-f10',
    fromCache: false,
    controller: { name: '示例国有资产监督管理委员会', holdingRatio: null },
    latestSummary: holderHistory.at(-1) ?? null,
    holderHistory,
    topShareholders: holdings,
    topFreeShareholders: holdings
  }
}

function demoQuoteStocks(state: AppState): WatchStock[] {
  const tracked = Object.values(state.stockTrackingProfiles).map((profile) => ({
    quoteId: profile.quoteId,
    code: profile.code,
    name: profile.name,
    marketLabel: profile.marketLabel,
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: false
  }))
  return [
    ...new Map(
      [...tracked, ...state.watchlist, ...getMarketIndexStocks(state.settings.marketIndexIds)].map(
        (stock) => [stock.quoteId, stock]
      )
    ).values()
  ]
}

const demoApi: StockDesktopApi = {
  platform: 'other',
  async getMarketChangeDistribution() {
    throw new Error('全市场 A 股涨跌幅分布需要在桌面应用中查看')
  },
  async getMarketFundsFlow() {
    throw new Error('沪深主力资金流向需要在桌面应用中查看')
  },
  async getIndustryFundsFlow() {
    throw new Error('行业资金流需要在桌面应用中查看')
  },
  async getMarketTurnoverHistory() {
    throw new Error('沪深成交额趋势需要在桌面应用中查看')
  },
  async showMainWindow() {},
  async closeMenuBarPanel() {},
  async resizeMenuBarPanel() {},
  notifyInitialRender() {},
  async getBootstrap(): Promise<BootstrapResult> {
    const state = loadDemoState()
    return {
      state,
      trackingArchiveIndex: demoTrackingArchiveIndex(),
      quotes: makeDemoQuotes(demoQuoteStocks(state)),
      source: 'demo'
    }
  },
  async getStockTrackingArchiveCycle(quoteId, cycleId) {
    const profile = loadDemoTrackingArchives()[quoteId]?.find((cycle) => cycle.cycleId === cycleId)
    if (!profile) throw new Error('追踪周期不存在或已被删除')
    return structuredClone(profile)
  },
  async archiveStockTrackingCycle(state, profile, deletePreviousArchives) {
    const archives = loadDemoTrackingArchives()
    archives[profile.quoteId] = [
      profile,
      ...(deletePreviousArchives
        ? []
        : (archives[profile.quoteId] ?? []).filter((cycle) => cycle.cycleId !== profile.cycleId))
    ]
    saveDemoTrackingArchives(archives)
    const saved = { ...state, revision: (state.revision ?? 0) + 1 }
    localStorage.setItem('jianzhang-demo-state-v1', JSON.stringify(saved))
    return { state: saved, archiveIndex: demoTrackingArchiveIndex() }
  },
  async deleteStockTrackingArchiveCycle(quoteId, cycleId) {
    const archives = loadDemoTrackingArchives()
    const cycles = (archives[quoteId] ?? []).filter((cycle) => cycle.cycleId !== cycleId)
    if (cycles.length > 0) archives[quoteId] = cycles
    else delete archives[quoteId]
    saveDemoTrackingArchives(archives)
    return demoTrackingArchiveIndex()
  },
  async deleteAllStockTrackingArchives(quoteId) {
    const archives = loadDemoTrackingArchives()
    delete archives[quoteId]
    saveDemoTrackingArchives(archives)
    return demoTrackingArchiveIndex()
  },
  async getOptionalModulesState(): Promise<OptionalModulesState> {
    return {
      marketInsight: { status: 'disabled', error: null },
      ai: { status: 'disabled', error: null },
      aiTAdvice: { status: 'disabled', error: null }
    }
  },
  async getTaskbarLayout() {
    return { taskbarHeight: 48, taskbarEdge: 'bottom' }
  },
  async getTaskbarTooltipQuoteId() {
    return null
  },
  setTaskbarProfitHovered() {},
  async resizeTaskbarTicker() {},
  async setTaskbarTooltip() {},
  async resizeTaskbarTooltip() {},
  async searchStocks(query) {
    const normalized = query.trim().toLowerCase()
    return DEMO_STOCKS.filter(
      (stock) => stock.code.includes(normalized) || stock.name.toLowerCase().includes(normalized)
    )
  },
  async getDividendFinancingOverview(codes): Promise<DividendFinancingOverview> {
    const requestedCodes = new Set(codes)
    return {
      schemaVersion: 1,
      snapshotSchemaVersion: DEMO_DIVIDEND_FINANCING_SNAPSHOT.schemaVersion,
      snapshotDate: DEMO_DIVIDEND_FINANCING_SNAPSHOT.snapshotDate,
      generatedAt: DEMO_DIVIDEND_FINANCING_SNAPSHOT.generatedAt,
      thresholdPercent: DEMO_DIVIDEND_FINANCING_SNAPSHOT.thresholdPercent,
      recordCount: DEMO_DIVIDEND_FINANCING_SNAPSHOT.rows.length,
      rows: DEMO_DIVIDEND_FINANCING_SNAPSHOT.rows.filter((row) => requestedCodes.has(row.code))
    }
  },
  async getDividendFinancingSnapshot() {
    return DEMO_DIVIDEND_FINANCING_SNAPSHOT
  },
  async getDividendFinancingState() {
    return demoSnapshotState(DEMO_DIVIDEND_FINANCING_SNAPSHOT, '浏览器演示快照')
  },
  async getDividendFinancingChangeReport() {
    return null
  },
  async runDividendFinancingUpdate() {
    throw new Error('分红融资榜更新脚本仅能在 Windows 桌面版中运行')
  },
  async getFundamentalOverview(codes): Promise<FundamentalOverview> {
    const requestedCodes = new Set(codes)
    return {
      schemaVersion: 1,
      snapshotSchemaVersion: DEMO_FUNDAMENTAL_SNAPSHOT.schemaVersion,
      snapshotDate: DEMO_FUNDAMENTAL_SNAPSHOT.snapshotDate,
      generatedAt: DEMO_FUNDAMENTAL_SNAPSHOT.generatedAt,
      fiscalYears: DEMO_FUNDAMENTAL_SNAPSHOT.fiscalYears,
      latestAnnualReportDate: DEMO_FUNDAMENTAL_SNAPSHOT.latestAnnualReportDate,
      latestQuarterlyReportDate: DEMO_FUNDAMENTAL_SNAPSHOT.latestQuarterlyReportDate,
      recordCount: DEMO_FUNDAMENTAL_SNAPSHOT.rows.length,
      rows: DEMO_FUNDAMENTAL_SNAPSHOT.rows
        .filter((company) => requestedCodes.has(company.code))
        .map((company) => ({ company, industryBenchmark: null, peerComparison: null }))
    }
  },
  async getFundamentalSnapshot() {
    return DEMO_FUNDAMENTAL_SNAPSHOT
  },
  async getFundamentalState() {
    return demoSnapshotState(DEMO_FUNDAMENTAL_SNAPSHOT, '2021—2025 年')
  },
  async getFundamentalChangeReport() {
    return null
  },
  async runFundamentalUpdate() {
    throw new Error('基本面财务数据更新脚本仅能在 Windows 桌面版中运行')
  },
  async runFundamentalStockUpdate() {
    throw new Error('单股基本面数据更新仅能在 Windows 桌面版中运行')
  },
  async getCompanyReports(quoteId) {
    const code = quoteId.includes('.') ? (quoteId.split('.')[1] ?? quoteId) : quoteId
    return {
      ...DEMO_COMPANY_REPORTS,
      quoteId,
      code,
      reports: DEMO_COMPANY_REPORTS.reports.map((report) => ({ ...report, quoteId, code }))
    }
  },
  async listCorporateActions(quoteId) {
    const market = stockMarketIdentity(quoteId).market
    return {
      quoteId,
      market,
      source: market === 'HK' ? 'HKEXnews' : market === 'US' ? 'SEC EDGAR' : '演示数据',
      fetchedAt: new Date().toISOString(),
      fromCache: false,
      candidates: [],
      warning: '浏览器预览不请求官方公司行动数据，可使用手工录入验证账本流程。'
    }
  },
  async generateCorporateActionSummary(candidate) {
    return {
      candidateId: candidate.id,
      quoteId: candidate.quoteId,
      contentHash: candidate.contentHash,
      content:
        '演示总结：请结合公司行动类型、关键日期、执行条款和官方原文，核对对持仓数量、成本与现金流的实际影响。',
      generatedAt: new Date().toISOString(),
      providerId: 'demo',
      model: 'demo'
    }
  },
  async previewCorporateAction(request) {
    return previewCorporateAction(request.candidate, request.account, request.confirmation)
  },
  async confirmCorporateAction(request) {
    return previewCorporateAction(request.candidate, request.account, request.confirmation)
  },
  async ignoreCorporateAction(candidate) {
    return { ...candidate, status: 'ignored', reviewedAt: new Date().toISOString() }
  },
  async reverseCorporateAction(candidate, account) {
    return reversalEntries(candidate, account)
  },
  async listPortfolioLedger(account) {
    return account.ledger.entries
  },
  async createManualCorporateAction(request, account) {
    const id = `manual:${crypto.randomUUID()}`
    const candidate = {
      id,
      quoteId: request.quoteId,
      market: request.market,
      type: request.type,
      status: 'needsReview' as const,
      title: request.title,
      announcementDate: request.announcementDate,
      effectiveDate: request.effectiveDate,
      terms:
        request.type === 'manualCash'
          ? ({ kind: 'manualCash' } as const)
          : ({ kind: 'unsupported' } as const),
      evidence: [],
      providerId: 'manual',
      providerEventId: id,
      contentHash: id,
      detectedAt: new Date().toISOString()
    }
    return {
      candidate,
      preview: previewCorporateAction(candidate, account, {
        ...request.confirmation,
        currency: request.currency
      })
    }
  },
  async openCorporateAction(url) {
    window.open(url, '_blank', 'noopener,noreferrer')
  },
  async getGlobalFundamentals(quoteId): Promise<GlobalFundamentalSnapshot> {
    const identity = stockMarketIdentity(quoteId)
    const code = quoteId.split('.')[1] ?? quoteId
    if (identity.market === 'CN') throw new Error('A 股使用本地全市场基本面快照')
    return {
      schemaVersion: 1,
      quoteId,
      market: identity.market,
      code,
      name: code,
      officialIssuerId: code,
      accountingStandard: identity.market === 'US' ? 'US GAAP' : 'HKFRS',
      reportingCurrency: identity.currency,
      fetchedAt: new Date().toISOString(),
      fromCache: false,
      warning: '浏览器预览不请求交易所官方财务数据。',
      source: {
        name: identity.market === 'US' ? 'SEC Company Facts' : 'HKEXnews',
        url: identity.market === 'US' ? 'https://www.sec.gov/' : 'https://www.hkexnews.hk/'
      },
      periods: []
    }
  },
  async generateCompanyReportSummary(report) {
    return {
      reportId: report.id,
      code: report.code,
      content:
        '演示总结：公司主营业务保持稳定，请结合报告原文核对收入利润、经营现金流、资产负债变化及风险提示。',
      generatedAt: new Date().toISOString(),
      providerId: 'demo',
      model: 'demo'
    }
  },
  async openCompanyReport(url) {
    window.open(url, '_blank', 'noopener,noreferrer')
  },
  async getShareholderSnapshot(quoteId) {
    return makeDemoShareholderSnapshot(quoteId)
  },
  async getValuationHistory(quoteId) {
    return {
      quoteId,
      fetchedAt: new Date().toISOString(),
      periodStart: '2021-08-05',
      periodEnd: '2026-08-05',
      priceEarningsRatioTtmValues: [8, 10, 12, 15, 18, 20, 24],
      priceBookRatioValues: [1, 1.2, 1.5, 1.8, 2.2, 2.8],
      priceCashFlowRatioTtmValues: [7, 9, 11, 13, 16, 18, 22]
    }
  },
  async refreshQuotes() {
    const state = loadDemoState()
    return makeDemoQuotes(demoQuoteStocks(state))
  },
  async refreshQuote() {
    const state = loadDemoState()
    return makeDemoQuotes(demoQuoteStocks(state))
  },
  async refreshQuotesByIds(quoteIds) {
    const state = loadDemoState()
    const requestedIds = new Set(quoteIds)
    const profileStocks = Object.values(state.stockTrackingProfiles).map((profile) => ({
      code: profile.code,
      name: profile.name,
      quoteId: profile.quoteId,
      marketLabel: profile.marketLabel,
      showInTaskbar: false,
      isPriority: false,
      showRadarSignals: false
    }))
    const requestableStocks = [
      ...new Map(
        [...state.watchlist, ...profileStocks].map((stock) => [stock.quoteId, stock])
      ).values()
    ]
    return makeDemoQuotes(requestableStocks.filter((stock) => requestedIds.has(stock.quoteId)))
  },
  async getKline(quoteId, period, limit, adjustment = 'forward') {
    return {
      ...makeDemoKline(quoteId, period, limit),
      adjustment: period === 'intraday' || period === 'fiveDay' ? 'none' : adjustment
    }
  },
  async getDailyMarketScanResult() {
    return DEMO_DAILY_MARKET_SCAN_RESULT
  },
  async getDailyMarketScanState() {
    return {
      running: false,
      progress: {
        stage: 'completed' as const,
        message: '已加载浏览器演示扫描结果。',
        completed: DEMO_DAILY_MARKET_SCAN_RESULT.activeCount,
        total: DEMO_DAILY_MARKET_SCAN_RESULT.activeCount
      },
      error: null
    }
  },
  async runDailyMarketScan() {
    return DEMO_DAILY_MARKET_SCAN_RESULT
  },
  async saveChipDistributionCache(entry) {
    localStorage.setItem(`jianzhang-chip-distribution-${entry.quoteId}`, JSON.stringify(entry))
    return entry
  },
  async getOrderBook(quoteId) {
    return makeDemoOrderBook(quoteId)
  },
  async getFundsFlow(quoteId) {
    return makeDemoFundsFlow(quoteId)
  },
  async getSectorIndex(quoteId) {
    return makeDemoSectorIndex(quoteId)
  },
  async refreshTradingCalendar() {
    throw new Error('交易日历在线刷新仅在 Windows 桌面版中可用')
  },
  async refreshExchangeRates() {
    throw new Error('官方汇率在线刷新仅在 Windows 桌面版中可用')
  },
  async saveState(state) {
    const normalized = normalizeAccountState(state)
    normalized.revision = (state.revision ?? 0) + 1
    normalized.watchlist = updateStopLossReferences(
      normalized,
      makeDemoQuotes(normalized.watchlist)
    )
    localStorage.setItem('jianzhang-demo-state-v1', JSON.stringify(normalized))
    return normalized
  },
  async getCompletionNotifications() {
    const saved = localStorage.getItem('jianzhang-completion-notifications-v1')
    return saved
      ? normalizeDemoCompletionNotifications(JSON.parse(saved) as AppCompletionNotification[])
      : []
  },
  async saveCompletionNotifications(notifications) {
    const saved = normalizeDemoCompletionNotifications(notifications)
    localStorage.setItem('jianzhang-completion-notifications-v1', JSON.stringify(saved))
    return saved
  },
  async exportConfig(state) {
    const fileName = demoConfigFileName()
    const blob = new Blob(
      [JSON.stringify(createUserDataBackupDocument(state, 'browser-preview', [], {}), null, 2)],
      {
        type: 'application/json'
      }
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = fileName
    link.click()
    URL.revokeObjectURL(link.href)
    return { canceled: false, filePath: fileName }
  },
  async importConfig() {
    return new Promise<ConfigImportResult>((resolve, reject) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.json,application/json'
      input.onchange = () => {
        const file = input.files?.[0]
        if (!file) {
          resolve({ canceled: true })
          return
        }
        file
          .text()
          .then((content) => {
            const value = JSON.parse(content) as { format?: unknown }
            if (value?.format === JIANZHANG_USER_DATA_BACKUP_FORMAT) {
              const backup = parseUserDataBackupDocument(value)
              resolve({
                canceled: false,
                filePath: file.name,
                state: backup.state,
                backupSummary: {
                  applicationVersion: backup.applicationVersion,
                  exportedAt: backup.exportedAt,
                  fileCount: backup.files.length,
                  apiKeyCount: Object.keys(backup.aiApiKeys).length
                }
              })
              return
            }
            resolve({
              canceled: false,
              filePath: file.name,
              state: parseConfigDocument(value)
            })
          })
          .catch(reject)
      }
      input.click()
    })
  },
  async applyConfigImport() {},
  async getCacheSummary(): Promise<CacheSummary> {
    return {
      generatedAt: new Date().toISOString(),
      categories: []
    }
  },
  async clearCaches(categoryIds: CacheCategoryId[]): Promise<CacheClearResult> {
    return {
      categoryIds,
      clearedFileCount: 0,
      clearedBytes: 0,
      webCacheCleared: false,
      failedPaths: []
    }
  },
  async clearStockCaches(_quoteId, categoryIds) {
    return {
      cleared: [],
      failed: categoryIds.map((id) => ({ id, message: '演示模式没有可清理的本地缓存' }))
    }
  },
  async getGistSyncSettings() {
    return {
      connectionAvailable: false,
      connected: false,
      hasStoredPassword: false,
      syncPasswordReady: false,
      requiresRemoteRestore: false
    }
  },
  async startGitHubLogin() {
    throw new Error('GitHub 网页授权仅在 Windows 桌面版中可用')
  },
  async completeGitHubLogin() {
    throw new Error('GitHub 网页授权仅在 Windows 桌面版中可用')
  },
  async openGiteeTokenPage() {
    throw new Error('Gitee Gist 同步仅在桌面版中可用')
  },
  async connectGiteeGist() {
    throw new Error('Gitee Gist 同步仅在桌面版中可用')
  },
  async refreshSyncGist() {
    throw new Error('Gist 同步仅在桌面版中可用')
  },
  async getGistSyncPassword() {
    return null
  },
  async generateGistSyncPassword() {
    throw new Error('同步密钥生成仅在 Windows 桌面版中可用')
  },
  async saveGistSyncPassword() {
    throw new Error('Gist 同步仅在桌面版中可用')
  },
  async disconnectSyncGist() {
    return {
      connectionAvailable: false,
      connected: false,
      hasStoredPassword: false,
      syncPasswordReady: false,
      requiresRemoteRestore: false
    }
  },
  async uploadUserDataToGist() {
    throw new Error('Gist 同步仅在桌面版中可用')
  },
  async downloadUserDataFromGist() {
    throw new Error('Gist 同步仅在桌面版中可用')
  },
  async applyGistRestore() {
    throw new Error('Gist 同步仅在桌面版中可用')
  },
  setBusyGistProviders() {},
  onTrayGistFinished: noSubscribe,
  notifyGistSyncProblem() {},
  async hideWindow() {},
  async quitApp() {},
  async getStopLossSnapshots() {
    const state = loadDemoState()
    return evaluateStopLosses(state, makeDemoQuotes(state.watchlist))
  },
  onStopLossUpdated(callback) {
    let active = true
    const publish = () => {
      if (active) {
        const state = loadDemoState()
        callback(evaluateStopLosses(state, makeDemoQuotes(state.watchlist)))
      }
    }
    const timer = window.setInterval(publish, 1000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  },
  onQuotesUpdated: noSubscribe,
  onStateUpdated: noSubscribe,
  onTaskbarLayout: noSubscribe,
  onTaskbarTooltipStock: noSubscribe,
  onSelectStock: noSubscribe,
  onDataError: noSubscribe,
  onEastmoneyVerified: noSubscribe,
  onOptionalModulesStateUpdated: noSubscribe,
  onDividendFinancingUpdateProgress: noSubscribe,
  onDividendFinancingStateUpdated: noSubscribe,
  onFundamentalUpdateProgress: noSubscribe,
  onFundamentalStateUpdated: noSubscribe,
  onDailyMarketScanProgress: noSubscribe
}

const desktopApi = window.stockApi ? createStateClient(window.stockApi) : undefined
export const isDesktopRuntime = Boolean(window.stockApi)
export const initialState = normalizeAccountState(
  import.meta.env.PROD ? DESKTOP_INITIAL_STATE : DEFAULT_STATE
)
export const dataCenter = createDataCenter(
  import.meta.env.PROD ? desktopApi! : (desktopApi ?? demoApi),
  initialState
)
export const stockApi: StockDesktopApi = dataCenter.api

if (import.meta.hot) import.meta.hot.dispose(() => dataCenter.dispose())

let initialBootstrapPromise: Promise<BootstrapResult> | null = null

export function getInitialBootstrap(): Promise<BootstrapResult> {
  if (!initialBootstrapPromise) {
    initialBootstrapPromise = stockApi.getBootstrap().catch((reason) => {
      initialBootstrapPromise = null
      throw reason
    })
  }
  return initialBootstrapPromise
}
