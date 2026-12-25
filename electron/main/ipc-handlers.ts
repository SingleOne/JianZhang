import {
  app,
  dialog,
  ipcMain,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteFileSync } from './file-storage'
import {
  applyTAlertTriggersToAccounts,
  type TriggeredTFloatingProfitAlert
} from '../../src/lib/t-alerts'
import { applyStockAlertTriggers, type TriggeredStockAlert } from '../../src/lib/stock-alerts'
import { evaluateStopLosses, updateStopLossReferences } from '../../src/shared/stop-loss'
import { parseConfigDocument } from '../../src/shared/config'
import {
  applyAppStateUpdate,
  createAppStateUpdate,
  type AppStateUpdate
} from '../../src/shared/state-changes'
import type { StockCacheCategoryId, StockCacheClearResult } from '../../src/shared/stock-cache'
import {
  JIANZHANG_USER_DATA_BACKUP_FORMAT,
  type JianzhangUserDataBackupDocument
} from '../../src/shared/user-data-backup'
import type {
  AppState,
  AppCompletionNotification,
  CacheCategoryId,
  CacheClearResult,
  CacheSummary,
  ChipDistributionCacheEntry,
  CompanyReportItem,
  CompanyReportLibraryResult,
  CompanyReportSummary,
  CorporateActionCandidate,
  CorporateActionImpactPreview,
  CorporateActionListResult,
  CorporateActionPreviewRequest,
  CorporateActionRecord,
  CorporateActionSummary,
  DataSnapshotRuntimeState,
  DailyMarketScanResult,
  DailyMarketScanState,
  DividendFinancingChangeReport,
  DividendFinancingOverview,
  DividendFinancingSnapshot,
  DividendFinancingUpdateResult,
  ExchangeRateSettings,
  FundamentalChangeReport,
  FundamentalOverview,
  FundamentalSnapshot,
  FundamentalStockUpdateResult,
  FundamentalUpdateResult,
  GlobalFundamentalSnapshot,
  FundsFlowResult,
  GitHubDeviceAuthorization,
  GitHubLoginResult,
  GistSyncBackupSource,
  GistSyncProvider,
  GistSyncSettings,
  GistSyncUploadResult,
  KlineAdjustment,
  KlinePeriod,
  KlineResult,
  ManualCorporateActionRequest,
  OptionalModuleId,
  OptionalModulesState,
  PortfolioLedgerEntry,
  ReversalLedgerEntry,
  SearchResult,
  SectorIndexResult,
  ShareholderSnapshot,
  StockOrderBook,
  StockQuote,
  StockTrackingArchiveIndex,
  StockTrackingArchiveMutationResult,
  StockTrackingProfile,
  StockValuationHistory,
  TaskbarLayout,
  TaskbarTooltipAnchor,
  TradingCalendarSettings,
  TTradingAccount,
  UserDataBackupSummary
} from '../../src/shared/types'

