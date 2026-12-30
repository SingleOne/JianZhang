import { evaluateStopLosses } from '../../src/shared/stop-loss'
import {
  accountFeeSettings,
  getStockAccountBook,
  resolveAccountSelection
} from '../../src/shared/stock-accounts'
import { app, clipboard, dialog, Notification, shell } from 'electron'
import { join } from 'node:path'
import { projectMobileResearch } from './mobile-research-backup'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_WATCHLIST_GROUPS,
  DEFAULT_WATCHLIST_COLUMN_ORDER,
  WATCHLIST_COLUMN_ORDER_VERSION,
  type AppState,
  type GistSyncProvider,
  type KlineAdjustment,
  type KlinePeriod,
  type StockQuote,
  type StockDetailNavigationTarget,
  type StockTrackingProfile,
  type WatchStock
} from '../../src/shared/types'
import {
  FUNDS_FLOW_REFRESH_MILLISECONDS,
  INTRADAY_REFRESH_MILLISECONDS
} from '../../src/shared/market-hours'
import { marketFromQuoteId } from '../../src/shared/stock-market'
import { createAppStateUpdate } from '../../src/shared/state-changes'
import { watchlistAddedDate } from '../../src/shared/watchlist-date'
import { formatStockAlertNotification, type TriggeredStockAlert } from '../../src/lib/stock-alerts'
import {
  formatTFloatingProfitAlertNotification,
  type TriggeredTFloatingProfitAlert
} from '../../src/lib/t-alerts'
import {
  STOCK_TRACKING_PRICE_VOLUME_DIVERGENCE_LABELS,
  type StockTrackingPriceVolumeDivergence
} from '../../src/lib/stock-tracking-metrics'
import type { AiRuntime } from '../../src/modules/ai/main/register'
import { AiSecrets } from '../../src/modules/ai/main/secrets'
import type { MarketInsightRuntime } from '../../src/modules/market-insight/main/register'
import {
  fetchDailyMarketActiveQuotes,
  fetchMarketChangeDistribution,
  fetchIndustryFundsFlow,
  fetchMarketFundsFlow,
  fetchMarketTurnoverHistory,
  fetchFundsFlow,
  fetchKline,
  fetchOrderBook,
  fetchSectorBinding,
  searchStocks,
  setMarketRequestLogger
} from './market'
import { ChipDistributionCache } from './chip-distribution-cache'
import { CompanyReportService } from './company-report-service'
import { CorporateActionService } from './corporate-action-service'
import { CacheMaintenanceService } from './cache-maintenance-service'
import { CompletionNotificationStore } from './completion-notification-store'
import { DailyMarketScanService } from './daily-market-scan-service'
import { DividendFinancingService } from './dividend-financing-service'
import { ExchangeRateRuntime } from './exchange-rate-runtime'
import { eastmoneyHistorySession } from './eastmoney-history-session'
import { FundsFlowHub } from './funds-flow-hub'
import { FundamentalDataService } from './fundamental-data-service'
import { GlobalFundamentalService } from './global-fundamental-service'
import { prepareGitHubGistBackup, type PreparedGitHubGistBackup } from './github-gist-crypto'
import { GistSyncService } from './gist-sync-service'
import { HistoricalKlineCache } from './historical-kline-cache'
import { registerIpcHandlers, type IpcHandlerDependencies } from './ipc-handlers'
import { prepareTrayGistSync } from './tray-gist'
import { KlineHub } from './kline-hub'
import { MarketRequestLogger } from './market-request-logger'
import { OrderBookHub } from './order-book-hub'
import { OptionalModuleRuntime } from './optional-module-runtime'
import { PythonTaskQueue } from './python-task-queue'
import { QuoteRuntime } from './quote-runtime'
import { QuoteSnapshotCache } from './quote-snapshot-cache'
import { SectorMarketCache } from './sector-market-cache'
import { SecEdgarClient } from './sec-edgar-client'
import { ShareholderService } from './shareholder-service'
import { StateStore, StateStoreRevisionConflictError } from './state-store'
import { StockTrackingMetricsRuntime } from './stock-tracking-metrics-runtime'
import { StockCacheMaintenanceService } from './stock-cache-maintenance-service'
import { StockTrackingArchiveStore } from './stock-tracking-archive-store'
import { TradingCalendarRuntime } from './trading-calendar-runtime'
import { UserDataBackupService } from './user-data-backup-service'
import { ValuationHistoryService } from './valuation-history-service'
import { createAppIcon } from './tray-icons'
import { WindowManager, type AutoRefreshSettingsPatch } from './window-manager'

const DEFAULT_WATCHLIST: WatchStock[] = [
  {
    code: '600519',
    name: '贵州茅台',
    quoteId: '1.600519',
    marketLabel: '沪A',
    showInTaskbar: true,
    isPriority: false,
    showRadarSignals: true
  },
  {
    code: '300750',
    name: '宁德时代',
    quoteId: '0.300750',
    marketLabel: '深A',
    showInTaskbar: true,
    isPriority: false,
    showRadarSignals: true
  },
  {
    code: '002594',
    name: '比亚迪',
    quoteId: '0.002594',
    marketLabel: '深A',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true
  },
  {
    code: '600030',
    name: '中信证券',
    quoteId: '1.600030',
    marketLabel: '沪A',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true
  },
  {
    code: '600036',
    name: '招商银行',
    quoteId: '1.600036',
    marketLabel: '沪A',
    showInTaskbar: false,
    isPriority: false,
    showRadarSignals: true
  }
]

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

