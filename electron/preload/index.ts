import type { StopLossSnapshot } from '../../src/shared/stop-loss'
import { contextBridge, ipcRenderer } from 'electron'
import type {
  CacheCategoryId,
  CacheClearResult,
  CacheSummary,
  DataSnapshotRuntimeState,
  DailyMarketScanState,
  DividendFinancingUpdateProgress,
  FundamentalUpdateProgress,
  GistSyncProvider,
  OptionalModulesState,
  StockQuote,
  StockSelectionRequest,
  TaskbarLayout,
  TaskbarTooltipAnchor
} from '../../src/shared/types'
import type { AppStateUpdate, StockDesktopBridge } from '../../src/shared/state-changes'
import type { GistDialogBridge } from '../../src/shared/gist-confirmation'
import { installMarketInsightPreload } from '../../src/modules/market-insight/preload/register'
import { installAiPreload } from '../../src/modules/ai/preload/register'
import { installAiTAdvicePreload } from '../../src/modules/ai-t-advice/preload/register'
import type { StockCacheCategoryId, StockCacheClearResult } from '../../src/shared/stock-cache'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: StockDesktopBridge = {
  platform:
    process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'other',
  showMainWindow: (quoteId) => ipcRenderer.invoke('app:show', quoteId),
  closeMenuBarPanel: () => ipcRenderer.invoke('menu-bar:close'),
  resizeMenuBarPanel: (height) => ipcRenderer.invoke('menu-bar:resize', height),
  getBootstrap: (knownRevision) => ipcRenderer.invoke('app:bootstrap', knownRevision),
  notifyInitialRender: () => ipcRenderer.send('app:renderer-ready'),
  getStockTrackingArchiveCycle: (quoteId, cycleId) =>
    ipcRenderer.invoke('tracking:archive-cycle:get', quoteId, cycleId),
  archiveStockTrackingCycle: (state, profile, deletePreviousArchives) =>
    ipcRenderer.invoke('tracking:archive', state, profile, deletePreviousArchives),
  deleteStockTrackingArchiveCycle: (quoteId, cycleId) =>
    ipcRenderer.invoke('tracking:archive-cycle:delete', quoteId, cycleId),
  deleteAllStockTrackingArchives: (quoteId) =>
    ipcRenderer.invoke('tracking:archives:delete-all', quoteId),
  getOptionalModulesState: () => ipcRenderer.invoke('app:optional-modules:get'),
  getTaskbarLayout: () => ipcRenderer.invoke('taskbar:layout:get'),
  getTaskbarTooltipQuoteId: () => ipcRenderer.invoke('taskbar:tooltip:get'),
  setTaskbarProfitHovered: (hovered) => ipcRenderer.send('taskbar:profit-hover', hovered),
  resizeTaskbarTicker: (width, height) =>
    ipcRenderer.invoke('taskbar:ticker:resize', width, height),
  setTaskbarTooltip: (anchor: TaskbarTooltipAnchor | null) =>
    ipcRenderer.invoke('taskbar:tooltip:set', anchor),
  resizeTaskbarTooltip: (height) => ipcRenderer.invoke('taskbar:tooltip:resize', height),
  searchStocks: (query) => ipcRenderer.invoke('stocks:search', query),
  getMarketChangeDistribution: (forceRefresh) =>
    ipcRenderer.invoke('market-change-distribution:get', forceRefresh),
  getMarketFundsFlow: (forceRefresh) => ipcRenderer.invoke('market-funds-flow:get', forceRefresh),
  getIndustryFundsFlow: (forceRefresh) =>
    ipcRenderer.invoke('industry-funds-flow:get', forceRefresh),
  getMarketTurnoverHistory: (forceRefresh) =>
    ipcRenderer.invoke('market-turnover-history:get', forceRefresh),
  getDividendFinancingOverview: (codes) =>
    ipcRenderer.invoke('dividend-financing:overview:get', codes),
  getDividendFinancingSnapshot: () => ipcRenderer.invoke('dividend-financing:get'),
  getDividendFinancingState: () => ipcRenderer.invoke('dividend-financing:state:get'),
  getDividendFinancingChangeReport: () => ipcRenderer.invoke('dividend-financing:changes:get'),
  runDividendFinancingUpdate: () => ipcRenderer.invoke('dividend-financing:update'),
  getFundamentalOverview: (codes) => ipcRenderer.invoke('fundamentals:overview:get', codes),
  getFundamentalSnapshot: () => ipcRenderer.invoke('fundamentals:get'),
  getFundamentalState: () => ipcRenderer.invoke('fundamentals:state:get'),
  getFundamentalChangeReport: () => ipcRenderer.invoke('fundamentals:changes:get'),
  runFundamentalUpdate: () => ipcRenderer.invoke('fundamentals:update'),
  runFundamentalStockUpdate: (code) => ipcRenderer.invoke('fundamentals:stock:update', code),
  getCompanyReports: (quoteId, forceRefresh) =>
    ipcRenderer.invoke('company-reports:get', quoteId, forceRefresh),
  listCorporateActions: (quoteId, forceRefresh) =>
    ipcRenderer.invoke(
      forceRefresh ? 'corporate-actions:refresh' : 'corporate-actions:list',
      quoteId
    ),
  generateCorporateActionSummary: (candidate) =>
    ipcRenderer.invoke('corporate-actions:summary:generate', candidate),
  previewCorporateAction: (request) => ipcRenderer.invoke('corporate-actions:preview', request),
  confirmCorporateAction: (request) => ipcRenderer.invoke('corporate-actions:confirm', request),
  ignoreCorporateAction: (candidate) => ipcRenderer.invoke('corporate-actions:ignore', candidate),
  reverseCorporateAction: (candidate, account) =>
    ipcRenderer.invoke('corporate-actions:reverse', candidate, account),
  listPortfolioLedger: (account) => ipcRenderer.invoke('portfolio-ledger:list', account),
  createManualCorporateAction: (request, account) =>
    ipcRenderer.invoke('corporate-actions:manual', request, account),
  openCorporateAction: (url) => ipcRenderer.invoke('corporate-actions:open', url),
  getGlobalFundamentals: (quoteId, forceRefresh) =>
    ipcRenderer.invoke('global-fundamentals:get', quoteId, forceRefresh),
  generateCompanyReportSummary: (report) =>
    ipcRenderer.invoke('company-reports:summary:generate', report),
  openCompanyReport: (url) => ipcRenderer.invoke('company-reports:open', url),
  getShareholderSnapshot: (quoteId, forceRefresh) =>
    ipcRenderer.invoke('shareholders:get', quoteId, forceRefresh),
  getValuationHistory: (quoteId) => ipcRenderer.invoke('valuation-history:get', quoteId),
  refreshQuotes: () => ipcRenderer.invoke('quotes:refresh'),
  refreshQuote: (quoteId) => ipcRenderer.invoke('quotes:refresh-one', quoteId),
  refreshQuotesByIds: (quoteIds) => ipcRenderer.invoke('quotes:refresh-by-ids', quoteIds),
  getKline: (quoteId, period, limit, adjustment) =>
    ipcRenderer.invoke('kline:get', quoteId, period, limit, adjustment),
  getDailyMarketScanResult: () => ipcRenderer.invoke('daily-market-scan:get'),
  getDailyMarketScanState: () => ipcRenderer.invoke('daily-market-scan:state:get'),
  runDailyMarketScan: () => ipcRenderer.invoke('daily-market-scan:run'),
  saveChipDistributionCache: (entry) => ipcRenderer.invoke('chip-distribution:cache:save', entry),
  getOrderBook: (quoteId) => ipcRenderer.invoke('order-book:get', quoteId),
  getFundsFlow: (quoteId) => ipcRenderer.invoke('funds-flow:get', quoteId),
  getSectorIndex: (quoteId) => ipcRenderer.invoke('sector-index:get', quoteId),
  refreshTradingCalendar: () => ipcRenderer.invoke('trading-calendar:refresh'),
  refreshExchangeRates: () => ipcRenderer.invoke('exchange-rates:refresh'),
  saveStateChanges: (update) => ipcRenderer.invoke('state:save', update),
  getCompletionNotifications: () => ipcRenderer.invoke('completion-notifications:get'),
  saveCompletionNotifications: (notifications) =>
    ipcRenderer.invoke('completion-notifications:save', notifications),
  exportConfig: () => ipcRenderer.invoke('config:export'),
  importConfig: () => ipcRenderer.invoke('config:import'),
  applyConfigImport: (importId) => ipcRenderer.invoke('config:import:apply', importId),
  getCacheSummary: () => ipcRenderer.invoke('cache:summary') as Promise<CacheSummary>,
  clearCaches: (categoryIds: CacheCategoryId[]) =>
    ipcRenderer.invoke('cache:clear', categoryIds) as Promise<CacheClearResult>,
  clearStockCaches: (quoteId: string, categoryIds: StockCacheCategoryId[]) =>
    ipcRenderer.invoke('stock-cache:clear', quoteId, categoryIds) as Promise<StockCacheClearResult>,
  getGistSyncSettings: (provider) => ipcRenderer.invoke('gist-sync:settings:get', provider),
  startGitHubLogin: () => ipcRenderer.invoke('gist-sync:github:login:start'),
  completeGitHubLogin: (loginId) => ipcRenderer.invoke('gist-sync:github:login:complete', loginId),
  openGiteeTokenPage: () => ipcRenderer.invoke('gist-sync:gitee:token:open'),
  connectGiteeGist: (token) => ipcRenderer.invoke('gist-sync:gitee:connect', token),
  refreshSyncGist: (provider) => ipcRenderer.invoke('gist-sync:refresh', provider),
  getGistSyncPassword: (provider) => ipcRenderer.invoke('gist-sync:password:get', provider),
  generateGistSyncPassword: () => ipcRenderer.invoke('gist-sync:password:generate'),
  saveGistSyncPassword: (provider, password) =>
    ipcRenderer.invoke('gist-sync:password:save', provider, password),
  disconnectSyncGist: (provider) => ipcRenderer.invoke('gist-sync:disconnect', provider),
  uploadUserDataToGist: (provider, expectedRemoteVersion) =>
    ipcRenderer.invoke('gist-sync:upload', provider, expectedRemoteVersion),
  downloadUserDataFromGist: (provider) => ipcRenderer.invoke('gist-sync:download', provider),
  applyGistRestore: (importId, source) =>
    ipcRenderer.invoke('gist-sync:restore-apply', importId, source),
  setBusyGistProviders: (providers) => ipcRenderer.send('gist-sync:busy', providers),
  onTrayGistFinished: (callback) =>
    subscribe<GistSyncProvider>('gist-sync:tray-finished', callback),
  notifyGistSyncProblem: (request, problem) =>
    ipcRenderer.send('gist-sync:problem', request, problem),
  hideWindow: () => ipcRenderer.invoke('app:hide'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  getStopLossSnapshots: () => ipcRenderer.invoke('stop-loss:get'),
  onStopLossUpdated: (callback) => subscribe<StopLossSnapshot[]>('stop-loss:updated', callback),
  onQuotesUpdated: (callback) => subscribe<StockQuote[]>('quotes:updated', callback),
  onStateChanged: (callback) => subscribe<AppStateUpdate>('state:changed', callback),
  onTaskbarLayout: (callback) => subscribe<TaskbarLayout>('taskbar:layout', callback),
  onTaskbarTooltipStock: (callback) => subscribe<string | null>('taskbar:tooltip-stock', callback),
  onSelectStock: (callback) => {
    const unsubscribe = subscribe<StockSelectionRequest>('stock:selected', callback)
    ipcRenderer.send('main-window:ready')
    return unsubscribe
  },
  onDataError: (callback) => subscribe<string>('data:error', callback),
  onEastmoneyVerified: (callback) => subscribe<void>('eastmoney:verified', callback),
  onOptionalModulesStateUpdated: (callback) =>
    subscribe<OptionalModulesState>('app:optional-modules:updated', callback),
  onDividendFinancingUpdateProgress: (callback) =>
    subscribe<DividendFinancingUpdateProgress>('dividend-financing:update-progress', callback),
  onDividendFinancingStateUpdated: (callback) =>
    subscribe<DataSnapshotRuntimeState>('dividend-financing:state-updated', callback),
  onFundamentalUpdateProgress: (callback) =>
    subscribe<FundamentalUpdateProgress>('fundamentals:update-progress', callback),
  onFundamentalStateUpdated: (callback) =>
    subscribe<DataSnapshotRuntimeState>('fundamentals:state-updated', callback),
  onDailyMarketScanProgress: (callback) =>
    subscribe<DailyMarketScanState>('daily-market-scan:progress', callback)
}

if (new URLSearchParams(window.location.search).get('mode') === 'gist-confirm') {
  contextBridge.exposeInMainWorld('gistDialog', {
    getConfirmation: () => ipcRenderer.invoke('gist-dialog:confirmation'),
    respond: (confirmed) => ipcRenderer.send('gist-dialog:respond', confirmed)
  } satisfies GistDialogBridge)
} else {
  contextBridge.exposeInMainWorld('stockApi', api)

  if (__JIANZHANG_MARKET_INSIGHT_ENABLED__) {
    installMarketInsightPreload()
  }

  if (__JIANZHANG_AI_MODULE_ENABLED__) {
    installAiPreload()

    if (__JIANZHANG_AI_T_ADVICE_MODULE_ENABLED__) {
      installAiTAdvicePreload()
    }
  }
}
