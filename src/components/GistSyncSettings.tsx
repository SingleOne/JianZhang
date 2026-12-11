import {
  CloudDownload,
  CloudUpload,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Sparkles
} from 'lucide-react'
import { useState } from 'react'
import type { useGistSync } from '../hooks/useGistSync'
import { useGistSyncSettings } from '../lib/data-center/runtime-hooks'
import { formatDateTime, formatFileSize } from '../lib/format'
import {
  GIST_SYNC_LABELS,
  GIST_SYNC_PROVIDERS,
  type GistSyncProvider,
  type GistSyncSettings as Settings
} from '../shared/types'
import { AppButton } from './AppButton'
import { AppInput } from './AppFormControls'

type GistSyncControls = ReturnType<typeof useGistSync>
type SyncAction = 'upload' | 'restore'

const UPLOAD_LABELS = {
  check: '检查远程版本…',
  confirm: '等待确认…',
  upload: '上传中…'
}

export function GistSyncSettings({
  sync,
  enabled,
  configBusy
}: {
  sync: GistSyncControls
  enabled: boolean
  configBusy: boolean
}) {
  const github = useGistSyncSettings('github', enabled)
  const gitee = useGistSyncSettings('gitee', enabled)
  const settings = { github, gitee }
  const connected = GIST_SYNC_PROVIDERS.filter((provider) => settings[provider].connected)
  const [selectedProvider, setSelectedProvider] = useState<GistSyncProvider | null>(null)
  const [choosing, setChoosing] = useState<SyncAction | null>(null)
  const provider = selectedProvider ?? connected[0] ?? 'github'
  const busy = configBusy || Boolean(sync.backupAction)

  const canSync = (target: GistSyncProvider, action: SyncAction) =>
    settings[target].syncPasswordReady &&
    !sync.loading[target] &&
    !sync.connectionActions[target] &&
    (action === 'upload' || Boolean(settings[target].gistId))

  const execute = (target: GistSyncProvider, action: SyncAction) => {
    setChoosing(null)
    setSelectedProvider(target)
    void sync[action](target)
  }

  const request = (action: SyncAction) => {
    if (connected.length === 1) execute(connected[0], action)
    else setChoosing((current) => (current === action ? null : action))
  }

  const action = sync.backupAction
  const uploading = action === 'check' || action === 'confirm' || action === 'upload'
  return (
    <section className="gist-sync-management" aria-label="Gist 同步">
      <div className="gist-sync-heading">
        <span className="gist-sync-heading-copy">
          <strong>Gist 同步</strong>
          <small>将用户数据加密后保存到所选平台的非公开 Gist</small>
        </span>
      </div>
      <div className="gist-sync-actions" role="group" aria-label="管理同步平台">
        {GIST_SYNC_PROVIDERS.map((target) => (
          <AppButton
            variant="plain"
            key={target}
            aria-pressed={target === provider}
            onClick={() => setSelectedProvider(target)}
          >
            {GIST_SYNC_LABELS[target]} · {settings[target].connected ? '已连接' : '未连接'}
          </AppButton>
        ))}
      </div>
      <GistConnection
        key={provider}
        provider={provider}
        settings={settings[provider]}
        sync={sync}
        busy={busy}
      />
      {connected.length ? (
        <>
          <div className="gist-sync-actions">
            <AppButton
              variant="plain"
              onClick={() => request('restore')}
              disabled={busy || !connected.some((target) => canSync(target, 'restore'))}
              aria-expanded={connected.length === 2 ? choosing === 'restore' : undefined}
            >
              {action === 'restore' ? (
                <RefreshCw size={15} className="is-spinning" />
              ) : (
                <CloudDownload size={15} />
              )}
              {action === 'restore'
                ? '恢复中…'
                : connected.length === 1
                  ? `从 ${GIST_SYNC_LABELS[connected[0]]} 恢复`
                  : '恢复备份'}
            </AppButton>
            <AppButton
              variant="plain"
              onClick={() => request('upload')}
              disabled={busy || !connected.some((target) => canSync(target, 'upload'))}
              aria-expanded={connected.length === 2 ? choosing === 'upload' : undefined}
            >
              {uploading ? (
                <RefreshCw size={15} className="is-spinning" />
              ) : (
                <CloudUpload size={15} />
              )}
              {uploading
                ? UPLOAD_LABELS[action]
                : connected.length === 1
                  ? `上传到 ${GIST_SYNC_LABELS[connected[0]]}`
                  : '上传备份'}
            </AppButton>
          </div>
          {choosing && connected.length === 2 ? (
            <div
              className="gist-connected-panel"
              role="group"
              aria-label={choosing === 'upload' ? '选择上传目标' : '选择恢复来源'}
            >
              <small>
                {choosing === 'upload' ? '选择上传到哪个 Gist' : '选择从哪个 Gist 恢复'}
              </small>
              <div className="gist-sync-actions">
                {connected.map((target) => (
                  <AppButton
                    variant="plain"
                    key={target}
                    disabled={busy || !canSync(target, choosing)}
                    onClick={() => execute(target, choosing)}
                  >
                    {GIST_SYNC_LABELS[target]} Gist
                  </AppButton>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

function GistConnection({
  provider,
  settings,
  sync,
  busy
}: {
  provider: GistSyncProvider
  settings: Settings
  sync: GistSyncControls
  busy: boolean
}) {
  const [token, setToken] = useState('')
  const platform = GIST_SYNC_LABELS[provider]
  const loading = sync.loading[provider]
  const disabled = busy || Boolean(loading || sync.connectionActions[provider])
  const authorization = provider === 'github' ? sync.githubAuthorization : null
  const connecting = sync.connectionActions[provider] === 'connect'
  return (
    <div className="gist-connected-panel" aria-label={`${platform} Gist 连接设置`}>
      {settings.connected ? (
        <>
          <div className="gist-account-row">
            <span>已连接 {settings.accountLogin ?? `${platform} 账号`}</span>
            <AppButton
              variant="plain"
              disabled={disabled}
              onClick={() => void sync.refresh(provider)}
            >
              刷新
            </AppButton>
            <AppButton
              variant="plain"
              disabled={disabled}
              onClick={() => void sync.disconnect(provider)}
            >
              断开
            </AppButton>
          </div>
          <div className="gist-target">
            {loading
              ? '正在查找同步 Gist…'
              : settings.gistId
                ? settings.requiresRemoteRestore
                  ? '远程版本与本机同步记录不一致'
                  : '已绑定同步 Gist'
                : '首次上传时自动创建同步 Gist'}
          </div>
          {provider === 'github' ? (
            <div className="gist-sync-actions">
              <AppButton
                variant="plain"
                disabled={disabled || !settings.gistId || !settings.syncPasswordReady}
                onClick={() => void sync.importMobileTrades()}
              >
                {sync.backupAction === 'import-mobile' ? '导入中…' : '导入手机变更'}
              </AppButton>
            </div>
          ) : null}
        </>
      ) : provider === 'github' ? (
        <>
          <AppButton
            className="gist-connect-button"
            variant="plain"
            onClick={() => void sync.connectGitHub()}
            disabled={disabled || !settings.connectionAvailable}
          >
            {connecting ? '等待网页授权…' : '连接 GitHub'}
          </AppButton>
          {authorization ? (
            <div className="gist-device-code">
              <span>请在已打开的 GitHub 网页输入验证码</span>
              <span className="gist-device-code-value">
                <strong>{authorization.userCode}</strong>
                <AppButton
                  variant="plain"
                  onClick={() => void navigator.clipboard.writeText(authorization.userCode)}
                  aria-label="复制 GitHub 设备验证码"
                >
                  <Copy size={15} />
                </AppButton>
              </span>
              <small>验证码已复制，完成授权后应用会自动继续</small>
            </div>
          ) : null}
          {!settings.connectionAvailable ? <small>当前版本无法发起 GitHub 网页授权</small> : null}
        </>
      ) : (
        <div className="gist-password-editor">
          <label>
            <span>Gitee 私人令牌</span>
            <AppInput
              type="password"
              value={token}
              autoComplete="off"
              placeholder="粘贴私人令牌"
              disabled={disabled || !settings.connectionAvailable}
              onChange={(event) => setToken(event.target.value)}
            />
          </label>
          <small>创建令牌时勾选 gists 和 user_info 权限。</small>
          <div className="gist-sync-actions">
            <AppButton
              variant="plain"
              disabled={!settings.connectionAvailable}
              onClick={() => void sync.openGiteeTokenPage()}
            >
              <ExternalLink size={14} /> 创建私人令牌
            </AppButton>
            <AppButton
              variant="plain"
              disabled={disabled || !token.trim() || !settings.connectionAvailable}
              onClick={async () => {
                if (await sync.connectGitee(token)) setToken('')
              }}
            >
              {connecting ? '连接中…' : '连接 Gitee'}
            </AppButton>
          </div>
        </div>
      )}
      {sync.errors[provider] ? (
        <small className="gist-sync-error">{sync.errors[provider]}</small>
      ) : null}
      {settings.connected || settings.hasStoredPassword ? (
        <GistPassword provider={provider} settings={settings} sync={sync} disabled={disabled} />
      ) : null}
      {settings.localDataGeneratedAt || settings.gistId ? (
        <div className="gist-sync-status">
          <ArchiveVersion
            title="本地版本"
            version={settings.localDataVersion}
            generatedAt={settings.localDataGeneratedAt}
            size={settings.localDataSizeBytes}
          />
          <ArchiveVersion
            title={`${platform} 远程版本`}
            version={settings.remoteDataVersion}
            generatedAt={settings.remoteDataGeneratedAt}
            size={settings.remoteDataSizeBytes}
            empty={settings.gistId ? '旧备份，重新上传后可读取' : '暂无备份'}
          />
        </div>
      ) : null}
    </div>
  )
}

function ArchiveVersion({
  title,
  version,
  generatedAt,
  size,
  empty = '--'
}: {
  title: string
  version?: string
  generatedAt?: string
  size?: number
  empty?: string
}) {
  return (
    <span className="gist-sync-version">
      <span>
        {title}
        {size === undefined ? '' : ` · ${formatFileSize(size)}`}
      </span>
      <span className="gist-sync-archive-version">版本号：{version?.slice(0, 12) ?? empty}</span>
      <span>打包时间：{generatedAt ? formatDateTime(generatedAt) : empty}</span>
    </span>
  )
}

function GistPassword({
  provider,
  settings,
  sync,
  disabled
}: {
  provider: GistSyncProvider
  settings: Settings
  sync: GistSyncControls
  disabled: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [visible, setVisible] = useState(false)
  const [draft, setDraft] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [message, setMessage] = useState('')
  const saved = sync.passwords[provider] ?? ''
  const inputType = visible ? 'text' : 'password'
  const ready = settings.syncPasswordReady && !editing
  const visibilityLabel = visible ? '隐藏同步密码' : '显示同步密码'
  const VisibilityIcon = visible ? EyeOff : Eye

  const save = async () => {
    if (!draft.trim() || draft !== confirmation) {
      setMessage(draft.trim() ? '两次输入的同步密码不一致' : '请输入同步密码')
      return
    }
    if (await sync.savePassword(provider, draft)) {
      setEditing(false)
      setVisible(false)
      setMessage('')
    }
  }

  return (
    <div className="gist-password-panel">
      <div className="gist-password-heading">
        <span>
          <KeyRound size={15} />
          <strong>同步密码</strong>
          {ready ? <small>已绑定本机</small> : null}
        </span>
        {settings.connected && ready ? (
          <AppButton
            variant="plain"
            disabled={disabled}
            onClick={() => {
              setDraft(saved)
              setConfirmation(saved)
              setEditing(true)
            }}
          >
            更换
          </AppButton>
        ) : null}
      </div>
      {ready ? (
        <div className="gist-password-value">
          <AppInput
            type={inputType}
            value={saved}
            readOnly
            aria-label={`${GIST_SYNC_LABELS[provider]} Gist 同步密码`}
          />
          <AppButton
            variant="plain"
            disabled={disabled}
            aria-label={visibilityLabel}
            title={visibilityLabel}
            onClick={() => setVisible(!visible)}
          >
            <VisibilityIcon size={15} />
          </AppButton>
          <AppButton
            variant="plain"
            disabled={disabled || !saved}
            aria-label="复制同步密码"
            title="复制同步密码"
            onClick={() => void navigator.clipboard.writeText(saved)}
          >
            <Copy size={15} />
          </AppButton>
        </div>
      ) : settings.connected ? (
        <div className="gist-password-editor">
          <label>
            <span>同步密码</span>
            <AppInput
              type={inputType}
              autoComplete="new-password"
              value={draft}
              placeholder={
                settings.gistId && !settings.syncPasswordReady
                  ? '输入远程备份使用的密码'
                  : '输入同步密码或生成安全密钥'
              }
              disabled={disabled}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <label>
            <span>确认密码</span>
            <AppInput
              type={inputType}
              autoComplete="new-password"
              value={confirmation}
              disabled={disabled}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          <div className="gist-password-editor-actions">
            <AppButton variant="plain" disabled={disabled} onClick={() => setVisible(!visible)}>
              <VisibilityIcon size={14} />
              {visible ? '隐藏' : '显示'}
            </AppButton>
            {!settings.gistId || settings.syncPasswordReady ? (
              <AppButton
                variant="plain"
                disabled={disabled}
                onClick={async () => {
                  const generated = await sync.generatePassword()
                  if (generated) {
                    setDraft(generated)
                    setConfirmation(generated)
                    setVisible(true)
                    setMessage('')
                  }
                }}
              >
                <Sparkles size={14} />
                生成安全密钥
              </AppButton>
            ) : null}
            {editing ? (
              <AppButton
                variant="plain"
                disabled={disabled}
                onClick={() => {
                  setEditing(false)
                  setVisible(false)
                  setMessage('')
                }}
              >
                取消
              </AppButton>
            ) : null}
            <AppButton
              variant="plain"
              className="is-primary"
              disabled={disabled}
              onClick={() => void save()}
            >
              {sync.connectionActions[provider] === 'password' ? '保存中…' : '保存并绑定本机'}
            </AppButton>
          </div>
          {message ? (
            <small className="gist-password-message">{message}</small>
          ) : draft && draft.length < 12 ? (
            <small className="gist-password-warning">
              密码较短，Gist 链接泄露后更容易被离线破解
            </small>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
