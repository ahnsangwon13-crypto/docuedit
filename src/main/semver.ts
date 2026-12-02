export function parseVersion(raw: string): number[] | null {
  const text = raw.trim().replace(/^v/i, '')
  if (!/^\d+(\.\d+){0,3}$/.test(text)) return null
  return text.split('.').map((part) => Number(part))
}

/** 1 if left is newer, -1 if older, 0 if equal, null if either side is not a version. */
export function compareVersions(left: string, right: string): number | null {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (!a || !b) return null
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

export function isNewerVersion(remote: string, local: string): boolean {
  return compareVersions(remote, local) === 1
}
