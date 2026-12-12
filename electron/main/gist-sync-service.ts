import {
  MOBILE_TRADE_FILE_PREFIX,
  type MobileLedgerChange,
  type MobileWatchlistAdd,
  type MobileWatchlistPriority
} from '../../src/lib/mobile-trade-entry'
import type { MobileAlertEdit } from '../../src/lib/mobile-alert-edit'
import {
  applyMarketIndexSelection,
  MARKET_INDEX_SETTINGS_FILE,
  parseMarketIndexSelection
} from '../../src/shared/market-index-sync'
import {
  applyWatchlistOrder,
  parseWatchlistOrder,
  WATCHLIST_ORDER_FILE
} from '../../src/shared/watchlist-order'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { clipboard, shell, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { GIST_SYNC_LABELS } from '../../src/shared/types'
import type {
  GistSyncProvider,
  GistSyncSettings,
  GistSyncUploadResult,
  GitHubDeviceAuthorization,
  GitHubLoginResult
} from '../../src/shared/types'
import { atomicWriteFileSync, atomicWriteJsonSync } from './file-storage'
import {
  decryptGitHubGistBackup,
  encryptGitHubGistBackup,
  readGitHubGistBackupMetadata,
  type PreparedGitHubGistBackup
} from './github-gist-crypto'
import { BROWSER_USER_AGENT } from './http-user-agent'
import type { JianzhangUserDataBackupDocument } from '../../src/shared/user-data-backup'
import { getUserDataArchiveMetadata } from './user-data-archive'

interface StoredGistSyncSettings {
  syncTarget?: 'gist'
  accountLogin?: string
  gistId?: string
  gistUrl?: string
  remoteDataUpdatedAt?: string
  remoteDataGeneratedAt?: string
  remoteDataVersion?: string
  remoteDataSizeBytes?: number
  remoteFileHash?: string
  remoteVersion?: string
  lastSynchronizedVersion?: string
  lastSynchronizedFileHash?: string
  passwordGistId?: string
}

function synchronizedFileHash(saved: StoredGistSyncSettings): string | undefined {
  return (
    saved.lastSynchronizedFileHash ??
    (saved.lastSynchronizedVersion && saved.remoteVersion === saved.lastSynchronizedVersion
      ? saved.remoteFileHash
      : undefined)
  )
}

interface PendingDeviceLogin {
  id: string
  deviceCode: string
  intervalMilliseconds: number
  expiresAt: number
}

interface GitHubDeviceCodeResponse {
  device_code?: string
  user_code?: string
  verification_uri?: string
  expires_in?: number
  interval?: number
  error?: string
  error_description?: string
}

interface GitHubAccessTokenResponse {
  access_token?: string
  error?: string
  error_description?: string
  interval?: number
}

interface GistFileResponse {
  content?: string
  truncated?: boolean
  raw_url?: string
}

interface GistResponse {
  id?: string
  html_url?: string
  public?: boolean
  description?: string | null
  updated_at?: string
  truncated?: boolean
  files?: Record<string, GistFileResponse | undefined>
  history?: Array<{ version?: string }>
}

interface RemoteGist {
  id: string
  url: string
  updatedAt: string
  version: string
  response: GistResponse
  content?: string
}

interface GistDownload {
  content: string
  version: string
}

const GIST_DESCRIPTION = '见涨用户数据同步'
const GIST_FILE_NAME = 'jianzhang-user-data.json'
const OAUTH_SCOPE = 'gist'
const GENERATED_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export class GistSyncService {
  private readonly directory: string
  private readonly settingsPath: string
  private readonly tokenPath: string
  private readonly passwordPath: string
  private readonly pendingLogins = new Map<string, PendingDeviceLogin>()

  constructor(
    userDataDirectory: string,
    private readonly oauthClientId: string,
    private readonly getLocalDataUpdatedAt: () => string | undefined = () => undefined,
    private readonly getLocalDataMetadata: () =>
      { generatedAt: string; version: string; sizeBytes: number } | undefined = () => undefined,
    private readonly provider: GistSyncProvider = 'github'
  ) {
    this.directory = join(userDataDirectory, `${provider}-sync`)
    this.settingsPath = join(this.directory, 'settings.json')
    this.tokenPath = join(this.directory, 'token.bin')
    this.passwordPath = join(this.directory, 'sync-password.bin')
    mkdirSync(this.directory, { recursive: true })
  }

  private get platformName(): string {
    return GIST_SYNC_LABELS[this.provider]
  }

  getSettings(): GistSyncSettings {
    const saved = this.readSettings()
    const localDataUpdatedAt = this.getLocalDataUpdatedAt()
    const localDataMetadata = this.getLocalDataMetadata()
    const hasStoredPassword = existsSync(this.passwordPath)
    const syncPasswordReady =
      hasStoredPassword && (!saved.gistId || saved.passwordGistId === saved.gistId)
    return {
      connectionAvailable: this.provider === 'gitee' || Boolean(this.oauthClientId),
      connected: saved.syncTarget === 'gist' && existsSync(this.tokenPath),
      hasStoredPassword,
      syncPasswordReady,
      requiresRemoteRestore: Boolean(
        syncPasswordReady &&
        saved.gistId &&
        !this.matchesSynchronizedBackup(saved, saved.remoteVersion, saved.remoteFileHash)
      ),
      accountLogin: saved.accountLogin,
      gistId: saved.gistId,
      gistUrl: saved.gistUrl,
      remoteDataUpdatedAt: saved.remoteDataUpdatedAt,
      remoteDataGeneratedAt: saved.remoteDataGeneratedAt,
      remoteDataVersion: saved.remoteDataVersion,
      remoteDataSizeBytes: saved.remoteDataSizeBytes,
      remoteFileHash: saved.remoteFileHash,
      remoteVersion: saved.remoteVersion,
      ...(localDataUpdatedAt ? { localDataUpdatedAt } : {}),
      ...(localDataMetadata
        ? {
            localDataGeneratedAt: localDataMetadata.generatedAt,
            localDataVersion: localDataMetadata.version,
            localDataSizeBytes: localDataMetadata.sizeBytes
          }
        : {})
    }
  }

  async startLogin(): Promise<GitHubDeviceAuthorization> {
    this.requireOAuthClientId()
    const response = await fetch('https://github.com/login/device/code', {
      method: 'POST',
      headers: this.oauthHeaders(),
      signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: this.oauthClientId, scope: OAUTH_SCOPE })
    })
    if (!response.ok) throw await this.githubError(response, '无法开始 GitHub 网页授权')
    const result = (await response.json()) as GitHubDeviceCodeResponse
    if (
      !result.device_code ||
      !result.user_code ||
      !result.verification_uri ||
      !result.expires_in
    ) {
      throw new Error(result.error_description ?? 'GitHub 没有返回有效的网页授权信息')
    }
    const id = randomUUID()
    const expiresAt = Date.now() + result.expires_in * 1_000
    this.pendingLogins.set(id, {
      id,
      deviceCode: result.device_code,
      intervalMilliseconds: Math.max(5, result.interval ?? 5) * 1_000,
      expiresAt
    })
    clipboard.writeText(result.user_code)
    await shell.openExternal(result.verification_uri)
    return {
      loginId: id,
      userCode: result.user_code,
      verificationUri: result.verification_uri,
      expiresAt: new Date(expiresAt).toISOString()
    }
  }

  async completeLogin(loginId: string): Promise<GitHubLoginResult> {
    const login = this.pendingLogins.get(loginId)
    if (!login) throw new Error('GitHub 网页授权已失效，请重新连接')
    try {
      const token = await this.pollForAccessToken(login)
      this.writeToken(token)
      const saved = this.readSettings()
      this.writeSettings({
        syncTarget: 'gist',
        ...(saved.passwordGistId ? { passwordGistId: saved.passwordGistId } : {})
      })
      return { settings: this.getSettings() }
    } finally {
      this.pendingLogins.delete(loginId)
    }
  }

  async connectWithToken(tokenValue: string): Promise<GistSyncSettings> {
    const token = tokenValue.trim()
    if (!token) throw new Error('请输入 Gitee 私人令牌')
    const next = await this.loadConnectionSettings(token, this.readSettings())
    this.writeToken(token)
    this.writeSettings(next)
    return this.getSettings()
  }

  async refreshGist(): Promise<GistSyncSettings> {
    const next = await this.loadConnectionSettings(this.requireToken(), this.readSettings())
    this.writeSettings(next)
    return this.getSettings()
  }

  private async loadConnectionSettings(
    token: string,
    saved: StoredGistSyncSettings
  ): Promise<StoredGistSyncSettings> {
    const [accountLogin, gist] = await Promise.all([
      this.getAccountLogin(token),
      this.resolveGist(token, saved.gistId)
    ])
    const [remoteDataSettings, baselineHash] = gist
      ? await Promise.all([
          this.readRemoteDataSettings(gist, token, saved),
          this.recoverSynchronizedHash(gist, token, saved)
        ])
      : [undefined, undefined]
    return gist
      ? {
          syncTarget: 'gist',
          accountLogin,
          gistId: gist.id,
          gistUrl: gist.url,
          ...remoteDataSettings,
          ...(saved.gistId === gist.id && saved.lastSynchronizedVersion
            ? {
                lastSynchronizedVersion: saved.lastSynchronizedVersion,
                lastSynchronizedFileHash: baselineHash
              }
            : {}),
          ...(saved.passwordGistId ? { passwordGistId: saved.passwordGistId } : {})
        }
      : {
          syncTarget: 'gist',
          accountLogin,
          ...(saved.passwordGistId ? { passwordGistId: saved.passwordGistId } : {})
        }
  }

  disconnect(): GistSyncSettings {
    const saved = this.readSettings()
    rmSync(this.tokenPath, { force: true })
    this.writeSettings({
      syncTarget: 'gist',
      ...(saved.passwordGistId ? { passwordGistId: saved.passwordGistId } : {})
    })
    return this.getSettings()
  }

  getSyncPassword(): string | null {
    if (!existsSync(this.passwordPath)) return null
    if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法读取本机同步密码')
    try {
      return safeStorage.decryptString(readFileSync(this.passwordPath))
    } catch {
      throw new Error('本机同步密码无法解密，请重新设置')
    }
  }

  generateSyncPassword(): string {
    const characters = Array.from(
      { length: 24 },
      () => GENERATED_PASSWORD_ALPHABET[randomInt(GENERATED_PASSWORD_ALPHABET.length)]
    )
    return `JZ-${Array.from({ length: 6 }, (_, index) =>
      characters.slice(index * 4, index * 4 + 4).join('')
    ).join('-')}`
  }

  async saveSyncPassword(passwordValue: string): Promise<GistSyncSettings> {
    const password = this.normalizePassword(passwordValue)
    const currentPassword = this.getSyncPassword()
    const settings = await this.refreshGist()
    const current = this.readSettings()
    if (settings.gistId) {
      const token = this.requireToken()
      const remote = await this.getGist(settings.gistId, token)
      const remoteContent = await this.readGistContent(remote, token)
      if (currentPassword && current.passwordGistId === remote.id && currentPassword !== password) {
        const plainContent = await decryptGitHubGistBackup(remoteContent, currentPassword)
        const encryptedContent = await encryptGitHubGistBackup(plainContent, password)
        const journalFiles: Record<string, { content: string }> = {}
        if (this.provider === 'github') {
          const filenames = this.mobileTradeFileNames(remote.response)
          filenames.push(
            ...[MARKET_INDEX_SETTINGS_FILE, WATCHLIST_ORDER_FILE].filter(
              (name) => remote.response.files?.[name]
            )
          )
          for (const name of filenames) {
            const encrypted = await this.readGistFile(remote.response, token, name)
            const plain = await decryptGitHubGistBackup(encrypted, currentPassword)
            journalFiles[name] = { content: await encryptGitHubGistBackup(plain, password) }
          }
        }
        const updated = await this.updateGist(remote.id, encryptedContent, token, journalFiles)
        const saved = this.readSettings()
        const remoteData = this.remoteDataSettings(updated, encryptedContent, plainContent)
        this.writeSettings({
          ...saved,
          gistId: updated.id,
          gistUrl: updated.url,
          ...remoteData,
          ...(this.matchesSynchronizedBackup(saved, remote.version, this.fileHash(remoteContent))
            ? {
                lastSynchronizedVersion: updated.version,
                lastSynchronizedFileHash: remoteData.remoteFileHash
              }
            : {})
        })
      } else if (!currentPassword || current.passwordGistId !== remote.id) {
        const plainContent = await decryptGitHubGistBackup(remoteContent, password)
        this.writeSettings({
          ...this.readSettings(),
          ...this.remoteDataSettings(remote, remoteContent, plainContent)
        })
      }
    }
    this.writePassword(password)
    const saved = this.readSettings()
    this.writeSettings({
      ...saved,
      ...(saved.gistId ? { passwordGistId: saved.gistId } : { passwordGistId: undefined })
    })
    return this.getSettings()
  }

  async upload(
    content: string | PreparedGitHubGistBackup,
    apiKeyCount: number,
    expectedRemoteVersion?: string | null
  ): Promise<GistSyncUploadResult> {
    const token = this.requireToken()
    const latest = await this.refreshGist()
    const password = this.requireSyncPassword(latest)
    const settings = this.readSettings()
    const latestVersion = this.provider === 'github' ? latest.remoteFileHash : latest.remoteVersion
    if (expectedRemoteVersion !== undefined && (latestVersion ?? null) !== expectedRemoteVersion) {
      throw new Error(`${this.platformName} Gist 远程版本已变化，请重新确认上传`)
    }
    const encryptedContent = await encryptGitHubGistBackup(content, password)
    let uploaded: RemoteGist
    if (settings.gistId) {
      const remote = await this.getGist(settings.gistId, token)
      const remoteFileHash =
        this.provider === 'github'
          ? this.fileHash(await this.readGistContent(remote, token))
          : undefined
      const remoteVersion = remoteFileHash ?? remote.version
      if (expectedRemoteVersion !== undefined && remoteVersion !== expectedRemoteVersion) {
        throw new Error(`${this.platformName} Gist 远程版本已变化，请重新确认上传`)
      }
      if (expectedRemoteVersion === undefined && !settings.lastSynchronizedVersion) {
        throw new Error(`当前机器尚未与远程备份建立同步基线，请先从 ${this.platformName} Gist 恢复`)
      }
      if (
        expectedRemoteVersion === undefined &&
        !this.matchesSynchronizedBackup(settings, remote.version, remoteFileHash)
      ) {
        throw new Error(`远程备份已由其他设备更新，请先从 ${this.platformName} Gist 恢复后再上传`)
      }
      uploaded = await this.updateGist(remote.id, encryptedContent, token)
    } else {
      uploaded = await this.createGist(encryptedContent, token)
    }
    const remoteData = this.remoteDataSettings(uploaded, encryptedContent)
    this.writeSettings({
      ...this.readSettings(),
      gistId: uploaded.id,
      gistUrl: uploaded.url,
      ...remoteData,
      lastSynchronizedVersion: uploaded.version,
      lastSynchronizedFileHash: remoteData.remoteFileHash,
      passwordGistId: uploaded.id
    })
    return {
      gistId: uploaded.id,
      gistUrl: uploaded.url,
      version: uploaded.version,
      uploadedAt: uploaded.updatedAt,
      fileName: GIST_FILE_NAME,
      apiKeyCount
    }
  }

  async download(): Promise<GistDownload> {
    const token = this.requireToken()
    const settings = await this.refreshGist()
    if (!settings.gistId) throw new Error(`当前 ${this.platformName} 账号中还没有见涨用户数据 Gist`)
    const password = this.requireSyncPassword(settings)
    const remote = await this.getGist(settings.gistId, token)
    const encryptedContent = await this.readGistContent(remote, token)
    const content = await decryptGitHubGistBackup(encryptedContent, password)
    const remoteData = this.remoteDataSettings(remote, encryptedContent, content)
    this.writeSettings({
      ...this.readSettings(),
      ...remoteData
    })
    if (this.provider === 'gitee') return { content, version: remote.version }

    const [indexFile, orderFile] = await Promise.all([
      this.readOptionalSettingsFile(remote, token, MARKET_INDEX_SETTINGS_FILE).catch(
        () => undefined
      ),
      this.readOptionalSettingsFile(remote, token, WATCHLIST_ORDER_FILE).catch(() => undefined)
    ])
    const settingsFileHash = (data: string | undefined, name: string) =>
      data === undefined && remote.response.files?.[name] ? '' : this.fileHash(data ?? '')
    const indexHash = settingsFileHash(indexFile, MARKET_INDEX_SETTINGS_FILE)
    const orderHash = settingsFileHash(orderFile, WATCHLIST_ORDER_FILE)
    const [selection, order] = await Promise.all([
      this.decodeSettingsFile(indexFile, remote.id, password, parseMarketIndexSelection),
      this.decodeSettingsFile(orderFile, remote.id, password, parseWatchlistOrder)
    ])
    let withSettings = content
    if (selection || order) {
      const document = JSON.parse(content) as JianzhangUserDataBackupDocument
      const ordered = applyWatchlistOrder(document.state, order)
      const settings = applyMarketIndexSelection(ordered.settings, selection)
      if (ordered !== document.state || settings !== ordered.settings) {
        withSettings = JSON.stringify({ ...document, state: { ...ordered, settings } })
      }
    }
    return {
      content: withSettings,
      version: [remoteData.remoteFileHash, indexHash, orderHash].join(':')
    }
  }

  async downloadMobileChanges() {
    const password = this.requireSyncPassword(this.getSettings())
    const token = this.requireToken()
    const gistId = this.readSettings().gistId
    if (!gistId) throw new Error('请先连接同步 Gist')
    const remote = await this.getGist(gistId, token)
    const trades: MobileLedgerChange[] = []
    const watchlistAdds: MobileWatchlistAdd[] = []
    const watchlistPriorities: MobileWatchlistPriority[] = []
    const alertEdits: MobileAlertEdit[] = []
    for (const name of this.mobileTradeFileNames(remote.response)) {
      const encrypted = await this.readGistFile(remote.response, token, name)
      const journal = JSON.parse(await decryptGitHubGistBackup(encrypted, password)) as {
        version?: unknown
        gistId?: unknown
        trades?: MobileLedgerChange[]
        watchlistAdds?: MobileWatchlistAdd[]
        watchlistPriorities?: MobileWatchlistPriority[]
        alertEdits?: MobileAlertEdit[]
      }
      if (
        (journal.version !== 1 && journal.version !== 2) ||
        typeof journal.gistId !== 'string' ||
        journal.gistId.toLowerCase() !== gistId.toLowerCase() ||
        !Array.isArray(journal.trades) ||
        journal.trades.some(
          (trade) =>
            !trade ||
            typeof trade.id !== 'string' ||
            typeof trade.quoteId !== 'string' ||
            (trade.action !== undefined &&
              (journal.version !== 2 || !['edit', 'withdraw', 'settle'].includes(trade.action)))
        ) ||
        (journal.watchlistAdds !== undefined &&
          (!Array.isArray(journal.watchlistAdds) ||
            journal.watchlistAdds.some(
              (item) =>
                !item ||
                item.action !== 'watchlist-add' ||
                typeof item.id !== 'string' ||
                typeof item.quoteId !== 'string'
            ))) ||
        (journal.watchlistPriorities !== undefined &&
          (!Array.isArray(journal.watchlistPriorities) ||
            journal.watchlistPriorities.some(
              (item) =>
                !item ||
                item.action !== 'watchlist-priority' ||
                typeof item.id !== 'string' ||
                typeof item.quoteId !== 'string' ||
                typeof item.recordedAt !== 'string' ||
                typeof item.isPriority !== 'boolean'
            ))) ||
        (journal.alertEdits !== undefined &&
          (!Array.isArray(journal.alertEdits) ||
            journal.alertEdits.some(
              (item) =>
                !item ||
                item.action !== 'alert-edit' ||
                typeof item.id !== 'string' ||
                typeof item.quoteId !== 'string' ||
                typeof item.recordedAt !== 'string' ||
                !item.change ||
                !['condition', 'stopLoss', 'batch'].includes(item.change.kind)
            )))
      ) {
        throw new Error('Gist 中有无法识别的手机账本变更')
      }
      watchlistAdds.push(...(journal.watchlistAdds ?? []))
      watchlistPriorities.push(...(journal.watchlistPriorities ?? []))
      alertEdits.push(...(journal.alertEdits ?? []))
      trades.push(...journal.trades)
    }
    const [indexFile, orderFile] = await Promise.all([
      this.readOptionalSettingsFile(remote, token, MARKET_INDEX_SETTINGS_FILE).catch(
        () => undefined
      ),
      this.readOptionalSettingsFile(remote, token, WATCHLIST_ORDER_FILE).catch(() => undefined)
    ])
    const [marketIndexSelection, watchlistOrder] = await Promise.all([
      this.decodeSettingsFile(indexFile, remote.id, password, parseMarketIndexSelection),
      this.decodeSettingsFile(orderFile, remote.id, password, parseWatchlistOrder)
    ])
    return {
      trades: [
        ...watchlistAdds,
        ...trades,
        ...watchlistPriorities.sort((left, right) =>
          left.recordedAt.localeCompare(right.recordedAt)
        ),
        ...alertEdits.sort((left, right) => left.recordedAt.localeCompare(right.recordedAt))
      ],
      marketIndexSelection,
      ...(watchlistOrder ? { watchlistOrder } : {})
    }
  }

  async assertRestoreVersion(version: string): Promise<void> {
    const [backupVersion, indexHash, orderHash] =
      this.provider === 'github' ? version.split(':') : [version]
    const settings = await this.refreshGist()
    const remoteVersion =
      this.provider === 'github' ? settings.remoteFileHash : settings.remoteVersion
    if (!settings.gistId || remoteVersion !== backupVersion) {
      throw new Error(`${this.platformName} Gist 远程版本已经变化，请重新恢复`)
    }
    if (indexHash || orderHash) {
      const token = this.requireToken()
      const remote = await this.getGist(settings.gistId, token)
      const [backup, indices, order] = await Promise.all([
        this.readGistContent(remote, token),
        indexHash
          ? this.readOptionalSettingsFile(remote, token, MARKET_INDEX_SETTINGS_FILE)
          : undefined,
        orderHash ? this.readOptionalSettingsFile(remote, token, WATCHLIST_ORDER_FILE) : undefined
      ])
      if (
        this.fileHash(backup) !== backupVersion ||
        (indexHash && this.fileHash(indices ?? '') !== indexHash) ||
        (orderHash && this.fileHash(order ?? '') !== orderHash)
      ) {
        throw new Error('GitHub Gist 远程版本已经变化，请重新恢复')
      }
    }
  }

  commitRestore(version: string): void {
    const [backupVersion] = this.provider === 'github' ? version.split(':') : [version]
    const saved = this.readSettings()
    const remoteVersion = this.provider === 'github' ? saved.remoteFileHash : saved.remoteVersion
    if (!saved.gistId || remoteVersion !== backupVersion) {
      throw new Error(`${this.platformName} Gist 远程版本已经变化，请重新恢复`)
    }
    this.writeSettings({
      ...saved,
      lastSynchronizedVersion: saved.remoteVersion,
      lastSynchronizedFileHash: saved.remoteFileHash
    })
  }

  private matchesSynchronizedBackup(
    saved: StoredGistSyncSettings,
    remoteVersion: string | undefined,
    remoteFileHash: string | undefined
  ): boolean {
    const baselineHash = this.provider === 'github' ? synchronizedFileHash(saved) : undefined
    return baselineHash
      ? remoteFileHash === baselineHash
      : remoteVersion === saved.lastSynchronizedVersion
  }

  private async pollForAccessToken(login: PendingDeviceLogin): Promise<string> {
    let interval = login.intervalMilliseconds
    while (Date.now() < login.expiresAt) {
      await new Promise((resolve) => setTimeout(resolve, interval))
      const response = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: this.oauthHeaders(),
        signal: AbortSignal.timeout(20_000),
        body: new URLSearchParams({
          client_id: this.oauthClientId,
          device_code: login.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
        })
      })
      if (!response.ok) throw await this.githubError(response, 'GitHub 网页授权失败')
      const result = (await response.json()) as GitHubAccessTokenResponse
      if (result.access_token) return result.access_token
      if (result.error === 'authorization_pending') continue
      if (result.error === 'slow_down') {
        interval += Math.max(5, result.interval ?? 5) * 1_000
        continue
      }
      if (result.error === 'access_denied') throw new Error('你已取消 GitHub 网页授权')
      if (result.error === 'expired_token') throw new Error('GitHub 网页授权已过期，请重新连接')
      throw new Error(result.error_description ?? 'GitHub 网页授权失败')
    }
    throw new Error('GitHub 网页授权已过期，请重新连接')
  }

  private async getAccountLogin(token: string): Promise<string> {
    const response = await this.request('/user', token)
    if (!response.ok) throw await this.apiError(response, `无法读取 ${this.platformName} 账号`)
    const user = (await response.json()) as { login?: string }
    if (!user.login) throw new Error(`${this.platformName} 未返回账号信息`)
    return user.login
  }

  private async resolveGist(token: string, preferredGistId?: string): Promise<RemoteGist | null> {
    if (preferredGistId) {
      const preferred = await this.getGistOrNull(preferredGistId, token)
      if (preferred) return preferred
    }
    const matches: GistResponse[] = []
    for (let page = 1; ; page += 1) {
      const response = await this.request(`/gists?per_page=100&page=${page}`, token)
      if (!response.ok)
        throw await this.apiError(response, `无法查找 ${this.platformName} 中的见涨用户数据 Gist`)
      const result = (await response.json()) as GistResponse[]
      matches.push(...result.filter((gist) => this.isSyncGist(gist)))
      if (result.length < 100) break
    }
    const gistId = matches.sort((left, right) =>
      (right.updated_at ?? '').localeCompare(left.updated_at ?? '')
    )[0]?.id
    return gistId ? this.getGist(gistId, token) : null
  }

  private isSyncGist(gist: GistResponse): boolean {
    return (
      gist.public === false &&
      gist.description === GIST_DESCRIPTION &&
      Boolean(gist.files?.[GIST_FILE_NAME])
    )
  }

  private async getGistOrNull(gistId: string, token: string): Promise<RemoteGist | null> {
    const response = await this.request(`/gists/${encodeURIComponent(gistId)}`, token)
    if (response.status === 404) return null
    if (!response.ok) throw await this.apiError(response, `读取 ${this.platformName} Gist 失败`)
    const gist = (await response.json()) as GistResponse
    return this.isSyncGist(gist) ? this.toRemoteGist(gist, token) : null
  }

  private async getGist(gistId: string, token: string): Promise<RemoteGist> {
    const gist = await this.getGistOrNull(gistId, token)
    if (!gist) {
      throw new Error(`${this.platformName} Gist 不存在或不再是见涨的加密用户数据`)
    }
    return gist
  }

  private async createGist(content: string, token: string): Promise<RemoteGist> {
    const response = await this.request('/gists', token, {
      method: 'POST',
      body: {
        description: GIST_DESCRIPTION,
        public: false,
        files: { [GIST_FILE_NAME]: { content } }
      }
    })
    if (!response.ok) throw await this.apiError(response, `创建 ${this.platformName} Gist 失败`)
    return this.completeMutation((await response.json()) as GistResponse, token)
  }

  private async updateGist(
    gistId: string,
    content: string,
    token: string,
    additionalFiles: Record<string, { content: string }> = {}
  ): Promise<RemoteGist> {
    const response = await this.request(`/gists/${encodeURIComponent(gistId)}`, token, {
      method: 'PATCH',
      body: {
        description: GIST_DESCRIPTION,
        files: { ...additionalFiles, [GIST_FILE_NAME]: { content } }
      }
    })
    if (!response.ok) throw await this.apiError(response, `更新 ${this.platformName} Gist 失败`)
    return this.completeMutation((await response.json()) as GistResponse, token)
  }

  private async completeMutation(response: GistResponse, token: string): Promise<RemoteGist> {
    if (response.id && response.updated_at && this.isSyncGist(response)) {
      if (this.provider === 'gitee' || response.history?.[0]?.version) {
        return this.toRemoteGist(response, token)
      }
    }
    if (!response.id) throw new Error(`${this.platformName} 未返回有效的 Gist 信息`)
    return this.getGist(response.id, token)
  }

  private async toRemoteGist(response: GistResponse, token: string): Promise<RemoteGist> {
    const id = response.id
    const updatedAt = response.updated_at
    if (!id || !updatedAt) throw new Error(`${this.platformName} 未返回有效的 Gist 信息`)
    const content = this.provider === 'gitee' ? await this.readGistFile(response, token) : undefined
    // Gitee does not guarantee a GitHub-style history entry in Gist responses.
    const version =
      content === undefined
        ? response.history?.[0]?.version
        : createHash('sha256').update(id).update('\0').update(content).digest('hex')
    if (!version) throw new Error(`${this.platformName} 未返回有效的 Gist 版本信息`)
    return {
      id,
      url: response.html_url ?? `https://gist.${this.provider}.com/${id}`,
      updatedAt,
      version,
      response,
      content
    }
  }

  private async readGistContent(gist: RemoteGist, token: string): Promise<string> {
    return gist.content ?? this.readGistFile(gist.response, token)
  }

  private mobileTradeFileNames(gist: GistResponse): string[] {
    return Object.keys(gist.files ?? {})
      .filter(
        (name) =>
          name.startsWith(MOBILE_TRADE_FILE_PREFIX) &&
          /^[a-f0-9-]{36}\.json$/.test(name.slice(MOBILE_TRADE_FILE_PREFIX.length))
      )
      .sort()
  }

  private async readOptionalSettingsFile(gist: RemoteGist, token: string, name: string) {
    if (gist.response.files?.[name]) return this.readGistFile(gist.response, token, name)
    return undefined
  }

  private async decodeSettingsFile<T>(
    content: string | undefined,
    gistId: string,
    password: string,
    parse: (content: string, gistId: string) => T | undefined
  ) {
    if (!content) return undefined
    try {
      return parse(await decryptGitHubGistBackup(content, password), gistId)
    } catch {
      // A damaged settings file can be replaced independently of the encrypted ledger.
      return undefined
    }
  }

  private fileHash(content: string): string {
    return createHash('sha256').update(content, 'utf8').digest('hex')
  }

  private async readGistFile(
    gist: GistResponse,
    token: string,
    name = GIST_FILE_NAME
  ): Promise<string> {
    const file = gist.files?.[name]
    if (!file) throw new Error(`${this.platformName} Gist 中缺少见涨同步文件`)
    if (!gist.truncated && !file.truncated && typeof file.content === 'string') return file.content
    if (!file.raw_url) throw new Error(`${this.platformName} Gist 没有返回用户数据下载地址`)
    const url = new URL(file.raw_url)
    const rawOrigins =
      this.provider === 'gitee'
        ? ['https://gitee.com', 'https://gist.gitee.com']
        : ['https://api.github.com', 'https://gist.githubusercontent.com']
    if (!rawOrigins.includes(url.origin))
      throw new Error(`${this.platformName} Gist 返回了无效的下载地址`)
    const response =
      this.provider === 'gitee'
        ? await fetch(url, { signal: AbortSignal.timeout(20_000) })
        : await fetch(url, { headers: this.apiHeaders(token), signal: AbortSignal.timeout(20_000) })
    if (!response.ok)
      throw await this.apiError(response, `下载 ${this.platformName} Gist 用户数据失败`)
    return response.text()
  }

  private remoteDataSettings(gist: RemoteGist, encryptedContent: string, plainContent?: string) {
    const archive =
      readGitHubGistBackupMetadata(encryptedContent) ??
      (plainContent ? getUserDataArchiveMetadata(plainContent) : undefined)
    return {
      remoteDataUpdatedAt: gist.updatedAt,
      remoteDataGeneratedAt: archive?.generatedAt,
      remoteDataVersion: archive?.version,
      remoteDataSizeBytes: Buffer.byteLength(encryptedContent, 'utf8'),
      remoteFileHash: this.fileHash(encryptedContent),
      remoteVersion: gist.version
    }
  }

  private async recoverSynchronizedHash(
    gist: RemoteGist,
    token: string,
    saved: StoredGistSyncSettings
  ): Promise<string | undefined> {
    if (this.provider !== 'github' || saved.gistId !== gist.id) return undefined
    const hash = synchronizedFileHash(saved)
    const version = saved.lastSynchronizedVersion
    if (hash || !version || version === gist.version || !/^[a-f0-9]{40}$/i.test(version)) {
      return hash
    }
    // Recover the backup file from the legacy revision if a phone already added a journal.
    try {
      const response = await this.request(
        `/gists/${encodeURIComponent(gist.id)}/${encodeURIComponent(version)}`,
        token
      )
      if (!response.ok) return undefined
      const previous = (await response.json()) as GistResponse
      return this.fileHash(await this.readGistFile(previous, token))
    } catch {
      return undefined
    }
  }

  private async readRemoteDataSettings(
    gist: RemoteGist,
    token: string,
    saved: StoredGistSyncSettings
  ) {
    const encryptedContent = await this.readGistContent(gist, token)
    const settings = this.remoteDataSettings(gist, encryptedContent)
    if (settings.remoteDataGeneratedAt && settings.remoteDataVersion) return settings
    if (saved.gistId === gist.id && saved.remoteFileHash === settings.remoteFileHash) {
      settings.remoteDataGeneratedAt = saved.remoteDataGeneratedAt
      settings.remoteDataVersion = saved.remoteDataVersion
    }
    if (!settings.remoteDataGeneratedAt || !settings.remoteDataVersion) {
      const password = saved.passwordGistId === gist.id ? this.getSyncPassword() : null
      if (password) {
        try {
          const content = await decryptGitHubGistBackup(encryptedContent, password)
          const archive = getUserDataArchiveMetadata(content)
          settings.remoteDataGeneratedAt = archive.generatedAt
          settings.remoteDataVersion = archive.version
        } catch {
          // Legacy backups need the matching password to expose their archive metadata.
        }
      }
    }
    return settings
  }

  private readSettings(): StoredGistSyncSettings {
    if (!existsSync(this.settingsPath)) return {}
    try {
      const saved = JSON.parse(readFileSync(this.settingsPath, 'utf8')) as StoredGistSyncSettings
      if (saved.syncTarget !== 'gist') return {}
      return saved
    } catch {
      return {}
    }
  }

  private writeSettings(settings: StoredGistSyncSettings): void {
    atomicWriteJsonSync(this.settingsPath, settings)
  }

  private requireOAuthClientId(): void {
    if (!this.oauthClientId) {
      throw new Error('当前构建尚未配置 GitHub OAuth App Client ID')
    }
  }

  private readToken(): string | null {
    const settings = this.readSettings()
    if (settings.syncTarget !== 'gist' || !existsSync(this.tokenPath)) return null
    if (!safeStorage.isEncryptionAvailable())
      throw new Error(`当前系统无法安全读取 ${this.platformName} 授权`)
    try {
      return safeStorage.decryptString(readFileSync(this.tokenPath))
    } catch {
      throw new Error(`${this.platformName} 授权无法解密，请重新连接`)
    }
  }

  private requireToken(): string {
    const token = this.readToken()
    if (!token) throw new Error(`请重新连接 ${this.platformName} Gist`)
    return token
  }

  private writeToken(token: string): void {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error(`当前系统无法安全保存 ${this.platformName} 授权`)
    atomicWriteFileSync(this.tokenPath, safeStorage.encryptString(token))
  }

  private normalizePassword(password: string): string {
    const normalized = password.trim()
    if (!normalized) throw new Error('同步密码不能为空')
    return normalized
  }

  private requireSyncPassword(settings: GistSyncSettings): string {
    const password = settings.syncPasswordReady ? this.getSyncPassword() : null
    if (!password) throw new Error(`请先设置并保存 ${this.platformName} Gist 同步密码`)
    return password
  }

  private writePassword(password: string): void {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法保存同步密码')
    atomicWriteFileSync(this.passwordPath, safeStorage.encryptString(password))
  }

  private oauthHeaders(): Record<string, string> {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BROWSER_USER_AGENT
    }
  }

  private apiHeaders(token: string): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_USER_AGENT,
      'X-GitHub-Api-Version': '2022-11-28'
    }
  }

  private request(
    path: string,
    token: string,
    mutation?: { method: 'POST' | 'PATCH'; body: object }
  ): Promise<Response> {
    const signal = AbortSignal.timeout(20_000)
    if (this.provider === 'github') {
      return fetch(`https://api.github.com${path}`, {
        method: mutation?.method,
        body: mutation && JSON.stringify(mutation.body),
        headers: this.apiHeaders(token),
        signal
      })
    }
    const url = new URL(`https://gitee.com/api/v5${path}`)
    if (!mutation) url.searchParams.set('access_token', token)
    return fetch(url, {
      method: mutation?.method,
      body: mutation && JSON.stringify({ ...mutation.body, access_token: token }),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_USER_AGENT
      },
      redirect: 'error',
      signal
    })
  }

  private apiError(response: Response, fallback: string): Promise<Error> | Error {
    if (this.provider === 'github') return this.githubError(response, fallback)
    const hint =
      response.status === 401 || response.status === 403
        ? '，请检查私人令牌及 gists、user_info 权限'
        : ''
    return new Error(`${fallback}（HTTP ${response.status}${hint}）`)
  }

  private async githubError(response: Response, fallback: string): Promise<Error> {
    try {
      const body = (await response.json()) as { message?: string }
      return new Error(body.message ? `${fallback}：${body.message}` : fallback)
    } catch {
      return new Error(`${fallback}（HTTP ${response.status}）`)
    }
  }
}
