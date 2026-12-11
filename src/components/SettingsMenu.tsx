import { useAppStateField } from '../lib/data-center/hooks'
import { useCacheSummary, useGitHubSyncSettings } from '../lib/data-center/runtime-hooks'
import {
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Monitor,
  Moon,
  RefreshCw,
  Sparkles,
  Settings2,
  Sun,
  Upload
} from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { MARKET_CALENDAR_SOURCE_LABELS } from '../shared/market-calendar'
import { STOCK_MARKET_LABELS } from '../shared/stock-market'
import {
  MARKET_INDEX_OPTIONS,
  type AppSettings,
  type AppThemePreference,
  type CacheCategoryId,
  type DataSnapshotRuntimeState,
  type GitHubDeviceAuthorization,
  type MarketIndexId
} from '../shared/types'
import { applyAppThemePreference } from '../lib/theme'
import { AppButton } from './AppButton'
import { AppInput } from './AppFormControls'
import { stockApi } from '../lib/api'
import { MenuBarSettings } from './MenuBarSettings'
import './SettingsMenu.css'

const MarketInsightSettingsToggle = __JIANZHANG_MARKET_INSIGHT_ENABLED__
  ? lazy(() =>
      import('../modules/market-insight/renderer/MarketInsightSettingsToggle').then((module) => ({
        default: module.MarketInsightSettingsToggle
      }))
    )
  : null

const MARKET_INDEX_GROUPS = (['CN', 'HK', 'US'] as const).map((market) => ({
  market,
  options: MARKET_INDEX_OPTIONS.filter((index) => index.market === market)
}))

export type GitHubSyncUploadPhase = 'idle' | 'checking' | 'confirming' | 'uploading'

const GITHUB_UPLOAD_LABELS: Record<GitHubSyncUploadPhase, string> = {
  idle: '上传到 Gist',
  checking: '检查远程版本…',
  confirming: '等待确认…',
  uploading: '上传中…'
}

interface SettingsMenuProps {
  open: boolean
  onToggle: () => void
  onManageAccounts: () => void
  onManageFeeSchemes: () => void
  onChange: (settings: Partial<AppSettings>) => void
  onImportConfig: () => void
  onExportConfig: () => void
  configBusy: boolean
  githubSyncPassword: string | null
  githubGistLoading: boolean
  githubSyncPasswordSaving: boolean
  githubSyncError: string
  githubDeviceAuthorization: GitHubDeviceAuthorization | null
  githubSyncBusy: boolean
  githubSyncUploadPhase: GitHubSyncUploadPhase
  githubSyncDownloading: boolean
  onConnectGitHub: () => void
  onDisconnectGitHub: () => void
  onGenerateGitHubSyncPassword: () => Promise<string>
  onSaveGitHubSyncPassword: (password: string) => Promise<boolean>
  onUploadUserDataToGitHub: () => void
  onDownloadUserDataFromGitHub: () => void
  onImportMobileTrades: () => void
  onRefreshGitHubSyncSettings: () => void
  onRefreshTradingCalendar: () => void
  calendarRefreshing: boolean
  onRefreshExchangeRates: () => void
  exchangeRatesRefreshing: boolean
  fundamentalDataState: DataSnapshotRuntimeState
  onUpdateFundamentalData: () => void
  cacheBusy: boolean
  onRefreshCacheSummary: () => void
  onClearCaches: (categoryIds: CacheCategoryId[]) => void
}

const T_PLAN_DEFAULT_GROUPS = [
  { key: 'buyLevels', label: '买入五档', percentLabel: '跌幅' },
  { key: 'sellLevels', label: '卖出五档', percentLabel: '涨幅' }
] as const

type SettingsTab = 'market' | 'trading' | 'system' | 'data'

const SETTINGS_TABS = [
  { id: 'market', label: '行情' },
  { id: 'trading', label: '交易' },
  { id: 'system', label: '系统' },
  { id: 'data', label: '数据' }
] as const satisfies readonly { id: SettingsTab; label: string }[]

const STOCK_MARKETS = ['CN', 'HK', 'US'] as const

const THEME_OPTIONS = [
  { value: 'system', label: '跟随系统', icon: Monitor },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '夜间', icon: Moon }
] as const satisfies readonly {
  value: AppThemePreference
  label: string
  icon: typeof Monitor
}[]

function GitHubIcon({ size }: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.23c-3.22.7-3.9-1.37-3.9-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.04 1.78 2.72 1.27 3.38.97.1-.75.4-1.27.74-1.56-2.57-.29-5.27-1.29-5.27-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.16 1.18a10.96 10.96 0 0 1 5.75 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.4-2.71 5.38-5.29 5.67.42.36.79 1.06.79 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .7Z" />
    </svg>
  )
}

function formatCalendarRefreshTime(value: string | null): string {
  if (!value) return '尚未在线刷新'
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })
}

