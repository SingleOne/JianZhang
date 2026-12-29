import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'

export class TaskbarProfitPanel {
  readonly window: BrowserWindow
  private height = 0
  private readonly hovered = new Set<'ticker' | 'panel'>()
  private hideTimer: NodeJS.Timeout | null = null

  constructor(private readonly ticker: BrowserWindow) {
    const panel = new BrowserWindow({
      width: 560,
      height: 240,
      parent: ticker,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    this.window = panel
    panel.setAlwaysOnTop(true, 'pop-up-menu')
    panel.setMenuBarVisibility(false)
    panel.webContents.ipc.on('taskbar:profit-hover', (_, hovered: boolean) =>
      this.setHovered('panel', hovered)
    )
    panel.webContents.on('before-input-event', (_, input) => {
      if (input.key === 'Escape') this.hide()
    })
    if (process.env.ELECTRON_RENDERER_URL) {
      void panel.loadURL(`${process.env.ELECTRON_RENDERER_URL}?mode=menu-bar`)
    } else {
      void panel.loadFile(join(__dirname, '../renderer/index.html'), {
        query: { mode: 'menu-bar' }
      })
    }
  }

  setHovered(source: 'ticker' | 'panel', hovered: boolean): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = null
    if (hovered) {
      this.hovered.add(source)
      this.showIfReady()
    } else {
      this.hovered.delete(source)
      if (!this.hovered.size) this.hideTimer = setTimeout(() => this.hide(), 500)
    }
  }

  hide(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = null
    this.hovered.clear()
    this.window.hide()
  }

  dispose(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.window.destroy()
  }

  resize(height: number): void {
    this.height = Math.min(720, Math.ceil(height * this.window.webContents.getZoomFactor()))
    if (this.window.isVisible()) this.position()
    else this.showIfReady()
  }

  private showIfReady(): void {
    // First measurement arrives after the shared menu-bar renderer has mounted.
    if (!this.height || !this.hovered.size || this.window.isVisible()) return
    this.position()
    this.window.showInactive()
  }

  position(): void {
    const ticker = this.ticker.getBounds()
    const { workArea } = screen.getDisplayMatching(ticker)
    const margin = 8
    const width = Math.min(560, workArea.width - margin * 2)
    const height = Math.min(this.height, workArea.height - margin * 2)
    const x = Math.max(
      workArea.x + margin,
      Math.min(
        ticker.x + Math.round((ticker.width - width) / 2),
        workArea.x + workArea.width - width - margin
      )
    )
    const y =
      ticker.y < workArea.y ? workArea.y + margin : workArea.y + workArea.height - height - margin
    this.window.setBounds({ x, y, width, height })
  }
}
