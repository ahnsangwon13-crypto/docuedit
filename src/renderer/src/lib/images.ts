export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('이미지를 열 수 없습니다.'))
    image.src = src
  })
}

function canvasToBlobUrl(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('이미지를 만들지 못했습니다.'))
          return
        }
        resolve(URL.createObjectURL(blob))
      },
      mime,
      quality
    )
  })
}

export function canvasToJpegUrl(canvas: HTMLCanvasElement, quality = 0.92): Promise<string> {
  return canvasToBlobUrl(canvas, 'image/jpeg', quality)
}

export function canvasToPngUrl(canvas: HTMLCanvasElement): Promise<string> {
  return canvasToBlobUrl(canvas, 'image/png')
}

export async function fileToImageUrl(file: File): Promise<{ url: string; width: number; height: number }> {
  const url = URL.createObjectURL(file)
  const image = await loadImage(url)
  return { url, width: image.naturalWidth, height: image.naturalHeight }
}

export async function makeThumbnail(src: string, maxWidth = 168): Promise<string> {
  const image = await loadImage(src)
  const scale = Math.min(1, maxWidth / image.naturalWidth)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvasToJpegUrl(canvas, 0.72)
}

export type RotateDirection = 'left' | 'right'

/** Scan pages and opened photos are JPEG; re-encoding them as PNG is slow and many times larger. */
async function isJpeg(src: string): Promise<boolean> {
  try {
    return (await (await fetch(src)).blob()).type === 'image/jpeg'
  } catch {
    return false
  }
}

export async function rotateImageUrl(
  src: string,
  direction: RotateDirection
): Promise<{ url: string; width: number; height: number }> {
  const image = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalHeight
  canvas.height = image.naturalWidth
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (direction === 'right') {
    ctx.translate(canvas.width, 0)
    ctx.rotate(Math.PI / 2)
  } else {
    ctx.translate(0, canvas.height)
    ctx.rotate(-Math.PI / 2)
  }
  ctx.drawImage(image, 0, 0)
  const url = (await isJpeg(src)) ? await canvasToJpegUrl(canvas, 0.95) : await canvasToPngUrl(canvas)
  return { url, width: canvas.width, height: canvas.height }
}

export function rotateBox(
  box: { x: number; y: number; width: number; height: number },
  pageWidth: number,
  pageHeight: number,
  direction: RotateDirection
): { x: number; y: number; width: number; height: number } {
  if (direction === 'right') {
    return {
      x: pageHeight - box.y - box.height,
      y: box.x,
      width: box.height,
      height: box.width
    }
  }
  return {
    x: box.y,
    y: pageWidth - box.x - box.width,
    width: box.height,
    height: box.width
  }
}

export async function cropImageUrl(
  src: string,
  box: { x: number; y: number; width: number; height: number },
  pageWidth: number,
  pageHeight: number
): Promise<{ url: string; width: number; height: number }> {
  const image = await loadImage(src)
  const sx = image.naturalWidth / Math.max(1, pageWidth)
  const sy = image.naturalHeight / Math.max(1, pageHeight)
  const px = Math.max(0, Math.floor(box.x * sx))
  const py = Math.max(0, Math.floor(box.y * sy))
  const pw = Math.max(1, Math.min(image.naturalWidth - px, Math.round(box.width * sx)))
  const ph = Math.max(1, Math.min(image.naturalHeight - py, Math.round(box.height * sy)))
  const canvas = document.createElement('canvas')
  canvas.width = pw
  canvas.height = ph
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, pw, ph)
  ctx.drawImage(image, px, py, pw, ph, 0, 0, pw, ph)
  const url = (await isJpeg(src)) ? await canvasToJpegUrl(canvas, 0.95) : await canvasToPngUrl(canvas)
  canvas.width = 0
  canvas.height = 0
  return { url, width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) }
}