function dataStatusLabel(state: DataSnapshotRuntimeState): string {
  if (state.status === 'ready') return '数据有效'
  if (state.status === 'stale') return '已过期'
  if (state.status === 'queued') return '等待更新'
  if (state.status === 'updating') return '正在更新'
  if (state.status === 'failed') return '更新失败'
  return '尚无数据'
}

function formatCacheSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function SettingsMenu({
  open,
  onToggle,
  onManageAccounts,
  onManageFeeSchemes,
  onChange,
  onImportConfig,
  onExportConfig,
  configBusy,
  githubSyncPassword,
  githubGistLoading,
  githubSyncPasswordSaving,
  githubSyncError,
  githubDeviceAuthorization,
  githubSyncBusy,
  githubSyncUploadPhase,
  githubSyncDownloading,
  onConnectGitHub,
  onDisconnectGitHub,
  onGenerateGitHubSyncPassword,
  onSaveGitHubSyncPassword,
  onUploadUserDataToGitHub,
  onDownloadUserDataFromGitHub,
  onImportMobileTrades,
  onRefreshGitHubSyncSettings,
  onRefreshTradingCalendar,
  calendarRefreshing,
  onRefreshExchangeRates,
  exchangeRatesRefreshing,
  fundamentalDataState,
  onUpdateFundamentalData,
  cacheBusy,
  onRefreshCacheSummary,
  onClearCaches
}: SettingsMenuProps) {
  const settings = useAppStateField('settings')
  const cacheSummary = useCacheSummary(open)
  const githubSyncSettings = useGitHubSyncSettings(open)
  const isMacOS = stockApi.platform === 'macos'
  const [activeTab, setActiveTab] = useState<SettingsTab>('market')
  const [githubPasswordEditing, setGitHubPasswordEditing] = useState(false)
  const [githubPasswordVisible, setGitHubPasswordVisible] = useState(false)
  const [githubPasswordDraft, setGitHubPasswordDraft] = useState('')
  const [githubPasswordConfirmation, setGitHubPasswordConfirmation] = useState('')
  const [githubPasswordMessage, setGitHubPasswordMessage] = useState('')
  const [cacheAdvancedOpen, setCacheAdvancedOpen] = useState(false)
  const [selectedCacheIds, setSelectedCacheIds] = useState<CacheCategoryId[]>([])
  const githubControlsDisabled = githubSyncBusy || githubGistLoading

  const defaultCacheIds =
    cacheSummary?.categories
      .filter((category) => category.group === 'default')
      .map((category) => category.id) ?? []
  const advancedCacheCategories =
    cacheSummary?.categories.filter((category) => category.group !== 'default') ?? []

  const toggleCacheSelection = (categoryId: CacheCategoryId, selected: boolean) => {
    setSelectedCacheIds((current) => {
      if (selected) return current.includes(categoryId) ? current : [...current, categoryId]
      return current.filter((id) => id !== categoryId)
    })
  }

  const editGitHubPassword = () => {
    setGitHubPasswordDraft(githubSyncPassword ?? '')
    setGitHubPasswordConfirmation(githubSyncPassword ?? '')
    setGitHubPasswordMessage('')
    setGitHubPasswordEditing(true)
  }

  const generateGitHubPassword = async () => {
    const generated = await onGenerateGitHubSyncPassword()
    if (!generated) return
    setGitHubPasswordDraft(generated)
    setGitHubPasswordConfirmation(generated)
    setGitHubPasswordVisible(true)
    setGitHubPasswordMessage('已生成安全密钥，保存前可以自行修改')
  }

  const saveGitHubPassword = async () => {
    if (!githubPasswordDraft.trim()) {
      setGitHubPasswordMessage('请输入同步密码')
      return
    }
    if (githubPasswordDraft !== githubPasswordConfirmation) {
      setGitHubPasswordMessage('两次输入的同步密码不一致')
      return
    }
    if (await onSaveGitHubSyncPassword(githubPasswordDraft)) {
      setGitHubPasswordEditing(false)
      setGitHubPasswordMessage('')
    }
  }

  const toggleMarketIndex = (indexId: MarketIndexId, selected: boolean) => {
    const selectedIds = new Set(settings.marketIndexIds)
    if (selected) selectedIds.add(indexId)
    else selectedIds.delete(indexId)
    onChange({
      marketIndexIds: MARKET_INDEX_OPTIONS.filter((index) => selectedIds.has(index.id)).map(
        (index) => index.id
      )
    })
  }

  const updateTPlanDefault = (
    side: 'buyLevels' | 'sellLevels',
    index: number,
    key: 'targetPercent' | 'quantity',
    value: number
  ) => {
    onChange({
      tPlanDefaults: {
        ...settings.tPlanDefaults,
        [side]: settings.tPlanDefaults[side].map((level, levelIndex) =>
          levelIndex === index ? { ...level, [key]: Math.max(0, value || 0) } : level
        )
      }
    })
  }

  const updateManualExchangeRate = (currency: 'HKD' | 'USD', value: string) => {
    const manualOverrides = { ...settings.exchangeRates.manualOverrides }
    const parsed = Number(value)
    if (value.trim() && Number.isFinite(parsed) && parsed > 0) manualOverrides[currency] = parsed
    else delete manualOverrides[currency]
    onChange({
      exchangeRates: { ...settings.exchangeRates, manualOverrides }
    })
  }

  return (
    <details
      className="settings-menu"
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open && activeTab === 'data') onRefreshGitHubSyncSettings()
      }}
    >
      <summary
        className="secondary-button"
        title="设置"
        onClick={(event) => {
          event.preventDefault()
          onToggle()
        }}
      >
        <Settings2 size={17} />
        <span>设置</span>
      </summary>
      <div className="settings-popover">
        <div className="settings-heading">
          <strong>应用设置</strong>
          <span>修改后立即生效</span>
        </div>
        <div className="settings-tabs" role="tablist" aria-label="设置分类">
          {SETTINGS_TABS.map((tab) => (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`settings-panel-${tab.id}`}
              className={activeTab === tab.id ? 'is-active' : ''}
              onClick={() => {
                setActiveTab(tab.id)
                if (tab.id === 'data') onRefreshGitHubSyncSettings()
              }}
              key={tab.id}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="settings-panel" id={`settings-panel-${activeTab}`} role="tabpanel">
          {activeTab === 'market' ? (
            <>
              <label className="setting-row setting-row-input">
                <span>
                  <strong>重点关注刷新</strong>
                  <small>默认 5 秒，建议不少于 3 秒</small>
                </span>
                <span className="number-input-wrap">
                  <input
                    type="number"
                    min="3"
                    max="300"
                    value={settings.priorityRefreshSeconds}
                    onChange={(event) => {
                      const value = Math.min(300, Math.max(3, Number(event.target.value) || 3))
                      onChange({ priorityRefreshSeconds: value })
                    }}
                    aria-label="重点关注股票刷新间隔秒数"
                  />
                  <span>秒</span>
                </span>
              </label>
              <label className="setting-row setting-row-input">
                <span>
                  <strong>其余股票刷新</strong>
                  <small>默认 10 秒，建议不少于 3 秒</small>
                </span>
                <span className="number-input-wrap">
                  <input
                    type="number"
                    min="3"
                    max="300"
                    value={settings.regularRefreshSeconds}
                    onChange={(event) => {
                      const value = Math.min(300, Math.max(3, Number(event.target.value) || 3))
                      onChange({ regularRefreshSeconds: value })
                    }}
                    aria-label="其余股票刷新间隔秒数"
                  />
                  <span>秒</span>
                </span>
              </label>
              {MarketInsightSettingsToggle ? (
                <Suspense
                  fallback={
                    <div className="setting-row market-insight-setting-row">
                      <span>
                        <strong>市场观察</strong>
                        <small>正在读取功能设置…</small>
                      </span>
                      <input
                        className="switch-input"
                        type="checkbox"
                        disabled
                        aria-label="市场观察设置读取中"
                      />
                    </div>
                  }
                >
                  <MarketInsightSettingsToggle />
                </Suspense>
              ) : null}
              <section className="market-index-setting">
                <span className="settings-section-heading">
                  <strong>大盘指数</strong>
                  <small>选择显示在总收益左侧的指数，默认每个市场一个</small>
                </span>
                <div className="market-index-groups">
                  {MARKET_INDEX_GROUPS.map((group) => (
                    <div className="market-index-market" key={group.market}>
                      <strong>{STOCK_MARKET_LABELS[group.market]}</strong>
                      <div className="market-index-options">
                        {group.options.map((index) => (
                          <label key={index.id}>
                            <input
                              type="checkbox"
                              checked={settings.marketIndexIds.includes(index.id)}
                              onChange={(event) =>
                                toggleMarketIndex(index.id, event.target.checked)
                              }
                            />
                            <span>{index.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : null}

          {activeTab === 'trading' ? (
            <>
              <label className="setting-row setting-row-input reference-annual-rate-setting">
                <span>
                  <strong>参考年化收益率</strong>
                  <small>按此假设年化测算持仓周期的理财参考收益，修改后全部周期重新计算</small>
                  <small>留空不计算；支持 0%，仅作收益对照</small>
                </span>
                <span className="number-input-wrap">
                  <AppInput
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="未设置"
                    value={settings.referenceAnnualRatePercent ?? ''}
                    className={
                      settings.referenceAnnualRatePercent !== null &&
                      settings.referenceAnnualRatePercent > 0
                        ? 'is-up'
                        : 'is-flat'
                    }
                    onChange={(event) => {
                      const value = event.target.valueAsNumber
                      onChange({
                        referenceAnnualRatePercent:
                          Number.isFinite(value) && value >= 0 ? value : null
                      })
                    }}
                    aria-label="参考年化收益率（百分比）"
                  />
                  <span>%</span>
                </span>
              </label>
              <section className="trading-fee-setting">
                <span className="settings-section-heading">
                  <strong>股票账户管理</strong>
                  <small>管理股票账户、绑定费用方案及账户费率微调</small>
                </span>
                <AppButton onClick={onManageAccounts}>管理股票账户</AppButton>
              </section>
              <section className="trading-fee-setting">
                <span className="settings-section-heading">
                  <strong>费用方案管理</strong>
                  <small>维护统一默认费率、券商佣金参数及费用方案</small>
                </span>
                <AppButton onClick={onManageFeeSchemes}>管理费用方案</AppButton>
              </section>
              <section className="t-plan-default-setting">
                <span className="settings-section-heading">
                  <strong>双五档默认值</strong>
                  <small>新建 T 仓、交易后重排以及“重置双五档”时使用</small>
                </span>
                <div className="t-plan-default-groups">
                  {T_PLAN_DEFAULT_GROUPS.map((group) => (
                    <section className="t-plan-default-group" key={group.key}>
                      <strong>{group.label}</strong>
                      <div className="t-plan-default-level is-head">
                        <span>档</span>
                        <span>{group.percentLabel}%</span>
                        <span>数量</span>
                      </div>
                      {settings.tPlanDefaults[group.key].map((level, index) => (
                        <div className="t-plan-default-level" key={index}>
                          <b>T{index + 1}</b>
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={level.targetPercent}
                            onChange={(event) => {
                              updateTPlanDefault(
                                group.key,
                                index,
                                'targetPercent',
                                Number(event.target.value)
                              )
                            }}
                            aria-label={`${group.label} T${index + 1} ${group.percentLabel}`}
                          />
                          <input
                            type="number"
                            min="0"
                            step="100"
                            value={level.quantity}
                            onChange={(event) => {
                              updateTPlanDefault(
                                group.key,
                                index,
                                'quantity',
                                Number(event.target.value)
                              )
                            }}
                            aria-label={`${group.label} T${index + 1} 数量`}
                          />
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              </section>
              <label className="setting-row setting-row-input t-floating-profit-alert-default-setting">
                <span>
                  <strong>浮动盈亏提醒默认值</strong>
                  <small>新建交易批次默认提醒 ±该金额，当前批次可单独修改</small>
                </span>
                <span className="number-input-wrap">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={settings.tFloatingProfitAlertDefaultThreshold}
                    onChange={(event) => {
                      const value = Math.max(1, Number(event.target.value) || 1)
                      onChange({ tFloatingProfitAlertDefaultThreshold: value })
                    }}
                    aria-label="T仓浮动盈亏提醒默认金额"
                  />
                  <span>元</span>
                </span>
              </label>
            </>
          ) : null}

          {activeTab === 'system' ? (
            <>
              <div className="setting-row theme-setting-row">
                <span>
                  <strong>界面主题</strong>
                  <small>夜间模式使用深海军蓝背景，并保持红涨绿跌</small>
                </span>
                <div className="theme-option-group" role="radiogroup" aria-label="界面主题">
                  {THEME_OPTIONS.map((option) => {
                    const Icon = option.icon
                    const selected = settings.theme === option.value
                    return (
                      <button
                        className={selected ? 'is-selected' : ''}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          applyAppThemePreference(option.value)
                          onChange({ theme: option.value })
                        }}
                        key={option.value}
                      >
                        <Icon size={14} />
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              </div>
              <label className="setting-row">
                <span>
                  <strong>{isMacOS ? '菜单栏行情' : '任务栏行情'}</strong>
                  <small>显示已在“操作”列选中的股票</small>
                </span>
                <input
                  className="switch-input"
                  type="checkbox"
                  checked={settings.showTaskbarTicker}
                  onChange={(event) => onChange({ showTaskbarTicker: event.target.checked })}
                />
              </label>
              {isMacOS ? (
                <MenuBarSettings settings={settings} onChange={onChange} />
              ) : (
                <label className="setting-row setting-row-position">
                  <span>
                    <strong>任务栏横向位置</strong>
                    <small>拖动滑块，避开任务栏已有内容</small>
                  </span>
                  <span className="position-slider-wrap">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={settings.taskbarPositionPercent}
                      onChange={(event) => {
                        onChange({
                          taskbarPositionPercent: Number(event.target.value)
                        })
                      }}
                      aria-label="任务栏行情横向位置"
                    />
                    <span className="position-slider-labels">
                      <span>最左</span>
                      <output>{settings.taskbarPositionPercent}%</output>
                      <span>最右</span>
                    </span>
                  </span>
                </label>
              )}
              <label className="setting-row">
                <span>
                  <strong>开机自动启动</strong>
                  <small>{isMacOS ? '登录 macOS 后自动运行' : '登录 Windows 后自动运行'}</small>
                </span>
                <input
                  className="switch-input"
                  type="checkbox"
                  checked={settings.startWithWindows}
                  onChange={(event) => onChange({ startWithWindows: event.target.checked })}
                />
              </label>
              <label className="setting-row">
                <span>
                  <strong>关闭后驻留</strong>
                  <small>
                    {isMacOS
                      ? '继续在菜单栏显示行情并后台刷新'
                      : '继续在任务栏直接显示行情并后台刷新'}
                  </small>
                </span>
                <input
                  className="switch-input"
                  type="checkbox"
                  checked={settings.minimizeToTray}
                  onChange={(event) => onChange({ minimizeToTray: event.target.checked })}
                />
              </label>
            </>
          ) : null}

          {activeTab === 'data' ? (
            <>
              <div className="trading-calendar-setting">
                <span>
                  <strong>交易日历</strong>
                  <small>A股来自上交所，港股来自港交所，美股按纽交所年度规则生成</small>
                  <span className="trading-calendar-market-list">
                    {STOCK_MARKETS.map((market) => {
                      const calendar = settings.tradingCalendar.markets[market]
                      return (
                        <small className={calendar.lastError ? 'is-error' : ''} key={market}>
                          {STOCK_MARKET_LABELS[market]} ·{' '}
                          {MARKET_CALENDAR_SOURCE_LABELS[calendar.source]}
                          {' · '}覆盖至 {calendar.coveredThroughYear} 年{' · '}刷新{' '}
                          {formatCalendarRefreshTime(calendar.lastRefreshedAt)}
                          {calendar.lastError ? ` · ${calendar.lastError}` : ''}
                        </small>
                      )
                    })}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onRefreshTradingCalendar}
                  disabled={calendarRefreshing}
                >
                  <RefreshCw size={14} className={calendarRefreshing ? 'is-spinning' : ''} />
                  {calendarRefreshing ? '刷新中' : '手动刷新'}
                </button>
              </div>
              <div className="trading-calendar-setting exchange-rate-setting">
                <span>
                  <strong>人民币汇率中间价</strong>
                  <small>数据来源为从中国外汇交易中心获取的的国家外汇管理局发布的数据</small>
                  <small>每日北京时间 09:20 后自动检查</small>
                  <small className={settings.exchangeRates.lastError ? 'is-error' : ''}>
                    汇率日期 {settings.exchangeRates.rateDate ?? '--'} · 最近获取{' '}
                    {formatCalendarRefreshTime(settings.exchangeRates.fetchedAt)}
                    {settings.exchangeRates.lastError
                      ? ` · ${settings.exchangeRates.lastError}`
                      : ''}
                  </small>
                  <span className="exchange-rate-fields">
                    {(['HKD', 'USD'] as const).map((currency) => (
                      <label key={currency}>
                        <span>{currency}/CNY</span>
                        <input
                          type="number"
                          min="0.000001"
                          step="0.000001"
                          value={settings.exchangeRates.manualOverrides[currency] ?? ''}
                          placeholder={
                            settings.exchangeRates.rates[currency]?.toFixed(6) ?? '等待官方数据'
                          }
                          onChange={(event) =>
                            updateManualExchangeRate(currency, event.target.value)
                          }
                          aria-label={`${currency}兑人民币手工覆盖汇率`}
                        />
                        <small>
                          {settings.exchangeRates.manualOverrides[currency] === undefined
                            ? `官方 ${settings.exchangeRates.rates[currency]?.toFixed(6) ?? '--'}`
                            : '正在使用手工覆盖'}
                        </small>
                      </label>
                    ))}
                  </span>
                  <small>留空使用官方中间价；该汇率仅用于组合估值，不代表券商实际结算汇率</small>
                </span>
                <button
                  type="button"
                  onClick={onRefreshExchangeRates}
                  disabled={exchangeRatesRefreshing}
                >
                  <RefreshCw size={14} className={exchangeRatesRefreshing ? 'is-spinning' : ''} />
                  {exchangeRatesRefreshing ? '刷新中' : '手动刷新'}
                </button>
              </div>
              <div className={`fundamental-data-setting is-${fundamentalDataState.status}`}>
                <span>
                  <strong>基本面财务数据</strong>
                  <small>
                    {fundamentalDataState.periodLabel ?? '等待首次获取'} ·
                    {fundamentalDataState.recordCount > 0
                      ? ` ${fundamentalDataState.recordCount.toLocaleString('zh-CN')} 家公司`
                      : ' 暂无公司数据'}
                  </small>
                  <small>
                    状态：{dataStatusLabel(fundamentalDataState)} · 最近生成：
                    {formatCalendarRefreshTime(fundamentalDataState.generatedAt)}
                  </small>
                  {fundamentalDataState.staleReason ? (
                    <small className="is-warning">{fundamentalDataState.staleReason}</small>
                  ) : null}
                  {fundamentalDataState.progressMessage ? (
                    <small>{fundamentalDataState.progressMessage}</small>
                  ) : null}
                  {fundamentalDataState.error ? (
                    <small className="is-error">{fundamentalDataState.error}</small>
                  ) : null}
                </span>
                <button
                  type="button"
                  onClick={onUpdateFundamentalData}
                  disabled={
                    fundamentalDataState.status === 'queued' ||
                    fundamentalDataState.status === 'updating'
                  }
                >
                  <RefreshCw
                    size={14}
                    className={fundamentalDataState.status === 'updating' ? 'is-spinning' : ''}
                  />
                  {fundamentalDataState.status === 'queued'
                    ? '等待中'
                    : fundamentalDataState.status === 'updating'
                      ? '更新中'
                      : '立即更新'}
                </button>
              </div>
              <div className="cache-management">
                <span className="cache-management-heading">
                  <span>
                    <strong>缓存管理</strong>
                    <small>默认只清理行情临时缓存和诊断日志；清理后应用会自动重启</small>
                  </span>
                  <button type="button" onClick={onRefreshCacheSummary} disabled={cacheBusy}>
                    {cacheBusy ? '处理中…' : '刷新统计'}
                  </button>
                </span>
                <div className="cache-management-summary">
                  {cacheSummary ? (
                    <>
                      {cacheSummary.categories
                        .filter((category) => category.group === 'default')
                        .map((category) => (
                          <span key={category.id}>
                            {category.label} {formatCacheSize(category.sizeBytes)}
                          </span>
                        ))}
                    </>
                  ) : (
                    <span>正在读取缓存占用…</span>
                  )}
                </div>
                <div className="cache-management-actions">
                  <button
                    type="button"
                    onClick={() => onClearCaches(defaultCacheIds)}
                    disabled={cacheBusy || defaultCacheIds.length === 0}
                  >
                    {cacheBusy ? '清理中…' : '清理临时缓存和日志'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCacheAdvancedOpen((open) => !open)}
                    disabled={cacheBusy || !cacheSummary}
                  >
                    {cacheAdvancedOpen ? '收起高级清理' : '高级清理'}
                  </button>
                </div>
                {cacheAdvancedOpen ? (
                  <div className="cache-advanced-panel">
                    <small>以下数据按股票或模块保存，清理后相关页面需要重新获取。</small>
                    {advancedCacheCategories.map((category) => (
                      <label key={category.id} className="cache-category-option">
                        <input
                          type="checkbox"
                          checked={selectedCacheIds.includes(category.id)}
                          onChange={(event) =>
                            toggleCacheSelection(category.id, event.target.checked)
                          }
                          disabled={cacheBusy}
                        />
                        <span>
                          <strong>
                            {category.label}
                            {category.group === 'separate' ? ' · 需单独确认' : ''}
                          </strong>
                          <small>
                            {category.description} · {formatCacheSize(category.sizeBytes)}
                          </small>
                        </span>
                      </label>
                    ))}
                    <button
                      type="button"
                      className="cache-advanced-clear-button"
                      onClick={() => onClearCaches(selectedCacheIds)}
                      disabled={cacheBusy || selectedCacheIds.length === 0}
                    >
                      清理选中数据
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="config-management">
                <span>
                  <strong>用户数据备份</strong>
                  <small>
                    备份自选、追踪、持仓、交易、设置、AI 数据和 API Key；文件暂未加密，请妥善保管
                  </small>
                </span>
                <span className="config-management-actions">
                  <button type="button" onClick={onImportConfig} disabled={configBusy}>
                    <Upload size={15} />
                    导入用户数据
                  </button>
                  <button type="button" onClick={onExportConfig} disabled={configBusy}>
                    <Download size={15} />
                    导出用户数据
                  </button>
                </span>
              </div>
              <div className="github-sync-management">
                <span className="github-sync-heading">
                  <span className="github-sync-heading-copy">
                    <span className="github-sync-title">
                      <strong>GitHub Gist 同步</strong>
                      <GitHubIcon size={16} />
                      {githubSyncSettings.connected ? (
                        <span className="github-connection-summary">
                          （已连接 {githubSyncSettings.accountLogin ?? 'GitHub 账号'} ·{' '}
                          <button
                            type="button"
                            onClick={onDisconnectGitHub}
                            disabled={githubControlsDisabled}
                          >
                            断开
                          </button>
                          ）
                        </span>
                      ) : null}
                    </span>
                    <small>使用本机同步密码加密后保存到 Secret Gist</small>
                  </span>
                </span>
                {!githubSyncSettings.connected ? (
                  <button
                    className="github-connect-button"
                    type="button"
                    onClick={onConnectGitHub}
                    disabled={githubSyncBusy || !githubSyncSettings.oauthAvailable}
                  >
                    <GitHubIcon size={15} />
                    {githubSyncBusy ? '等待网页授权…' : '连接 GitHub'}
                  </button>
                ) : (
                  <div className="github-connected-panel">
                    <div className="github-gist-target">
                      {githubGistLoading ? (
                        '正在自动查找 Gist…'
                      ) : githubSyncSettings.gistId ? (
                        <>
                          <strong>Secret Gist 已绑定</strong> ·{' '}
                          {githubSyncSettings.requiresRemoteRestore
                            ? '远程版本与本机同步记录不一致，上传时会提示覆盖风险'
                            : `Gist ${githubSyncSettings.gistId.slice(0, 10)} · jianzhang-user-data.json`}
                        </>
                      ) : (
                        <>
                          <strong>尚未创建同步 Gist</strong> · 首次上传时自动创建，无需填写 Gist
                          链接
                        </>
                      )}
                    </div>
                    {githubSyncError ? (
                      <small className="github-sync-error">{githubSyncError}</small>
                    ) : null}
                  </div>
                )}
                {githubDeviceAuthorization ? (
                  <div className="github-device-code">
                    <span>请在已打开的 GitHub 网页输入验证码</span>
                    <span className="github-device-code-value">
                      <strong>{githubDeviceAuthorization.userCode}</strong>
                      <button
                        type="button"
                        onClick={() =>
                          void navigator.clipboard.writeText(githubDeviceAuthorization.userCode)
                        }
                        aria-label="复制 GitHub 设备验证码"
                        title="复制验证码"
                      >
                        <Copy size={15} />
                      </button>
                    </span>
                    <small>验证码已复制，完成授权后应用会自动继续</small>
                  </div>
                ) : null}
                {!githubSyncSettings.connected && githubSyncError ? (
                  <small className="github-sync-error">{githubSyncError}</small>
                ) : null}
                {!githubSyncSettings.oauthAvailable ? (
                  <small className="github-oauth-unavailable">
                    当前构建未配置 GitHub OAuth App Client ID，暂时不能发起网页授权
                  </small>
                ) : null}
                {githubSyncSettings.connected || githubSyncSettings.hasStoredPassword ? (
                  <div className="github-password-panel">
                    <span className="github-password-heading">
                      <span>
                        <KeyRound size={15} />
                        <strong>同步密码</strong>
                        {githubSyncSettings.syncPasswordReady && !githubPasswordEditing ? (
                          <small>已绑定本机；本地显示和使用不需要再次验证</small>
                        ) : null}
                      </span>
                      {githubSyncSettings.connected &&
                      githubSyncSettings.syncPasswordReady &&
                      !githubPasswordEditing ? (
                        <button
                          type="button"
                          onClick={editGitHubPassword}
                          disabled={githubControlsDisabled}
                        >
                          更换
                        </button>
                      ) : null}
                    </span>
                    {githubSyncSettings.syncPasswordReady && !githubPasswordEditing ? (
                      <div className="github-password-value">
                        <input
                          type={githubPasswordVisible ? 'text' : 'password'}
                          value={githubSyncPassword ?? ''}
                          readOnly
                          aria-label="本机保存的 GitHub Gist 同步密码"
                        />
                        <button
                          type="button"
                          onClick={() => setGitHubPasswordVisible((visible) => !visible)}
                          disabled={githubControlsDisabled}
                          aria-label={githubPasswordVisible ? '隐藏同步密码' : '显示同步密码'}
                          title={githubPasswordVisible ? '隐藏同步密码' : '显示同步密码'}
                        >
                          {githubPasswordVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (githubSyncPassword) {
                              void navigator.clipboard.writeText(githubSyncPassword)
                            }
                          }}
                          disabled={githubControlsDisabled}
                          aria-label="复制同步密码"
                          title="复制同步密码"
                        >
                          <Copy size={15} />
                        </button>
                      </div>
                    ) : githubSyncSettings.connected ? (
                      <div className="github-password-editor">
                        <label>
                          <span>同步密码</span>
                          <input
                            type={githubPasswordVisible ? 'text' : 'password'}
                            value={githubPasswordDraft}
                            onChange={(event) => setGitHubPasswordDraft(event.target.value)}
                            disabled={githubControlsDisabled}
                            placeholder="由你设置，或使用安全密钥生成器"
                            autoComplete="new-password"
                          />
                        </label>
                        <label>
                          <span>确认密码</span>
                          <input
                            type={githubPasswordVisible ? 'text' : 'password'}
                            value={githubPasswordConfirmation}
                            onChange={(event) => setGitHubPasswordConfirmation(event.target.value)}
                            disabled={githubControlsDisabled}
                            placeholder="再次输入同步密码"
                            autoComplete="new-password"
                          />
                        </label>
                        <span className="github-password-editor-actions">
                          <button
                            type="button"
                            onClick={() => setGitHubPasswordVisible((visible) => !visible)}
                            disabled={githubControlsDisabled}
                          >
                            {githubPasswordVisible ? <EyeOff size={14} /> : <Eye size={14} />}
                            {githubPasswordVisible ? '隐藏' : '显示'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void generateGitHubPassword()}
                            disabled={githubControlsDisabled}
                          >
                            <Sparkles size={14} />
                            生成安全密钥
                          </button>
                          {githubSyncSettings.syncPasswordReady ? (
                            <button
                              type="button"
                              onClick={() => {
                                setGitHubPasswordEditing(false)
                                setGitHubPasswordMessage('')
                              }}
                              disabled={githubControlsDisabled}
                            >
                              取消
                            </button>
                          ) : null}
                          <button
                            className="is-primary"
                            type="button"
                            onClick={() => void saveGitHubPassword()}
                            disabled={githubControlsDisabled}
                          >
                            {githubSyncPasswordSaving ? '保存中…' : '保存并绑定本机'}
                          </button>
                        </span>
                        {githubPasswordMessage ? (
                          <small className="github-password-message">{githubPasswordMessage}</small>
                        ) : githubPasswordDraft && githubPasswordDraft.length < 12 ? (
                          <small className="github-password-warning">
                            密码较短，Gist 链接泄露后更容易被离线破解
                          </small>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {githubSyncSettings.connected ? (
                  <div className="github-sync-actions">
                    <button
                      type="button"
                      onClick={onDownloadUserDataFromGitHub}
                      disabled={
                        githubControlsDisabled ||
                        !githubSyncSettings.gistId ||
                        !githubSyncSettings.syncPasswordReady
                      }
                    >
                      {githubSyncDownloading ? (
                        <RefreshCw size={15} className="is-spinning" />
                      ) : (
                        <CloudDownload size={15} />
                      )}
                      {githubSyncDownloading ? '恢复中…' : '从 GitHub 恢复'}
                    </button>
                    <AppButton
                      variant="plain"
                      onClick={onImportMobileTrades}
                      disabled={
                        githubControlsDisabled ||
                        !githubSyncSettings.gistId ||
                        !githubSyncSettings.syncPasswordReady
                      }
                    >
                      导入手机变更
                    </AppButton>
                    <AppButton
                      variant="plain"
                      onClick={onUploadUserDataToGitHub}
                      disabled={githubControlsDisabled || !githubSyncSettings.syncPasswordReady}
                      aria-busy={
                        githubSyncUploadPhase === 'checking' ||
                        githubSyncUploadPhase === 'uploading'
                      }
                    >
                      {githubSyncUploadPhase === 'checking' ||
                      githubSyncUploadPhase === 'uploading' ? (
                        <RefreshCw size={15} className="is-spinning" />
                      ) : (
                        <CloudUpload size={15} />
                      )}
                      {GITHUB_UPLOAD_LABELS[githubSyncUploadPhase]}
                    </AppButton>
                  </div>
                ) : null}
                {githubSyncSettings.localDataGeneratedAt || githubSyncSettings.gistId ? (
                  <small className="github-sync-status">
                    <span className="github-sync-version">
                      <span>
                        本地版本
                        {githubSyncSettings.localDataSizeBytes !== undefined
                          ? ` · ${formatCacheSize(githubSyncSettings.localDataSizeBytes)}`
                          : ''}
                      </span>
                      <span className="github-sync-archive-version">
                        版本号：{githubSyncSettings.localDataVersion?.slice(0, 12) ?? '--'}
                      </span>
                      <span>
                        打包时间：
                        {githubSyncSettings.localDataGeneratedAt
                          ? formatCalendarRefreshTime(githubSyncSettings.localDataGeneratedAt)
                          : '--'}
                      </span>
                    </span>
                    <span className="github-sync-version">
                      <span>
                        远程版本
                        {githubSyncSettings.remoteDataSizeBytes !== undefined
                          ? ` · ${formatCacheSize(githubSyncSettings.remoteDataSizeBytes)}`
                          : ''}
                      </span>
                      <span className="github-sync-archive-version">
                        版本号：
                        {githubSyncSettings.remoteDataVersion?.slice(0, 12) ??
                          (githubSyncSettings.gistId ? '旧备份，重新上传后可直接读取' : '--')}
                      </span>
                      <span>
                        打包时间：
                        {githubSyncSettings.remoteDataGeneratedAt
                          ? formatCalendarRefreshTime(githubSyncSettings.remoteDataGeneratedAt)
                          : githubSyncSettings.gistId
                            ? '旧备份，重新上传后可直接读取'
                            : '暂无备份'}
                      </span>
                    </span>
                  </small>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </details>
  )
}
