import type { PageItem } from '../types'
import { fileToImageUrl } from './images'
import { PdfPasswordCancelled, pdfFileToPages } from './pdf'

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

function isImage(file: File): boolean {
  const name = file.name.toLowerCase()
  return (
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png')
  )
}

export function isSupportedFile(file: File): boolean {
  return isPdf(file) || isImage(file)
}

export function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) {
    return new Uint8Array(data)
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data.slice(0))
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
  }
  if (Array.isArray(data)) {
    return Uint8Array.from(data as number[])
  }
  if (data && typeof data === 'object') {
    const record = data as { type?: string; data?: unknown; length?: number }
    if (Array.isArray(record.data)) {
      return Uint8Array.from(record.data as number[])
    }
    if (typeof record.length === 'number') {
      return Uint8Array.from(data as ArrayLike<number>)
    }
  }
  throw new Error('파일 데이터를 읽지 못했습니다.')
}

const sourcePathByFile = new WeakMap<File, string>()

export function tagSourcePath(file: File, filePath: string | undefined): void {
  const trimmed = filePath?.trim()
  if (trimmed) sourcePathByFile.set(file, trimmed)
}

export function sourcePathOf(file: File): string | undefined {
  const tagged = sourcePathByFile.get(file)
  if (tagged) return tagged
  const nativePath = (file as File & { path?: string }).path
  return typeof nativePath === 'string' && nativePath.trim() ? nativePath.trim() : undefined
}

export function openedToFiles(opened: { name: string; mime: string; data: unknown; path?: string }[]): File[] {
  return opened.map((item) => {
    const bytes = toUint8Array(item.data)
    const copy = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(copy).set(bytes)
    const mime = item.mime || (item.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream')
    const file = new File([copy], item.name, { type: mime })
    tagSourcePath(file, item.path)
    return file
  })
}

export function fileLabel(name: string): string {
  const base = name.replace(/^.*[/\\]/, '').trim()
  return base || '이름 없음'
}

export async function filesToPageGroups(
  files: File[],
  onProgress?: (message: string) => void
): Promise<{ groups: { name: string; pages: PageItem[]; savedPath?: string }[]; skippedPassword: string[] }> {
  const groups: { name: string; pages: PageItem[]; savedPath?: string }[] = []
  const skippedPassword: string[] = []

  for (const file of files) {
    if (!isSupportedFile(file)) continue
    const pages: PageItem[] = []

    if (isPdf(file)) {
      onProgress?.(`${file.name} PDF를 읽는 중`)
      try {
        const rendered = await pdfFileToPages(file, (current, total) => {
          onProgress?.(`${file.name} ${current}/${total} 페이지`)
        })
        for (const item of rendered) {
          pages.push({
            id: crypto.randomUUID(),
            sourceName: file.name,
            imageUrl: item.url,
            width: item.width,
            height: item.height,
            docType: 'other',
            overlays: []
          })
        }
      } catch (error) {
        if (error instanceof PdfPasswordCancelled) {
          skippedPassword.push(error.fileName)
          continue
        }
        throw error
      }
    } else {
      onProgress?.(`${file.name} 불러오는 중`)
      const image = await fileToImageUrl(file)
      pages.push({
        id: crypto.randomUUID(),
        sourceName: file.name,
        imageUrl: image.url,
        width: image.width,
        height: image.height,
        docType: 'other',
        overlays: []
      })
    }

    if (pages.length > 0) {
      const sourcePath = sourcePathOf(file)
      const savedPath = isPdf(file) && sourcePath?.toLowerCase().endsWith('.pdf') ? sourcePath : undefined
      groups.push({ name: fileLabel(file.name), pages, savedPath })
    }
  }

  return { groups, skippedPassword }
}
