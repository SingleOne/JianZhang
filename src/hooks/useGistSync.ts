import { useCallback, useEffect, useState } from 'react'
import { useConfirmDialog } from '../components/ConfirmDialog'
import { stockApi } from '../lib/api'
import {
  GIST_SYNC_LABELS,
  GIST_SYNC_PROVIDERS,
  type ConfigImportResult,
  type GistSyncProvider,
  type GitHubDeviceAuthorization
} from '../shared/types'

type ConnectionAction = 'connect' | 'disconnect' | 'password'
type BackupAction = 'check' | 'confirm' | 'upload' | 'restore' | 'import-mobile'

export function useGistSync({
  restoreBackup,
  reportError,
  reportSuccess,
  showUploadNotice
}: {
  restoreBackup: (result: ConfigImportResult, tone: 'default') => Promise<boolean>
  reportError: (message: string) => void
  reportSuccess: (message: string) => void
  showUploadNotice: (message: string) => void
}) {
  const confirm = useConfirmDialog()
  const [backupAction, setBackupAction] = useState<BackupAction | null>(null)
  const [connectionActions, setConnectionActions] = useState<
    Partial<Record<GistSyncProvider, ConnectionAction | null>>
  >({})
  const [loading, setLoading] = useState<Partial<Record<GistSyncProvider, boolean>>>({})
  const [errors, setErrors] = useState<Partial<Record<GistSyncProvider, string>>>({})
  const [passwords, setPasswords] = useState<Partial<Record<GistSyncProvider, string | null>>>({})
  const [githubAuthorization, setGitHubAuthorization] = useState<GitHubDeviceAuthorization | null>(
    null
  )

  const readPassword = useCallback(async (provider: GistSyncProvider) => {
    const password = await stockApi.getGistSyncPassword(provider)
    setPasswords((current) => ({ ...current, [provider]: password }))
  }, [])

  const refresh = useCallback(async (provider: GistSyncProvider) => {
    setLoading((current) => ({ ...current, [provider]: true }))
    setErrors((current) => ({ ...current, [provider]: '' }))
    try {
      return await stockApi.refreshSyncGist(provider)
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : `无法读取 ${GIST_SYNC_LABELS[provider]} Gist`
      setErrors((current) => ({ ...current, [provider]: message }))
    } finally {
      setLoading((current) => ({ ...current, [provider]: false }))
    }
  }, [])

  useEffect(() => {
    for (const provider of GIST_SYNC_PROVIDERS) {
      void readPassword(provider).catch(() => undefined)
      void stockApi
        .getGistSyncSettings(provider)
        .then(async (settings) => {
          if (settings.connected) await refresh(provider)
        })
        .catch(() => undefined)
    }
  }, [readPassword, refresh])

  const run = async (
    provider: GistSyncProvider,
    action: ConnectionAction | 'check' | 'restore' | 'import-mobile',
    task: () => Promise<void>
  ) => {
    const setAction =
      action === 'check' || action === 'restore' || action === 'import-mobile'
        ? (active: boolean) => setBackupAction(active ? action : null)
        : (active: boolean) =>
            setConnectionActions((current) => ({ ...current, [provider]: active ? action : null }))
    setAction(true)
    setErrors((current) => ({ ...current, [provider]: '' }))
    try {
      await task()
      return true
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : `${GIST_SYNC_LABELS[provider]} 同步操作失败`
      setErrors((current) => ({ ...current, [provider]: message }))
      reportError(message)
      return false
    } finally {
      setAction(false)
    }
  }

  return {
    backupAction,
    connectionActions,
    loading,
    errors,
    passwords,
    githubAuthorization,
    refresh,
    connectGitHub: () =>
      run('github', 'connect', async () => {
        const authorization = await stockApi.startGitHubLogin()
        setGitHubAuthorization(authorization)
        reportSuccess(`GitHub 授权网页已打开，验证码 ${authorization.userCode} 已复制`)
        try {
          await stockApi.completeGitHubLogin(authorization.loginId)
        } finally {
          setGitHubAuthorization(null)
        }
        const settings = await refresh('github')
        reportSuccess(settings?.gistId ? '已连接 GitHub 并找到同步备份' : '已连接 GitHub')
      }),
    openGiteeTokenPage: async () => {
      try {
        await stockApi.openGiteeTokenPage()
      } catch (reason) {
        reportError(reason instanceof Error ? reason.message : '无法打开 Gitee 私人令牌页面')
      }
    },
    connectGitee: (token: string) =>
      run('gitee', 'connect', async () => {
        const settings = await stockApi.connectGiteeGist(token)
        reportSuccess(settings.gistId ? '已连接 Gitee 并找到同步备份' : '已连接 Gitee')
      }),
    disconnect: (provider: GistSyncProvider) =>
      run(provider, 'disconnect', async () => {
        await stockApi.disconnectSyncGist(provider)
        reportSuccess(`已断开 ${GIST_SYNC_LABELS[provider]} 连接`)
      }),
    generatePassword: async () => {
      try {
        return await stockApi.generateGistSyncPassword()
      } catch (reason) {
        reportError(reason instanceof Error ? reason.message : '安全密钥生成失败')
        return ''
      }
    },
    savePassword: (provider: GistSyncProvider, password: string) =>
      run(provider, 'password', async () => {
        await stockApi.saveGistSyncPassword(provider, password)
        setPasswords((current) => ({ ...current, [provider]: password.trim() }))
        reportSuccess(`${GIST_SYNC_LABELS[provider]} Gist 同步密码已保存到本机`)
      }),
    upload: (provider: GistSyncProvider) =>
      run(provider, 'check', async () => {
        showUploadNotice('')
        const platform = GIST_SYNC_LABELS[provider]
        const latest = await stockApi.refreshSyncGist(provider)
        if (!latest.syncPasswordReady) throw new Error(`请先设置并保存 ${platform} Gist 同步密码`)
        const remoteVersion = provider === 'github' ? latest.remoteFileHash : latest.remoteVersion
        const localUpdatedAt = Date.parse(latest.localDataUpdatedAt ?? '')
        const remoteUpdatedAt = Date.parse(latest.remoteDataUpdatedAt ?? '')
        const versionWarning = latest.requiresRemoteRestore
          ? Number.isFinite(localUpdatedAt) &&
            Number.isFinite(remoteUpdatedAt) &&
            localUpdatedAt < remoteUpdatedAt
            ? '本机数据更新时间早于远程备份，远程可能包含其他设备的新数据。'
            : '远程备份版本与本机上次同步记录不一致。'
          : ''
        setBackupAction('confirm')
        await confirm({
          title: `上传用户数据到 ${platform} Gist`,
          message: latest.gistId
            ? `${versionWarning}将加密全部用户数据（含 AI API Key），并覆盖此平台的同步 Gist。`
            : '将加密全部用户数据（含 AI API Key），并创建一个非公开 Gist。',
          confirmLabel: latest.requiresRemoteRestore ? '仍然上传并覆盖' : '确认上传',
          loadingLabel: '上传中…',
          onConfirm: async () => {
            setBackupAction('upload')
            const result = await stockApi.uploadUserDataToGist(provider, remoteVersion ?? null)
            showUploadNotice(
              `用户数据已加密上传到 ${platform} Gist，版本 ${result.version.slice(0, 7)}`
            )
          }
        })
      }),
    importMobileTrades: () =>
      run('github', 'import-mobile', async () => {
        showUploadNotice('')
        const result = await stockApi.importMobileTrades()
        const messages = []
        if (result.imported > 0) {
          messages.push(`已导入 ${result.imported} 项手机变更。上传桌面备份后，手机会确认同步。`)
        }
        if (result.marketIndexSettingsUpdated) messages.push('已导入手机的市场指数设置。')
        if (result.watchlistOrderUpdated) messages.push('已同步手机的自选顺序。')
        showUploadNotice(messages.join(' ') || '暂无可导入的手机变更。')
        if (result.conflicts.length > 0) {
          setErrors((current) => ({
            ...current,
            github: result.conflicts.map(({ quoteId, reason }) => `${quoteId} ${reason}`).join('。')
          }))
        }
      }),
    restore: (provider: GistSyncProvider) =>
      run(provider, 'restore', async () => {
        const result = await stockApi.downloadUserDataFromGist(provider)
        await restoreBackup(result, 'default')
      })
  }
}
