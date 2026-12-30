import { EventEmitter } from 'node:events'
import {
  app,
  Menu,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
  type Rectangle
} from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, type AppState } from '../../src/shared/types'
import { atomicWriteJsonSync } from './file-storage'
import { WindowManager } from './window-manager'

const { windows, trays, windowState } = vi.hoisted(() => ({
  windows: [] as MockWindow[],
  trays: [] as EventEmitter[],
  windowState: { visible: false, taskbarMode: true }
}))

class MockWindow extends EventEmitter {
  readonly webContents = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    ipc: Object.assign(new EventEmitter(), { handle: vi.fn() }),
    getZoomFactor: vi.fn(() => 1)
  })
  private visible = false
  private destroyed = false
  private bounds: Rectangle
  readonly setAlwaysOnTop = vi.fn()
  readonly setVisibleOnAllWorkspaces = vi.fn()
  readonly setIgnoreMouseEvents = vi.fn()
  readonly setMenuBarVisibility = vi.fn()
  readonly moveTop = vi.fn()
  readonly focus = vi.fn()
  readonly maximize = vi.fn()
  readonly isMinimized = vi.fn(() => false)
  readonly restore = vi.fn()
  readonly loadURL = vi.fn()
  readonly loadFile = vi.fn()
  readonly showInactive = vi.fn(() => {
    this.visible = true
  })

  constructor(readonly options: BrowserWindowConstructorOptions) {
    super()
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 550,
      height: options.height ?? 260
    }
    windows.push(this)
  }

  getBounds() {
    return this.bounds
  }

  setBounds(bounds: Rectangle) {
    this.bounds = bounds
  }

  isDestroyed() {
    return this.destroyed
  }

  isVisible() {
    return this.visible
  }

  show() {
    this.visible = true
  }

  hide() {
    this.visible = false
  }

  destroy() {
    this.visible = false
    this.destroyed = true
    this.emit('closed')
  }
}

vi.mock('electron', () => {
  const display = {
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 25, width: 1440, height: 827 }
  }
  return {
    app: { setActivationPolicy: vi.fn() },
    BrowserWindow: vi.fn(function (options: BrowserWindowConstructorOptions) {
      return new MockWindow(options)
    }),
    Tray: class extends EventEmitter {
      constructor() {
        super()
        trays.push(this)
      }
      setIgnoreDoubleClickEvents() {}
      setTitle() {}
      setImage() {}
      setToolTip() {}
      setContextMenu() {}
      popUpContextMenu() {}
      getBounds() {
        return { x: 1200, y: 0, width: 100, height: 25 }
      }
      destroy() {}
    },
    Menu: { buildFromTemplate: vi.fn(() => ({ insert: vi.fn() })) },
    MenuItem: class {},
    nativeTheme: Object.assign(new EventEmitter(), { themeSource: 'system' }),
    screen: Object.assign(new EventEmitter(), {
      getPrimaryDisplay: () => ({
        ...display,
        workArea: { ...display.workArea, y: 0, height: 852 }
      }),
      getDisplayNearestPoint: () => display,
      getDisplayMatching: () => display,
      getCursorScreenPoint: () => ({ x: 1200, y: 0 })
    })
  }
})

vi.mock('node:fs', () => ({
  existsSync: () => true,
  readFileSync: () => JSON.stringify(windowState)
}))
vi.mock('./file-storage', () => ({ atomicWriteJsonSync: vi.fn() }))
vi.mock('./tray-icons', () => ({ createAppIcon: vi.fn(), createMenuBarIcon: vi.fn() }))

const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
let manager: WindowManager
const executeSync = vi.fn(async () => {})
const prepareSync = vi.fn(async () => ({
  confirmation: { title: '确认', message: '备份', confirmLabel: '继续', loadingLabel: '处理中' },
  execute: executeSync
}))

