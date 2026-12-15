// A4 PDF of 300 DPI scanned pages (JPEG images, one per page), like a office scanner makes.
//   node scripts/quality-test/make-scan.mjs [pages]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'

const pages = Number(process.argv[2] ?? 20)
const outDir = process.env.QUALITY_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-quality')
const DPI = 300
const W = Math.round(8.27 * DPI)
const H = Math.round(11.69 * DPI)

const lines = [
  '신청인 성명 홍길동 (생년월일 1980. 01. 01.)',
  '주소 경기도 광명시 광명로14길 25, 101동 703호',
  '연락처 010-1234-5678 / 이메일 hong@example.com',
  '위 사람은 아래와 같이 보조금 지급을 신청합니다.',
  '서울특별시 강남구 테헤란로 123 401동 1203호',
  '신청 금액 금 오십만원정 (500,000원)'
]

let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

function scanPage(index) {
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f6f5f1'
  ctx.fillRect(0, 0, W, H)
  ctx.save()
  ctx.translate(W / 2, H / 2)
  ctx.rotate(((rand() - 0.5) * 0.6 * Math.PI) / 180)
  ctx.translate(-W / 2, -H / 2)
  ctx.fillStyle = '#1a1a1a'
  let y = 0.8 * DPI
  ctx.font = `bold ${(16 * DPI) / 72}px "Malgun Gothic"`
  ctx.fillText(`보조금 신청서 (스캔) ${index + 1} / ${pages}`, 0.8 * DPI, y)
  y += 0.35 * DPI
  ctx.fillRect(0.8 * DPI, y, W - 1.6 * DPI, 4)
  y += 0.3 * DPI
  for (const pt of [8, 9, 10, 12]) {
    const px = (pt * DPI) / 72
    ctx.font = `${px}px "Malgun Gothic"`
    for (const line of lines) {
      y += px * 1.55
      ctx.fillText(line, 0.8 * DPI, y)
    }
    y += px
  }
  ctx.restore()
  const image = ctx.getImageData(0, 0, W, H)
  const d = image.data
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 14
    d[i] = Math.max(0, Math.min(255, d[i] + n))
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n))
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n))
  }
  ctx.putImageData(image, 0, 0)
  return canvas.toBuffer('image/jpeg', 85)
}

const pdf = await PDFDocument.create()
for (let i = 0; i < pages; i += 1) {
  const jpg = await pdf.embedJpg(scanPage(i))
  const page = pdf.addPage([595.28, 841.89])
  page.drawImage(jpg, { x: 0, y: 0, width: 595.28, height: 841.89 })
}
mkdirSync(outDir, { recursive: true })
const bytes = await pdf.save()
const file = join(outDir, `scan-${pages}.pdf`)
writeFileSync(file, bytes)
console.log(`${file} ${(bytes.length / 1024 / 1024).toFixed(1)}MB`)
