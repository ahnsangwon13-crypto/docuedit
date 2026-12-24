import { contextBridge, ipcRenderer, webUtils } from 'electron'

function tessBaseUrl(): string {
  return 'docuedit://tesseract/'
}

function toArrayBuffer(data: unknown): ArrayBuffer {
  let bytes: Uint8Array
  if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data)
  } else if (ArrayBuffer.isView(data)) {
    bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  } else if (data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)) {
    bytes = Uint8Array.from((data as { data: number[] }).data)
  } else {
    throw new Error('파일 데이터를 읽지 못했습니다.')
  }
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return copy
}

async function readPaths(paths: string[]): Promise<{ name: string; mime: string; path: string; data: ArrayBuffer }[]> {
  const files: { name: string; mime: string; path: string; data: ArrayBuffer }[] = []
  for (const filePath of paths) {
    const result = (await ipcRenderer.invoke('fs:readFile', filePath)) as {
      name: string
      mime: string
      path?: string
      data: unknown
    }
    files.push({
      name: result.name,
      mime: result.mime,
      path: result.path || filePath,
      data: toArrayBuffer(result.data)
    })
  }
  return files
}

contextBridge.exposeInMainWorld('api', {
  openFiles: async () => {
    const paths = (await ipcRenderer.invoke('dialog:openFiles')) as string[]
    return readPaths(paths)
  },
  openImages: async () => {
    const paths = (await ipcRenderer.invoke('dialog:openImages')) as string[]
    return readPaths(paths)
  },
  readPaths,
  openRecentFile: async (filePath: string) => {
    const result = (await ipcRenderer.invoke('fs:openRecentFile', filePath)) as {
      ok: boolean
      missing?: boolean
      file?: { name: string; mime: string; path: string; data: unknown }
    }
    if (!result?.ok || !result.file) {
      return { ok: false, ...(result?.missing ? { missing: true } : {}) }
    }
    return {
      ok: true,
      file: {
        name: result.file.name,
        mime: result.file.mime,
        path: result.file.path,
        data: toArrayBuffer(result.file.data)
      }
    }
  },
  pathForFile: (file: File) => {
    try {
      const filePath = webUtils.getPathForFile(file)
      if (typeof filePath === 'string' && filePath.toLowerCase().endsWith('.pdf')) {
        ipcRenderer.send('fs:allowDroppedPdf', filePath)
      }
      return typeof filePath === 'string' ? filePath : ''
    } catch {
      return ''
    }
  },
  onOpenPaths: (callback: (paths: string[]) => void) => {
    const listener = (_event: unknown, paths: string[]): void => {
      callback(paths)
    }
    ipcRenderer.on('files:open-paths', listener)
    return () => {
      ipcRenderer.removeListener('files:open-paths', listener)
    }
  },
  setIdleWindow: (idle: boolean) => ipcRenderer.send('window:idle', idle),
  setPageMetrics: (metrics: { width: number; height: number; sidebarWidth: number } | null) =>
    ipcRenderer.send('window:pageMetrics', metrics),
  onCloseRequest: (callback: () => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('app:close-request', listener)
    return () => {
      ipcRenderer.removeListener('app:close-request', listener)
    }
  },
  confirmClose: () => ipcRenderer.send('app:close-confirmed'),
  writeClipboard: (text: string) => ipcRenderer.sendSync('clipboard:writeText', text) as boolean,
  readClipboard: () => ipcRenderer.sendSync('clipboard:readText') as string,
  hasClipboardImage: () => ipcRenderer.sendSync('clipboard:hasImage') as boolean,
  readClipboardImage: () => ipcRenderer.invoke('clipboard:readImage') as Promise<string | null>,
  writeClipboardImage: (dataUrl: string) => ipcRenderer.invoke('clipboard:writeImage', dataUrl) as Promise<boolean>,
  writeClipboardSignature: (clip: {
    dataUrl: string
    width: number
    height: number
    x: number
    y: number
    stamp?: 'signature' | 'image'
  }) => ipcRenderer.sendSync('clipboard:writeSignature', clip) as { ok: boolean; fingerprint: string },
  readClipboardSignature: () =>
    ipcRenderer.sendSync('clipboard:readSignature') as {
      dataUrl: string
      width: number
      height: number
      x: number
      y: number
      stamp?: 'signature' | 'image'
    } | null,
  clipboardImageFingerprint: () => ipcRenderer.sendSync('clipboard:imageFingerprint') as string,
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateProgress: (callback: (progress: { received: number; total: number }) => void) => {
    const listener = (_event: unknown, progress: { received: number; total: number }): void => {
      callback(progress)
    }
    ipcRenderer.on('updates:progress', listener)
    return () => {
      ipcRenderer.removeListener('updates:progress', listener)
    }
  },
  recognizeWindows: (png: ArrayBuffer) => {
    const bytes = new Uint8Array(png.byteLength)
    bytes.set(new Uint8Array(png))
    return ipcRenderer.invoke('ocr:windows', bytes)
  },
  wordToPdf: async (data: ArrayBuffer, fileName: string) => {
    const bytes = new Uint8Array(data.byteLength)
    bytes.set(new Uint8Array(data))
    const result = await ipcRenderer.invoke('word:toPdf', bytes, fileName)
    return toArrayBuffer(result)
  },
  officeToPdf: async (data: ArrayBuffer, fileName: string) => {
    const bytes = new Uint8Array(data.byteLength)
    bytes.set(new Uint8Array(data))
    const result = await ipcRenderer.invoke('office:toPdf', bytes, fileName)
    return toArrayBuffer(result)
  },
  encryptPdf: async (data: ArrayBuffer, userPassword: string) => {
    const bytes = new Uint8Array(data.byteLength)
    bytes.set(new Uint8Array(data))
    const result = await ipcRenderer.invoke('pdf:encrypt', bytes, userPassword)
    return toArrayBuffer(result)
  },
  tessBaseUrl: tessBaseUrl(),
  listFonts: () => ipcRenderer.invoke('fonts:list') as Promise<{ en: string; ko: string }[]>,
  savePdf: (data: ArrayBuffer, defaultName?: string, overwritePath?: string, title?: string) =>
    ipcRenderer.invoke('dialog:savePdf', Array.from(new Uint8Array(data)), defaultName, overwritePath, title),
  savePdfFiles: (files: { name: string; data: ArrayBuffer }[], defaultDirName?: string) =>
    ipcRenderer.invoke(
      'dialog:savePdfFiles',
      files.map((file) => {
        const bytes = new Uint8Array(file.data.byteLength)
        bytes.set(new Uint8Array(file.data))
        return { name: file.name, data: bytes }
      }),
      defaultDirName
    ) as Promise<{ saved: boolean; path?: string; count?: number }>,
  saveDocx: (data: ArrayBuffer, defaultName?: string) =>
    ipcRenderer.invoke('dialog:saveDocx', new Uint8Array(data), defaultName),
  saveImages: (files: { name: string; data: ArrayBuffer }[], defaultName?: string) =>
    ipcRenderer.invoke(
      'dialog:saveImages',
      files.map((file) => ({
        name: file.name,
        data: Array.from(new Uint8Array(file.data))
      })),
      defaultName
    ),
  listPrinters: () =>
    ipcRenderer.invoke('doc:printers') as Promise<{ name: string; displayName: string; isDefault: boolean }[]>,
  printPages: (
    pages: { data: ArrayBuffer; landscape: boolean }[],
    title?: string,
    options?: {
      deviceName?: string
      copies?: number
      color?: boolean
      marginMm?: number
      duplexMode?: 'simplex' | 'longEdge' | 'shortEdge'
      useSystemDialog?: boolean
    }
  ) =>
    ipcRenderer.invoke(
      'doc:print',
      pages.map((page) => ({
        data: new Uint8Array(page.data),
        landscape: page.landscape
      })),
      title,
      options
    ) as Promise<{ printed: boolean; cancelled?: boolean; error?: string }>,
  checkRecovery: () =>
    ipcRenderer.invoke('recovery:check') as Promise<{
      savedAt: number
      docCount: number
      pageCount: number
      names: string[]
    } | null>,
  saveRecovery: (payload: {
    activeDocId: string | null
    documents: unknown[]
    newImages: Array<{ file: string; data: Uint8Array }>
  }) => ipcRenderer.invoke('recovery:save', payload) as Promise<boolean>,
  loadRecovery: () =>
    ipcRenderer.invoke('recovery:load') as Promise<{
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
    } | null>,
  clearRecovery: () => ipcRenderer.invoke('recovery:clear') as Promise<boolean>
})