let state: AppState = DEFAULT_STATE
let publishedState: AppState = { ...DEFAULT_STATE }
let stateStore: StateStore | null = null
let stockTrackingArchiveStore: StockTrackingArchiveStore | null = null
let windowManager: WindowManager | null = null
let quoteRuntime: QuoteRuntime | null = null
let stockTrackingMetricsRuntime: StockTrackingMetricsRuntime | null = null
let tradingCalendarRuntime: TradingCalendarRuntime | null = null
let exchangeRateRuntime: ExchangeRateRuntime | null = null
let startupWarning: string | undefined
let isQuitting = false
let marketInsightRuntime: MarketInsightRuntime | null = null
let aiRuntime: AiRuntime | null = null
let aiTAdviceRuntime: { dispose: () => void } | null = null
let chipDistributionCache: ChipDistributionCache | null = null
let fundsFlowHub: FundsFlowHub | null = null
let klineHub: KlineHub | null = null
let disposeIpcHandlers: (() => void) | null = null
let dividendFinancingService: DividendFinancingService | null = null
let fundamentalDataService: FundamentalDataService | null = null
let companyReportService: CompanyReportService | null = null
let corporateActionService: CorporateActionService | null = null
let globalFundamentalService: GlobalFundamentalService | null = null
let valuationHistoryService: ValuationHistoryService | null = null
let shareholderService: ShareholderService | null = null
let dailyMarketScanService: DailyMarketScanService | null = null
let userDataBackupService: UserDataBackupService | null = null
let aiSecrets: AiSecrets | null = null
let completionNotificationStore: CompletionNotificationStore | null = null
let marketRequestLogger: MarketRequestLogger | null = null
let cacheMaintenanceService: CacheMaintenanceService | null = null
let finishStartupRender!: () => void
const startupRendered = new Promise<void>((resolve) => {
  finishStartupRender = resolve
})

function runAfterStartupRender(action: () => void): void {
  void startupRendered.then(() => {
    if (!isQuitting) action()
  })
}

const optionalModuleRuntime = new OptionalModuleRuntime(
  {
    marketInsight: __JIANZHANG_MARKET_INSIGHT_ENABLED__,
    ai: __JIANZHANG_AI_MODULE_ENABLED__,
    aiTAdvice: __JIANZHANG_AI_T_ADVICE_MODULE_ENABLED__
  },
  (moduleState) => sendToWindows('app:optional-modules:updated', moduleState)
)

const marketDataHub = new (class MarketDataHub {
  private readonly listeners = new Set<(quotes: readonly StockQuote[]) => void>()

  subscribe(listener: (quotes: readonly StockQuote[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(quotes: readonly StockQuote[]): void {
    for (const listener of this.listeners) listener(quotes)
  }
})()
const orderBookHub = new OrderBookHub(fetchOrderBook)
const RETAINED_SYSTEM_NOTIFICATION_LIMIT = 100
const retainedSystemNotifications: Notification[] = []

async function getKline(
  quoteId: string,
  period: KlinePeriod,
  limit?: number,
  caller = 'kline',
  adjustment: KlineAdjustment = 'forward'
) {
  return (
    klineHub?.get(quoteId, period, limit, caller, adjustment) ??
    fetchKline(quoteId, period, limit, caller, undefined, adjustment)
  )
}

function getFundsFlow(quoteId: string, caller = 'funds-flow') {
  return fundsFlowHub?.get(quoteId, caller) ?? fetchFundsFlow(quoteId, caller)
}

function getLatestQuotes(): StockQuote[] {
  return quoteRuntime?.getQuotes() ?? []
}

function persistState(): void {
  if (!stateStore) throw new Error('配置存储尚未初始化')
  try {
    stateStore.save(state, { incremental: true })
  } catch (reason) {
    state = stateStore.getCommittedState()
    if (reason instanceof StateStoreRevisionConflictError) reloadStateFromDiskIfChanged()
    throw reason
  }
}

function reloadStateFromDiskIfChanged(): boolean {
  if (!stateStore || !stateStore.hasExternalChanges()) return false
  const previousRevision = state.revision ?? 0
  const loaded = stateStore.load()
  if (loaded.warning) startupWarning = loaded.warning
  if ((loaded.state.revision ?? 0) <= previousRevision) {
    stateStore.save(loaded.state, { minimumRevision: previousRevision })
  }
  const autoRefreshChanged =
    state.settings.autoRefreshQuotes !== loaded.state.settings.autoRefreshQuotes ||
    state.settings.autoRefreshQuoteScope !== loaded.state.settings.autoRefreshQuoteScope
  state = loaded.state
  if (autoRefreshChanged) runAfterStartupRender(() => quoteRuntime?.restartSchedule())
  sendToWindows('state:updated', state)
  windowManager?.updateTrayMenu()
  windowManager?.syncTaskbarWindow()
  return true
}

function setAutoRefreshQuotes(patch: AutoRefreshSettingsPatch): void {
  const settings = { ...state.settings, ...patch }
  const enabledChanged = settings.autoRefreshQuotes !== state.settings.autoRefreshQuotes
  const scopeChanged = settings.autoRefreshQuoteScope !== state.settings.autoRefreshQuoteScope
  if (!enabledChanged && !scopeChanged) return
  state = { ...state, settings }
  persistState()
  sendToWindows('state:updated', state)
  windowManager?.updateTrayMenu()
  if (!enabledChanged && !settings.autoRefreshQuotes) return
  runAfterStartupRender(() => {
    quoteRuntime?.restartSchedule()
    if (settings.autoRefreshQuotes) void quoteRuntime?.refreshAutomatically('auto-refresh-enabled')
  })
}

function applyPreparedUserDataBackup(
  importId: string,
  sourceVersion?: string,
  afterApply?: () => void
): AppState {
  if (!userDataBackupService || !stateStore || !aiSecrets) {
    throw new Error('用户数据恢复服务尚未初始化')
  }
  const backupService = userDataBackupService
  const store = stateStore
  const secrets = aiSecrets
  return backupService.apply(importId, {
    currentApiKeys: secrets.exportAll(),
    replaceState: (nextState) => {
      state = store.saveImported(nextState)
      return state
    },
    createStateRecoveryPoint: (targetDirectory) => store.createRecoveryPoint(targetDirectory),
    restoreStateRecoveryPoint: (sourceDirectory) => {
      state = store.restoreRecoveryPoint(sourceDirectory)
      return state
    },
    replaceAiApiKeys: (apiKeys) => secrets.replaceAll(apiKeys),
    sourceVersion,
    afterApply
  })
}

function sendToWindows(channel: string, payload: unknown): void {
  if (channel === 'state:updated' || channel === 'quotes:updated') {
    windowManager?.sendToWindows(
      'stop-loss:updated',
      evaluateStopLosses(
        channel === 'state:updated' ? (payload as AppState) : state,
        channel === 'quotes:updated' ? (payload as StockQuote[]) : getLatestQuotes()
      )
    )
  }
  if (channel === 'state:updated') {
    const next = payload as AppState
    const update = createAppStateUpdate(publishedState, next)
    publishedState = { ...next }
    if (update.patch || update.revision !== update.baseRevision) {
      windowManager?.sendToWindows('state:changed', update)
    }
    return
  }
  windowManager?.sendToWindows(channel, payload)
}

function showStockNavigationNotification(
  notification: Notification,
  quoteId: string,
  detailTarget: StockDetailNavigationTarget
): void {
  retainedSystemNotifications.push(notification)
  if (retainedSystemNotifications.length > RETAINED_SYSTEM_NOTIFICATION_LIMIT) {
    retainedSystemNotifications.shift()
  }

  const releaseNotification = (): void => {
    const index = retainedSystemNotifications.indexOf(notification)
    if (index >= 0) retainedSystemNotifications.splice(index, 1)
  }
  notification.once('click', () => {
    windowManager?.showMainWindow(quoteId, 'sticky-top', detailTarget)
    releaseNotification()
  })
  notification.once('failed', releaseNotification)
  notification.show()
}

function closeRetainedSystemNotifications(): void {
  for (const notification of retainedSystemNotifications) notification.close()
  retainedSystemNotifications.length = 0
}

function showStockAlertNotification(alert: TriggeredStockAlert): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    ...formatStockAlertNotification(alert),
    icon: createAppIcon(),
    timeoutType: 'default'
  })
  showStockNavigationNotification(notification, alert.stock.quoteId, 'trend')
}

