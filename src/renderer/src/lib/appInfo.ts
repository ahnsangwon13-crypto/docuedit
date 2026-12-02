import { useEffect, useState } from 'react'

let cached: AppInfo | null = null

// Resolves to null when the preload API is missing so callers can render without it.
export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(cached)

  useEffect(() => {
    if (cached) return
    let alive = true
    void Promise.resolve()
      .then(() => window.api?.getAppInfo?.())
      .then((next) => {
        if (!next) return
        cached = next
        if (alive) setInfo(next)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  return info
}
