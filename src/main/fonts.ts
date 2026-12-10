import { execFile } from 'child_process'

export interface InstalledFont {
  /** English family name; what CSS and canvas resolve on every Windows locale. */
  en: string
  /** Korean family name when the font carries one, otherwise the English name. */
  ko: string
}

const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
  'Add-Type -AssemblyName System.Drawing',
  '$c = New-Object System.Drawing.Text.InstalledFontCollection',
  '$list = @($c.Families | ForEach-Object { @{ en = $_.GetName(1033); ko = $_.GetName(1042) } })',
  'ConvertTo-Json -InputObject $list -Compress'
].join('; ')

let cached: Promise<InstalledFont[]> | null = null

function enumerate(): Promise<InstalledFont[]> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 20_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error) {
          resolve([])
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as Array<{ en?: unknown; ko?: unknown }>
          const seen = new Set<string>()
          const fonts: InstalledFont[] = []
          for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
            const en = typeof item?.en === 'string' ? item.en.trim() : ''
            const ko = typeof item?.ko === 'string' ? item.ko.trim() : ''
            if (!en || en.startsWith('@') || seen.has(en.toLowerCase())) continue
            seen.add(en.toLowerCase())
            fonts.push({ en, ko: ko || en })
          }
          resolve(fonts)
        } catch {
          resolve([])
        }
      }
    )
  })
}

/** Fonts installed for this machine and user, read once per app session. */
export function installedFonts(): Promise<InstalledFont[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  cached ??= enumerate()
  return cached
}
