import { useSyncExternalStore } from 'react'

export interface RecentFileEntry {
  path: string
  name: string
  openedAt: number
}

const STORAGE_KEY = 'docuedit.recentFiles'
const MAX_ENTRIES = 8

function deriveFileName(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

function normalizeEntries(raw: unknown): RecentFileEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const valid: RecentFileEntry[] = []

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<RecentFileEntry>
    if (typeof rec.path !== 'string') continue
    const trimmedPath = rec.path.trim()
    if (!trimmedPath) continue
    const openedAt =
      typeof rec.openedAt === 'number' && Number.isFinite(rec.openedAt) ? rec.openedAt : 0
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : deriveFileName(trimmedPath)
    valid.push({ path: trimmedPath, name, openedAt })
  }

  valid.sort((a, b) => b.openedAt - a.openedAt)

  const deduped: RecentFileEntry[] = []
  for (const entry of valid) {
    const key = entry.path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(entry)
    if (deduped.length >= MAX_ENTRIES) break
  }
  return deduped
}

function readStorage(): RecentFileEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    return normalizeEntries(JSON.parse(raw))
  } catch {
    return []
  }
}

let cachedEntries: RecentFileEntry[] = readStorage()
const subscribers = new Set<() => void>()

function notify(): void {
  for (const listener of subscribers) listener()
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

function persist(next: RecentFileEntry[]): RecentFileEntry[] {
  cachedEntries = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable */
  }
  notify()
  return next
}

export function loadRecentFiles(): RecentFileEntry[] {
  const entries = readStorage()
  cachedEntries = entries
  return [...entries]
}

export function recordRecentFile(path: string, name?: string): RecentFileEntry[] {
  const trimmedPath = typeof path === 'string' ? path.trim() : ''
  if (!trimmedPath) return [...cachedEntries]
  const key = trimmedPath.toLowerCase()
  const displayName =
    typeof name === 'string' && name.trim() ? name.trim() : deriveFileName(trimmedPath)
  const existing = readStorage().filter((item) => item.path.toLowerCase() !== key)
  const next: RecentFileEntry[] = [
    { path: trimmedPath, name: displayName, openedAt: Date.now() },
    ...existing
  ].slice(0, MAX_ENTRIES)
  return [...persist(next)]
}

export function removeRecentFile(path: string): RecentFileEntry[] {
  const trimmedPath = typeof path === 'string' ? path.trim() : ''
  if (!trimmedPath) return [...cachedEntries]
  const key = trimmedPath.toLowerCase()
  const next = readStorage().filter((item) => item.path.toLowerCase() !== key)
  return [...persist(next)]
}

export function clearRecentFiles(): void {
  cachedEntries = []
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* storage unavailable */
  }
  notify()
}

export function useRecentFiles(): RecentFileEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => cachedEntries,
    () => cachedEntries
  )
}
