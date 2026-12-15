// Side-by-side crop of two screenshots, enlarged without smoothing.
//   node scripts/quality-test/compare.mjs <a.png> <b.png> <out.png> x y w h [zoom]
import { readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const [a, b, out, x, y, w, h, zoom = '2'] = process.argv.slice(2)
const [X, Y, W, H, Z] = [x, y, w, h, zoom].map(Number)
const canvas = createCanvas(W * Z * 2 + 12, H * Z)
const ctx = canvas.getContext('2d')
ctx.fillStyle = '#e11d48'
ctx.fillRect(0, 0, canvas.width, canvas.height)
ctx.imageSmoothingEnabled = false
for (const [i, file] of [a, b].entries()) {
  const image = await loadImage(readFileSync(file))
  ctx.drawImage(image, X, Y, W, H, i * (W * Z + 12), 0, W * Z, H * Z)
}
writeFileSync(out, canvas.toBuffer('image/png'))
