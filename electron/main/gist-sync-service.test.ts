import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { updateMobileBackup } from '../../mobile/Kernel/gist-backup'
import {
  applyMobileTrade,
  prepareMobileTrade,
  type MobileWatchlistAdd
} from '../../src/lib/mobile-trade-entry'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_WATCHLIST_COLUMN_ORDER,
  WATCHLIST_COLUMN_ORDER_VERSION
} from '../../src/shared/types'
import {
  createUserDataBackupDocument,
  parseUserDataBackupDocument
} from '../../src/shared/user-data-backup'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decryptGitHubGistBackup,
  encryptGitHubGistBackup,
  prepareGitHubGistBackup
} from './github-gist-crypto'

const { clipboardWriteText, openExternal } = vi.hoisted(() => ({
  clipboardWriteText: vi.fn(),
  openExternal: vi.fn(async () => undefined)
}))

vi.mock('electron', () => ({
  clipboard: { writeText: clipboardWriteText },
  shell: { openExternal },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8')
  }
}))

import { GistSyncService } from './gist-sync-service'
import { getUserDataArchiveMetadata } from './user-data-archive'

interface FakeGist {
  id: string
  html_url: string
  public: false
  description: string
  updated_at: string
  files: Record<string, { content: string; truncated: boolean; raw_url?: string }>
  history: Array<{ version: string }>
}

const directories: string[] = []

function backupDocument() {
  return createUserDataBackupDocument(
    {
      watchlist: [
        {
          quoteId: '1.600001',
          code: '600001',
          name: '邯郸钢铁',
          marketLabel: '沪A',
          showInTaskbar: false,
          isPriority: false,
          showRadarSignals: false
        }
      ],
      watchlistGroups: [],
      stockTrackingProfiles: {},
      settings: structuredClone(DEFAULT_APP_SETTINGS),
      columnOrder: [...DEFAULT_WATCHLIST_COLUMN_ORDER],
      columnOrderVersion: WATCHLIST_COLUMN_ORDER_VERSION,
      stockTradingBooks: {},
      corporateActionApplications: {}
    },
    '20.11.0',
    [{ path: 'modules/ai/settings.json', content: '{}' }],
    { openai: 'test-key' }
  )
}

const mobileAdd: MobileWatchlistAdd = {
  action: 'watchlist-add',
  id: '00000000-1111-2222-3333-000000000012',
  quoteId: '1.600000',
  recordedAt: '2026-08-18T00:00:00.000Z',
  stock: { quoteId: '1.600000', code: '600000', name: '浦发银行', instrumentType: 'stock' }
}

function response(value: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn(async () => value),
    text: vi.fn(async () => (typeof value === 'string' ? value : JSON.stringify(value)))
  } as unknown as Response
}

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'jianzhang-gist-sync-'))
  directories.push(directory)
  return directory
}

