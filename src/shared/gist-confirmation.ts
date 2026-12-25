import {
  GIST_SYNC_LABELS,
  type GistSyncProvider,
  type GistSyncSettings,
  type UserDataBackupSummary
} from './types'

export interface GistConfirmation {
  title: string
  message: string
  confirmLabel: string
  loadingLabel: string
}

export interface GistDialogBridge {
  getConfirmation: () => Promise<GistConfirmation>
  respond: (confirmed: boolean) => void
}

export function prepareGistUpload(provider: GistSyncProvider, latest: GistSyncSettings) {
  const platform = GIST_SYNC_LABELS[provider]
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
  const confirmation: GistConfirmation = {
    title: `上传用户数据到 ${platform} Gist`,
    message: latest.gistId
      ? `${versionWarning}将加密全部用户数据（含 AI API Key），并覆盖此平台的同步 Gist。`
      : '将加密全部用户数据（含 AI API Key），并创建一个非公开 Gist。',
    confirmLabel: latest.requiresRemoteRestore ? '仍然上传并覆盖' : '确认上传',
    loadingLabel: '上传中…'
  }
  return { remoteVersion: remoteVersion ?? null, confirmation }
}

export function backupRestoreMessage(stockCount: number, summary?: UserDataBackupSummary) {
  const apiKeyMessage = summary
    ? summary.apiKeyCount > 0
      ? `同时会恢复 ${summary.apiKeyCount} 个 AI API Key。`
      : '备份中没有 AI API Key，当前已配置的 API Key 将被清除。'
    : ''
  return `导入后将用备份中的 ${stockCount} 只股票、全部设置及 ${summary?.fileCount ?? 0} 个持久化数据文件覆盖当前用户数据。${apiKeyMessage}应用将自动重启。`
}
