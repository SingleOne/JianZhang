import { BrowserWindow, nativeTheme } from 'electron'
import { join } from 'node:path'
import {
  backupRestoreMessage,
  prepareGistUpload,
  type GistConfirmation
} from '../../src/shared/gist-confirmation'
import { GIST_SYNC_LABELS, type GistSyncRequest } from '../../src/shared/types'
import type { IpcHandlerDependencies } from './ipc-handlers'
import { createAppIcon } from './tray-icons'

interface PreparedTraySync {
  confirmation: GistConfirmation
  execute: () => Promise<void>
}

export async function prepareTrayGistSync(
  { provider, action }: GistSyncRequest,
  services: Pick<
    IpcHandlerDependencies,
    | 'waitForStartupRender'
    | 'refreshSyncGist'
    | 'uploadUserDataToGist'
    | 'downloadUserDataFromGist'
    | 'applyGistRestore'
  >,
  restartInBackground: () => void
): Promise<PreparedTraySync> {
  await services.waitForStartupRender()
  if (action === 'upload') {
    const latest = await services.refreshSyncGist(provider)
    const { confirmation, remoteVersion } = prepareGistUpload(provider, latest)
    return {
      confirmation,
      execute: async () => {
        await services.uploadUserDataToGist(provider, remoteVersion)
      }
    }
  }

  const backup = await services.downloadUserDataFromGist(provider)
  return {
    confirmation: {
      title: `从 ${GIST_SYNC_LABELS[provider]} Gist 恢复用户数据并重启`,
      message: backupRestoreMessage(backup.state.watchlist.length, backup.summary),
      confirmLabel: '恢复并重启',
      loadingLabel: '恢复中…'
    },
    execute: async () => {
      await services.applyGistRestore(backup.importId, backup.gistSource)
      await new Promise((resolve) => setTimeout(resolve, 300))
      restartInBackground()
    }
  }
}

export class TrayGistDialog {
  private readonly window = new BrowserWindow({
    title: '见涨 · Gist 同步',
    width: 480,
    height: 266,
    show: false,
    frame: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e2938' : '#ffffff',
    resizable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    icon: createAppIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  focus(): boolean {
    if (this.window.isDestroyed()) return false
    this.window.focus()
    return true
  }

  dispose(): void {
    if (!this.window.isDestroyed()) this.window.destroy()
  }

  async run(prepare: () => Promise<PreparedTraySync>): Promise<void> {
    const window = this.window
    let ready = false
    let executing = false
    window.on('close', (event) => {
      if (executing) event.preventDefault()
    })
    const decision = new Promise<boolean>((resolve) => {
      window.once('closed', () => resolve(false))
      window.webContents.ipc.once('gist-dialog:respond', (_, confirmed) => {
        executing = ready && confirmed === true
        resolve(executing)
        if (!executing) this.dispose()
      })
    })
    const prepared = prepare()
    window.webContents.ipc.handle('gist-dialog:confirmation', async () => {
      const { confirmation } = await prepared
      ready = true
      return confirmation
    })
    window.webContents.once('render-process-gone', () => this.dispose())
    window.once('ready-to-show', () => window.show())
    const mode = 'gist-confirm'
    const loaded = process.env.ELECTRON_RENDERER_URL
      ? window.loadURL(`${process.env.ELECTRON_RENDERER_URL}?mode=${mode}`)
      : window.loadFile(join(__dirname, '../renderer/index.html'), { query: { mode } })
    try {
      const [sync] = await Promise.all([prepared, loaded])
      if ((await decision) && !window.isDestroyed()) await sync.execute()
    } catch (error) {
      if (!window.isDestroyed()) throw error
    } finally {
      this.dispose()
    }
  }
}