function createManager(settings = { ...DEFAULT_APP_SETTINGS }) {
  return new WindowManager(
    {
      getState: () =>
        ({
          settings,
          watchlist: [{ quoteId: '1.600000', name: '浦发银行', showInTaskbar: true }],
          stockTradingBooks: {}
        }) as AppState,
      getQuotes: () => [],
      updateTraySettings: (patch) => {
        Object.assign(settings, patch)
        manager.sync()
      },
      prepareTrayGistSync: prepareSync,
      isBackupBusy: () => false,
      isQuitting: () => false,
      refreshQuotes: vi.fn(),
      setAutoRefreshQuotes: vi.fn(),
      quit: vi.fn()
    },
    '/unused-test-state'
  )
}

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  vi.useFakeTimers()
  prepareSync.mockClear()
  executeSync.mockClear()
  windows.length = 0
  trays.length = 0
  windowState.visible = false
  windowState.taskbarMode = true
  manager = createManager()
})

afterEach(() => {
  manager.dispose()
  Object.defineProperty(process, 'platform', platformDescriptor)
  vi.useRealTimers()
})

function openPanel() {
  manager.create()
  trays[0].emit('click')
  const panel = windows[0]
  panel.webContents.emit('did-finish-load')
  return panel
}

function toggleMenuBarMode() {
  const template = vi.mocked(Menu.buildFromTemplate).mock.lastCall![0]
  const toggle = template.find((item) => item.label?.startsWith('仅菜单栏模式'))!
    .click as () => void
  toggle()
}

const anchor = { quoteId: '1.600000', left: 0, top: 40, width: 560, height: 52 }

describe('tray Gist confirmation', () => {
  it.each([
    ['GitHub', '上传备份', 'upload'],
    ['Gitee', '下载并恢复备份', 'restore']
  ])('keeps the main window closed for %s %s', async (platform, label, action) => {
    manager.create()
    const template = vi.mocked(Menu.buildFromTemplate).mock.lastCall![0]
    const submenu = template.find((item) => item.label === `${platform} Gist`)!
      .submenu as MenuItemConstructorOptions[]
    const click = submenu.find((item) => item.label === label)!.click as () => Promise<void>
    const running = click()
    const dialog = windows[0]
    expect(dialog.options.parent).toBeUndefined()
    expect(dialog.options.frame).toBe(false)
    expect(manager.getMainWindow()).toBeNull()
    expect(manager.isTaskbarMode()).toBe(true)
    expect(prepareSync).toHaveBeenCalledWith({ provider: platform.toLowerCase(), action })
    await click()
    expect(windows).toHaveLength(1)
    expect(dialog.focus).toHaveBeenCalled()
    const getConfirmation = dialog.webContents.ipc.handle.mock.calls[0][1]
    await getConfirmation()
    expect(executeSync).not.toHaveBeenCalled()
    dialog.webContents.ipc.emit('gist-dialog:respond', {}, action === 'upload')
    await running
    expect(executeSync).toHaveBeenCalledTimes(action === 'upload' ? 1 : 0)
    expect(dialog.isDestroyed()).toBe(true)
    expect(manager.getMainWindow()).toBeNull()
    expect(manager.isTrayGistBusy()).toBe(false)
  })

  it('starts in the background after restoring even if the main window was visible', () => {
    windowState.visible = true
    windowState.taskbarMode = false
    manager = createManager()
    manager.create(true)
    expect(manager.getMainWindow()).toBeNull()
    expect(manager.isTaskbarMode()).toBe(false)
  })
})

