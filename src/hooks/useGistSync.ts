import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirmDialog } from '../components/ConfirmDialog'
import { stockApi } from '../lib/api'
import { prepareGistUpload } from '../shared/gist-confirmation'
import {
  GIST_SYNC_LABELS,
  GIST_SYNC_PROVIDERS,
  type ConfigImportResult,
  type GistSyncProvider,
  type GistSyncRequest,
  type GitHubDeviceAuthorization
} from '../shared/types'

type ConnectionAction = 'connect' | 'disconnect' | 'password'
type BackupAction = 'check' | 'confirm' | 'upload' | 'restore'

export function useGistSync({
  restoreBackup,
  reportError,
  reportSuccess,
  configBusy
}: {
  restoreBackup: (result: ConfigImportResult, tone: 'default') => Promise<boolean>
  reportError: (message: string) => void
  reportSuccess: (message: string) => void
  configBusy: boolean
}) {
  const confirm = useConfirmDialog()
  const backupRunning = useRef(false)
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
    action: ConnectionAction | GistSyncRequest['action'],
    task: () => Promise<void>
  ) => {
    const backup = action === 'upload' || action === 'restore'
    if (backup && (backupRunning.current || configBusy || connectionActions[provider])) {
      stockApi.notifyGistSyncProblem({ provider, action }, 'busy')
      return false
    }
    const setAction = (active: boolean) => {
      if (backup) {
        backupRunning.current = active
        setBackupAction(active ? (action === 'upload' ? 'check' : 'restore') : null)
      } else {
        setConnectionActions((current) => ({ ...current, [provider]: active ? action : null }))
      }
    }
    setAction(true)
    setErrors((current) => ({ ...current, [provider]: '' }))
    try {
      await task()
      return true
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : `${GIST_SYNC_LABELS[provider]} 同步操作失败`
      setErrors((current) => ({ ...current, [provider]: message }))
      if (backup) stockApi.notifyGistSyncProblem({ provider, action }, 'failed')
      else reportError(message)
      return false
    } finally {
      setAction(false)
    }
  }

  useEffect(() => {
    stockApi.setBusyGistProviders(
      GIST_SYNC_PROVIDERS.filter(
        (provider) => configBusy || backupAction || connectionActions[provider] || loading[provider]
      )
    )
  }, [backupAction, configBusy, connectionActions, loading])

  useEffect(() => {
    return stockApi.onTrayGistFinished((provider) => {
      void stockApi.getGistSyncSettings(provider).catch(() => undefined)
    })
  }, [])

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
      run(provider, 'upload', async () => {
        const latest = await stockApi.refreshSyncGist(provider)
        const { confirmation, remoteVersion } = prepareGistUpload(provider, latest)
        setBackupAction('confirm')
        await confirm({
          ...confirmation,
          onBusy: () => stockApi.notifyGistSyncProblem({ provider, action: 'upload' }, 'busy'),
          onConfirm: async () => {
            setBackupAction('upload')
            await stockApi.uploadUserDataToGist(provider, remoteVersion)
          }
        })
      }),
    restore: (provider: GistSyncProvider) =>
      run(provider, 'restore', async () => {
        const result = await stockApi.downloadUserDataFromGist(provider)
        await restoreBackup(result, 'default')
      })
  }
}