function installGitHubApi() {
  let gist: FakeGist | null = null
  let version = 0
  const nextVersion = () => {
    version += 1
    return {
      updatedAt: `2026-08-18T0${version}:00:00.000Z`,
      version: `version-${version}`
    }
  }
  const updateGist = (content: string) => {
    const next = nextVersion()
    gist = {
      id: 'gist-1',
      html_url: 'https://gist.github.com/gist-1',
      public: false,
      description: '见涨用户数据同步',
      updated_at: next.updatedAt,
      files: {
        ...gist?.files,
        'jianzhang-user-data.json': { content, truncated: false }
      },
      history: [{ version: next.version }]
    }
    return gist
  }
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url === 'https://github.com/login/device/code') {
      return response({
        device_code: 'device-code',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5
      })
    }
    if (url === 'https://github.com/login/oauth/access_token') {
      return response({ access_token: 'access-token' })
    }
    if (url === 'https://api.github.com/user') return response({ login: 'jianzhang-user' })
    if (url.startsWith('https://api.github.com/gists?')) return response(gist ? [gist] : [])
    if (url === 'https://api.github.com/gists' && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as {
        public: boolean
        files: Record<string, { content: string }>
      }
      expect(body.public).toBe(false)
      return response(updateGist(body.files['jianzhang-user-data.json'].content), 201)
    }
    if (url === 'https://api.github.com/gists/gist-1' && method === 'PATCH') {
      const body = JSON.parse(String(init?.body)) as {
        files: Record<string, { content: string }>
      }
      expect(Object.keys(body.files)).toEqual(['jianzhang-user-data.json'])
      return response(updateGist(body.files['jianzhang-user-data.json'].content))
    }
    if (url === 'https://api.github.com/gists/gist-1') {
      return gist ? response(gist) : response({ message: 'Not Found' }, 404)
    }
    throw new Error(`Unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    getGist: () => gist,
    replaceRemoteBackup: updateGist,
    writeGistFile: (filename: string, content: string) => {
      if (!gist) throw new Error('Gist has not been created')
      const updated = updateGist(gist.files['jianzhang-user-data.json'].content)
      updated.files[filename] = { content, truncated: false }
    }
  }
}

async function completeAuthorization(service: GistSyncService) {
  const authorization = await service.startLogin()
  const completion = service.completeLogin(authorization.loginId)
  await vi.advanceTimersByTimeAsync(5_000)
  return completion
}

describe('GistSyncService', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    for (const directory of directories.splice(0)) {
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('authorizes the gist scope and creates an encrypted secret Gist on first upload', async () => {
    const api = installGitHubApi()
    const directory = temporaryDirectory()
    const exportedAt = '2026-08-18T00:00:00.000Z'
    const backup = JSON.stringify({
      exportedAt,
      state: { note: '用户数据'.repeat(100) },
      aiApiKeys: { openai: 'secret-api-key' }
    })
    const prepared = prepareGitHubGistBackup(backup)
    const service = new GistSyncService(directory, 'client-id', undefined, () => ({
      ...prepared.archive,
      sizeBytes: prepared.sizeBytes
    }))

    const login = await completeAuthorization(service)
    expect(login.settings).toMatchObject({ connected: true, hasStoredPassword: false })
    const deviceRequest = api.fetchMock.mock.calls[0][1] as RequestInit
    expect(String(deviceRequest.body)).toContain('scope=gist')

    await service.refreshGist()
    await service.saveSyncPassword('my-sync-password')
    const preview = service.getSettings()
    const uploaded = await service.upload(prepared, 1)
    const encrypted = api.getGist()?.files['jianzhang-user-data.json'].content ?? ''

    expect(encrypted).not.toContain('secret-api-key')
    await expect(decryptGitHubGistBackup(encrypted, 'my-sync-password')).resolves.toBe(backup)
    expect(uploaded).toMatchObject({ gistId: 'gist-1', version: 'version-1', apiKeyCount: 1 })
    expect(service.getSettings()).toMatchObject({
      gistId: 'gist-1',
      hasStoredPassword: true,
      remoteVersion: 'version-1',
      remoteDataGeneratedAt: exportedAt,
      remoteDataSizeBytes: Buffer.byteLength(encrypted, 'utf8')
    })
    expect(preview).toMatchObject({
      localDataGeneratedAt: exportedAt,
      localDataVersion: service.getSettings().remoteDataVersion,
      localDataSizeBytes: Buffer.byteLength(encrypted, 'utf8')
    })
    expect(service.getSyncPassword()).toBe('my-sync-password')
    expect(service.generateSyncPassword()).toMatch(/^JZ-(?:[A-Z2-9]{4}-){5}[A-Z2-9]{4}$/)
    expect(readFileSync(join(directory, 'github-sync/token.bin'), 'utf8')).toBe('access-token')
  })

  it('automatically finds the newest matching Gist and binds a password on another machine', async () => {
    installGitHubApi()
    const first = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(first)
    await first.refreshGist()
    await first.saveSyncPassword('shared-password')
    await first.upload('{"state":"from-first-machine"}', 0)

    const secondDirectory = temporaryDirectory()
    const second = new GistSyncService(secondDirectory, 'client-id')
    await completeAuthorization(second)
    const discovered = await second.refreshGist()

    expect(discovered).toMatchObject({
      gistId: 'gist-1',
      hasStoredPassword: false,
      remoteDataVersion: first.getSettings().remoteDataVersion,
      remoteDataGeneratedAt: first.getSettings().remoteDataGeneratedAt
    })
    await expect(second.saveSyncPassword('wrong-password')).rejects.toThrow('同步密码不正确')
    await second.saveSyncPassword('shared-password')
    expect(second.getSettings().requiresRemoteRestore).toBe(true)
    const download = await second.download()
    expect(download.content).toBe('{"state":"from-first-machine"}')
    await second.assertRestoreVersion(download.version)
    second.commitRestore(download.version)
    expect(second.getSettings()).toMatchObject({
      hasStoredPassword: true,
      requiresRemoteRestore: false
    })
    expect(existsSync(join(secondDirectory, 'github-sync/sync-password.bin'))).toBe(true)
  })

  it('blocks an upload when another device has changed the backup file', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('sync-password')
    await service.upload('{"version":1}', 0)

    api.replaceRemoteBackup(
      await encryptGitHubGistBackup('{"from":"other-desktop"}', 'sync-password')
    )

    await expect(service.upload('{"version":2}', 0)).rejects.toThrow('远程备份已由其他设备更新')
  })

  it('checks only the backup file when another Gist file changes', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('sync-password')
    await service.upload('{"version":1}', 0)
    const download = await service.download()
    api.writeGistFile('notes.txt', 'unrelated content')

    await service.assertRestoreVersion(download.version)
    service.commitRestore(download.version)
    expect(service.getSettings().requiresRemoteRestore).toBe(false)
    await service.upload('{"version":2}', 0, service.getSettings().remoteFileHash)
    expect(api.getGist()?.files['notes.txt'].content).toBe('unrelated content')
  })

  it('restores a mobile update from the shared backup', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('sync-password')
    const document = backupDocument()
    await service.upload(JSON.stringify(document), 0)
    const base = applyMobileTrade(parseUserDataBackupDocument(document).state, mobileAdd)
    const trade = prepareMobileTrade(base, {
      id: '00000000-1111-2222-3333-000000000013',
      quoteId: mobileAdd.quoteId,
      accountId: 'default:CN',
      side: 'buy',
      purpose: 'base',
      price: 10,
      quantity: 100,
      fees: 5,
      tradedAt: '2026-08-18T10:00:00',
      recordedAt: '2026-08-18T02:00:00.000Z',
      note: ''
    })
    const changes = JSON.stringify({
      trades: [mobileAdd, trade],
      marketIndexIds: [],
      watchlistOrder: {
        quoteIds: [mobileAdd.quoteId, '1.600001'],
        updatedAt: 100
      }
    })
    const updated = JSON.parse(updateMobileBackup(JSON.stringify(document), changes)) as {
      content: string
    }
    const mobileDocument = JSON.parse(updated.content)
    expect(
      mobileDocument.state.watchlist.map((stock: { quoteId: string }) => stock.quoteId)
    ).toEqual([mobileAdd.quoteId, '1.600001'])
    expect(
      mobileDocument.state.stockTradingBooks[mobileAdd.quoteId].accounts['default:CN'].position
        .quantity
    ).toBe(100)
    expect(mobileDocument.state.settings.marketIndexIds).toEqual([])
    expect(mobileDocument.state.settings.showTaskbarTicker).toBe(
      document.state.settings.showTaskbarTicker
    )
    expect(mobileDocument.files).toEqual(document.files)
    expect(mobileDocument.aiApiKeys).toEqual(document.aiApiKeys)

    api.replaceRemoteBackup(await encryptGitHubGistBackup(updated.content, 'sync-password'))
    const restored = await service.download()
    expect(restored.content).toBe(updated.content)
    expect(JSON.parse(restored.content).state.mobileTradeReceipts).toEqual([mobileAdd.id, trade.id])
    expect(service.getSettings().remoteDataVersion).toBe(
      getUserDataArchiveMetadata(updated.content).version
    )
  })

  it('rejects a restore when the backup file changes after download', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('sync-password')
    await service.upload('{"version":1}', 0)
    const download = await service.download()

    api.replaceRemoteBackup(
      await encryptGitHubGistBackup('{"from":"other-desktop"}', 'sync-password')
    )

    await expect(service.assertRestoreVersion(download.version)).rejects.toThrow('远程版本已经变化')
  })

  it('overwrites a changed remote Gist after the user confirms the warning', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('sync-password')
    await service.upload('{"version":1}', 0)
    const firstVersion = service.getSettings().remoteFileHash

    api.replaceRemoteBackup(
      await encryptGitHubGistBackup('{"from":"other-desktop"}', 'sync-password')
    )

    await expect(service.upload('{"version":2}', 0, firstVersion)).rejects.toThrow('请重新确认上传')
    const confirmed = await service.refreshGist()
    const uploaded = await service.upload('{"version":2}', 0, confirmed.remoteFileHash)
    const encrypted = api.getGist()?.files['jianzhang-user-data.json'].content ?? ''
    await expect(decryptGitHubGistBackup(encrypted, 'sync-password')).resolves.toBe('{"version":2}')
    expect(service.getSettings()).toMatchObject({
      remoteVersion: uploaded.version,
      requiresRemoteRestore: false
    })
  })

  it('re-encrypts the current remote backup when the local password is changed', async () => {
    const api = installGitHubApi()
    const service = new GistSyncService(temporaryDirectory(), 'client-id')
    await completeAuthorization(service)
    await service.refreshGist()
    await service.saveSyncPassword('old-password')
    await service.upload('{"value":1}', 0)
    await service.saveSyncPassword('new-password')
    const encrypted = api.getGist()?.files['jianzhang-user-data.json'].content ?? ''

    await expect(decryptGitHubGistBackup(encrypted, 'new-password')).resolves.toBe('{"value":1}')
    await expect(decryptGitHubGistBackup(encrypted, 'old-password')).rejects.toThrow(
      '同步密码不正确'
    )
    expect(service.getSyncPassword()).toBe('new-password')
  })

  it('keeps the Gitee connection and backup separate from GitHub without requiring Gist history', async () => {
    const githubApi = installGitHubApi()
    const directory = temporaryDirectory()
    const github = new GistSyncService(directory, 'client-id')
    const gitee = new GistSyncService(directory, '', undefined, undefined, 'gitee')
    let gist: Omit<FakeGist, 'history'> | undefined
    let githubReachable = true
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.hostname !== 'gitee.com') {
        if (!githubReachable) throw new Error('GitHub unreachable')
        return githubApi.fetchMock(input, init)
      }
      const method = init?.method ?? 'GET'
      if (method === 'GET' && url.searchParams.get('access_token') !== 'gitee-token') {
        return response({}, 401)
      }
      if (url.pathname === '/api/v5/user') return response({ login: 'gitee-user' })
      if (url.pathname === '/api/v5/gists' && method === 'GET') return response(gist ? [gist] : [])
      if (url.pathname === '/api/v5/gists/gist-1' && method === 'GET') return response(gist)
      if (method === 'POST' || method === 'PATCH') {
        const {
          files,
          description,
          access_token: token,
          public: isPublic
        } = JSON.parse(String(init?.body)) as {
          files: FakeGist['files']
          description: string
          access_token: string
          public?: boolean
        }
        expect(token).toBe('gitee-token')
        if (method === 'POST') expect(isPublic).toBe(false)
        gist = {
          id: 'gist-1',
          html_url: 'https://gitee.com/gitee-user/codes/gist-1',
          public: false,
          description,
          updated_at: '2026-08-18T01:00:00.000Z',
          files
        }
        return response(gist)
      }
      throw new Error(`Unexpected Gitee request: ${method} ${url.pathname}`)
    })

    await completeAuthorization(github)
    await github.saveSyncPassword('github-password')
    const githubBackup = await github.upload('{"source":"github"}', 0, null)
    githubReachable = false

    await expect(gitee.connectWithToken('invalid')).rejects.toThrow('私人令牌')
    expect(gitee.getSettings().connected).toBe(false)
    await gitee.connectWithToken('gitee-token')
    await gitee.saveSyncPassword('gitee-password')
    const original = await gitee.upload('{"source":"gitee"}', 0, null)
    const overwritten = await gitee.upload('{"source":"gitee-updated"}', 0, original.version)
    expect(overwritten.version).not.toBe(original.version)
    const download = await gitee.download()
    expect(download).toEqual({
      content: '{"source":"gitee-updated"}',
      version: overwritten.version
    })
    await gitee.assertRestoreVersion(download.version)
    gitee.commitRestore(download.version)
    gitee.disconnect()
    expect(github.getSettings()).toMatchObject({
      connected: true,
      remoteVersion: githubBackup.version
    })
    expect(github.getSyncPassword()).toBe('github-password')
    expect(gitee.getSettings().connected).toBe(false)
  })
})
