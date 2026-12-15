import { app, ipcMain } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'

export interface RecoveryPageMeta {
  id: string
  sourceName: string
  width: number
  height: number
  docType: string
  overlays: unknown[]
  imgFile: string
  mime: string
}

export interface RecoveryDocMeta {
  id: string
  name: string
  savedPath?: string
  selectedId: string | null
  pages: RecoveryPageMeta[]
}

interface RecoveryManifest {
  savedAt: number
  activeDocId: string | null
  documents: RecoveryDocMeta[]
}

export interface RecoverySummary {
  savedAt: number
  docCount: number
  pageCount: number
  names: string[]
}

function recoveryDir(): string {
  return join(app.getPath('userData'), 'recovery')
}

function manifestPath(): string {
  return join(recoveryDir(), 'manifest.json')
}

export async function clearRecovery(): Promise<void> {
  try {
    await rm(recoveryDir(), { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}

export function registerRecoveryIpc(onLoadedSavePath?: (filePath: string) => void): void {
  ipcMain.handle('recovery:check', async (): Promise<RecoverySummary | null> => {
    try {
      const file = manifestPath()
      if (!existsSync(file)) return null
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<RecoveryManifest>
      if (!Array.isArray(parsed.documents) || parsed.documents.length === 0) return null
      const pageCount = parsed.documents.reduce((sum, doc) => sum + (Array.isArray(doc.pages) ? doc.pages.length : 0), 0)
      if (pageCount === 0) return null
      return {
        savedAt: Number(parsed.savedAt) || Date.now(),
        docCount: parsed.documents.length,
        pageCount,
        names: parsed.documents.map((doc) => doc.name).filter(Boolean).slice(0, 4)
      }
    } catch {
      return null
    }
  })

  ipcMain.handle(
    'recovery:save',
    async (
      _event,
      payload: {
        activeDocId: string | null
        documents: RecoveryDocMeta[]
        newImages: Array<{ file: string; data: Uint8Array }>
      }
    ): Promise<boolean> => {
      try {
        if (!payload || !Array.isArray(payload.documents) || payload.documents.length === 0) {
          await clearRecovery()
          return true
        }
        const dir = recoveryDir()
        await mkdir(dir, { recursive: true })
        for (const img of payload.newImages ?? []) {
          if (!img.file || img.file.includes('..') || /[\\/]/.test(img.file)) continue
          const buf = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength)
          await writeFile(join(dir, img.file), buf)
        }
        const manifest: RecoveryManifest = {
          savedAt: Date.now(),
          activeDocId: payload.activeDocId ?? null,
          documents: payload.documents
        }
        await writeFile(manifestPath(), JSON.stringify(manifest), 'utf8')

        // Prune orphaned image files no longer referenced by the manifest.
        const keep = new Set<string>(['manifest.json'])
        for (const doc of payload.documents) {
          for (const page of doc.pages) keep.add(page.imgFile)
        }
        for (const entry of await readdir(dir)) {
          if (!keep.has(entry)) await rm(join(dir, entry), { force: true }).catch(() => undefined)
        }
        return true
      } catch {
        return false
      }
    }
  )

  ipcMain.handle('recovery:load', async () => {
    try {
      const dir = recoveryDir()
      const file = manifestPath()
      if (!existsSync(file)) return null
      const manifest = JSON.parse(await readFile(file, 'utf8')) as RecoveryManifest
      const documents = []
      for (const doc of manifest.documents) {
        const pages = []
        for (const page of doc.pages) {
          if (!page.imgFile || page.imgFile.includes('..') || /[\\/]/.test(page.imgFile)) continue
          const imgPath = join(dir, page.imgFile)
          if (!existsSync(imgPath)) continue
          const buf = await readFile(imgPath)
          pages.push({
            ...page,
            data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
          })
        }
        if (pages.length > 0) {
          if (typeof doc.savedPath === 'string' && doc.savedPath.trim()) {
            onLoadedSavePath?.(doc.savedPath)
          }
          documents.push({ ...doc, pages })
        }
      }
      await clearRecovery()
      return documents.length > 0 ? { activeDocId: manifest.activeDocId, documents } : null
    } catch {
      return null
    }
  })

  ipcMain.handle('recovery:clear', async () => {
    await clearRecovery()
    return true
  })
}
