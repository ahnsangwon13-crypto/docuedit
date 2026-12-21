import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { mkdir, rename, rm, writeFile } from 'fs/promises'
import { dirname, join, normalize, resolve as resolvePath, sep } from 'path'
import { gunzipSync } from 'zlib'
import { app } from 'electron'
import { isNewerVersion } from './semver'

export interface ActiveBundle {
  version: string
  dir: string
  electronMajor: string
}

interface PendingBoot {
  version: string
  attempts: number
}

interface BundleHeader {
  version: string
  electronMajor: string
  files: Array<{ path: string; size: number }>
}

const MAX_EXTRACTED_BYTES = 50 * 1024 * 1024
const REQUIRED_FILES = ['main/app.js', 'preload/index.js', 'renderer/index.html']

export function electronMajor(): string {
  return (process.versions.electron || '').split('.')[0] || ''
}

export function currentAppVersion(): string {
  return process.env.DOCUEDIT_BUNDLE_VERSION || app.getVersion()
}

export function bundlesRoot(): string {
  return join(app.getPath('userData'), 'bundles')
}

function activeFile(): string {
  return join(bundlesRoot(), 'active.json')
}

function bootFile(): string {
  return join(bundlesRoot(), 'pending-boot.json')
}

function readJsonSync<T>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

export function readActiveBundle(): ActiveBundle | null {
  const raw = readJsonSync<Partial<ActiveBundle>>(activeFile())
  if (!raw || typeof raw.version !== 'string' || typeof raw.dir !== 'string' || typeof raw.electronMajor !== 'string') {
    return null
  }
  if (!raw.version || !raw.dir || raw.dir.includes('..') || /[\\/]/.test(raw.dir)) return null
  return { version: raw.version, dir: raw.dir, electronMajor: raw.electronMajor }
}

/** True when `version` is already staged in active.json with matching Electron major and all required files present. */
export function isStagedBundleReady(version: string): boolean {
  const active = readActiveBundle()
  if (!active || active.version !== version) return false
  if (active.electronMajor !== electronMajor()) return false
  const bundleDir = join(bundlesRoot(), active.dir)
  return REQUIRED_FILES.every((rel) => existsSync(join(bundleDir, rel)))
}

/** Clears the boot crash-guard counter without disabling or pruning bundles (e.g. secondary-instance exit). */
export function clearPendingBoot(): void {
  try {
    rmSync(bootFile(), { force: true })
  } catch {
    /* ignore */
  }
}

/**
 * Picks a staged bundle for this launch, or returns null to run the built-in app.
 * Automatically disables a bundle that failed to finish loading on 2 consecutive starts.
 */
export function resolveActiveBundle(): { version: string; dir: string; mainEntry: string } | null {
  const active = readActiveBundle()
  if (!active) return null
  if (active.electronMajor !== electronMajor()) return null
  if (!isNewerVersion(active.version, app.getVersion())) {
    disableActiveBundle()
    pruneOldBundles()
    return null
  }

  const bundleDir = join(bundlesRoot(), active.dir)
  for (const rel of REQUIRED_FILES) {
    if (!existsSync(join(bundleDir, rel))) {
      disableActiveBundle()
      return null
    }
  }

  const prev = readJsonSync<PendingBoot>(bootFile())
  const attempts = prev && prev.version === active.version ? prev.attempts : 0
  if (attempts >= 2) {
    disableActiveBundle()
    return null
  }

  try {
    mkdirSync(bundlesRoot(), { recursive: true })
    writeFileSync(bootFile(), JSON.stringify({ version: active.version, attempts: attempts + 1 }), 'utf8')
  } catch {
    return null
  }

  return {
    version: active.version,
    dir: bundleDir,
    mainEntry: join(bundleDir, 'main', 'app.js')
  }
}

export function disableActiveBundle(): void {
  try {
    rmSync(activeFile(), { force: true })
  } catch {
    /* ignore */
  }
  try {
    rmSync(bootFile(), { force: true })
  } catch {
    /* ignore */
  }
}

/** Called once the main window finishes loading, clearing the crash-guard counter. */
export function markBootComplete(): void {
  try {
    rmSync(bootFile(), { force: true })
  } catch {
    /* ignore */
  }
  pruneOldBundles()
}

