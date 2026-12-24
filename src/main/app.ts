import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, protocol, screen, type NativeImage } from 'electron'
import { basename, dirname, extname, join, resolve as resolvePath, sep } from 'path'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'fs/promises'
import { fileURLToPath, pathToFileURL } from 'url'
import { registerAppInfoIpc } from './appInfo'
import { clearPendingBoot, markBootComplete } from './bundle'
import { installedFonts } from './fonts'
import { registerPrintIpc } from './print'
import { clearRecovery, registerRecoveryIpc } from './recovery'
import { isInstallingUpdate, registerUpdateIpc } from './updates'
import { recognizeWithWindows, warmupWindowsOcr } from './winOcr'
import { convertOfficeToPdf, MAX_OFFICE_INPUT_BYTES } from './office'
import { encryptPdfBuffer, MAX_ENCRYPT_PDF_BYTES, MAX_PASSWORD_LENGTH } from './pdfCrypto'
import { convertWordToPdf, MAX_WORD_INPUT_BYTES } from './word'

try {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'docuedit',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
} catch {
  /* already registered before fallback */
}

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.hwpx': 'application/hwp+zip',
  '.hwp': 'application/x-hwp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png'
}

let mainWindow: BrowserWindow | null = null
let pendingPaths: string[] = []
const closeConfirmed = new WeakSet<BrowserWindow>()

const pastedTempFiles = new Set<string>()
let pastedSeq = 0
const PASTED_FILE_RE = /^paste-[A-Za-z0-9_-]+\.png$/
const STALE_PASTE_MAX_AGE_MS = 60 * 60 * 1000

const allowedReadPaths = new Set<string>()
const allowedSavePaths = new Set<string>()
const MAX_SAVE_PDF_BYTES = 100 * 1024 * 1024
const MAX_SAVE_PDF_FILES_BYTES = 200 * 1024 * 1024
const MAX_SAVE_PDF_FILES_COUNT = 500

function toUint8Array(data: unknown, errorMessage: string): Uint8Array {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return Uint8Array.from(data as number[])
  throw new Error(errorMessage)
}

function sanitizePdfFileName(rawName: unknown, index: number, usedLower: Set<string>): string {
  const input = typeof rawName === 'string' ? rawName.trim() : ''
  const base = basename(input.replace(/\\/g, '/'))
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  let stem = cleaned.replace(/\.pdf$/i, '').trim()
  if (!stem || stem === '.' || stem === '..') {
    stem = `분할-${index + 1}`
  }
  if (stem.length > 180) stem = stem.slice(0, 180).trim()

  let candidate = `${stem}.pdf`
  let suffix = 2
  while (usedLower.has(candidate.toLowerCase())) {
    candidate = `${stem} (${suffix++}).pdf`
  }
  usedLower.add(candidate.toLowerCase())
  return candidate
}

function normalizePathKey(filePath: string): string {
  return resolvePath(filePath).toLowerCase()
}

function allowReadPath(filePath: string): void {
  if (filePath) allowedReadPaths.add(normalizePathKey(filePath))
}

function allowSavePath(filePath: string): void {
  if (filePath && filePath.toLowerCase().endsWith('.pdf')) {
    allowedSavePaths.add(normalizePathKey(filePath))
  }
}

function cleanupSessionPastedFiles(): void {
  pastedTempFiles.forEach((filePath) => {
    try {
      rmSync(filePath, { force: true })
    } catch {
      /* ignore */
    }
  })
  pastedTempFiles.clear()
}

