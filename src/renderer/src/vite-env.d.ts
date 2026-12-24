/// <reference types="vite/client" />

declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist'
}

interface OpenedFile {
  name: string
  mime: string
  path?: string
  data: Uint8Array | ArrayBuffer | number[]
}

interface SaveResult {
  saved: boolean
  path?: string
}

interface WinOcrWord {
  text: string
  x: number
  y: number
  width: number
  height: number
  line: number
}

interface WinOcrResult {
  text: string
  words: WinOcrWord[]
}

interface AppInfo {
  name: string
  version: string
  author: string
  copyright: string
  electron: string
  chrome: string
}

interface UpdateHistoryEntry {
  version: string
  date: string
  notes: string[]
}

interface UpdateNotice {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
  fast?: boolean
}

interface UpdateProgress {
  received: number
  total: number
}

interface PrinterInfo {
  name: string
  displayName: string
  isDefault: boolean
}

interface PrintOptions {
  deviceName?: string
  copies?: number
  color?: boolean
  marginMm?: number
  duplexMode?: 'simplex' | 'longEdge' | 'shortEdge'
  useSystemDialog?: boolean
}

interface Window {
  api: {
    openFiles: () => Promise<OpenedFile[]>
    openImages: () => Promise<OpenedFile[]>
    readPaths: (paths: string[]) => Promise<OpenedFile[]>
    openRecentFile: (filePath: string) => Promise<{
      ok: boolean
      missing?: boolean
      file?: { name: string; mime: string; path: string; data: ArrayBuffer }
    }>
    pathForFile?: (file: File) => string
    onOpenPaths: (callback: (paths: string[]) => void) => () => void
    setIdleWindow: (idle: boolean) => void
    setPageMetrics?: (metrics: { width: number; height: number; sidebarWidth: number } | null) => void
    onCloseRequest?: (callback: () => void) => () => void
    confirmClose?: () => void
    writeClipboard: (text: string) => boolean
    readClipboard: () => string
    hasClipboardImage: () => boolean
    readClipboardImage: () => Promise<string | null>
    writeClipboardImage: (dataUrl: string) => Promise<boolean>
    writeClipboardSignature?: (clip: {
      dataUrl: string
      width: number
      height: number
      x: number
      y: number
      stamp?: 'signature' | 'image'
    }) => { ok: boolean; fingerprint: string }
    readClipboardSignature?: () => {
      dataUrl: string
      width: number
      height: number
      x: number
      y: number
      stamp?: 'signature' | 'image'
    } | null
    clipboardImageFingerprint?: () => string
    getAppInfo?: () => Promise<AppInfo>
    checkForUpdates?: () => Promise<UpdateNotice | null>
    installUpdate?: () => Promise<{ ok: boolean }>
    onUpdateProgress?: (callback: (progress: UpdateProgress) => void) => () => void
    recognizeWindows?: (png: ArrayBuffer) => Promise<WinOcrResult | null>
    wordToPdf: (data: ArrayBuffer, fileName: string) => Promise<ArrayBuffer>
    officeToPdf?: (data: ArrayBuffer, fileName: string) => Promise<ArrayBuffer>
    encryptPdf?: (data: ArrayBuffer, userPassword: string) => Promise<ArrayBuffer>
    tessBaseUrl?: string
    listFonts?: () => Promise<{ en: string; ko: string }[]>
    savePdf: (data: ArrayBuffer, defaultName?: string, overwritePath?: string, title?: string) => Promise<SaveResult>
    savePdfFiles?: (
      files: { name: string; data: ArrayBuffer }[],
      defaultDirName?: string
    ) => Promise<{ saved: boolean; path?: string; count?: number }>
    saveDocx: (data: ArrayBuffer, defaultName?: string) => Promise<SaveResult>
    saveImages: (files: { name: string; data: ArrayBuffer }[], defaultName?: string) => Promise<SaveResult>
    listPrinters?: () => Promise<PrinterInfo[]>
    printPages?: (
      pages: { data: ArrayBuffer; landscape: boolean }[],
      title?: string,
      options?: PrintOptions
    ) => Promise<{ printed: boolean; cancelled?: boolean; error?: string }>
    checkRecovery?: () => Promise<{
      savedAt: number
      docCount: number
      pageCount: number
      names: string[]
    } | null>
    saveRecovery?: (payload: {
      activeDocId: string | null
      documents: unknown[]
      newImages: Array<{ file: string; data: Uint8Array }>
    }) => Promise<boolean>
    loadRecovery?: () => Promise<{
      activeDocId: string | null
      documents: Array<{
        id: string
        name: string
        savedPath?: string
        selectedId: string | null
        pages: Array<{
          id: string
          sourceName: string
          width: number
          height: number
          docType: string
          overlays: unknown[]
          mime: string
          data: Uint8Array
        }>
      }>
    } | null>
    clearRecovery?: () => Promise<boolean>
  }
}