describe('macOS application visibility', () => {
  it.each([true, false])(
    'keeps the Dock entry in normal mode when the saved main window visibility is %s',
    (visible) => {
      windowState.visible = visible
      windowState.taskbarMode = false
      manager = createManager()
      manager.create()
      const main = windows[0]
      main.emit('ready-to-show')
      expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')
      expect(main.isVisible()).toBe(visible)

      manager.showMainWindow()
      expect(main.isVisible()).toBe(true)
      expect(main.focus).toHaveBeenCalled()
      expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')
      manager.hideMainWindow()
      expect(main.isVisible()).toBe(false)
      expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')
    }
  )

  it('restores the app when leaving menu bar mode and keeps the same panel usable', () => {
    const panel = openPanel()
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('accessory')

    manager.showMainWindow()
    const main = windows[1]
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')
    expect(atomicWriteJsonSync).toHaveBeenLastCalledWith('/unused-test-state/window-state.json', {
      visible: true,
      taskbarMode: false
    })
    main.emit('ready-to-show')
    expect(main.isVisible()).toBe(true)
    expect(panel.isVisible()).toBe(false)

    vi.mocked(app.setActivationPolicy).mockClear()
    vi.advanceTimersByTime(201)
    trays[0].emit('click')
    expect(panel.isVisible()).toBe(true)
    panel.emit('blur')
    expect(panel.isVisible()).toBe(false)
    expect(main.isVisible()).toBe(true)
    expect(windows).toHaveLength(2)
    expect(app.setActivationPolicy).not.toHaveBeenCalled()
  })

  it('hides the app only in menu bar mode and restores it on repeated mode switches', () => {
    const panel = openPanel()
    toggleMenuBarMode()
    const main = windows[1]
    main.emit('ready-to-show')
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')

    toggleMenuBarMode()
    expect(main.isDestroyed()).toBe(true)
    expect(manager.isTaskbarMode()).toBe(true)
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('accessory')
    expect(atomicWriteJsonSync).toHaveBeenLastCalledWith('/unused-test-state/window-state.json', {
      visible: false,
      taskbarMode: true
    })

    vi.advanceTimersByTime(201)
    trays[0].emit('click')
    expect(panel.isVisible()).toBe(true)
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('accessory')
    toggleMenuBarMode()
    windows[2].emit('ready-to-show')
    expect(panel.isVisible()).toBe(false)
    expect(windows[2].isVisible()).toBe(true)
    expect(manager.isTaskbarMode()).toBe(false)
    expect(app.setActivationPolicy).toHaveBeenLastCalledWith('regular')
  })
})