async function sweepStalePastedFiles(): Promise<void> {
  const dir = join(app.getPath('temp'), 'DocuEdit')
  if (!existsSync(dir)) return
  const cutoff = Date.now() - STALE_PASTE_MAX_AGE_MS
  try {
    for (const name of await readdir(dir)) {
      if (!PASTED_FILE_RE.test(name)) continue
      const full = join(dir, name)
      try {
        const info = await stat(full)
        if (info.isFile() && info.mtimeMs < cutoff) {
          await rm(full, { force: true }).catch(() => undefined)
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

function isAllowedNavigationUrl(targetUrl: string): boolean {
  let url: URL
  try {
    url = new URL(targetUrl)
  } catch {
    return false
  }
  if (process.env.ELECTRON_RENDERER_URL) {
    try {
      const devUrl = new URL(process.env.ELECTRON_RENDERER_URL)
      if (url.origin === devUrl.origin) return true
    } catch {
      /* ignore invalid ELECTRON_RENDERER_URL */
    }
  }
  if (url.protocol !== 'file:') return false
  try {
    const target = resolvePath(fileURLToPath(url))
    const root = resolvePath(__dirname, '../renderer')
    const targetKey = process.platform === 'win32' ? target.toLowerCase() : target
    const rootKey = process.platform === 'win32' ? root.toLowerCase() : root
    const prefix = rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`
    return targetKey === rootKey || targetKey.startsWith(prefix)
  } catch {
    return false
  }
}

function readClipboardImage(): NativeImage | null {
  const image = clipboard.readImage()
  if (image.isEmpty()) return null
  const size = image.getSize()
  if (size.width < 1 || size.height < 1) return null
  return image
}

function clipboardHasImage(): boolean {
  return readClipboardImage() !== null
}

interface SignatureClipPayload {
  dataUrl: string
  width: number
  height: number
  x: number
  y: number
  stamp?: 'signature' | 'image'
}

function imageFingerprint(): string {
  const image = readClipboardImage()
  if (!image) return ''
  const png = image.toPNG()
  if (!png.length) return ''
  let hash = 5381
  const step = Math.max(1, Math.floor(png.length / 64))
  for (let i = 0; i < png.length; i += step) hash = ((hash * 33) ^ png[i]) >>> 0
  return `${png.length}:${hash}`
}

function signatureClipFrom(payload: unknown): SignatureClipPayload | null {
  if (!payload || typeof payload !== 'object') return null
  const raw = payload as Partial<SignatureClipPayload>
  if (typeof raw.dataUrl !== 'string' || !raw.dataUrl.startsWith('data:image/')) return null
  const width = Number(raw.width)
  const height = Number(raw.height)
  const x = Number(raw.x)
  const y = Number(raw.y)
  if (![width, height, x, y].every((value) => Number.isFinite(value))) return null
  if (width < 8 || height < 8) return null
  const stamp = (payload as { stamp?: unknown }).stamp === 'image' ? 'image' : 'signature'
  return { dataUrl: raw.dataUrl, width, height, x, y, stamp }
}

function writeSignatureClip(payload: unknown): { ok: boolean; fingerprint: string } {
  const clip = signatureClipFrom(payload)
  if (!clip) return { ok: false, fingerprint: '' }
  const image = nativeImage.createFromDataURL(clip.dataUrl)
  if (image.isEmpty() || image.getSize().width < 1 || image.getSize().height < 1) return { ok: false, fingerprint: '' }
  const token = Buffer.from(JSON.stringify({ type: 'signature', ...clip }), 'utf8').toString('base64')
  clipboard.write({
    image,
    html: `<span data-docuedit-signature="${token}"></span>`
  })
  return { ok: true, fingerprint: imageFingerprint() }
}

function readSignatureClip(): SignatureClipPayload | null {
  const html = clipboard.readHTML()
  const match = html.match(/data-docuedit-signature="([A-Za-z0-9+/=]+)"/)
  if (!match) return null
  try {
    const parsed = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8')) as { type?: string }
    if (parsed.type !== 'signature') return null
    return signatureClipFrom(parsed)
  } catch {
    return null
  }
}

function pngBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)) {
    return Uint8Array.from((data as { data: number[] }).data)
  }
  throw new Error('OCR 이미지를 읽지 못했습니다.')
}

function collectDocPaths(argv: string[]): string[] {
  const out: string[] = []
  for (const arg of argv) {
    if (!arg || arg.startsWith('-') || arg === '.' || arg === process.execPath) continue
    const ext = extname(arg).toLowerCase()
    if (!MIME[ext]) continue
    if (!existsSync(arg)) continue
    allowReadPath(arg)
    allowSavePath(arg)
    out.push(arg)
  }
  return out
}

function sendOpenPaths(paths: string[]): void {
  if (paths.length === 0) return
  if (!mainWindow || mainWindow.webContents.isLoading()) {
    pendingPaths = [...pendingPaths, ...paths]
    return
  }
  mainWindow.webContents.send('files:open-paths', paths)
}

function iconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'icon.ico')
    : join(__dirname, '../../resources/icon.ico')
}

function tessHasKor(dir: string): boolean {
  return existsSync(join(dir, 'kor.traineddata.gz')) || existsSync(join(dir, 'kor.traineddata'))
}

function tessDir(): string {
  const resources = process.resourcesPath || ''
  const candidates = [
    join(resources, 'tesseract'),
    join(resources, 'app.asar.unpacked', 'out', 'renderer', 'tesseract'),
    join(__dirname, '../renderer/tesseract'),
    join(__dirname, '../../src/renderer/public/tesseract')
  ]
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'worker.min.js')) && tessHasKor(dir)) return dir
  }
  return ''
}

const PDFJS_KINDS = new Set(['cmaps', 'standard_fonts', 'wasm', 'iccs'])

function pdfjsAssetFile(kind: string, name: string): string {
  if (!PDFJS_KINDS.has(kind)) return ''
  const candidates = [
    join(process.resourcesPath || '', 'pdfjs', kind, name),
    join(__dirname, '../renderer', kind, name),
    join(__dirname, '../../node_modules/pdfjs-dist', kind, name),
    join(__dirname, '../../src/renderer/public', kind, name)
  ]
  for (const filePath of candidates) {
    if (filePath && existsSync(filePath)) return filePath
  }
  return ''
}

function pdfjsAssetResponse(request: Request): Promise<Response> {
  let kind = ''
  let name = ''
  try {
    const url = new URL(request.url)
    if (url.hostname !== 'pdfjs') return Promise.resolve(new Response('Not found', { status: 404 }))
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean)
    if (parts.length !== 2) return Promise.resolve(new Response('Not found', { status: 404 }))
    kind = parts[0]
    name = parts[1]
  } catch {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  if (!PDFJS_KINDS.has(kind) || !name || name.startsWith('.') || name.includes('..') || /[\\/]/.test(name)) {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  const filePath = pdfjsAssetFile(kind, name)
  if (!filePath) return Promise.resolve(new Response('Not found', { status: 404 }))
  const ext = extname(name).toLowerCase()
  const mime =
    ext === '.wasm'
      ? 'application/wasm'
      : ext === '.js'
        ? 'text/javascript'
        : ext === '.ttf'
          ? 'font/ttf'
          : 'application/octet-stream'
  return readFile(filePath).then(
    (buf) => new Response(new Uint8Array(buf), { headers: { 'Content-Type': mime } }),
    () => new Response('Not found', { status: 404 })
  )
}

function docueditAssetResponse(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    if (url.hostname === 'pdfjs') return pdfjsAssetResponse(request)
  } catch {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  return tessAssetResponse(request)
}

function tessAssetResponse(request: Request): Promise<Response> {
  const dir = tessDir()
  if (!dir) return Promise.resolve(new Response('Not found', { status: 404 }))
  let name = ''
  try {
    const url = new URL(request.url)
    if (url.hostname !== 'tesseract') return Promise.resolve(new Response('Not found', { status: 404 }))
    name = basename(decodeURIComponent(url.pathname.replace(/^\//, '')))
  } catch {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  if (!name || name.startsWith('.') || name.includes('..')) {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  const root = resolvePath(dir)
  const filePath = resolvePath(root, name)
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  if (filePath !== root && !filePath.startsWith(prefix)) {
    return Promise.resolve(new Response('Not found', { status: 404 }))
  }
  if (!existsSync(filePath)) return Promise.resolve(new Response('Not found', { status: 404 }))
  return net.fetch(pathToFileURL(filePath).href)
}

const MIN_WINDOW = { width: 380, height: 320 }
const DEFAULT_WINDOW = { width: 960, height: 740 }

interface SavedWindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
  userResized?: boolean
}

interface PageMetrics {
  width: number
  height: number
  sidebarWidth: number
}

const pageMetricsByWin = new WeakMap<BrowserWindow, PageMetrics | null>()

function computeDocFitBounds(win: BrowserWindow, metrics: PageMetrics): Electron.Rectangle {
  const display = screen.getDisplayMatching(win.getBounds())
  const wa = display.workArea
  const chromeW = Math.max(0, metrics.sidebarWidth) + 48 + 16
  const chromeH = 32 + 44 + 64 + 32
  const maxWinW = Math.max(MIN_WINDOW.width, Math.round(wa.width * 0.9))
  const maxWinH = Math.max(MIN_WINDOW.height, Math.round(wa.height * 0.88))
  const ratio = Math.max(0.25, Math.min(4, metrics.width / Math.max(1, metrics.height)))

  let height = maxWinH
  let availH = Math.max(160, height - chromeH)
  let width = Math.round(availH * ratio + chromeW)
  if (width > maxWinW) {
    width = maxWinW
    const availW = Math.max(160, width - chromeW)
    height = Math.round(availW / ratio + chromeH)
  }
  width = Math.max(MIN_WINDOW.width, Math.min(maxWinW, width))
  height = Math.max(MIN_WINDOW.height, Math.min(maxWinH, height))
  const x = Math.round(wa.x + (wa.width - width) / 2)
  const y = Math.round(wa.y + (wa.height - height) / 2)
  return { x, y, width, height }
}

function windowStatePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function loadWindowState(): SavedWindowState {
  try {
    const file = windowStatePath()
    if (!existsSync(file)) return { ...DEFAULT_WINDOW, userResized: false }
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SavedWindowState>
    const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? Math.max(MIN_WINDOW.width, Math.round(raw.width)) : DEFAULT_WINDOW.width
    const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? Math.max(MIN_WINDOW.height, Math.round(raw.height)) : DEFAULT_WINDOW.height
    const maximized = Boolean(raw.maximized)
    const userResized = Boolean(raw.userResized)
    if (typeof raw.x === 'number' && Number.isFinite(raw.x) && typeof raw.y === 'number' && Number.isFinite(raw.y)) {
      const x = Math.round(raw.x)
      const y = Math.round(raw.y)
      const visible = screen.getAllDisplays().some((d) => {
        const wa = d.workArea
        return x + 80 >= wa.x && x < wa.x + wa.width - 80 && y >= wa.y && y < wa.y + wa.height - 80
      })
      if (visible) return { width, height, x, y, maximized, userResized }
    }
    return { width, height, maximized, userResized }
  } catch {
    return { ...DEFAULT_WINDOW, userResized: false }
  }
}

function saveWindowState(win: BrowserWindow, normalBounds?: Electron.Rectangle, userResized = false): void {
  if (win.isDestroyed()) return
  try {
    const maximized = win.isMaximized()
    const bounds = maximized && normalBounds ? normalBounds : win.getBounds()
    const state: SavedWindowState = {
      width: Math.max(MIN_WINDOW.width, bounds.width),
      height: Math.max(MIN_WINDOW.height, bounds.height),
      x: bounds.x,
      y: bounds.y,
      maximized,
      userResized
    }
    writeFileSync(windowStatePath(), JSON.stringify(state), 'utf8')
  } catch {
    /* ignore window state write errors */
  }
}

function createWindow(): void {
  const icon = iconPath()
  const saved = loadWindowState()
  let userResized = Boolean(saved.userResized)
  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}),
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'DocuEdit',
    icon,
    backgroundColor: '#202124',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // pdf.js draws pages in animation frames; a covered or background window would stop opening a PDF.
      backgroundThrottling: false
    }
  })

  if (saved.maximized) win.maximize()

  let normalBounds: Electron.Rectangle = win.getBounds()
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleSave = (): void => {
    if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) {
      normalBounds = win.getBounds()
    }
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      saveWindowState(win, normalBounds, userResized)
    }, 250)
  }
  // Fires ONLY on manual user edge/corner drags — never on maximize/unmaximize or programmatic setBounds.
  win.on('will-resize', () => {
    userResized = true
  })
  win.on('resize', scheduleSave)
  win.on('move', scheduleSave)
  win.on('maximize', () => saveWindowState(win, normalBounds, userResized))
  win.on('unmaximize', () => {
    const metrics = pageMetricsByWin.get(win)
    if (!userResized && metrics && metrics.width > 0 && metrics.height > 0) {
      const fit = computeDocFitBounds(win, metrics)
      win.setBounds(fit)
      normalBounds = fit
    } else {
      normalBounds = win.getBounds()
    }
    saveWindowState(win, normalBounds, userResized)
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigationUrl(url)) event.preventDefault()
  })

  mainWindow = win
  win.on('close', (event) => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    saveWindowState(win, normalBounds, userResized)
    if (closeConfirmed.has(win) || isInstallingUpdate()) return
    const contents = win.webContents
    if (contents.isDestroyed() || contents.isLoading() || contents.isCrashed()) return
    event.preventDefault()
    contents.send('app:close-request')
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  win.webContents.on('did-finish-load', () => {
    markBootComplete()
    if (pendingPaths.length === 0) return
    const paths = pendingPaths
    pendingPaths = []
    win.webContents.send('files:open-paths', paths)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.setAppUserModelId('com.docuedit.app')

// A dev window must not share the single-instance lock (keyed on userData) with an installed DocuEdit.
if (process.env.DOCUEDIT_USER_DATA) app.setPath('userData', process.env.DOCUEDIT_USER_DATA)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  // Secondary instance is forwarding argv and quitting normally — NOT a bundle boot crash.
  clearPendingBoot()
  app.quit()
} else {
  pendingPaths = collectDocPaths(process.argv)

  app.on('second-instance', (_event, argv) => {
    clearPendingBoot()
    const paths = collectDocPaths(argv)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
    sendOpenPaths(paths)
  })

  app.whenReady().then(() => {
    void sweepStalePastedFiles()
    protocol.handle('docuedit', (request) => docueditAssetResponse(request))
    void installedFonts()
    ipcMain.handle('fonts:list', () => installedFonts())
    registerAppInfoIpc()
    registerUpdateIpc()
    registerPrintIpc()
    registerRecoveryIpc((savedPath) => allowSavePath(savedPath))

    ipcMain.on('app:close-confirmed', (event) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return
      void clearRecovery()
      closeConfirmed.add(win)
      win.close()
    })

    ipcMain.on('window:idle', () => {
      // Keep the user's chosen window size intact when opening or closing documents.
    })

    ipcMain.on('window:pageMetrics', (event, raw: unknown) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return
      if (!raw || typeof raw !== 'object') {
        pageMetricsByWin.set(win, null)
        return
      }
      const m = raw as Partial<PageMetrics>
      if (
        typeof m.width === 'number' &&
        Number.isFinite(m.width) &&
        m.width > 0 &&
        typeof m.height === 'number' &&
        Number.isFinite(m.height) &&
        m.height > 0
      ) {
        pageMetricsByWin.set(win, {
          width: m.width,
          height: m.height,
          sidebarWidth: typeof m.sidebarWidth === 'number' && Number.isFinite(m.sidebarWidth) ? Math.max(0, m.sidebarWidth) : 156
        })
      } else {
        pageMetricsByWin.set(win, null)
      }
    })

    ipcMain.on('clipboard:writeText', (event, text) => {
      clipboard.writeText(typeof text === 'string' ? text : String(text ?? ''))
      event.returnValue = true
    })
    ipcMain.on('clipboard:readText', (event) => {
      event.returnValue = clipboard.readText()
    })
    ipcMain.on('clipboard:hasImage', (event) => {
      event.returnValue = clipboardHasImage()
    })
    ipcMain.handle('clipboard:readImage', async () => {
      const image = readClipboardImage()
      if (!image) return null
      const png = image.toPNG()
      if (!png.length) return null
      const dir = join(app.getPath('temp'), 'DocuEdit')
      await mkdir(dir, { recursive: true })
      const filePath = join(dir, `paste-${Date.now()}-${++pastedSeq}.png`)
      await writeFile(filePath, png)
      pastedTempFiles.add(filePath)
      allowReadPath(filePath)
      return filePath
    })
    ipcMain.handle('clipboard:writeImage', (_event, dataUrl: unknown) => {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false
      const image = nativeImage.createFromDataURL(dataUrl)
      if (image.isEmpty() || image.getSize().width < 1 || image.getSize().height < 1) return false
      clipboard.writeImage(image)
      return true
    })
    ipcMain.on('clipboard:writeSignature', (event, payload: unknown) => {
      event.returnValue = writeSignatureClip(payload)
    })
    ipcMain.on('clipboard:readSignature', (event) => {
      event.returnValue = readSignatureClip()
    })
    ipcMain.on('clipboard:imageFingerprint', (event) => {
      event.returnValue = imageFingerprint()
    })

    ipcMain.handle('ocr:windows', async (_event, data: unknown) => {
      try {
        return await recognizeWithWindows(pngBytes(data))
      } catch {
        return null
      }
    })

    ipcMain.handle('word:toPdf', async (_event, data: unknown, fileName?: unknown) => {
      const bytes = toUint8Array(data, 'Word 데이터를 읽지 못했습니다.')
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_WORD_INPUT_BYTES) {
        throw new Error('Word 파일은 최대 50MB까지 열 수 있습니다.')
      }
      const safeName = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'document.docx'
      const pdfBuffer = await convertWordToPdf(bytes, safeName)
      return new Uint8Array(pdfBuffer)
    })

    ipcMain.handle('office:toPdf', async (_event, data: unknown, fileName?: unknown) => {
      const bytes = toUint8Array(data, '문서 데이터를 읽지 못했습니다.')
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_OFFICE_INPUT_BYTES) {
        throw new Error('문서 파일은 최대 50MB까지 열 수 있습니다.')
      }
      const safeName = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : ''
      if (!safeName) {
        throw new Error('문서 파일 이름이 올바르지 않습니다.')
      }
      const pdfBuffer = await convertOfficeToPdf(bytes, safeName)
      return new Uint8Array(pdfBuffer)
    })

    ipcMain.handle('pdf:encrypt', async (_event, data: unknown, userPassword?: unknown) => {
      const bytes = toUint8Array(data, 'PDF 데이터를 읽지 못했습니다.')
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ENCRYPT_PDF_BYTES) {
        throw new Error('PDF 파일은 최대 100MB까지 암호화할 수 있습니다.')
      }
      if (
        typeof userPassword !== 'string' ||
        userPassword.length === 0 ||
        userPassword.length > MAX_PASSWORD_LENGTH
      ) {
        throw new Error('PDF 비밀번호는 1~128자로 입력해 주세요.')
      }
      return encryptPdfBuffer(bytes, userPassword)
    })

    ipcMain.handle('dialog:openFiles', async () => {
      const result = await dialog.showOpenDialog({
        title: '서류 열기',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '서류',
            extensions: ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'hwpx', 'hwp', 'jpg', 'jpeg', 'png']
          },
          { name: 'PDF', extensions: ['pdf'] },
          { name: 'Word 문서', extensions: ['docx', 'doc'] },
          { name: 'Excel 문서', extensions: ['xlsx', 'xls'] },
          { name: 'PowerPoint 문서', extensions: ['pptx', 'ppt'] },
          { name: '한글 문서', extensions: ['hwpx', 'hwp'] },
          { name: '이미지', extensions: ['jpg', 'jpeg', 'png'] }
        ]
      })
      if (result.canceled) return []
      for (const filePath of result.filePaths) {
        allowReadPath(filePath)
        allowSavePath(filePath)
      }
      return result.filePaths
    })

    ipcMain.handle('dialog:openImages', async () => {
      const result = await dialog.showOpenDialog({
        title: '이미지 삽입',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png'] }]
      })
      if (result.canceled) return []
      for (const filePath of result.filePaths) allowReadPath(filePath)
      return result.filePaths
    })

    ipcMain.on('fs:allowDroppedPdf', (_event, filePath: unknown) => {
      if (typeof filePath === 'string' && filePath.toLowerCase().endsWith('.pdf') && existsSync(filePath)) {
        allowSavePath(filePath)
      }
    })

    ipcMain.handle('fs:readFile', async (_event, filePath: unknown) => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new Error('허용되지 않은 파일 경로입니다.')
      }
      const resolved = resolvePath(filePath)
      if (!allowedReadPaths.has(resolved.toLowerCase())) {
        throw new Error('허용되지 않은 파일 경로입니다.')
      }
      const buf = await readFile(resolved)
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      return {
        name: basename(resolved),
        mime: MIME[extname(resolved).toLowerCase()] ?? 'application/octet-stream',
        path: resolved,
        data
      }
    })

    ipcMain.handle('fs:openRecentFile', async (_event, filePath: unknown) => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return { ok: false }
      }
      const resolved = resolvePath(filePath.trim())
      const ext = extname(resolved).toLowerCase()
      const mime = MIME[ext]
      if (!mime) {
        return { ok: false }
      }
      if (!existsSync(resolved)) {
        return { ok: false, missing: true }
      }
      try {
        const info = await stat(resolved)
        if (!info.isFile()) {
          return { ok: false, missing: true }
        }
        const buf = await readFile(resolved)
        allowReadPath(resolved)
        if (ext === '.pdf') allowSavePath(resolved)
        const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        return {
          ok: true,
          file: {
            name: basename(resolved),
            mime,
            path: resolved,
            data
          }
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | null)?.code
        if (code === 'ENOENT') return { ok: false, missing: true }
        return { ok: false }
      }
    })

    ipcMain.handle(
      'dialog:savePdf',
      async (_event, bytes: unknown, defaultName?: string, overwritePath?: string, title?: string) => {
        if ((!Array.isArray(bytes) && !(bytes instanceof Uint8Array)) || bytes.length > MAX_SAVE_PDF_BYTES) {
          throw new Error('유효하지 않은 PDF 데이터입니다.')
        }
        let filePath = ''
        if (typeof overwritePath === 'string' && overwritePath.trim()) {
          const candidate = resolvePath(overwritePath.trim())
          if (candidate.toLowerCase().endsWith('.pdf') && allowedSavePaths.has(candidate.toLowerCase())) {
            filePath = candidate
          }
        }
        if (!filePath) {
          const result = await dialog.showSaveDialog({
            title: typeof title === 'string' && title.trim() ? title.trim() : 'PDF 저장',
            defaultPath: defaultName || '합친서류.pdf',
            filters: [{ name: 'PDF', extensions: ['pdf'] }]
          })
          if (result.canceled || !result.filePath) return { saved: false }
          filePath = result.filePath
        }
        if (!filePath.toLowerCase().endsWith('.pdf')) filePath += '.pdf'
        const buf =
          bytes instanceof Uint8Array
            ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
            : Buffer.from(bytes)
        await writeFile(filePath, buf)
        allowSavePath(filePath)
        return { saved: true, path: filePath }
      }
    )

    ipcMain.handle(
      'dialog:savePdfFiles',
      async (_event, files: unknown, _defaultDirName?: unknown) => {
        if (!Array.isArray(files) || files.length === 0 || files.length > MAX_SAVE_PDF_FILES_COUNT) {
          throw new Error('저장할 PDF 목록이 올바르지 않습니다.')
        }

        let totalBytes = 0
        const prepared: Array<{ rawName: unknown; bytes: Uint8Array }> = []
        for (const item of files) {
          if (!item || typeof item !== 'object') {
            throw new Error('유효하지 않은 PDF 항목입니다.')
          }
          const raw = item as { name?: unknown; data?: unknown }
          const bytes = toUint8Array(raw.data, '유효하지 않은 PDF 데이터입니다.')
          if (bytes.byteLength === 0) {
            throw new Error('비어 있는 PDF 파일은 저장할 수 없습니다.')
          }
          totalBytes += bytes.byteLength
          if (totalBytes > MAX_SAVE_PDF_FILES_BYTES) {
            throw new Error('분할 PDF 전체 크기는 최대 200MB까지 저장할 수 있습니다.')
          }
          prepared.push({ rawName: raw.name, bytes })
        }

        const result = await dialog.showOpenDialog({
          title: '분할 PDF 저장 폴더 선택',
          properties: ['openDirectory', 'createDirectory']
        })
        if (result.canceled || result.filePaths.length === 0) {
          return { saved: false }
        }

        const chosenDir = resolvePath(result.filePaths[0])
        const dirKey = process.platform === 'win32' ? chosenDir.toLowerCase() : chosenDir
        const dirPrefix = dirKey.endsWith(sep) ? dirKey : `${dirKey}${sep}`
        const usedLower = new Set<string>()

        for (let i = 0; i < prepared.length; i += 1) {
          const safeName = sanitizePdfFileName(prepared[i].rawName, i, usedLower)
          const destPath = resolvePath(chosenDir, safeName)
          const destKey = process.platform === 'win32' ? destPath.toLowerCase() : destPath
          if (!destKey.startsWith(dirPrefix)) {
            throw new Error('허용되지 않은 저장 경로입니다.')
          }
          const { bytes } = prepared[i]
          await writeFile(destPath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
          allowSavePath(destPath)
        }

        return { saved: true, path: chosenDir, count: prepared.length }
      }
    )

    ipcMain.handle('dialog:saveDocx', async (_event, bytes: unknown, defaultName?: string) => {
      if (
        (!Array.isArray(bytes) && !(bytes instanceof Uint8Array)) ||
        bytes.length === 0 ||
        bytes.length > MAX_SAVE_PDF_BYTES
      ) {
        throw new Error('유효하지 않은 Word 데이터입니다.')
      }
      const result = await dialog.showSaveDialog({
        title: 'Word 문서 저장',
        defaultPath: typeof defaultName === 'string' && defaultName.trim() ? defaultName.trim() : '문서.docx',
        filters: [{ name: 'Word 문서', extensions: ['docx'] }]
      })
      if (result.canceled || !result.filePath) return { saved: false }
      let filePath = result.filePath
      if (!filePath.toLowerCase().endsWith('.docx')) filePath += '.docx'
      const buf =
        bytes instanceof Uint8Array
          ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : Buffer.from(bytes)
      await writeFile(filePath, buf)
      return { saved: true, path: filePath }
    })

    ipcMain.handle(
      'dialog:saveImages',
      async (_event, files: { name: string; data: number[] }[], defaultName?: string) => {
        if (files.length === 0) return { saved: false }
        const fallbackName = defaultName || files[0].name || '페이지.jpg'
        const png = fallbackName.toLowerCase().endsWith('.png')
        const result = await dialog.showSaveDialog({
          title: png ? 'PNG 저장' : 'JPG 저장',
          defaultPath: fallbackName,
          filters: png
            ? [{ name: 'PNG', extensions: ['png'] }]
            : [{ name: 'JPEG', extensions: ['jpg', 'jpeg'] }]
        })
        if (result.canceled || !result.filePath) return { saved: false }

        const chosen = result.filePath
        const chosenExt = extname(chosen).toLowerCase()
        let ext = png ? '.png' : '.jpg'
        if (!png && (chosenExt === '.jpg' || chosenExt === '.jpeg')) ext = chosenExt

        if (files.length === 1) {
          const filePath = chosenExt ? chosen : `${chosen}${ext}`
          await writeFile(filePath, Buffer.from(files[0].data))
          return { saved: true, path: filePath }
        }

        const dir = dirname(chosen)
        const base = basename(chosen, extname(chosen)) || '페이지'
        for (let i = 0; i < files.length; i += 1) {
          await writeFile(join(dir, `${base}-${i + 1}${ext}`), Buffer.from(files[i].data))
        }
        return { saved: true, path: dir }
      }
    )

    createWindow()
    // Pre-start the PowerShell/WinRT OCR worker after the window is up so the first opened file does not wait 2-4s.
    setTimeout(() => warmupWindowsOcr(), 400)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('before-quit', cleanupSessionPastedFiles)
app.on('will-quit', cleanupSessionPastedFiles)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
