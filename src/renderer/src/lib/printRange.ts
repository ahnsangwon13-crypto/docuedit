/**
 * Parses a 1-based inclusive page range string such as "1-3, 5" against `total` pages.
 * Returns deduplicated 1-based page numbers in ascending order, or `null` when invalid.
 */
export function parsePageRange(input: string, total: number): number[] | null {
  if (!Number.isInteger(total) || total < 1) return null
  const trimmed = input.trim()
  if (!trimmed) return null

  const seen = new Set<number>()
  const parts = trimmed.split(',')
  for (const rawPart of parts) {
    const part = rawPart.trim()
    if (!part) return null

    const single = part.match(/^(\d+)$/)
    if (single) {
      const page = Number(single[1])
      if (!Number.isSafeInteger(page) || page < 1 || page > total) return null
      seen.add(page)
      continue
    }

    const range = part.match(/^(\d+)\s*-\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > total ||
        end > total ||
        start > end
      ) {
        return null
      }
      for (let p = start; p <= end; p += 1) seen.add(p)
      continue
    }

    return null
  }

  if (seen.size === 0) return null
  return Array.from(seen).sort((a, b) => a - b)
}