function showTFloatingProfitAlertNotification(alert: TriggeredTFloatingProfitAlert): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    ...formatTFloatingProfitAlertNotification(alert),
    icon: createAppIcon(),
    timeoutType: 'default'
  })
  showStockNavigationNotification(notification, alert.quoteId, 'trend')
}

function showPriceVolumeDivergenceNotification(
  profile: StockTrackingProfile,
  divergence: StockTrackingPriceVolumeDivergence,
  tradingDate: string
): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title: `量价背离提醒 · ${profile.name}`,
    body: `${tradingDate} ${STOCK_TRACKING_PRICE_VOLUME_DIVERGENCE_LABELS[divergence]}，请打开追踪复盘查看量价趋势。`,
    icon: createAppIcon(),
    timeoutType: 'default'
  })
  showStockNavigationNotification(notification, profile.quoteId, 'tracking')
}

function syncWindowSurfaces(): void {
  windowManager?.sync()
}

async function initializeMarketInsightModule(): Promise<boolean> {
  if (!__JIANZHANG_MARKET_INSIGHT_ENABLED__) return false
  try {
    const { installMarketInsight } = await import('../../src/modules/market-insight/main/register')
    if (isQuitting) return false
    const runtime = installMarketInsight({
      marketDataHub,
      getState: () => state,
      getKline: (quoteId, period, limit) => getKline(quoteId, period, limit, 'market-insight'),
      getOrderBook: (quoteId) =>
        orderBookHub.get(quoteId, {
          maxAgeMilliseconds: 3_000,
          allowStaleOnError: false,
          caller: 'market-insight'
        }),
      getFundsFlow: (quoteId) => getFundsFlow(quoteId, 'market-insight'),
      notifyUpdated: (quoteId) => sendToWindows('insight:updated', quoteId),
      runNewsSummaryTask: async (request, signal) => {
        await optionalModuleRuntime.waitUntilReady('ai')
        if (!aiRuntime) throw new Error('AI 功能初始化失败')
        return aiRuntime.runStructuredTask(request, signal)
      }
    })
    if (isQuitting) {
      runtime.dispose()
      return false
    }
    marketInsightRuntime = runtime
    optionalModuleRuntime.markReady('marketInsight')
    return true
  } catch (reason) {
    if (!isQuitting) optionalModuleRuntime.markFailed('marketInsight', reason)
    return false
  }
}