describe('menu bar inline details', () => {
  it('keeps a single macOS panel and ignores obsolete secondary tooltip requests', () => {
    const panel = openPanel()
    manager.setTaskbarTooltip(anchor)
    manager.resizeTaskbarTooltip(177.25)
    expect(windows).toHaveLength(1)
    expect(panel.options.type).toBe('panel')
    expect(panel.setAlwaysOnTop).toHaveBeenCalledWith(true, 'pop-up-menu')
    // Fullscreen support must not implicitly switch the entire app out of the Dock.
    expect(panel.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    expect(manager.getTaskbarTooltipQuoteId()).toBeNull()
    expect(panel.isVisible()).toBe(true)
  })

  it('shrinks the panel after inline details collapse without reserving a footer gap', () => {
    const panel = openPanel()
    manager.resizeMenuBarPanel(520.5)
    expect(panel.getBounds().height).toBe(521)
    manager.resizeMenuBarPanel(83.25)
    expect(panel.getBounds().height).toBe(84)
    expect(panel.isVisible()).toBe(true)
  })

  it.each([1.2 ** -0.5, 1.2 ** -1, 1.2])(
    'converts expanded and collapsed CSS heights at zoom %s',
    (zoomFactor) => {
      const panel = openPanel()
      panel.webContents.getZoomFactor.mockReturnValue(zoomFactor)
      manager.resizeMenuBarPanel(520.25)
      expect(panel.getBounds().height).toBe(Math.ceil(520.25 * zoomFactor))
      manager.resizeMenuBarPanel(280.25)
      expect(panel.getBounds().height).toBe(Math.ceil(280.25 * zoomFactor))
      expect(windows).toHaveLength(1)
    }
  )

  it.each(['close', 'escape', 'blur'])('closes the single panel on %s', (action) => {
    const panel = openPanel()
    if (action === 'close') manager.closeMenuBarPanel()
    if (action === 'blur') panel.emit('blur')
    if (action === 'escape') {
      panel.webContents.emit('before-input-event', { preventDefault: vi.fn() }, { key: 'Escape' })
    }
    expect(panel.isVisible()).toBe(false)
    manager.setTaskbarTooltip(anchor)
    expect(windows).toHaveLength(1)
  })

  it('grows past 720 up to the menu bar display work area with both margins', () => {
    const panel = openPanel()
    manager.resizeMenuBarPanel(780)
    expect(panel.getBounds().height).toBe(780)
    manager.resizeMenuBarPanel(900)
    const bounds = panel.getBounds()
    manager.resizeMenuBarPanel(950)
    expect(panel.getBounds()).toEqual(bounds)
    expect(bounds).toMatchObject({ y: 25 + 8, height: 827 - 2 * 8 })
    expect(panel.isVisible()).toBe(true)
  })
})

describe('Windows taskbar profit', () => {
  function displayOptions() {
    const template = vi.mocked(Menu.buildFromTemplate).mock.lastCall![0]
    return template.find((item) => item.label === '任务栏展示内容')!
      .submenu as MenuItemConstructorOptions[]
  }

  function hover(window: MockWindow, hovered: boolean) {
    window.webContents.ipc.emit('taskbar:profit-hover', {}, hovered)
  }

  function startProfitMode() {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    manager.create()
    manager.resizeTaskbarTicker(130, 18)
    const [stock, profit] = displayOptions()
    expect(stock).toMatchObject({ label: '个股行情', checked: true })
    expect(profit).toMatchObject({ label: '今日总收益', checked: false })
    const selectProfit = profit.click as () => void
    selectProfit()
    expect(displayOptions()[1].checked).toBe(true)
    expect(manager.isTaskbarMode()).toBe(true)
    hover(windows[0], true)
    return { ticker: windows[0], panel: windows[1] }
  }

  it('passes through transparent space and restores input when the pointer enters the card', () => {
    const { ticker, panel } = startProfitMode()
    expect(panel.loadFile).toHaveBeenCalledWith(expect.any(String), { query: { mode: 'menu-bar' } })
    expect(panel.isVisible()).toBe(false)
    panel.webContents.ipc.emit('app:renderer-ready')
    expect(panel.isVisible()).toBe(true)
    expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    hover(ticker, false)
    vi.advanceTimersByTime(400)
    hover(panel, true)
    expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    vi.advanceTimersByTime(1000)
    expect(panel.isVisible()).toBe(true)
    hover(panel, false)
    expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    vi.advanceTimersByTime(400)
    hover(ticker, true)
    vi.advanceTimersByTime(500)
    expect(panel.isVisible()).toBe(true)
    hover(ticker, false)
    vi.advanceTimersByTime(500)
    expect(panel.isVisible()).toBe(false)
    hover(panel, true)
    expect(panel.isVisible()).toBe(false)
    hover(ticker, true)
    expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  })

  it('reserves the full work area height and keeps native bounds fixed as details grow', () => {
    const { panel } = startProfitMode()
    panel.webContents.ipc.emit('app:renderer-ready')
    const bounds = panel.getBounds()
    expect(bounds).toMatchObject({ width: 560, height: 827 - 2 * 8, y: 25 + 8 })
    expect(bounds.y + bounds.height).toBe(852 - 8)
    const setBounds = vi.spyOn(panel, 'setBounds')
    manager.resizeMenuBarPanel(220)
    manager.resizeMenuBarPanel(790)
    manager.resizeMenuBarPanel(900)
    manager.resizeTaskbarTicker(210, 36)
    manager.resizeMenuBarPanel(220)
    expect(setBounds).not.toHaveBeenCalled()
    expect(panel.getBounds()).toEqual(bounds)
  })

  it('ignores a late renderer-ready event and clears the popup when switching back', () => {
    const { ticker, panel } = startProfitMode()
    hover(ticker, false)
    vi.advanceTimersByTime(500)
    panel.webContents.ipc.emit('app:renderer-ready')
    expect(panel.isVisible()).toBe(false)
    hover(ticker, true)
    expect(panel.isVisible()).toBe(true)
    hover(ticker, false)
    const selectStock = displayOptions()[0].click as () => void
    selectStock()
    vi.advanceTimersByTime(500)
    expect(panel.isDestroyed()).toBe(true)
    expect(displayOptions()[0].checked).toBe(true)
    expect(manager.getMainWindow()).toBeNull()
  })
})

describe('Windows taskbar details', () => {
  function openTooltip() {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    manager.create()
    manager.resizeTaskbarTicker(200, 36)
    manager.setTaskbarTooltip({ quoteId: anchor.quoteId, left: 0, width: 100 })
    const [taskbar, tooltip] = windows
    tooltip.webContents.emit('did-finish-load')
    return { taskbar, tooltip }
  }

  it('preserves a non-focusing taskbar tooltip with transparent shadow padding', () => {
    const { taskbar, tooltip } = openTooltip()
    expect(tooltip.options.parent).toBe(taskbar)
    expect(tooltip.options.type).toBeUndefined()
    expect(tooltip.options.hasShadow).toBe(false)
    expect(tooltip.options.width).toBe(550 + 24 * 2)
    expect(tooltip.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
    // The transparent 24px shadow gutter may overlap the taskbar; the card must not.
    const cardBottom = tooltip.getBounds().y + tooltip.getBounds().height - 24
    expect(cardBottom).toBeLessThan(taskbar.getBounds().y)
    expect(tooltip.isVisible()).toBe(true)
    expect(tooltip.focus).not.toHaveBeenCalled()
    expect(tooltip.setVisibleOnAllWorkspaces).not.toHaveBeenCalled()
    expect(app.setActivationPolicy).not.toHaveBeenCalled()
  })

  it('keeps the detail minimum height and shadow gutter', () => {
    const { tooltip } = openTooltip()
    manager.resizeTaskbarTooltip(153.5)
    expect(tooltip.getBounds().height).toBe(200 + 24 * 2)
  })

  it('reuses the window across stocks and hides it when the hover ends', () => {
    const { tooltip } = openTooltip()
    manager.setTaskbarTooltip({ quoteId: '0.300750', left: 100, width: 100 })
    expect(windows).toHaveLength(2)
    expect(tooltip.webContents.send).toHaveBeenLastCalledWith('taskbar:tooltip-stock', '0.300750')
    manager.setTaskbarTooltip(null)
    expect(tooltip.isVisible()).toBe(false)
    expect(manager.getTaskbarTooltipQuoteId()).toBeNull()
  })

  it.each(['state:changed', 'quotes:updated'])(
    'keeps the reusable tooltip synchronized with %s while hidden and visible',
    (channel) => {
      const { tooltip } = openTooltip()
      const payload =
        channel === 'state:changed'
          ? { baseRevision: 0, revision: 1, patch: null }
          : [{ quoteId: anchor.quoteId, latest: 10 }]
      manager.setTaskbarTooltip(null)
      tooltip.webContents.send.mockClear()

      manager.sendToWindows(channel, payload)
      expect(tooltip.isVisible()).toBe(false)
      expect(tooltip.webContents.send).toHaveBeenCalledTimes(1)
      expect(tooltip.webContents.send).toHaveBeenCalledWith(channel, payload)

      manager.setTaskbarTooltip({ quoteId: anchor.quoteId, left: 0, width: 100 })
      expect(windows).toHaveLength(2)
      expect(windows[1]).toBe(tooltip)
      expect(tooltip.isVisible()).toBe(true)
      tooltip.webContents.send.mockClear()

      manager.sendToWindows(channel, payload)
      expect(tooltip.webContents.send).toHaveBeenCalledTimes(1)
      expect(tooltip.webContents.send).toHaveBeenCalledWith(channel, payload)

      tooltip.destroy()
      tooltip.webContents.send.mockClear()
      manager.sendToWindows(channel, payload)
      expect(tooltip.webContents.send).not.toHaveBeenCalled()
    }
  )
})
