// Renders resources/icon.svg (and icon-small.svg for <=24px) with Chromium and
// writes the PNG set, resources/icon.png, the renderer asset and resources/icon.ico.
// Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const res = path.join(root, 'resources')
const outDir = path.join(res, 'icons')
const PNG_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512]
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const SMALL_MAX = 24

function svgFor(size) {
  const small = path.join(res, 'icon-small.svg')
  const file = size <= SMALL_MAX && fs.existsSync(small) ? small : path.join(res, 'icon.svg')
  return fs.readFileSync(file, 'utf8')
}

function bmpEntry(size, rgba) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const xor = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4
    for (let x = 0; x < size; x++) {
      const s = src + x * 4
      const d = (y * size + x) * 4
      xor[d] = rgba[s + 2]
      xor[d + 1] = rgba[s + 1]
      xor[d + 2] = rgba[s]
      xor[d + 3] = rgba[s + 3]
    }
  }
  const maskRow = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRow * size)
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4
    for (let x = 0; x < size; x++) {
      if (rgba[src + x * 4 + 3] === 0) mask[y * maskRow + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  return Buffer.concat([header, xor, mask])
}

function packIco(entries) {
  const dir = Buffer.alloc(6 + 16 * entries.length)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(entries.length, 4)
  let offset = dir.length
  entries.forEach((e, i) => {
    const o = 6 + i * 16
    dir[o] = e.size >= 256 ? 0 : e.size
    dir[o + 1] = e.size >= 256 ? 0 : e.size
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(e.data.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += e.data.length
  })
  return Buffer.concat([dir, ...entries.map((e) => e.data)])
}

const RENDER = `async (svg, size) => {
  const img = new Image()
  img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)))
  await img.decode()
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(img, 0, 0, size, size)
  return { png: c.toDataURL('image/png'), rgba: Array.from(g.getImageData(0, 0, size, size).data) }
}`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<html><body></body></html>')
  fs.mkdirSync(outDir, { recursive: true })
  const rendered = {}
  for (const size of PNG_SIZES) {
    const r = await win.webContents.executeJavaScript(
      `(${RENDER})(${JSON.stringify(svgFor(size))}, ${size})`
    )
    const png = Buffer.from(r.png.split(',')[1], 'base64')
    rendered[size] = { png, rgba: Uint8Array.from(r.rgba) }
    fs.writeFileSync(path.join(outDir, `icon-${size}.png`), png)
  }
  fs.writeFileSync(path.join(res, 'icon.png'), rendered[512].png)
  fs.copyFileSync(path.join(res, 'icon.png'), path.join(root, 'src/renderer/src/assets/icon.png'))
  fs.copyFileSync(path.join(res, 'icon.svg'), path.join(root, 'src/renderer/src/assets/icon.svg'))
  fs.copyFileSync(path.join(res, 'icon-small.svg'), path.join(root, 'src/renderer/src/assets/icon-small.svg'))
  const ico = packIco(
    ICO_SIZES.map((size) => ({
      size,
      data: size >= 256 ? rendered[size].png : bmpEntry(size, rendered[size].rgba)
    }))
  )
  fs.writeFileSync(path.join(res, 'icon.ico'), ico)
  console.log('icon.ico', ico.length, 'bytes,', ICO_SIZES.length, 'entries')
  app.quit()
})