async function initializeAiModule(marketInsightReady: Promise<boolean>): Promise<boolean> {
  if (!__JIANZHANG_AI_MODULE_ENABLED__) return false
  try {
    const { applyTradeImportToState, installAi } =
      await import('../../src/modules/ai/main/register')
    if (isQuitting) return false
    const runtime = installAi({
      getState: () => state,
      searchStocks,
      addWatchlistStock: (result) => {
        if (state.watchlist.some((stock) => stock.quoteId === result.quoteId)) {
          return { added: false }
        }
        const stock: WatchStock = {
          ...result,
          showInTaskbar: false,
          isPriority: false,
          showRadarSignals: true,
          groupIds: [],
          addedAt: watchlistAddedDate(),
          addedPrice:
            getLatestQuotes().find((quote) => quote.quoteId === result.quoteId)?.latest ?? undefined
        }
        state = stateStore!.normalize({ ...state, watchlist: [...state.watchlist, stock] }, state)
        persistState()
        sendToWindows('state:updated', state)
        windowManager?.updateTrayMenu()
        windowManager?.syncTaskbarWindow()
        const addedStock = state.watchlist.find((item) => item.quoteId === result.quoteId)!
        void quoteRuntime!
          .refreshStock(result.quoteId, 'ai:watchlist-add')
          .then((quotes) => {
            const price = quotes.find((quote) => quote.quoteId === result.quoteId)?.latest
            const current = state.watchlist.find((item) => item.quoteId === result.quoteId)
            if (price == null || current !== addedStock || current.addedPrice != null) return
            state = {
              ...state,
              watchlist: state.watchlist.map((item) =>
                item === addedStock ? { ...item, addedPrice: price } : item
              )
            }
            persistState()
            sendToWindows('state:updated', state)
          })
          .catch((error: unknown) => {
            sendToWindows(
              'data:error',
              error instanceof Error ? error.message : '添加后行情更新失败'
            )
          })
        void quoteRuntime!.primeSectorBindings(true)
        return { added: true }
      },
      getMarketInsightSnapshot: async (quoteId) => {
        await marketInsightReady
        return marketInsightRuntime?.getSnapshot(quoteId) ?? null
      },
      refreshMarketInsightSnapshot: async (quoteId) => {
        await marketInsightReady
        return marketInsightRuntime?.refreshSnapshot(quoteId) ?? null
      },
      searchOfficialStockNews: async (input) => {
        await marketInsightReady
        return marketInsightRuntime?.searchOfficialNews(input) ?? []
      },
      getChipDistributionCache: (quoteId) => chipDistributionCache?.get(quoteId) ?? null,
      getLatestQuote: (quoteId) =>
        getLatestQuotes().find((quote) => quote.quoteId === quoteId) ?? null,
      getDailyKline: (quoteId, limit) => getKline(quoteId, 'daily', limit, 'ai:long-term'),
      getKline: (quoteId, period, limit) =>
        getKline(quoteId, period, limit, `ai:stock-data:${period}`),
      getOrderBook: (quoteId) =>
        orderBookHub.get(quoteId, {
          maxAgeMilliseconds: 3_000,
          allowStaleOnError: true,
          caller: 'ai:stock-data:order-book'
        }),
      getFundsFlow: (quoteId) => getFundsFlow(quoteId, 'ai:stock-data:funds-flow'),
      getSectorIndex: (quoteId) =>
        quoteRuntime!.getSectorIndex(quoteId, (sectorQuoteId) =>
          getKline(sectorQuoteId, 'intraday', undefined, 'ai:stock-data:sector')
        ),
      getDailyMarketScanResult: () => dailyMarketScanService!.getResult(),
      getValuationHistory: (quoteId) => valuationHistoryService!.get(quoteId),
      getFundamentalSnapshot: () => fundamentalDataService!.getSnapshot(),
      getFundamentalState: () => fundamentalDataService!.getState(),
      getDividendFinancingSnapshot: () => dividendFinancingService!.getSnapshot(),
      getDividendFinancingState: () => dividendFinancingService!.getState(),
      getCompanyReportSummaries: (code) => companyReportService?.getSummaries(code) ?? [],
      getCompanyReports: (quoteId) => companyReportService!.get(quoteId, false),
      getGlobalFundamentals: (quoteId) => globalFundamentalService!.get(quoteId, false),
      getShareholderSnapshot: (quoteId) => shareholderService!.get(quoteId, false),
      listCorporateActions: (quoteId) => corporateActionService!.get(quoteId, false),
      commitTradeImport: (input, sources) => {
        if (!stateStore) throw new Error('配置存储尚未初始化')
        if ((state.revision ?? 0) !== input.expectedRevision) {
          throw new StateStoreRevisionConflictError(input.expectedRevision, state.revision ?? 0)
        }
        const applied = applyTradeImportToState(state, input.draftId, input.items, sources)
        state = stateStore.normalize(applied.state)
        persistState()
        sendToWindows('state:updated', state)
        windowManager?.updateTrayMenu()
        windowManager?.syncTaskbarWindow()
        return {
          status: 'committed' as const,
          importId: input.draftId,
          revision: state.revision ?? 0,
          entryCount: applied.entryCount,
          affectedStocks: applied.affectedStocks
        }
      }
    })
    if (isQuitting) {
      runtime.dispose()
      return false
    }
    aiRuntime = runtime
    optionalModuleRuntime.markReady('ai')
    return true
  } catch (reason) {
    if (!isQuitting) optionalModuleRuntime.markFailed('ai', reason)
    return false
  }
}

async function initializeAiTAdviceModule(
  aiReady: Promise<boolean>,
  marketInsightReady: Promise<boolean>
): Promise<void> {
  if (!__JIANZHANG_AI_T_ADVICE_MODULE_ENABLED__) return
  try {
    const [module, aiAvailable] = await Promise.all([
      import('../../src/modules/ai-t-advice/main/register'),
      aiReady
    ])
    if (!aiAvailable) throw new Error('AI 模块初始化失败，做 T 参考不可用')
    if (isQuitting) return
    const runtime = module.installAiTAdvice({
      refreshMarketInsightSnapshot: async (quoteId) => {
        await marketInsightReady
        return marketInsightRuntime?.refreshSnapshot(quoteId) ?? null
      },
      getChipDistributionCache: (quoteId) => chipDistributionCache?.get(quoteId) ?? null,
      getTradingContext: (quoteId, preferredId) => {
        const stock = state.watchlist.find((item) => item.quoteId === quoteId)
        if (!stock) return null
        if (
          preferredId &&
          (!state.securitiesAccounts?.[preferredId]?.enabled ||
            state.securitiesAccounts[preferredId].market !==
              (stock.market ?? marketFromQuoteId(quoteId)))
        )
          throw new Error('请选择该市场的启用账户')
        const accountId = resolveAccountSelection(
          state,
          stock.market ?? marketFromQuoteId(quoteId),
          preferredId
        )
        const account = getStockAccountBook(state.stockTradingBooks, quoteId, accountId) ?? {
          accountId,
          accountName: state.securitiesAccounts![accountId].name,
          quoteId,
          code: stock.code,
          name: stock.name,
          market: stock.market,
          currency: stock.currency,
          history: [],
          ledger: { schemaVersion: 1 as const, entries: [] },
          tradeRecords: []
        }
        return {
          stock: { ...stock, position: account.position },
          quote: getLatestQuotes().find((item) => item.quoteId === quoteId),
          position: account.position,
          account,
          stockBook: state.stockTradingBooks[quoteId],
          feeSettings: accountFeeSettings(
            state.securitiesAccounts![accountId],
            state.settings,
            state.feeSchemes,
            quoteId
          ).accountFees!
        }
      },
      runStructuredTask: (request, signal) => aiRuntime!.runStructuredTask(request, signal)
    })
    if (isQuitting) {
      runtime.dispose()
      return
    }
    aiTAdviceRuntime = runtime
    optionalModuleRuntime.markReady('aiTAdvice')
  } catch (reason) {
    if (!isQuitting) optionalModuleRuntime.markFailed('aiTAdvice', reason)
  }
}

function initializeOptionalModules(): void {
  const marketInsightReady = initializeMarketInsightModule()
  const aiReady = initializeAiModule(marketInsightReady)
  void initializeAiTAdviceModule(aiReady, marketInsightReady)
}