export interface IpcHandlerDependencies {
  waitForStartupRender: () => Promise<void>
  isTrayGistBusy: () => boolean
  getState: () => AppState
  setState: (state: AppState) => void
  normalizeState: (state: AppState, previous?: AppState) => AppState
  assertStateRevision: (state: AppState) => void
  persistState: () => void
  getQuotes: () => StockQuote[]
  getStartupWarning: () => string | undefined
  getStockTrackingArchiveIndex: () => StockTrackingArchiveIndex
  getStockTrackingArchiveCycle: (quoteId: string, cycleId: string) => StockTrackingProfile
  archiveStockTrackingCycle: (
    state: AppState,
    profile: StockTrackingProfile,
    deletePreviousArchives: boolean
  ) => StockTrackingArchiveMutationResult
  deleteStockTrackingArchiveCycle: (quoteId: string, cycleId: string) => StockTrackingArchiveIndex
  deleteAllStockTrackingArchives: (quoteId: string) => StockTrackingArchiveIndex
  getOptionalModulesState: () => OptionalModulesState
  waitForOptionalModule: (moduleId: OptionalModuleId) => Promise<void>
  getTaskbarLayout: () => TaskbarLayout
  getTaskbarTooltipQuoteId: () => string | null
  resizeTaskbarTicker: (width: number, height: number) => void
  setTaskbarTooltip: (anchor: TaskbarTooltipAnchor | null) => void
  resizeTaskbarTooltip: (height: number) => void
  getMainWindow: () => BrowserWindow | null
  searchStocks: (query: string) => Promise<SearchResult[]>
  getMarketChangeDistribution: (
    forceRefresh?: boolean
  ) => Promise<import('../../src/shared/market-change-distribution').MarketChangeDistribution>
  getMarketFundsFlow: (
    forceRefresh?: boolean
  ) => Promise<import('../../src/shared/market-funds-flow').MarketFundsFlow>
  getIndustryFundsFlow: (
    forceRefresh?: boolean
  ) => Promise<import('../../src/shared/market-funds-flow').IndustryFundsFlow>
  getMarketTurnoverHistory: (
    forceRefresh?: boolean
  ) => Promise<import('../../src/shared/market-funds-flow').MarketTurnoverHistory>
  getDividendFinancingOverview: (codes: string[]) => DividendFinancingOverview | null
  getDividendFinancingSnapshot: () => Promise<DividendFinancingSnapshot | null>
  getDividendFinancingState: () => DataSnapshotRuntimeState
  getDividendFinancingChangeReport: () => DividendFinancingChangeReport | null
  runDividendFinancingUpdate: () => Promise<DividendFinancingUpdateResult>
  getFundamentalOverview: (codes: string[]) => FundamentalOverview | null
  getFundamentalSnapshot: () => Promise<FundamentalSnapshot | null>
  getFundamentalState: () => DataSnapshotRuntimeState
  getFundamentalChangeReport: () => FundamentalChangeReport | null
  runFundamentalUpdate: () => Promise<FundamentalUpdateResult>
  runFundamentalStockUpdate: (code: string) => Promise<FundamentalStockUpdateResult>
  getCompanyReports: (
    quoteId: string,
    forceRefresh?: boolean
  ) => Promise<CompanyReportLibraryResult>
  getGlobalFundamentals: (
    quoteId: string,
    forceRefresh?: boolean
  ) => Promise<GlobalFundamentalSnapshot>
  generateCompanyReportSummary: (report: CompanyReportItem) => Promise<CompanyReportSummary>
  openCompanyReport: (url: string) => Promise<void>
  listCorporateActions: (
    quoteId: string,
    forceRefresh?: boolean
  ) => Promise<CorporateActionListResult>
  generateCorporateActionSummary: (
    candidate: CorporateActionCandidate
  ) => Promise<CorporateActionSummary>
  previewCorporateAction: (
    request: CorporateActionPreviewRequest
  ) => Promise<CorporateActionImpactPreview>
  ignoreCorporateAction: (candidate: CorporateActionCandidate) => CorporateActionRecord
  reverseCorporateAction: (
    candidate: CorporateActionCandidate,
    account: TTradingAccount
  ) => ReversalLedgerEntry[]
  createManualCorporateAction: (
    request: ManualCorporateActionRequest,
    account: TTradingAccount
  ) => { candidate: CorporateActionCandidate; preview: CorporateActionImpactPreview }
  openCorporateAction: (url: string) => Promise<void>
  listPortfolioLedger: (account: TTradingAccount) => PortfolioLedgerEntry[]
  getShareholderSnapshot: (quoteId: string, forceRefresh?: boolean) => Promise<ShareholderSnapshot>
  getValuationHistory: (quoteId: string) => Promise<StockValuationHistory>
  refreshQuotes: (reason?: string) => Promise<StockQuote[]>
  refreshQuotesAutomatically: (reason: string) => Promise<StockQuote[]>
  refreshStock: (quoteId: string, reason?: string) => Promise<StockQuote[]>
  refreshStocks: (quoteIds: string[], reason?: string) => Promise<StockQuote[]>
  captureStockTrackingMetrics: () => Promise<void>
  restartQuoteSchedule: () => void
  primeSectorBindings: (refreshWhenReady: boolean) => Promise<void>
  getKline: (
    quoteId: string,
    period: KlinePeriod,
    limit?: number,
    adjustment?: KlineAdjustment
  ) => Promise<KlineResult>
  getDailyMarketScanResult: () => DailyMarketScanResult | null
  getDailyMarketScanState: () => DailyMarketScanState
  runDailyMarketScan: () => Promise<DailyMarketScanResult>
  saveChipDistributionCache: (entry: ChipDistributionCacheEntry) => ChipDistributionCacheEntry
  getOrderBook: (quoteId: string) => Promise<StockOrderBook>
  getFundsFlow: (quoteId: string) => Promise<FundsFlowResult>
  getSectorIndex: (quoteId: string) => Promise<SectorIndexResult>
  refreshTradingCalendar: () => Promise<TradingCalendarSettings>
  refreshExchangeRates: () => Promise<ExchangeRateSettings>
  getCompletionNotifications: () => AppCompletionNotification[]
  saveCompletionNotifications: (
    notifications: AppCompletionNotification[]
  ) => AppCompletionNotification[]
  getCacheSummary: () => Promise<CacheSummary>
  clearCaches: (categoryIds: CacheCategoryId[]) => Promise<CacheClearResult>
  clearStockCaches: (
    quoteId: string,
    categoryIds: StockCacheCategoryId[]
  ) => Promise<StockCacheClearResult>
  createUserDataBackup: (
    state: AppState,
    applicationVersion: string
  ) => JianzhangUserDataBackupDocument
  prepareUserDataBackup: (value: unknown) => {
    importId: string
    state: AppState
    summary: UserDataBackupSummary
  }
  applyUserDataBackup: (importId: string) => void
  getGistSyncSettings: (provider: GistSyncProvider) => GistSyncSettings
  startGitHubLogin: () => Promise<GitHubDeviceAuthorization>
  completeGitHubLogin: (loginId: string) => Promise<GitHubLoginResult>
  openGiteeTokenPage: () => Promise<void>
  connectGiteeGist: (token: string) => Promise<GistSyncSettings>
  refreshSyncGist: (provider: GistSyncProvider) => Promise<GistSyncSettings>
  getGistSyncPassword: (provider: GistSyncProvider) => string | null
  generateGistSyncPassword: () => string
  saveGistSyncPassword: (provider: GistSyncProvider, password: string) => Promise<GistSyncSettings>
  disconnectSyncGist: (provider: GistSyncProvider) => GistSyncSettings
  uploadUserDataToGist: (
    provider: GistSyncProvider,
    expectedRemoteVersion: string | null
  ) => Promise<GistSyncUploadResult>
  downloadUserDataFromGist: (provider: GistSyncProvider) => Promise<{
    importId: string
    state: AppState
    summary: UserDataBackupSummary
    gistSource: GistSyncBackupSource
  }>
  applyGistRestore: (importId: string, source: GistSyncBackupSource) => Promise<void>
  clearInactiveFiveLevelAlerts: () => boolean
  sendToWindows: (channel: string, payload: unknown) => void
  syncWindowSurfaces: () => void
  showStockAlertNotification: (alert: TriggeredStockAlert) => void
  showTFloatingProfitAlertNotification: (alert: TriggeredTFloatingProfitAlert) => void
  hideMainWindow: () => void
  showMainWindow: (quoteId?: string) => void
  closeMenuBarPanel: () => void
  resizeMenuBarPanel: (height: number) => void
  restart: () => void
  quit: () => void
}

