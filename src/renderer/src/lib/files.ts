import type { PageItem, PdfOutlineItem } from '../types'
import { fileStem } from './export'
import { fileToImageUrl } from './images'
import { PdfPasswordCancelled, pdfFileToPages, type PdfPageImage } from './pdf'
import { OCR_REVISION } from './placeNames'

type ExtendedApi = Window['api'] & {
  officeToPdf?: (data: ArrayBuffer, fileName: string) => Promise<ArrayBuffer>
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

function isPdf(file: File): boolean {
  return isPdfFile(file)
}

export function isWordFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return (
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.type === 'application/msword' ||
    name.endsWith('.docx') ||
    name.endsWith('.doc')
  )
}

function isWord(file: File): boolean {
  return isWordFile(file)
}

export function isOfficeOrHwp(file: File): boolean {
  const name = file.name.toLowerCase()
  return (
    name.endsWith('.xlsx') ||
    name.endsWith('.xls') ||
    name.endsWith('.pptx') ||
    name.endsWith('.ppt') ||
    name.endsWith('.hwpx') ||
    name.endsWith('.hwp') ||
    file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    file.type === 'application/vnd.ms-excel' ||
    file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    file.type === 'application/vnd.ms-powerpoint' ||
    file.type === 'application/haansofthwp' ||
    file.type === 'application/x-hwp'
  )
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
  return isPdf(file) || isWord(file) || isOfficeOrHwp(file) || isImage(file)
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

export interface PageGroup {
  name: string
  pages: PageItem[]
  savedPath?: string
  file?: File
  outline?: PdfOutlineItem[]
}

function toPageItem(fileName: string, item: PdfPageImage): PageItem {
  return {
    id: crypto.randomUUID(),
    sourceName: fileName,
    imageUrl: item.url,
    width: item.width,
    height: item.height,
    docType: 'other',
    overlays: [],
    ...(item.ocrWords
      ? {
          ocrWords: item.ocrWords,
          ocrText: item.ocrText,
          ocrSource: item.ocrSource,
          ocrRevision: OCR_REVISION
        }
      : {}),
    ...(item.sourcePassword ? { sourcePassword: item.sourcePassword } : {})
  }
}

export function savedPdfPathOf(file: File): string | undefined {
  const sourcePath = sourcePathOf(file)
  return isPdf(file) && sourcePath?.toLowerCase().endsWith('.pdf') ? sourcePath : undefined
}

export async function streamPdfPages(
  file: File,
  onProgress: (message: string) => void,
  onPageReady: (page: PageItem) => void,
  signal?: AbortSignal,
  onOutline?: (outline: PdfOutlineItem[]) => void
): Promise<{ skippedPassword: boolean; count: number; outline?: PdfOutlineItem[] }> {
  onProgress(`${file.name} PDF를 읽는 중`)
  let count = 0
  let outline: PdfOutlineItem[] | undefined
  try {
    await pdfFileToPages(
      file,
      (current, total) => onProgress(`${file.name} ${current}/${total} 페이지`),
      (item) => {
        count += 1
        onPageReady(toPageItem(file.name, item))
      },
      signal,
      (items) => {
        outline = items.length > 0 ? items : undefined
        onOutline?.(items)
      }
    )
    return { skippedPassword: false, count, outline }
  } catch (error) {
    if (error instanceof PdfPasswordCancelled) return { skippedPassword: true, count }
    throw error
  }
}

export async function filesToPageGroups(
  files: File[],
  onProgress?: (message: string) => void,
  /** Called as each PDF page is ready with the pages read so far; the final group holds the same items. */
  onPartial?: (file: File, group: PageGroup) => void,
  signal?: AbortSignal
): Promise<{ groups: PageGroup[]; skippedPassword: string[] }> {
  const groups: PageGroup[] = []
  const skippedPassword: string[] = []

  for (const file of files) {
    if (signal?.aborted) break
    if (!isSupportedFile(file)) continue
    const pages: PageItem[] = []
    let outline: PdfOutlineItem[] | undefined

    if (isPdf(file)) {
      onProgress?.(`${file.name} PDF를 읽는 중`)
      try {
        await pdfFileToPages(
          file,
          (current, total) => {
            onProgress?.(`${file.name} ${current}/${total} 페이지`)
          },
          (item) => {
            if (signal?.aborted) return
            pages.push(toPageItem(file.name, item))
            onPartial?.(file, { name: fileLabel(file.name), pages: [...pages], file, outline })
          },
          signal,
          (items) => {
            outline = items.length > 0 ? items : undefined
          }
        )
      } catch (error) {
        if (error instanceof PdfPasswordCancelled) {
          skippedPassword.push(error.fileName)
          continue
        }
        throw error
      }
    } else if (isWord(file)) {
      onProgress?.(`${file.name} Word 문서를 PDF로 변환하는 중`)
      const pdfBytes = await window.api.wordToPdf(await file.arrayBuffer(), file.name)
      if (signal?.aborted) break
      const pdfFile = new File([pdfBytes], `${fileStem(file.name)}.pdf`, { type: 'application/pdf' })
      onProgress?.(`${file.name} 페이지를 읽는 중`)
      await pdfFileToPages(
        pdfFile,
        (current, total) => {
          onProgress?.(`${file.name} ${current}/${total} 페이지`)
        },
        (item) => {
          if (signal?.aborted) return
          pages.push(toPageItem(file.name, item))
          onPartial?.(file, { name: fileLabel(file.name), pages: [...pages], file, outline })
        },
        signal,
        (items) => {
          outline = items.length > 0 ? items : undefined
        }
      )
    } else if (isOfficeOrHwp(file)) {
      const api = window.api as ExtendedApi | undefined
      if (!api?.officeToPdf) {
        throw new Error(`${file.name} 변환 기능을 사용할 수 없습니다.`)
      }
      onProgress?.(`${file.name} 문서를 PDF로 변환하는 중`)
      const pdfBytes = await api.officeToPdf(await file.arrayBuffer(), file.name)
      if (signal?.aborted) break
      const pdfFile = new File([pdfBytes], `${fileStem(file.name)}.pdf`, { type: 'application/pdf' })
      onProgress?.(`${file.name} 페이지를 읽는 중`)
      await pdfFileToPages(
        pdfFile,
        (current, total) => {
          onProgress?.(`${file.name} ${current}/${total} 페이지`)
        },
        (item) => {
          if (signal?.aborted) return
          pages.push(toPageItem(file.name, item))
          onPartial?.(file, { name: fileLabel(file.name), pages: [...pages], file, outline })
        },
        signal,
        (items) => {
          outline = items.length > 0 ? items : undefined
        }
      )
    } else {
      onProgress?.(`${file.name} 불러오는 중`)
      const image = await fileToImageUrl(file)
      if (signal?.aborted) {
        if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
        break
      }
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

    if (signal?.aborted) break

    if (pages.length > 0) {
      const sourcePath = sourcePathOf(file)
      const savedPath = isPdf(file) && sourcePath?.toLowerCase().endsWith('.pdf') ? sourcePath : undefined
      groups.push({
        name: fileLabel(file.name),
        pages,
        savedPath,
        file,
        ...(outline ? { outline } : {})
      })
    }
  }

  return { groups, skippedPassword }
}