function cleanupBeforeQuit(): void {
  if (isQuitting) return
  isQuitting = true
  eastmoneyHistorySession.dispose()
  closeRetainedSystemNotifications()
  optionalModuleRuntime.dispose()
  aiTAdviceRuntime?.dispose()
  aiTAdviceRuntime = null
  aiRuntime?.dispose()
  aiRuntime = null
  marketInsightRuntime?.dispose()
  marketInsightRuntime = null
  tradingCalendarRuntime?.dispose()
  tradingCalendarRuntime = null
  exchangeRateRuntime?.dispose()
  exchangeRateRuntime = null
  quoteRuntime?.dispose()
  quoteRuntime = null
  stockTrackingMetricsRuntime?.dispose()
  stockTrackingMetricsRuntime = null
  marketRequestLogger?.dispose()
  marketRequestLogger = null
  cacheMaintenanceService = null
  disposeIpcHandlers?.()
  disposeIpcHandlers = null
  windowManager?.dispose()
  windowManager = null
}

function quitApp(): void {
  cleanupBeforeQuit()
  app.quit()
}

const TRAY_RESTORE_FLAG = '--jianzhang-tray-restore'

function restartApp(afterTrayRestore = false): void {
  const args = process.argv.slice(1).filter((arg) => arg !== TRAY_RESTORE_FLAG)
  if (afterTrayRestore) args.push(TRAY_RESTORE_FLAG)
  app.relaunch({ args })
  quitApp()
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    try {
      reloadStateFromDiskIfChanged()
    } catch (reason) {
      sendToWindows('data:error', reason instanceof Error ? reason.message : '重新加载最新配置失败')
    }
    windowManager?.showMainWindow()
    windowManager?.syncTaskbarWindow()
    runAfterStartupRender(() => void quoteRuntime?.refreshAutomatically('second-instance'))
  })

  app.whenReady().then(async () => {
    app.setAppUserModelId(app.isPackaged ? 'com.jianzhang.stock' : 'com.jianzhang.stock.dev')
    stateStore = new StateStore(app.getPath('userData'), DEFAULT_STATE)
    try {
      const loaded = stateStore.load()
      state = loaded.state
      startupWarning = loaded.warning
      stockTrackingArchiveStore = new StockTrackingArchiveStore(app.getPath('userData'))
      const archiveWarning = stockTrackingArchiveStore.initialize()
      const stoppedProfiles = Object.values(state.stockTrackingProfiles).filter(
        (profile) => profile.status === 'stopped'
      )
      if (stoppedProfiles.length > 0) {
        stoppedProfiles.forEach((profile) => stockTrackingArchiveStore!.archive(profile, false))
        state = stateStore.normalize({
          ...state,
          stockTrackingProfiles: Object.fromEntries(
            Object.entries(state.stockTrackingProfiles).filter(
              ([, profile]) => profile.status === 'tracking'
            )
          )
        })
        persistState()
      }
      startupWarning = [startupWarning, archiveWarning].filter(Boolean).join('；') || undefined
      publishedState = { ...state }
    } catch (reason) {
      dialog.showErrorBox(
        '见涨配置读取失败',
        reason instanceof Error ? reason.message : '无法读取本地配置'
      )
      app.quit()
      return
    }

    userDataBackupService = new UserDataBackupService(app.getPath('userData'))
    cacheMaintenanceService = new CacheMaintenanceService(app.getPath('userData'))
    completionNotificationStore = new CompletionNotificationStore(app.getPath('userData'))
    aiSecrets = new AiSecrets(join(app.getPath('userData'), 'modules', 'ai'))
    let preparedGistBackup: PreparedGitHubGistBackup | undefined
    const prepareLocalGistBackup = () => {
      const { document, metadata } = userDataBackupService!.createArchive(
        stateStore!.exportCommittedState(),
        app.getVersion(),
        aiSecrets!.exportAll()
      )
      if (
        preparedGistBackup?.archive.version !== metadata.version ||
        preparedGistBackup.archive.generatedAt !== metadata.generatedAt
      ) {
        preparedGistBackup = prepareGitHubGistBackup(JSON.stringify(document), metadata)
      }
      return { backup: preparedGistBackup, apiKeyCount: Object.keys(document.aiApiKeys).length }
    }
    const createGistSyncService = (provider: GistSyncProvider) =>
      new GistSyncService(
        app.getPath('userData'),
        provider === 'github' ? __JIANZHANG_GITHUB_OAUTH_CLIENT_ID__ : '',
        () => userDataBackupService!.getLocalDataUpdatedAt(stateStore!.getCommittedAt()),
        () => {
          const { backup } = prepareLocalGistBackup()
          return { ...backup.archive, sizeBytes: backup.sizeBytes }
        },
        provider
      )
    const gistSync = {
      github: createGistSyncService('github'),
      gitee: createGistSyncService('gitee')
    }

    const marketCacheDirectory = join(app.getPath('userData'), 'market-cache')
    const quoteSnapshotCache = new QuoteSnapshotCache(app.getPath('userData'))
    valuationHistoryService = new ValuationHistoryService(marketCacheDirectory)
    shareholderService = new ShareholderService(marketCacheDirectory)
    const pythonTaskQueue = new PythonTaskQueue(
      (message, commands) => {
        void dialog
          .showMessageBox({
            type: 'warning',
            title: 'Python 环境不可用',
            message,
            buttons: commands ? ['知道了', '复制命令'] : ['知道了'],
            defaultId: 0,
            cancelId: 0,
            noLink: true
          })
          .then(({ response }) => {
            if (response === 1 && commands) clipboard.writeText(commands)
          })
      },
      join(app.getPath('userData'), 'python-env')
    )
    dividendFinancingService = new DividendFinancingService(
      app.getPath('userData'),
      pythonTaskQueue,
      (progress) => sendToWindows('dividend-financing:update-progress', progress),
      (snapshotState) => sendToWindows('dividend-financing:state-updated', snapshotState)
    )
    fundamentalDataService = new FundamentalDataService(
      app.getPath('userData'),
      pythonTaskQueue,
      (progress) => sendToWindows('fundamentals:update-progress', progress),
      (snapshotState) => sendToWindows('fundamentals:state-updated', snapshotState)
    )
    const secEdgarClient = new SecEdgarClient()
    companyReportService = new CompanyReportService(app.getPath('userData'), secEdgarClient)
    corporateActionService = new CorporateActionService(app.getPath('userData'), secEdgarClient)
    globalFundamentalService = new GlobalFundamentalService(
      app.getPath('userData'),
      companyReportService,
      secEdgarClient
    )
    marketRequestLogger = new MarketRequestLogger(join(app.getPath('userData'), 'logs'))
    setMarketRequestLogger(marketRequestLogger)
    chipDistributionCache = new ChipDistributionCache(marketCacheDirectory)
    fundsFlowHub = new FundsFlowHub(fetchFundsFlow, FUNDS_FLOW_REFRESH_MILLISECONDS)
    const historicalKlineCache = new HistoricalKlineCache(marketCacheDirectory)
    klineHub = new KlineHub(
      fetchKline,
      historicalKlineCache,
      (quoteId) => state.settings.tradingCalendar.markets[marketFromQuoteId(quoteId)],
      INTRADAY_REFRESH_MILLISECONDS
    )
    stockTrackingMetricsRuntime = new StockTrackingMetricsRuntime({
      getState: () => state,
      setState: (nextState) => {
        state = nextState
      },
      persistState,
      sendStateUpdated: (nextState) => sendToWindows('state:updated', nextState),
      getDailyKline: (quoteId, dateRange) =>
        klineHub!.getDailyRange(quoteId, dateRange, 'tracking:price-volume'),
      notifyPriceVolumeDivergence: showPriceVolumeDivergenceNotification
    })
    dailyMarketScanService = new DailyMarketScanService({
      userDataDirectory: app.getPath('userData'),
      historicalKlineCache,
      getClosedDates: () => state.settings.tradingCalendar.closedDates,
      fetchActiveQuotes: fetchDailyMarketActiveQuotes,
      fetchKline,
      notifyState: (scanState) => sendToWindows('daily-market-scan:progress', scanState)
    })
    const sectorMarketCache = new SectorMarketCache(marketCacheDirectory, (quoteId) =>
      fetchSectorBinding(quoteId, 'sector-binding-cache')
    )
    quoteRuntime = new QuoteRuntime({
      getState: () => state,
      setState: (nextState) => {
        state = nextState
      },
      persistState,
      sendToWindows,
      updateWindowSurfaces: () => {
        windowManager?.updateTrayMenu()
        windowManager?.syncTaskbarWindow()
      },
      publishQuotes: (quotes) => marketDataHub.publish(quotes),
      showStockAlertNotification,
      showTFloatingProfitAlertNotification,
      orderBookHub,
      sectorMarketCache,
      marketRequestLogger,
      initialQuotes: quoteSnapshotCache.load(),
      scheduleQuoteSnapshot: (quotes) => quoteSnapshotCache.scheduleSave(quotes),
      disposeQuoteSnapshotCache: () => quoteSnapshotCache.dispose()
    })
    eastmoneyHistorySession.verification.configure({
      getParentWindow: () => windowManager?.getMainWindow() ?? null,
      onRequired: (message) => {
        sendToWindows('data:error', message)
        if (!Notification.isSupported()) return
        new Notification({
          title: '东方财富需要安全验证',
          body: '请在验证码窗口完成滑动验证，以恢复行情。',
          icon: createAppIcon()
        }).show()
      },
      onVerified: () => {
        sendToWindows('eastmoney:verified', undefined)
        void quoteRuntime?.refreshAll('eastmoney-verified').catch((error: unknown) => {
          sendToWindows('data:error', error instanceof Error ? error.message : '验证后行情刷新失败')
        })
      },
      onError: (message) => sendToWindows('data:error', message)
    })
    tradingCalendarRuntime = new TradingCalendarRuntime({
      getState: () => state,
      saveState: (nextState) => {
        state = nextState
        persistState()
        sendToWindows('state:updated', state)
      },
      marketRequestLogger
    })
    exchangeRateRuntime = new ExchangeRateRuntime({
      getState: () => state,
      saveState: (nextState) => {
        state = nextState
        persistState()
        sendToWindows('state:updated', state)
      },
      marketRequestLogger
    })
    const stockCacheMaintenanceService = new StockCacheMaintenanceService(app.getPath('userData'), {
      clearKlines: (quoteId) => klineHub!.clear(quoteId),
      clearQuotes: (quoteId) => {
        quoteSnapshotCache.clear(quoteId)
        quoteRuntime!.clearQuote(quoteId)
      },
      clearMarketDetails: async (quoteId) => {
        chipDistributionCache!.clear(quoteId)
        await Promise.all([
          sectorMarketCache.clear(quoteId),
          fundsFlowHub!.clear(quoteId),
          orderBookHub.clear(quoteId)
        ])
      },
      clearShareholders: (quoteId) => shareholderService!.clear(quoteId),
      clearValuations: (quoteId) => valuationHistoryService!.clear(quoteId),
      clearMarketInsight: async (quoteId) => {
        await marketInsightRuntime?.clearCache(quoteId)
      }
    })
    const ipcDependencies: IpcHandlerDependencies = {
      waitForStartupRender: () => startupRendered,
      isTrayGistBusy: () => windowManager?.isTrayGistBusy() ?? false,
      getState: () => state,
      setState: (nextState) => {
        state = nextState
      },
      normalizeState: (nextState, previousState) => {
        if (!stateStore) throw new Error('配置存储尚未初始化')
        return stateStore.normalize(nextState, previousState)
      },
      assertStateRevision: (nextState) => {
        if (!stateStore) throw new Error('配置存储尚未初始化')
        stateStore.assertRevision(nextState)
      },
      persistState,
      getQuotes: getLatestQuotes,
      getMarketChangeDistribution: fetchMarketChangeDistribution,
      getMarketFundsFlow: fetchMarketFundsFlow,
      getIndustryFundsFlow: fetchIndustryFundsFlow,
      getMarketTurnoverHistory: fetchMarketTurnoverHistory,
      getStartupWarning: () => startupWarning,
      getStockTrackingArchiveIndex: () => stockTrackingArchiveStore!.getIndex(),
      getStockTrackingArchiveCycle: (quoteId, cycleId) =>
        stockTrackingArchiveStore!.getCycle(quoteId, cycleId),
      archiveStockTrackingCycle: (nextState, profile, deletePreviousArchives) => {
        if (!stateStore || !stockTrackingArchiveStore) throw new Error('追踪档案存储尚未初始化')
        const previousState = state
        const archiveSnapshot = stockTrackingArchiveStore.snapshotStock(profile.quoteId)
        stockTrackingArchiveStore.archive(profile, deletePreviousArchives)
        try {
          state = stateStore.normalize(nextState, previousState)
          persistState()
          return {
            state,
            archiveIndex: stockTrackingArchiveStore.getIndex()
          }
        } catch (reason) {
          state = previousState
          stockTrackingArchiveStore.restoreStock(profile.quoteId, archiveSnapshot)
          throw reason
        }
      },
      deleteStockTrackingArchiveCycle: (quoteId, cycleId) => {
        stockTrackingArchiveStore!.deleteCycle(quoteId, cycleId)
        return stockTrackingArchiveStore!.getIndex()
      },
      deleteAllStockTrackingArchives: (quoteId) => {
        stockTrackingArchiveStore!.deleteAll(quoteId)
        return stockTrackingArchiveStore!.getIndex()
      },
      getOptionalModulesState: () => optionalModuleRuntime.getState(),
      waitForOptionalModule: (moduleId) => optionalModuleRuntime.waitUntilReady(moduleId),
      getTaskbarLayout: () =>
        windowManager?.getTaskbarLayout() ?? { taskbarHeight: 48, taskbarEdge: 'bottom' },
      getTaskbarTooltipQuoteId: () => windowManager?.getTaskbarTooltipQuoteId() ?? null,
      resizeTaskbarTicker: (width, height) => windowManager?.resizeTaskbarTicker(width, height),
      setTaskbarTooltip: (anchor) => windowManager?.setTaskbarTooltip(anchor),
      resizeTaskbarTooltip: (height) => windowManager?.resizeTaskbarTooltip(height),
      getMainWindow: () => windowManager?.getMainWindow() ?? null,
      searchStocks,
      getDividendFinancingOverview: (codes) => dividendFinancingService!.getOverview(codes),
      getDividendFinancingSnapshot: () => dividendFinancingService!.getSnapshot(),
      getDividendFinancingState: () => dividendFinancingService!.getState(),
      getDividendFinancingChangeReport: () => dividendFinancingService!.getChangeReport(),
      runDividendFinancingUpdate: () => dividendFinancingService!.runUpdate(),
      getFundamentalOverview: (codes) => fundamentalDataService!.getOverview(codes),
      getFundamentalSnapshot: () => fundamentalDataService!.getSnapshot(),
      getFundamentalState: () => fundamentalDataService!.getState(),
      getFundamentalChangeReport: () => fundamentalDataService!.getChangeReport(),
      runFundamentalUpdate: () => fundamentalDataService!.runUpdate(),
      runFundamentalStockUpdate: (code) => fundamentalDataService!.runStockUpdate(code),
      getCompanyReports: (quoteId, forceRefresh) =>
        companyReportService!.get(quoteId, forceRefresh),
      getGlobalFundamentals: (quoteId, forceRefresh) =>
        globalFundamentalService!.get(quoteId, forceRefresh),
      generateCompanyReportSummary: async (report) => {
        await optionalModuleRuntime.waitUntilReady('ai')
        if (!aiRuntime) throw new Error('AI 功能初始化失败')
        return companyReportService!.generateSummary(report, (request, signal) =>
          aiRuntime!.runStructuredTask(request, signal)
        )
      },
      openCompanyReport: (url) => companyReportService!.open(url),
      listCorporateActions: (quoteId, forceRefresh) =>
        corporateActionService!.get(quoteId, forceRefresh),
      generateCorporateActionSummary: async (candidate) => {
        await optionalModuleRuntime.waitUntilReady('ai')
        if (!aiRuntime) throw new Error('AI 功能初始化失败')
        return corporateActionService!.generateSummary(candidate, (request, signal) =>
          aiRuntime!.runStructuredTask(request, signal)
        )
      },
      previewCorporateAction: (request) => corporateActionService!.preview(request),
      ignoreCorporateAction: (candidate) => corporateActionService!.ignore(candidate),
      reverseCorporateAction: (candidate, account) =>
        corporateActionService!.reverse(candidate, account),
      createManualCorporateAction: (request, account) =>
        corporateActionService!.createManual(request, account),
      openCorporateAction: (url) => corporateActionService!.open(url),
      listPortfolioLedger: (account) => account.ledger.entries,
      getShareholderSnapshot: (quoteId, forceRefresh) =>
        shareholderService!.get(quoteId, forceRefresh),
      getValuationHistory: (quoteId) => valuationHistoryService!.get(quoteId),
      refreshQuotes: (reason) => quoteRuntime!.refreshAll(reason),
      refreshQuotesAutomatically: (reason) => quoteRuntime!.refreshAutomatically(reason),
      refreshStock: (quoteId, reason) => quoteRuntime!.refreshStock(quoteId, reason),
      refreshStocks: (quoteIds, reason) => quoteRuntime!.refreshStocks(quoteIds, reason),
      captureStockTrackingMetrics: () => stockTrackingMetricsRuntime!.capture(),
      restartQuoteSchedule: () => quoteRuntime!.restartSchedule(),
      primeSectorBindings: (refreshWhenReady) =>
        quoteRuntime!.primeSectorBindings(refreshWhenReady),
      getKline: (quoteId, period, limit, adjustment) =>
        getKline(quoteId, period, limit, `detail:kline:${period}`, adjustment),
      getDailyMarketScanResult: () => dailyMarketScanService!.getResult(),
      getDailyMarketScanState: () => dailyMarketScanService!.getState(),
      runDailyMarketScan: () => dailyMarketScanService!.run(),
      saveChipDistributionCache: (entry) => {
        if (!chipDistributionCache) throw new Error('筹码分布缓存尚未初始化')
        return chipDistributionCache.save(entry)
      },
      getOrderBook: (quoteId) =>
        orderBookHub.get(quoteId, {
          maxAgeMilliseconds: 3_000,
          allowStaleOnError: true,
          caller: 'detail:order-book'
        }),
      getFundsFlow: (quoteId) => getFundsFlow(quoteId, 'detail:funds-flow'),
      getSectorIndex: (quoteId) =>
        quoteRuntime!.getSectorIndex(quoteId, (sectorQuoteId) =>
          getKline(sectorQuoteId, 'intraday', undefined, 'detail:sector')
        ),
      refreshTradingCalendar: () => tradingCalendarRuntime!.refresh(),
      refreshExchangeRates: () => exchangeRateRuntime!.refresh(),
      getCompletionNotifications: () => completionNotificationStore!.load(),
      saveCompletionNotifications: (notifications) =>
        completionNotificationStore!.save(notifications),
      getCacheSummary: () => cacheMaintenanceService!.getSummary(),
      clearCaches: async (categoryIds) => {
        if (categoryIds.includes('data-snapshots')) dailyMarketScanService!.clearForCache()
        const result = await cacheMaintenanceService!.clear(categoryIds)
        setTimeout(restartApp, 300)
        return result
      },
      clearStockCaches: (quoteId, categoryIds) =>
        stockCacheMaintenanceService.clear(quoteId, categoryIds),
      createUserDataBackup: (_stateToExport, applicationVersion) =>
        userDataBackupService!.create(
          stateStore!.exportCommittedState(),
          applicationVersion,
          aiSecrets!.exportAll()
        ),
      prepareUserDataBackup: (value) => userDataBackupService!.prepare(value),
      applyUserDataBackup: (importId) => applyPreparedUserDataBackup(importId),
      getGistSyncSettings: (provider) => gistSync[provider].getSettings(),
      startGitHubLogin: () => gistSync.github.startLogin(),
      completeGitHubLogin: (loginId) => gistSync.github.completeLogin(loginId),
      openGiteeTokenPage: () =>
        shell.openExternal('https://gitee.com/profile/personal_access_tokens'),
      connectGiteeGist: (token) => gistSync.gitee.connectWithToken(token),
      refreshSyncGist: (provider) => gistSync[provider].refreshGist(),
      getGistSyncPassword: (provider) => gistSync[provider].getSyncPassword(),
      generateGistSyncPassword: () => gistSync.github.generateSyncPassword(),
      saveGistSyncPassword: (provider, password) => gistSync[provider].saveSyncPassword(password),
      disconnectSyncGist: (provider) => gistSync[provider].disconnect(),
      uploadUserDataToGist: async (provider, expectedRemoteVersion) => {
        if (provider === 'github') {
          const [fundamental, dividend] = await Promise.all([
            fundamentalDataService!.getSnapshot(),
            dividendFinancingService!.getSnapshot()
          ])
          const research = projectMobileResearch(
            stateStore!.exportCommittedState(),
            {
              fundamental,
              dividend,
              reports: (quoteId) => companyReportService!.getCached(quoteId),
              actions: (quoteId) => corporateActionService!.getCached(quoteId)
            },
            userDataBackupService!.getMobileResearch()
          )
          userDataBackupService!.saveMobileResearch(research)
        }
        const { backup, apiKeyCount } = prepareLocalGistBackup()
        const result = await gistSync[provider].upload(backup, apiKeyCount, expectedRemoteVersion)
        windowManager?.showGistSyncNotification(
          provider,
          '上传成功',
          `用户数据已加密上传，版本 ${result.version.slice(0, 7)}`
        )
        return result
      },
      downloadUserDataFromGist: async (provider) => {
        const download = await gistSync[provider].download()
        return {
          ...userDataBackupService!.prepare(
            JSON.parse(download.content),
            `${provider}:${download.version}`
          ),
          gistSource: { provider, version: download.version }
        }
      },
      applyGistRestore: async (importId, { provider, version }) => {
        const service = gistSync[provider]
        await service.assertRestoreVersion(version)
        applyPreparedUserDataBackup(importId, `${provider}:${version}`, () => {
          service.commitRestore(version)
        })
        windowManager?.showGistSyncNotification(
          provider,
          '恢复成功',
          '用户数据已恢复，应用正在重启。'
        )
      },
      clearInactiveFiveLevelAlerts: () => quoteRuntime!.clearInactiveFiveLevelAlerts(),
      sendToWindows,
      syncWindowSurfaces,
      showStockAlertNotification,
      showTFloatingProfitAlertNotification,
      hideMainWindow: () => windowManager?.hideMainWindow(),
      showMainWindow: (quoteId) => windowManager?.showMainWindow(quoteId, 'sticky-top'),
      closeMenuBarPanel: () => windowManager?.closeMenuBarPanel(),
      resizeMenuBarPanel: (height) => windowManager?.resizeMenuBarPanel(height),
      restart: restartApp,
      quit: quitApp
    }
    const ipc = registerIpcHandlers(ipcDependencies)
    disposeIpcHandlers = ipc.dispose

    windowManager = new WindowManager(
      {
        isBackupBusy: ipc.isBackupBusy,
        prepareTrayGistSync: (request) =>
          prepareTrayGistSync(request, ipcDependencies, () => restartApp(true)),
        getState: () => state,
        getQuotes: getLatestQuotes,
        updateTraySettings: (settings) => {
          state = { ...state, settings: { ...state.settings, ...settings } }
          persistState()
          sendToWindows('state:updated', state)
          syncWindowSurfaces()
        },
        isQuitting: () => isQuitting,
        refreshQuotes: async () => {
          await startupRendered
          if (!isQuitting) return quoteRuntime?.refreshAll()
        },
        setAutoRefreshQuotes,
        quit: quitApp
      },
      app.getPath('userData')
    )
    windowManager.create(process.argv.includes(TRAY_RESTORE_FLAG))
    await windowManager.waitForInitialRender()
    if (isQuitting) return
    finishStartupRender()
    initializeOptionalModules()
    dividendFinancingService.initializeIfMissing()
    fundamentalDataService.initializeIfMissing()
    quoteRuntime.start()
    stockTrackingMetricsRuntime.start()
    tradingCalendarRuntime.start()
    exchangeRateRuntime.start()
    void quoteRuntime.refreshAutomatically('startup')
    void quoteRuntime.primeSectorBindings(true)
    setTimeout(() => {
      void corporateActionService?.refreshWatchlist(
        state.watchlist
          .filter((stock) => {
            const market = marketFromQuoteId(stock.quoteId)
            return (
              market !== 'CN' ||
              (stock.instrumentType !== 'etf' &&
                Boolean(stock.position && stock.position.quantity > 0))
            )
          })
          .map((stock) => stock.quoteId)
      )
    }, 15_000)
  })
}

app.on('before-quit', cleanupBeforeQuit)

app.on('activate', () => {
  if (!windowManager?.isTrayGistBusy()) windowManager?.showMainWindow()
})

app.on('window-all-closed', () => {
  if (windowManager?.isTrayGistBusy()) return
  if (!state.settings.minimizeToTray && !windowManager?.isTaskbarMode()) app.quit()
})