const CHANNELS = [
  'app:show',
  'menu-bar:close',
  'menu-bar:resize',
  'app:bootstrap',
  'tracking:archive-cycle:get',
  'tracking:archive',
  'tracking:archive-cycle:delete',
  'tracking:archives:delete-all',
  'app:optional-modules:get',
  'app:optional-module:wait',
  'taskbar:layout:get',
  'taskbar:ticker:resize',
  'taskbar:tooltip:get',
  'taskbar:tooltip:set',
  'taskbar:tooltip:resize',
  'stocks:search',
  'market-change-distribution:get',
  'market-funds-flow:get',
  'industry-funds-flow:get',
  'market-turnover-history:get',
  'dividend-financing:overview:get',
  'dividend-financing:get',
  'dividend-financing:state:get',
  'dividend-financing:changes:get',
  'dividend-financing:update',
  'fundamentals:get',
  'fundamentals:overview:get',
  'fundamentals:state:get',
  'fundamentals:changes:get',
  'fundamentals:update',
  'fundamentals:stock:update',
  'global-fundamentals:get',
  'company-reports:get',
  'company-reports:summary:generate',
  'company-reports:open',
  'corporate-actions:list',
  'corporate-actions:refresh',
  'corporate-actions:summary:generate',
  'corporate-actions:preview',
  'corporate-actions:confirm',
  'corporate-actions:ignore',
  'corporate-actions:reverse',
  'corporate-actions:manual',
  'corporate-actions:open',
  'portfolio-ledger:list',
  'shareholders:get',
  'valuation-history:get',
  'quotes:refresh',
  'quotes:refresh-one',
  'quotes:refresh-by-ids',
  'kline:get',
  'daily-market-scan:get',
  'daily-market-scan:state:get',
  'daily-market-scan:run',
  'chip-distribution:cache:save',
  'order-book:get',
  'funds-flow:get',
  'sector-index:get',
  'trading-calendar:refresh',
  'exchange-rates:refresh',
  'state:save',
  'stop-loss:get',
  'completion-notifications:get',
  'completion-notifications:save',
  'cache:summary',
  'cache:clear',
  'stock-cache:clear',
  'config:export',
  'config:import',
  'config:import:apply',
  'gist-sync:settings:get',
  'gist-sync:github:login:start',
  'gist-sync:github:login:complete',
  'gist-sync:gitee:token:open',
  'gist-sync:gitee:connect',
  'gist-sync:refresh',
  'gist-sync:password:get',
  'gist-sync:password:generate',
  'gist-sync:password:save',
  'gist-sync:disconnect',
  'gist-sync:upload',
  'gist-sync:download',
  'gist-sync:restore-apply',
  'app:hide',
  'app:quit'
] as const

