import { createHash } from 'crypto'
import { createReadStream, createWriteStream } from 'fs'
import { open, mkdir, rm, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { app, ipcMain, net, shell, type IpcMainInvokeEvent } from 'electron'
import {
  clearPendingBoot,
  currentAppVersion,
  electronMajor,
  installBundleArchive,
  isStagedBundleReady
} from './bundle'
import { isNewerVersion } from './semver'
import { parseUpdateManifest, type UpdateHistoryEntry, type UpdateOffer } from './updateManifest'

/**
 * Public updates manifest. Other DocuEdit installs GET this once per launch, with no login.
 * Release assets on the public GitHub repo are readable without authentication.
 * When a compatible lightweight bundle is offered, DocuEdit downloads it in the background,
 * verifies its SHA-256, and applies it on restart (or next launch) without an installer wizard.
 */
export const UPDATES_MANIFEST_URL =
  'https://github.com/ahnsangwon13-crypto/docuedit/releases/latest/download/updates.json'

export interface UpdateNotice {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
  /** True when the update can be applied in-place via lightweight bundle + restart (no installer wizard). */
  fast?: boolean
}

type ProgressFn = (received: number, total: number) => void

let checkPromise: Promise<UpdateNotice | null> | null = null
let pending: UpdateOffer | null = null
let installing = false
let bundleJob: Promise<void> | null = null
let bundleJobVersion = ''
let bundleLastProgress: { received: number; total: number } | null = null
const bundleListeners = new Set<ProgressFn>()

/** While applying an update the app must restart/quit without the unsaved-changes prompt. */
export function isInstallingUpdate(): boolean {
  return installing
}

function manifestUrl(): string {
  return process.env.DOCUEDIT_UPDATES_URL || UPDATES_MANIFEST_URL
}

function canUseBundle(offer: UpdateOffer): boolean {
  if (!app.isPackaged && process.env.DOCUEDIT_TEST_BUNDLES !== '1') return false
  return Boolean(offer.bundle && offer.bundle.electronMajor === electronMajor())
}

async function fetchPublic(url: string, timeoutMs: number): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: 'application/json, application/octet-stream, */*',
    'Cache-Control': 'no-cache',
    'User-Agent': 'DocuEdit'
  }
  return net.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), headers })
}

async function fetchOffer(): Promise<UpdateOffer | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchPublic(manifestUrl(), 15000)
      if (!response.ok) return null
      const type = response.headers.get('content-type') || ''
      if (type.includes('text/html')) return null
      return parseUpdateManifest(await response.json())
    } catch {
      if (attempt === 1) return null
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  }
  return null
}

function sendProgress(event: IpcMainInvokeEvent, received: number, total: number): void {
  if (event.sender.isDestroyed()) return
  event.sender.send('updates:progress', { received, total })
}

async function downloadBuffer(url: string, onProgress: ProgressFn): Promise<Buffer> {
  const response = await fetchPublic(url, 3 * 60 * 1000)
  if (!response.ok || !response.body) throw new Error('download')
  const total = Number(response.headers.get('content-length') || 0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let received = 0
  let lastSent = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const buf = Buffer.from(value)
    chunks.push(buf)
    received += buf.byteLength
    const now = Date.now()
    if (now - lastSent > 120) {
      lastSent = now
      onProgress(received, total)
    }
  }
  onProgress(received, total || received)
  return Buffer.concat(chunks, received)
}

function stageBundle(offer: UpdateOffer, onProgress?: ProgressFn): Promise<void> {
  if (!offer.bundle) return Promise.reject(new Error('no bundle'))
  if (isStagedBundleReady(offer.version)) {
    clearPendingBoot()
    onProgress?.(1, 1)
    return Promise.resolve()
  }
  if (onProgress) {
    bundleListeners.add(onProgress)
    if (bundleLastProgress) onProgress(bundleLastProgress.received, bundleLastProgress.total)
  }
  if (!bundleJob || bundleJobVersion !== offer.version) {
    bundleJobVersion = offer.version
    bundleLastProgress = null
    const bundle = offer.bundle
    bundleJob = (async () => {
      const gz = await downloadBuffer(bundle.url, (received, total) => {
        bundleLastProgress = { received, total }
        bundleListeners.forEach((fn) => fn(received, total))
      })
      await installBundleArchive(gz, offer.version, bundle.sha256)
    })()
      .catch((error) => {
        bundleJob = null
        bundleJobVersion = ''
        bundleLastProgress = null
        throw error
      })
      .finally(() => {
        if (onProgress) bundleListeners.delete(onProgress)
      })
    return bundleJob
  }
  return bundleJob.finally(() => {
    if (onProgress) bundleListeners.delete(onProgress)
  })
}

async function downloadSetup(url: string, dest: string, onProgress: ProgressFn): Promise<void> {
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
    // Wait for 'close', not just 'finish': on Windows the write handle stays open until 'close',
    // and launching the exe before then fails with ERROR_SHARING_VIOLATION.
    await new Promise<void>((resolve, reject) => {
      file.once('error', reject)
      file.once('close', () => resolve())
      file.end()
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

async function assertFileSha256(filePath: string, expectedSha256: string): Promise<void> {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.once('error', reject)
    stream.once('end', () => resolve())
  })
  if (hash.digest('hex').toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error('installer sha256 mismatch')
  }
}

async function launchSetup(filePath: string): Promise<void> {
  // Windows Defender can briefly lock a freshly written large exe right after close.
  let lastError = ''
  for (let attempt = 0; attempt < 4; attempt += 1) {
    lastError = await shell.openPath(filePath)
    if (!lastError) return
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  throw new Error(lastError || 'failed to launch installer')
}

export function registerUpdateIpc(): void {
  ipcMain.handle('updates:check', (): Promise<UpdateNotice | null> => {
    if (Boolean(process.windowsStore)) return Promise.resolve(null)
    if (!checkPromise) {
      checkPromise = (async () => {
        try {
          const offer = await fetchOffer()
          if (!offer || !isNewerVersion(offer.version, currentAppVersion())) return null
          pending = offer
          const fast = canUseBundle(offer)
          if (fast) {
            // Silently stage the ~1MB bundle right away so it applies immediately on click or next launch.
            void stageBundle(offer).catch(() => undefined)
          }
          return { version: offer.version, notes: offer.notes, history: offer.history, fast }
        } catch {
          return null
        }
      })()
    }
    return checkPromise
  })

  ipcMain.handle('updates:install', async (event): Promise<{ ok: boolean }> => {
    if (Boolean(process.windowsStore)) return { ok: false }
    if (installing || !pending) return { ok: false }
    installing = true
    const offer = pending
    if (canUseBundle(offer)) {
      try {
        await stageBundle(offer, (received, total) => sendProgress(event, received, total))
        setTimeout(() => {
          delete process.env.DOCUEDIT_BUNDLE_VERSION
          delete process.env.DOCUEDIT_BUNDLE_ROOT
          app.releaseSingleInstanceLock()
          app.relaunch()
          app.exit(0)
        }, 250)
        return { ok: true }
      } catch {
        installing = false
        return { ok: false }
      }
    }

    const dest = join(app.getPath('temp'), 'DocuEdit', `DocuEdit Setup ${offer.version}.exe`)
    try {
      await downloadSetup(offer.url, dest, (received, total) => sendProgress(event, received, total))
      await assertPeSetup(dest)
      if (offer.sha256) await assertFileSha256(dest, offer.sha256)
      await launchSetup(dest)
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