function pruneOldBundles(extraKeepDir?: string): void {
  const root = bundlesRoot()
  if (!existsSync(root)) return
  const keep = new Set<string>(['active.json', 'pending-boot.json'])
  const active = readActiveBundle()
  if (active) keep.add(active.dir)
  if (extraKeepDir) keep.add(extraKeepDir)
  const runningRoot = process.env.DOCUEDIT_BUNDLE_ROOT
  try {
    for (const name of readdirSync(root)) {
      if (keep.has(name)) continue
      const full = join(root, name)
      if (runningRoot && resolvePath(full) === resolvePath(runningRoot)) continue
      rmSync(full, { recursive: true, force: true })
    }
  } catch {
    /* ignore */
  }
}

function safeBundleRelativePath(rel: string): string | null {
  if (!rel || rel.includes('\0') || rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) {
    return null
  }
  const clean = normalize(rel).replace(/\\/g, '/')
  if (!clean || clean === '.' || clean.startsWith('../') || clean.includes('/../')) return null
  return clean
}

export async function installBundleArchive(
  gzBytes: Buffer,
  expectedVersion: string,
  expectedSha256: string
): Promise<ActiveBundle> {
  const actualSha = createHash('sha256').update(gzBytes).digest('hex').toLowerCase()
  if (actualSha !== expectedSha256.toLowerCase()) {
    throw new Error('bundle sha256 mismatch')
  }

  const raw = gunzipSync(gzBytes, { maxOutputLength: MAX_EXTRACTED_BYTES })
  if (raw.length < 8) throw new Error('bundle too small')
  const headerLen = raw.readUInt32BE(0)
  if (headerLen < 2 || headerLen > 1024 * 1024 || 4 + headerLen > raw.length) {
    throw new Error('invalid bundle header')
  }

  const header = JSON.parse(raw.subarray(4, 4 + headerLen).toString('utf8')) as Partial<BundleHeader>
  if (header.version !== expectedVersion) throw new Error('bundle version mismatch')
  if (header.electronMajor !== electronMajor()) throw new Error('bundle electron mismatch')
  if (!Array.isArray(header.files) || header.files.length === 0) throw new Error('bundle empty')

  let offset = 4 + headerLen
  const entries: Array<{ rel: string; data: Buffer }> = []
  const seen = new Set<string>()
  for (const item of header.files) {
    if (!item || typeof item.path !== 'string' || typeof item.size !== 'number' || item.size < 0 || !Number.isInteger(item.size)) {
      throw new Error('invalid bundle entry')
    }
    const rel = safeBundleRelativePath(item.path)
    if (!rel || seen.has(rel)) throw new Error('unsafe bundle path')
    if (offset + item.size > raw.length) throw new Error('truncated bundle')
    seen.add(rel)
    entries.push({ rel, data: raw.subarray(offset, offset + item.size) })
    offset += item.size
  }
  if (offset !== raw.length) throw new Error('trailing bundle data')
  for (const req of REQUIRED_FILES) {
    if (!seen.has(req)) throw new Error(`missing ${req}`)
  }

  const root = bundlesRoot()
  await mkdir(root, { recursive: true })
  const dirName = `${expectedVersion}-${Date.now().toString(36)}`
  const staging = join(root, `.staging-${dirName}`)
  const target = join(root, dirName)
  const resolvedStaging = resolvePath(staging)
  const prefix = resolvedStaging.endsWith(sep) ? resolvedStaging : `${resolvedStaging}${sep}`

  try {
    await mkdir(staging, { recursive: true })
    for (const entry of entries) {
      const dest = resolvePath(staging, entry.rel)
      if (!dest.startsWith(prefix)) throw new Error('path escape')
      await mkdir(dirname(dest), { recursive: true })
      await writeFile(dest, entry.data)
    }
    await rename(staging, target)
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  const next: ActiveBundle = {
    version: expectedVersion,
    dir: dirName,
    electronMajor: header.electronMajor
  }
  const tmpActive = join(root, `.active-${Date.now().toString(36)}.json`)
  await writeFile(tmpActive, JSON.stringify(next), 'utf8')
  renameSync(tmpActive, activeFile())
  try {
    rmSync(bootFile(), { force: true })
  } catch {
    /* ignore */
  }
  pruneOldBundles(dirName)
  return next
}
