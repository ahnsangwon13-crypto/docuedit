import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, protocol, type NativeImage } from 'electron'
import { basename, dirname, extname, join, resolve as resolvePath, sep } from 'path'
import { existsSync } from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { pathToFileURL } from 'url'
import { registerAppInfoIpc } from './appInfo'
import { installedFonts } from './fonts'
import { isInstallingUpdate, registerUpdateIpc } from './updates'
import { recognizeWithWindows } from './winOcr'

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

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png'
}

let mainWindow: BrowserWindow | null = null
let pendingPaths: string[] = []
const closeConfirmed = new WeakSet<BrowserWindow>()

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

// Idle/start MUST be 1:1 square (width === height). Never 4:3 / 1180x885 / 1080x810 / hug-to-content.
const IDLE_WINDOW = { width: 1000, height: 1000, minWidth: 860, minHeight: 860 }
const WORK_WINDOW = { width: 1320, height: 860, minWidth: 980, minHeight: 660 }

function applyWindowLayout(win: BrowserWindow, idle: boolean): void {
  if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return
  const next = idle ? IDLE_WINDOW : WORK_WINDOW
  win.setMinimumSize(next.minWidth, next.minHeight)
  win.setSize(next.width, next.height)
}

function createWindow(): void {
  const icon = iconPath()
  const idle = pendingPaths.length === 0
  const size = idle ? IDLE_WINDOW : WORK_WINDOW
  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    minWidth: size.minWidth,
    minHeight: size.minHeight,
    title: 'DocuEdit',
    icon,
    backgroundColor: '#202124',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow = win
  win.on('close', (event) => {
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
  app.quit()
} else {
  pendingPaths = collectDocPaths(process.argv)

  app.on('second-instance', (_event, argv) => {
    const paths = collectDocPaths(argv)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
    sendOpenPaths(paths)
  })

  app.whenReady().then(() => {
    protocol.handle('docuedit', (request) => docueditAssetResponse(request))
    void installedFonts()
    ipcMain.handle('fonts:list', () => installedFonts())
    registerAppInfoIpc()
    registerUpdateIpc()

    ipcMain.on('app:close-confirmed', (event) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return
      closeConfirmed.add(win)
      win.close()
    })

    ipcMain.on('window:idle', (event, idle: boolean) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      applyWindowLayout(win, idle)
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
      const filePath = join(dir, `paste-${Date.now()}.png`)
      await writeFile(filePath, png)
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

    ipcMain.handle('dialog:openFiles', async () => {
      const result = await dialog.showOpenDialog({
        title: '서류 열기',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '서류', extensions: ['pdf', 'jpg', 'jpeg', 'png'] },
          { name: 'PDF', extensions: ['pdf'] },
          { name: '이미지', extensions: ['jpg', 'jpeg', 'png'] }
        ]
      })
      if (result.canceled) return []
      return result.filePaths
    })

    ipcMain.handle('dialog:openImages', async () => {
      const result = await dialog.showOpenDialog({
        title: '이미지 삽입',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png'] }]
      })
      if (result.canceled) return []
      return result.filePaths
    })

    ipcMain.handle('fs:readFile', async (_event, filePath: string) => {
      const buf = await readFile(filePath)
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      return {
        name: basename(filePath),
        mime: MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        path: filePath,
        data
      }
    })

    ipcMain.handle(
      'dialog:savePdf',
      async (_event, bytes: number[], defaultName?: string, overwritePath?: string, title?: string) => {
      let filePath = typeof overwritePath === 'string' ? overwritePath.trim() : ''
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
      await writeFile(filePath, Buffer.from(bytes))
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

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
