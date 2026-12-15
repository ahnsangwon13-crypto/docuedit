// Talks to scripts/win-ocr-worker.ps1 the same way src/main/winOcr.ts does, without Electron.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { OcrPass, PassRequest } from '../../src/main/winOcrPage.ts'

export interface Worker {
  run: (path: string, req: PassRequest) => Promise<OcrPass | null>
  close: () => void
}

export async function startWorker(): Promise<Worker> {
  const script = join(import.meta.dirname, '..', 'win-ocr-worker.ps1')
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script], {
    windowsHide: true
  })
  let buffer = ''
  const waiters: Array<(line: string) => void> = []
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    let nl = buffer.indexOf('\n')
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (line) waiters.shift()?.(line)
      nl = buffer.indexOf('\n')
    }
  })
  const next = (): Promise<string> => new Promise((resolve) => waiters.push(resolve))
  const ready = JSON.parse(await next()) as { ok: boolean }
  if (!ready.ok) throw new Error('Windows OCR engine unavailable')
  let chain = Promise.resolve<unknown>(null)
  const run = (path: string, req: PassRequest): Promise<OcrPass | null> => {
    const job = chain.then(async () => {
      const reply = next()
      child.stdin.write(`${JSON.stringify({ path, scale: req.scale, scaleY: req.scaleY, pad: req.pad, gamma: req.gamma, clean: req.clean, crop: req.crop })}\n`)
      const data = JSON.parse(await reply)
      if (!data.ok) return null
      const rows = Array.isArray(data.lines) ? data.lines : data.lines ? [data.lines] : []
      const words = rows.flatMap((row: { words?: unknown }) =>
        Array.isArray(row.words) ? row.words : row.words ? [row.words] : []
      )
      return { width: data.width, height: data.height, bgShare: Number(data.bgShare) || 0, inkShare: Number(data.inkShare) || 0, cleaned: Number(data.cleaned) || 0, words }
    })
    chain = job.catch(() => null)
    return job
  }
  return { run, close: () => child.stdin.end('EXIT\n') }
}
