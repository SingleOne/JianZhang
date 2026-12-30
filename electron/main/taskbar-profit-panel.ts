import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'

const PANEL_WIDTH = 560

export class TaskbarProfitPanel {
  readonly window: BrowserWindow
  private ready = false
  private readonly hovered = new Set<'ticker' | 'panel'>()
  private hideTimer: NodeJS.Timeout | null = null

  constructor(private readonly ticker: BrowserWindow) {
    const panel = new BrowserWindow({
      ...this.panelBounds(),
      parent: ticker,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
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
    panel.webContents.ipc.once('app:renderer-ready', () => {
      this.ready = true
      this.showIfReady()
    })
    panel.webContents.ipc.on('taskbar:profit-hover', (_, hovered: boolean) => {
      if (!panel.isVisible()) return
      // Forward movement across the transparent area so entering the card restores input.
      if (hovered) panel.setIgnoreMouseEvents(false)
      else panel.setIgnoreMouseEvents(true, { forward: true })
      this.setHovered('panel', hovered)
    })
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
    this.window.setIgnoreMouseEvents(false)
  }

  dispose(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.window.destroy()
  }

  private showIfReady(): void {
    if (!this.ready || !this.hovered.size || this.window.isVisible()) return
    this.position()
    this.window.setIgnoreMouseEvents(true, { forward: true })
    this.window.showInactive()
  }

  // Reserve the usable height once so changing rows never resize the native window.
  private panelBounds() {
    const ticker = this.ticker.getBounds()
    const { workArea } = screen.getDisplayMatching(ticker)
    const margin = 8
    const width = Math.min(PANEL_WIDTH, workArea.width - margin * 2)
    const height = workArea.height - margin * 2
    const x = Math.max(
      workArea.x + margin,
      Math.min(
        ticker.x + Math.round((ticker.width - width) / 2),
        workArea.x + workArea.width - width - margin
      )
    )
    return { x, y: workArea.y + margin, width, height }
  }

  position(): void {
    const { x, y, width, height } = this.panelBounds()
    const bounds = this.window.getBounds()
    if (bounds.x === x && bounds.y === y && bounds.width === width && bounds.height === height) {
      return
    }
    this.window.setBounds({ x, y, width, height })
  }
}
