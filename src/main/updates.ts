import { spawn } from 'child_process'
import { createWriteStream } from 'fs'
import { open, mkdir, rm, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { app, ipcMain, net, type IpcMainInvokeEvent } from 'electron'
import { installerLaunch } from './installerLaunch'
import { isNewerVersion } from './semver'
import { parseUpdateManifest, type UpdateHistoryEntry, type UpdateOffer } from './updateManifest'

/**
 * Public updates manifest. Other DocuEdit installs GET this once per launch, with no login.
 * Release assets on the public GitHub repo are readable without authentication.
 * The installer URL inside the manifest is the NSIS Setup exe.
 */
export const UPDATES_MANIFEST_URL =
  'https://github.com/ahnsangwon13-crypto/docuedit/releases/latest/download/updates.json'

export interface UpdateNotice {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
}

let checkPromise: Promise<UpdateNotice | null> | null = null
let pending: UpdateOffer | null = null
let installing = false

/** While the installer is being launched the app must quit without the unsaved-changes prompt. */
export function isInstallingUpdate(): boolean {
  return installing
}

async function fetchPublic(url: string, timeoutMs: number): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: 'application/json, application/octet-stream, */*',
    'User-Agent': 'DocuEdit'
  }
  return net.fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers })
}

async function fetchOffer(): Promise<UpdateOffer | null> {
  const response = await fetchPublic(UPDATES_MANIFEST_URL, 15000)
  if (!response.ok) return null
  const type = response.headers.get('content-type') || ''
  if (type.includes('text/html')) return null
  return parseUpdateManifest(await response.json())
}

function sendProgress(event: IpcMainInvokeEvent, received: number, total: number): void {
  if (event.sender.isDestroyed()) return
  event.sender.send('updates:progress', { received, total })
}

async function downloadSetup(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void
): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const response = await fetchPublic(url, 15 * 60 * 1000)
  if (!response.ok || !response.body) throw new Error('download')
  const total = Number(response.headers.get('content-length') || 0)
  const file = createWriteStream(dest)
  const reader = response.body.getReader()
  let received = 0
  let lastSent = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (!file.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => file.once('drain', () => resolve()))
      }
      const now = Date.now()
      if (now - lastSent > 200) {
        lastSent = now
        onProgress(received, total)
      }
    }
    onProgress(received, total || received)
    await new Promise<void>((resolve, reject) => {
      file.once('error', reject)
      file.end(() => resolve())
    })
  } catch (error) {
    file.destroy()
    throw error
  }
}

async function assertPeSetup(filePath: string): Promise<void> {
  const info = await stat(filePath)
  if (info.size < 5_000_000) throw new Error('installer too small')
  const handle = await open(filePath, 'r')
  try {
    const header = Buffer.alloc(2)
    await handle.read(header, 0, 2, 0)
    if (header[0] !== 0x4d || header[1] !== 0x5a) throw new Error('not an exe')
  } finally {
    await handle.close()
  }
}

export function registerUpdateIpc(): void {
  ipcMain.handle('updates:check', (): Promise<UpdateNotice | null> => {
    if (!checkPromise) {
      checkPromise = (async () => {
        try {
          const offer = await fetchOffer()
          if (!offer || !isNewerVersion(offer.version, app.getVersion())) return null
          pending = offer
          return { version: offer.version, notes: offer.notes, history: offer.history }
        } catch {
          return null
        }
      })()
    }
    return checkPromise
  })

  ipcMain.handle('updates:install', async (event): Promise<{ ok: boolean }> => {
    if (installing || !pending) return { ok: false }
    installing = true
    const offer = pending
    const dest = join(app.getPath('temp'), 'DocuEdit', `DocuEdit Setup ${offer.version}.exe`)
    try {
      await downloadSetup(offer.url, dest, (received, total) => sendProgress(event, received, total))
      await assertPeSetup(dest)
      const launch = installerLaunch(dest)
      const child = spawn(launch.command, launch.args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      child.unref()
      setTimeout(() => {
        app.quit()
      }, 400)
      return { ok: true }
    } catch {
      installing = false
      await rm(dest, { force: true }).catch(() => undefined)
      return { ok: false }
    }
  })
}
