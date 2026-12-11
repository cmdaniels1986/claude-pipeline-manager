import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'

let mainWindow: BrowserWindow | null = null
let graphWindow: BrowserWindow | null = null
let previewWindow: BrowserWindow | null = null
const termWindows = new Map<string, BrowserWindow>()
const logWindows = new Map<string, BrowserWindow>()

function baseOptions(): Electron.BrowserWindowConstructorOptions {
  return {
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0d1117',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false,
      // the live web preview pane is a <webview> (guest page in its own process)
      webviewTag: true
    }
  }
}

/** Pop the live web preview out into its own window (hash route /preview). */
export function openPreviewWindow(): BrowserWindow {
  if (previewWindow && !previewWindow.isDestroyed()) {
    previewWindow.focus()
    return previewWindow
  }
  previewWindow = new BrowserWindow({ ...baseOptions(), width: 1100, height: 800, title: 'Live Preview' })
  previewWindow.on('ready-to-show', () => previewWindow?.show())
  previewWindow.on('closed', () => {
    previewWindow = null
  })
  loadRenderer(previewWindow, '/preview')
  return previewWindow
}

function loadRenderer(win: BrowserWindow, hash: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
}

export function createMainWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({ ...baseOptions(), width: 1500, height: 950, title: 'Claude Pipeline Manager' })
  // an isolated dev test instance (CPM_USER_DATA) opens behind whatever you're doing
  mainWindow.on('ready-to-show', () =>
    !app.isPackaged && process.env.CPM_USER_DATA ? mainWindow?.showInactive() : mainWindow?.show()
  )
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
    // closing the main window closes the whole app (incl. popped-out terminals)
    app.quit()
  })
  loadRenderer(mainWindow, '')
  return mainWindow
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function openGraphWindow(): BrowserWindow {
  if (graphWindow && !graphWindow.isDestroyed()) {
    graphWindow.focus()
    return graphWindow
  }
  graphWindow = new BrowserWindow({ ...baseOptions(), width: 1200, height: 850, title: 'Pipeline Graph' })
  graphWindow.on('ready-to-show', () => graphWindow?.show())
  graphWindow.on('closed', () => {
    graphWindow = null
  })
  loadRenderer(graphWindow, '/graph')
  return graphWindow
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export function openTerminalWindow(
  termId: string,
  label: string,
  cwd: string,
  color: string | undefined,
  logging: boolean,
  onClosed: () => void
): BrowserWindow {
  const existing = termWindows.get(termId)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return existing
  }
  const win = new BrowserWindow({ ...baseOptions(), width: 1000, height: 660, title: label })
  termWindows.set(termId, win)
  win.on('ready-to-show', () => win.show())
  win.on('closed', () => {
    termWindows.delete(termId)
    onClosed()
  })
  const params = new URLSearchParams({ label, cwd, ...(color ? { color } : {}), ...(logging ? { logging: '1' } : {}) })
  loadRenderer(win, `/term/${termId}?${params.toString()}`)
  return win
}

export function closeTerminalWindow(termId: string): void {
  const win = termWindows.get(termId)
  if (win && !win.isDestroyed()) win.close()
}

/** true when this terminal is currently hosted in its own popped-out window */
export function isTerminalPoppedOut(termId: string): boolean {
  const win = termWindows.get(termId)
  return !!win && !win.isDestroyed()
}

// ---- live log windows ----------------------------------------------------------

const DEFAULT_LOG_COLOR = '#2fe6d6'

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** `color` blended over the app's near-black at `amount` (0..1), as #rrggbb. */
export function tintOver(color: string, amount: number, base = '#050a0c'): string {
  const c = parseHex(color) ?? parseHex(DEFAULT_LOG_COLOR)!
  const b = parseHex(base)!
  const mix = c.map((v, i) => Math.round(b[i] + (v - b[i]) * amount))
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('')
}

/** black or near-white, whichever reads better on `hex` (WCAG luminance). */
export function readableOn(hex: string): string {
  const rgb = parseHex(hex)
  if (!rgb) return '#eafbf7'
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#08110f' : '#eafbf7'
}

/** Open (or focus) the separate live-log window for a terminal. Its title bar is
 *  painted in the terminal's color and the page in a dark tint of it. */
export function openLogWindow(termId: string, label: string, color: string | undefined): BrowserWindow {
  const existing = logWindows.get(termId)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.focus()
    return existing
  }
  const accent = color && parseHex(color) ? color : DEFAULT_LOG_COLOR
  const win = new BrowserWindow({
    ...baseOptions(),
    width: 760,
    height: 620,
    title: `Log — ${label}`,
    backgroundColor: tintOver(accent, 0.1),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: accent, symbolColor: readableOn(accent), height: 34 }
  })
  logWindows.set(termId, win)
  // the isolated dev test instance never steals focus
  win.on('ready-to-show', () => (!app.isPackaged && process.env.CPM_USER_DATA ? win.showInactive() : win.show()))
  win.on('closed', () => logWindows.delete(termId))
  const params = new URLSearchParams({ label, color: accent })
  loadRenderer(win, `/log/${termId}?${params.toString()}`)
  return win
}

export function closeLogWindow(termId: string): void {
  const win = logWindows.get(termId)
  if (win && !win.isDestroyed()) win.close()
}

export function sendToLogWindow(termId: string, channel: string, payload: unknown): void {
  const win = logWindows.get(termId)
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** keep an open log window's title bar in step with a tab recolor/rename */
export function updateLogWindow(termId: string, label: string | undefined, color: string | undefined): void {
  const win = logWindows.get(termId)
  if (!win || win.isDestroyed()) return
  if (label) win.setTitle(`Log — ${label}`)
  if (color !== undefined) {
    const accent = color && parseHex(color) ? color : DEFAULT_LOG_COLOR
    try {
      win.setTitleBarOverlay({ color: accent, symbolColor: readableOn(accent) })
    } catch {
      // overlay unsupported on this platform
    }
    win.setBackgroundColor(tintOver(accent, 0.1))
  }
  win.webContents.send('log:meta', { termId, label, color })
}