function configTimestamp(): string {
  const now = new Date()
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, '0')))
    .join('-')
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
  return `${date}-${time}`
}

export function registerIpcHandlers(dependencies: IpcHandlerDependencies) {
  // Local bootstrap and window controls must remain available while renderers prepare the UI.
  const startupChannels = new Set([
    'app:bootstrap',
    'app:show',
    'app:hide',
    'app:quit',
    'menu-bar:close',
    'menu-bar:resize',
    'taskbar:layout:get',
    'taskbar:ticker:resize',
    'taskbar:tooltip:get',
    'taskbar:tooltip:set',
    'taskbar:tooltip:resize'
  ])
  // The settings window also reports its busy state while waiting for confirmation.
  // Cover the IPC call itself before React has published that state.
  const backupChannels = new Set([
    'config:import',
    'config:import:apply',
    'config:export',
    'gist-sync:upload',
    'gist-sync:download',
    'gist-sync:restore-apply'
  ])
  let activeBackups = 0
  let restartPending = false
  const scheduleRestoreRestart = () => {
    restartPending = true
    setTimeout(dependencies.restart, 300)
  }
  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!startupChannels.has(channel)) await dependencies.waitForStartupRender()
      const backup = backupChannels.has(channel)
      if (
        (backup || (channel.startsWith('gist-sync:') && !channel.endsWith(':get'))) &&
        dependencies.isTrayGistBusy()
      ) {
        throw new Error('请先完成托盘中的 Gist 同步操作')
      }
      if (!backup) return listener(event, ...args)
      activeBackups += 1
      try {
        return await listener(event, ...args)
      } finally {
        activeBackups -= 1
      }
    })
  }
  handle('app:show', (_event, quoteId?: string) => {
    dependencies.showMainWindow(typeof quoteId === 'string' ? quoteId : undefined)
  })
  handle('menu-bar:close', () => dependencies.closeMenuBarPanel())
  handle('menu-bar:resize', (_event, height: number) => {
    if (Number.isFinite(height)) dependencies.resizeMenuBarPanel(height)
  })
  handle('app:bootstrap', async (_event, knownRevision?: number) => ({
    state:
      typeof knownRevision === 'number' && knownRevision === dependencies.getState().revision
        ? undefined
        : dependencies.getState(),
    trackingArchiveIndex: dependencies.getStockTrackingArchiveIndex(),
    quotes: dependencies.getQuotes(),
    source: 'eastmoney' as const,
    warning: dependencies.getStartupWarning()
  }))
  handle('tracking:archive-cycle:get', (_event, quoteId: string, cycleId: string) =>
    dependencies.getStockTrackingArchiveCycle(quoteId, cycleId)
  )
  handle(
    'tracking:archive',
    (
      _event,
      update: AppStateUpdate,
      profile: StockTrackingProfile,
      deletePreviousArchives: boolean
    ) => {
      const currentState = dependencies.getState()
      const nextState = applyAppStateUpdate(currentState, update)
      dependencies.assertStateRevision(nextState)
      const result = dependencies.archiveStockTrackingCycle(
        nextState,
        profile,
        deletePreviousArchives
      )
      dependencies.sendToWindows('state:updated', result.state)
      dependencies.syncWindowSurfaces()
      return {
        update: createAppStateUpdate(currentState, result.state),
        archiveIndex: result.archiveIndex
      }
    }
  )
  handle('tracking:archive-cycle:delete', (_event, quoteId: string, cycleId: string) =>
    dependencies.deleteStockTrackingArchiveCycle(quoteId, cycleId)
  )
  handle('tracking:archives:delete-all', (_event, quoteId: string) =>
    dependencies.deleteAllStockTrackingArchives(quoteId)
  )
  handle('app:optional-modules:get', () => dependencies.getOptionalModulesState())
  handle('app:optional-module:wait', (_event, moduleId: OptionalModuleId) =>
    dependencies.waitForOptionalModule(moduleId)
  )
  handle('taskbar:layout:get', () => dependencies.getTaskbarLayout())
  handle('taskbar:ticker:resize', (_event, width: number, height: number) =>
    dependencies.resizeTaskbarTicker(width, height)
  )
  handle('taskbar:tooltip:get', () => dependencies.getTaskbarTooltipQuoteId())
  handle('taskbar:tooltip:set', (_event, anchor: TaskbarTooltipAnchor | null) =>
    dependencies.setTaskbarTooltip(anchor)
  )
  handle('taskbar:tooltip:resize', (_event, height: number) =>
    dependencies.resizeTaskbarTooltip(height)
  )
  handle('stocks:search', (_event, query: string) => dependencies.searchStocks(query))
  handle('market-change-distribution:get', (_event, forceRefresh?: boolean) =>
    dependencies.getMarketChangeDistribution(forceRefresh === true)
  )
  handle('market-funds-flow:get', (_event, forceRefresh?: boolean) =>
    dependencies.getMarketFundsFlow(forceRefresh === true)
  )
  handle('industry-funds-flow:get', (_event, forceRefresh?: boolean) =>
    dependencies.getIndustryFundsFlow(forceRefresh === true)
  )
  handle('market-turnover-history:get', (_event, forceRefresh?: boolean) =>
    dependencies.getMarketTurnoverHistory(forceRefresh === true)
  )
  handle('dividend-financing:overview:get', (_event, codes: string[]) =>
    dependencies.getDividendFinancingOverview(codes)
  )
  handle('dividend-financing:get', () => dependencies.getDividendFinancingSnapshot())
  handle('dividend-financing:state:get', () => dependencies.getDividendFinancingState())
  handle('dividend-financing:changes:get', () => dependencies.getDividendFinancingChangeReport())
  handle('dividend-financing:update', () => dependencies.runDividendFinancingUpdate())
  handle('fundamentals:overview:get', (_event, codes: string[]) =>
    dependencies.getFundamentalOverview(codes)
  )
  handle('fundamentals:get', () => dependencies.getFundamentalSnapshot())
  handle('fundamentals:state:get', () => dependencies.getFundamentalState())
  handle('fundamentals:changes:get', () => dependencies.getFundamentalChangeReport())
  handle('fundamentals:update', () => dependencies.runFundamentalUpdate())
  handle('fundamentals:stock:update', (_event, code: string) =>
    dependencies.runFundamentalStockUpdate(code)
  )
  handle('company-reports:get', (_event, quoteId: string, forceRefresh?: boolean) =>
    dependencies.getCompanyReports(quoteId, forceRefresh)
  )
  handle('global-fundamentals:get', (_event, quoteId: string, forceRefresh?: boolean) =>
    dependencies.getGlobalFundamentals(quoteId, forceRefresh)
  )
  handle('company-reports:summary:generate', (_event, report: CompanyReportItem) =>
    dependencies.generateCompanyReportSummary(report)
  )
  handle('company-reports:open', (_event, url: string) => dependencies.openCompanyReport(url))
  handle('corporate-actions:list', (_event, quoteId: string) =>
    dependencies.listCorporateActions(quoteId)
  )
  handle('corporate-actions:refresh', (_event, quoteId: string) =>
    dependencies.listCorporateActions(quoteId, true)
  )
  handle('corporate-actions:summary:generate', (_event, candidate: CorporateActionCandidate) =>
    dependencies.generateCorporateActionSummary(candidate)
  )
  handle('corporate-actions:preview', (_event, request: CorporateActionPreviewRequest) =>
    dependencies.previewCorporateAction(request)
  )
  handle('corporate-actions:confirm', (_event, request: CorporateActionPreviewRequest) =>
    dependencies.previewCorporateAction(request)
  )
  handle('corporate-actions:ignore', (_event, candidate: CorporateActionCandidate) =>
    dependencies.ignoreCorporateAction(candidate)
  )
  handle(
    'corporate-actions:reverse',
    (_event, candidate: CorporateActionCandidate, account: TTradingAccount) =>
      dependencies.reverseCorporateAction(candidate, account)
  )
  handle(
    'corporate-actions:manual',
    (_event, request: ManualCorporateActionRequest, account: TTradingAccount) =>
      dependencies.createManualCorporateAction(request, account)
  )
  handle('corporate-actions:open', (_event, url: string) => dependencies.openCorporateAction(url))
  handle('portfolio-ledger:list', (_event, account: TTradingAccount) =>
    dependencies.listPortfolioLedger(account)
  )
  handle('shareholders:get', (_event, quoteId: string, forceRefresh?: boolean) =>
    dependencies.getShareholderSnapshot(quoteId, forceRefresh)
  )
  handle('valuation-history:get', (_event, quoteId: string) =>
    dependencies.getValuationHistory(quoteId)
  )
  handle('quotes:refresh', () => dependencies.refreshQuotes())
  handle('quotes:refresh-one', (_event, quoteId: string) => dependencies.refreshStock(quoteId))
  handle('quotes:refresh-by-ids', (_event, quoteIds: string[]) =>
    dependencies.refreshStocks(quoteIds, 'tracking-review')
  )
  handle(
    'kline:get',
    (_event, quoteId: string, period: KlinePeriod, limit?: number, adjustment?: KlineAdjustment) =>
      dependencies.getKline(quoteId, period, limit, adjustment)
  )
  handle('daily-market-scan:get', () => dependencies.getDailyMarketScanResult())
  handle('daily-market-scan:state:get', () => dependencies.getDailyMarketScanState())
  handle('daily-market-scan:run', () => dependencies.runDailyMarketScan())
  handle('chip-distribution:cache:save', (_event, entry: ChipDistributionCacheEntry) =>
    dependencies.saveChipDistributionCache(entry)
  )
  handle('order-book:get', (_event, quoteId: string) => dependencies.getOrderBook(quoteId))
  handle('funds-flow:get', (_event, quoteId: string) => dependencies.getFundsFlow(quoteId))
  handle('sector-index:get', (_event, quoteId: string) => dependencies.getSectorIndex(quoteId))
  handle('trading-calendar:refresh', () => dependencies.refreshTradingCalendar())
  handle('exchange-rates:refresh', () => dependencies.refreshExchangeRates())
  handle('stop-loss:get', () =>
    evaluateStopLosses(dependencies.getState(), dependencies.getQuotes())
  )
  handle('state:save', async (_event, update: AppStateUpdate) => {
    const currentState = dependencies.getState()
    const nextState = applyAppStateUpdate(currentState, update)
    dependencies.assertStateRevision(nextState)
    const normalizedState = dependencies.normalizeState(nextState, currentState)
    const refreshSettingsChanged =
      currentState.settings.autoRefreshQuotes !== normalizedState.settings.autoRefreshQuotes ||
      currentState.settings.autoRefreshQuoteScope !==
        normalizedState.settings.autoRefreshQuoteScope ||
      currentState.settings.priorityRefreshSeconds !==
        normalizedState.settings.priorityRefreshSeconds ||
      currentState.settings.regularRefreshSeconds !== normalizedState.settings.regularRefreshSeconds
    const marketIndicesChanged =
      currentState.settings.marketIndexIds.join(',') !==
      normalizedState.settings.marketIndexIds.join(',')
    const startWithWindowsChanged =
      currentState.settings.startWithWindows !== normalizedState.settings.startWithWindows
    const watchedStocksChanged =
      currentState.watchlist.length !== normalizedState.watchlist.length ||
      currentState.watchlist.some(
        (stock) =>
          !normalizedState.watchlist.some((nextStock) => nextStock.quoteId === stock.quoteId)
      )
    const priorityChanged = currentState.watchlist.some(
      (stock) =>
        normalizedState.watchlist.find((nextStock) => nextStock.quoteId === stock.quoteId)
          ?.isPriority !== stock.isPriority
    )
    const tAlertUpdate = applyTAlertTriggersToAccounts(
      normalizedState.stockTradingBooks,
      dependencies.getQuotes(),
      normalizedState.watchlist,
      normalizedState
    )
    const stockAlertUpdate = applyStockAlertTriggers(
      normalizedState.watchlist,
      dependencies.getQuotes(),
      tAlertUpdate.accounts,
      normalizedState.settings.exchangeRates,
      normalizedState.portfolioPerformanceAdjustments ?? {}
    )
    const savedState = {
      ...normalizedState,
      watchlist: updateStopLossReferences(
        { ...normalizedState, watchlist: stockAlertUpdate.watchlist },
        dependencies.getQuotes()
      ),
      stockTradingBooks: tAlertUpdate.accounts
    }
    dependencies.setState(savedState)
    const fiveLevelAlertsCleared = dependencies.clearInactiveFiveLevelAlerts()
    dependencies.persistState()
    if (startWithWindowsChanged) {
      app.setLoginItemSettings({ openAtLogin: savedState.settings.startWithWindows })
    }
    if (refreshSettingsChanged) dependencies.restartQuoteSchedule()
    dependencies.sendToWindows('state:updated', savedState)
    if (fiveLevelAlertsCleared) {
      dependencies.sendToWindows('quotes:updated', dependencies.getQuotes())
    }
    dependencies.syncWindowSurfaces()
    void dependencies.captureStockTrackingMetrics()
    if (watchedStocksChanged) void dependencies.primeSectorBindings(true)
    if (marketIndicesChanged) void dependencies.refreshQuotes('state-change:indices')
    else if (priorityChanged) {
      void dependencies.refreshQuotesAutomatically('state-change:watchlist')
    }
    stockAlertUpdate.triggered.forEach(dependencies.showStockAlertNotification)
    tAlertUpdate.triggered.forEach(dependencies.showTFloatingProfitAlertNotification)
    return createAppStateUpdate(currentState, savedState)
  })
  handle('completion-notifications:get', () => dependencies.getCompletionNotifications())
  handle('completion-notifications:save', (_event, notifications: AppCompletionNotification[]) =>
    dependencies.saveCompletionNotifications(notifications)
  )
  handle('cache:summary', () => dependencies.getCacheSummary())
  handle('cache:clear', (_event, categoryIds: CacheCategoryId[]) =>
    dependencies.clearCaches(categoryIds)
  )
  handle('stock-cache:clear', (_event, quoteId: string, categoryIds: StockCacheCategoryId[]) =>
    dependencies.clearStockCaches(quoteId, categoryIds)
  )
  handle('config:export', async (_event, _stateToExport: AppState) => {
    const options: SaveDialogOptions = {
      title: '导出见涨用户数据',
      defaultPath: join(app.getPath('documents'), `见涨-用户数据-${configTimestamp()}.json`),
      filters: [{ name: '见涨用户数据备份', extensions: ['json'] }]
    }
    const mainWindow = dependencies.getMainWindow()
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { canceled: true }

    const document = dependencies.createUserDataBackup(
      dependencies.normalizeState(dependencies.getState()),
      app.getVersion()
    )
    atomicWriteFileSync(result.filePath, JSON.stringify(document, null, 2))
    return {
      canceled: false,
      filePath: result.filePath,
      fileCount: document.files.length,
      apiKeyCount: Object.keys(document.aiApiKeys).length
    }
  })
  handle('config:import', async () => {
    const options: OpenDialogOptions = {
      title: '导入见涨用户数据',
      properties: ['openFile'],
      filters: [{ name: '见涨用户数据或旧版配置', extensions: ['json'] }]
    }
    const mainWindow = dependencies.getMainWindow()
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return { canceled: true }

    const value = JSON.parse(readFileSync(filePath, 'utf8')) as { format?: unknown }
    if (value?.format === JIANZHANG_USER_DATA_BACKUP_FORMAT) {
      const prepared = dependencies.prepareUserDataBackup(value)
      return {
        canceled: false,
        filePath,
        state: prepared.state,
        importId: prepared.importId,
        backupSummary: prepared.summary
      }
    }
    return { canceled: false, filePath, state: parseConfigDocument(value) }
  })
  handle('config:import:apply', (_event, importId: string) => {
    dependencies.applyUserDataBackup(importId)
    scheduleRestoreRestart()
  })
  handle('gist-sync:settings:get', (_event, provider: GistSyncProvider) =>
    dependencies.getGistSyncSettings(provider)
  )
  handle('gist-sync:github:login:start', () => dependencies.startGitHubLogin())
  handle('gist-sync:github:login:complete', (_event, loginId: string) =>
    dependencies.completeGitHubLogin(loginId)
  )
  handle('gist-sync:gitee:token:open', () => dependencies.openGiteeTokenPage())
  handle('gist-sync:gitee:connect', (_event, token: string) => dependencies.connectGiteeGist(token))
  handle('gist-sync:refresh', (_event, provider: GistSyncProvider) =>
    dependencies.refreshSyncGist(provider)
  )
  handle('gist-sync:password:get', (_event, provider: GistSyncProvider) =>
    dependencies.getGistSyncPassword(provider)
  )
  handle('gist-sync:password:generate', () => dependencies.generateGistSyncPassword())
  handle('gist-sync:password:save', (_event, provider: GistSyncProvider, password: string) =>
    dependencies.saveGistSyncPassword(provider, password)
  )
  handle('gist-sync:disconnect', (_event, provider: GistSyncProvider) =>
    dependencies.disconnectSyncGist(provider)
  )
  handle(
    'gist-sync:upload',
    (_event, provider: GistSyncProvider, expectedRemoteVersion: string | null) =>
      dependencies.uploadUserDataToGist(provider, expectedRemoteVersion)
  )
  handle('gist-sync:download', async (_event, provider: GistSyncProvider) => {
    const prepared = await dependencies.downloadUserDataFromGist(provider)
    return {
      canceled: false,
      state: prepared.state,
      importId: prepared.importId,
      backupSummary: prepared.summary,
      gistSource: prepared.gistSource
    }
  })
  handle(
    'gist-sync:restore-apply',
    async (_event, importId: string, source: GistSyncBackupSource) => {
      await dependencies.applyGistRestore(importId, source)
      scheduleRestoreRestart()
    }
  )
  handle('app:hide', () => dependencies.hideMainWindow())
  handle('app:quit', () => dependencies.quit())

  return {
    isBackupBusy: () => restartPending || activeBackups > 0,
    dispose() {
      for (const channel of CHANNELS) ipcMain.removeHandler(channel)
    }
  }
}
