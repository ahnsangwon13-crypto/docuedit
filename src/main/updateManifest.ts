import { parseVersion } from './semver'

export interface UpdateHistoryEntry {
  version: string
  date: string
  notes: string[]
}

export interface UpdateOffer {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
  url: string
}

const MAX_NOTES = 12
const MAX_HISTORY = 8
const MAX_NOTE = 400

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
  if (url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  const name = decodeURIComponent(url.pathname).split('/').pop() ?? ''
  if (host === 'github.com' || host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com' || host === 'github-releases.githubusercontent.com') {
    // GitHub replaces spaces in uploaded asset names with dots.
    return /^DocuEdit[ ._-]Setup[ ._-]\d+\.\d+\.\d+\.exe$/i.test(name)
  }
  return false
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
  return {
    version: raw.version.trim(),
    notes,
    history,
    url: new URL(raw.url).href
  }
}
