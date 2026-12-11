import type {
  GistSyncBackupSource,
  GistSyncProvider,
  GistSyncSettings,
  StockDesktopApi
} from '../../shared/types'
import type { createDetailCenter } from './details'

export const EMPTY_GIST_SYNC_SETTINGS: GistSyncSettings = {
  connectionAvailable: false,
  connected: false,
  hasStoredPassword: false,
  syncPasswordReady: false,
  requiresRemoteRestore: false
}

/** Formal runtime metadata only. Passwords and authorization workflows stay with callers. */
export function createRuntimeResources(
  transport: StockDesktopApi,
  details: ReturnType<typeof createDetailCenter>
) {
  const options = (category: string) => ({ quoteId: '', category, maxAge: Infinity })
  const modules = () =>
    details.resource(
      'runtime:modules',
      () => transport.getOptionalModulesState(),
      options('runtime-modules')
    )
  const cache = () =>
    details.resource('runtime:cache', () => transport.getCacheSummary(), options('runtime-cache'))
  const gist = (provider: GistSyncProvider) =>
    details.resource(
      `runtime:gist:${provider}`,
      () => transport.getGistSyncSettings(provider),
      options(`runtime-gist-${provider}`)
    )
  let consumers = 0
  let stop: (() => void) | undefined
  const writes: Record<GistSyncProvider, Promise<unknown>> = {
    github: Promise.resolve(),
    gitee: Promise.resolve()
  }
  let disposed = false
  function reloadModules() {
    modules().invalidate(true)
    void modules()
      .request()
      .catch(() => undefined)
  }
  function gistWrite<T>(
    provider: GistSyncProvider,
    operation: () => Promise<T>,
    settings: (result: T) => GistSyncSettings | Promise<GistSyncSettings>
  ) {
    const task = writes[provider]
      .catch(() => undefined)
      .then(async () => {
        gist(provider).invalidate(true)
        const result = await operation()
        const next = await settings(result)
        if (!disposed) gist(provider).update(next)
        return result
      })
    writes[provider] = task
    return task
  }
  return {
    get modules() {
      return modules()
    },
    get cache() {
      return cache()
    },
    gist,
    retainModules() {
      consumers += 1
      if (consumers === 1) {
        stop = transport.onOptionalModulesStateUpdated((next) => modules().update(next))
        reloadModules()
      }
      return () => {
        consumers -= 1
        if (!consumers) {
          stop?.()
          stop = undefined
        }
      }
    },
    refreshCache() {
      cache().invalidate()
      void cache()
        .request()
        .catch(() => undefined)
    },
    completeGitHubLogin: (loginId: string) =>
      gistWrite(
        'github',
        () => transport.completeGitHubLogin(loginId),
        (result) => result.settings
      ),
    connectGiteeGist: (token: string) =>
      gistWrite(
        'gitee',
        () => transport.connectGiteeGist(token),
        (result) => result
      ),
    refreshSyncGist: (provider: GistSyncProvider) =>
      gistWrite(
        provider,
        () => transport.refreshSyncGist(provider),
        (result) => result
      ),
    saveGistSyncPassword: (provider: GistSyncProvider, password: string) =>
      gistWrite(
        provider,
        () => transport.saveGistSyncPassword(provider, password),
        (result) => result
      ),
    disconnectSyncGist: (provider: GistSyncProvider) =>
      gistWrite(
        provider,
        () => transport.disconnectSyncGist(provider),
        (result) => result
      ),
    uploadUserDataToGist: (provider: GistSyncProvider, expectedRemoteVersion: string | null) =>
      gistWrite(
        provider,
        () => transport.uploadUserDataToGist(provider, expectedRemoteVersion),
        () => transport.getGistSyncSettings(provider)
      ),
    importMobileTrades: () =>
      gistWrite(
        'github',
        () => transport.importMobileTrades(),
        () => transport.getGistSyncSettings('github')
      ),
    downloadUserDataFromGist: (provider: GistSyncProvider) =>
      gistWrite(
        provider,
        () => transport.downloadUserDataFromGist(provider),
        () => transport.getGistSyncSettings(provider)
      ),
    applyGistRestore: (importId: string, source: GistSyncBackupSource) =>
      gistWrite(
        source.provider,
        () => transport.applyGistRestore(importId, source),
        () => transport.getGistSyncSettings(source.provider)
      ),
    dispose() {
      disposed = true
      stop?.()
      stop = undefined
    }
  }
}
