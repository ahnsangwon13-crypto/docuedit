import { BrowserWindow, ipcMain } from 'electron'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

export interface PrintPagePayload {
  data: Uint8Array | ArrayBuffer | number[]
  landscape: boolean
}

export interface PrinterEntry {
  name: string
  displayName: string
  isDefault: boolean
}

export interface PrintOptions {
  deviceName?: string
  copies?: number
  color?: boolean
  marginMm?: number
  duplexMode?: 'simplex' | 'longEdge' | 'shortEdge'
  useSystemDialog?: boolean
}

export interface PrintResult {
  printed: boolean
  cancelled?: boolean
  error?: string
}

function toBuffer(data: unknown): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return Buffer.from(data as number[])
  throw new Error('인쇄할 페이지 데이터를 읽지 못했습니다.')
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function buildPrintHtml(
  title: string,
  sheets: Array<{ file: string; landscape: boolean }>,
  marginMm = 0,
  grayscale = false
): string {
  const margin = Number.isFinite(marginMm) ? Math.max(0, Math.min(25, marginMm)) : 0
  const body = sheets
    .map(
      (sheet) =>
        `<div class="sheet ${sheet.landscape ? 'landscape' : 'portrait'}"><img src="./${sheet.file}" alt="" /></div>`
    )
    .join('\n')
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title || 'DocuEdit')}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  @page portrait { size: A4 portrait; margin: 0; }
  @page landscape { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
  }
  .sheet {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${margin}mm;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    break-inside: avoid;
  }
  .sheet.portrait {
    page: portrait;
    width: 210mm;
    height: 296.5mm;
  }
  .sheet.landscape {
    page: landscape;
    width: 297mm;
    height: 209.5mm;
  }
  .sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .sheet img {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
    display: block;${grayscale ? '\n    filter: grayscale(100%);' : ''}
  }
</style>
</head>
<body>
${body}
</body>
</html>`
}

let printing = false

export async function printDocumentPages(
  parent: BrowserWindow | null,
  pages: PrintPagePayload[],
  title: string,
  options?: PrintOptions
): Promise<PrintResult> {
  if (printing) return { printed: false, cancelled: true }
  if (!Array.isArray(pages) || pages.length === 0) {
    return { printed: false, error: '인쇄할 페이지가 없습니다.' }
  }
  printing = true
  const dir = await mkdtemp(join(tmpdir(), 'docuedit-print-'))
  let printWin: BrowserWindow | null = null
  try {
    const sheets: Array<{ file: string; landscape: boolean }> = []
    for (let i = 0; i < pages.length; i += 1) {
      const file = `page-${i + 1}.jpg`
      await writeFile(join(dir, file), toBuffer(pages[i].data))
      sheets.push({ file, landscape: Boolean(pages[i].landscape) })
    }
    const marginMm = typeof options?.marginMm === 'number' ? options.marginMm : 0
    const grayscale = options?.color === false
    const htmlPath = join(dir, 'print.html')
    await writeFile(htmlPath, buildPrintHtml(title, sheets, marginMm, grayscale), 'utf8')

    printWin = new BrowserWindow({
      show: false,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      title: title || 'DocuEdit',
      backgroundColor: '#ffffff',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    await printWin.loadFile(htmlPath)
    await printWin.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => undefined)))'
    )

    const result = await new Promise<PrintResult>((resolve) => {
      if (!printWin || printWin.isDestroyed()) {
        resolve({ printed: false, cancelled: true })
        return
      }
      const callback = (success: boolean, failureReason: string): void => {
        if (success) {
          resolve({ printed: true })
        } else if (failureReason === 'cancelled' || !failureReason) {
          resolve({ printed: false, cancelled: true })
        } else {
          resolve({ printed: false, error: failureReason })
        }
      }
      if (options?.useSystemDialog) {
        printWin.webContents.print(
          {
            silent: false,
            printBackground: true,
            color: options.color ?? true
          },
          callback
        )
      } else {
        const copies = Math.max(1, Math.min(99, Math.round(options?.copies ?? 1)))
        printWin.webContents.print(
          {
            silent: true,
            printBackground: true,
            deviceName: options?.deviceName || undefined,
            copies,
            color: options?.color ?? true,
            ...(options?.duplexMode ? { duplexMode: options.duplexMode } : {})
          },
          callback
        )
      }
    })
    return result
  } catch (error) {
    return { printed: false, error: error instanceof Error ? error.message : '인쇄하지 못했습니다.' }
  } finally {
    if (printWin && !printWin.isDestroyed()) printWin.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    printing = false
  }
}

export function registerPrintIpc(): void {
  ipcMain.handle('doc:printers', async (event): Promise<PrinterEntry[]> => {
    try {
      const list = await event.sender.getPrintersAsync()
      return list.map((printer) => ({
        name: printer.name,
        displayName: printer.displayName || printer.name,
        isDefault: Boolean((printer as { isDefault?: boolean }).isDefault)
      }))
    } catch {
      return []
    }
  })

  ipcMain.handle(
    'doc:print',
    async (
      event,
      pages: PrintPagePayload[],
      title?: string,
      options?: PrintOptions
    ): Promise<PrintResult> => {
      const parent = BrowserWindow.fromWebContents(event.sender)
      return printDocumentPages(
        parent,
        pages,
        typeof title === 'string' ? title : 'DocuEdit',
        options && typeof options === 'object' ? options : undefined
      )
    }
  )
}
