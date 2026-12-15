import { parseVersion } from './semver'

export interface UpdateHistoryEntry {
  version: string
  date: string
  notes: string[]
}

export interface UpdateBundleOffer {
  url: string
  sha256: string
  electronMajor: string
}

export interface UpdateOffer {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
  url: string
  sha256?: string
  bundle?: UpdateBundleOffer
}

const MAX_NOTES = 12
const MAX_HISTORY = 8
const MAX_NOTE = 400
const GITHUB_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
])

function isLocalTestHost(url: URL): boolean {
  return Boolean(process.env.DOCUEDIT_UPDATES_URL?.startsWith('http://127.0.0.1:')) && url.hostname === '127.0.0.1' && url.protocol === 'http:'
}

function asNotes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, MAX_NOTES)
    .map((item) => item.slice(0, MAX_NOTE))
}

export function isAllowedSetupUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  const name = decodeURIComponent(url.pathname).split('/').pop() ?? ''
  if (isLocalTestHost(url) || (url.protocol === 'https:' && GITHUB_HOSTS.has(url.hostname.toLowerCase()))) {
    // GitHub replaces spaces in uploaded asset names with dots.
    return /^DocuEdit[ ._-]Setup[ ._-]\d+\.\d+\.\d+\.exe$/i.test(name)
  }
  return false
}

export function isAllowedBundleUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  const name = decodeURIComponent(url.pathname).split('/').pop() ?? ''
  if (isLocalTestHost(url) || (url.protocol === 'https:' && GITHUB_HOSTS.has(url.hostname.toLowerCase()))) {
    return /^docuedit-bundle-\d+\.\d+\.\d+\.bin\.gz$/i.test(name)
  }
  return false
}

function parseBundle(value: unknown): UpdateBundleOffer | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.url !== 'string' || !isAllowedBundleUrl(raw.url)) return undefined
  if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.sha256.trim())) return undefined
  if (typeof raw.electronMajor !== 'string' || !/^\d+$/.test(raw.electronMajor.trim())) return undefined
  return {
    url: new URL(raw.url).href,
    sha256: raw.sha256.trim().toLowerCase(),
    electronMajor: raw.electronMajor.trim()
  }
}

export function parseUpdateManifest(data: unknown): UpdateOffer | null {
  if (!data || typeof data !== 'object') return null
  const raw = data as Record<string, unknown>
  if (typeof raw.version !== 'string' || !parseVersion(raw.version)) return null
  const notes = asNotes(raw.notes)
  if (!notes) return null
  if (!Array.isArray(raw.history)) return null
  const history: UpdateHistoryEntry[] = []
  for (const item of raw.history.slice(0, MAX_HISTORY)) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    if (typeof entry.version !== 'string' || typeof entry.date !== 'string') continue
    const entryNotes = asNotes(entry.notes)
    if (!entryNotes) continue
    history.push({
      version: entry.version.trim(),
      date: entry.date.trim().slice(0, 32),
      notes: entryNotes
    })
  }
  if (typeof raw.url !== 'string' || !isAllowedSetupUrl(raw.url)) return null
  let sha256: string | undefined
  if (raw.sha256 !== undefined) {
    if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.sha256.trim())) return null
    sha256 = raw.sha256.trim().toLowerCase()
  }
  const bundle = parseBundle(raw.bundle)
  return {
    version: raw.version.trim(),
    notes,
    history,
    url: new URL(raw.url).href,
    ...(sha256 ? { sha256 } : {}),
    ...(bundle ? { bundle } : {})
  }
}
