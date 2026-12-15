// Pages of ordinary Korean document sentences for scripts/win-ocr-test/spacing.ts, drawn with each font's
// own space width at 300 DPI (clean and scanner-like).
//   node scripts/win-ocr-test/make-spacing-samples.mjs
//   $env:WINOCR_DIR="$env:TEMP\docuedit-winocr-spacing"; node --experimental-strip-types scripts/win-ocr-test/spacing.ts collect
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'

const outDir = process.env.WINOCR_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-winocr-spacing')
mkdirSync(outDir, { recursive: true })

const DPI = 300
const W = Math.round(8.27 * DPI)
const H = Math.round(11.69 * DPI)
const lines = [
  '본인은 위 사업의 보조금 지급을 신청하며 기재 내용이 사실임을 확인합니다.',
  '계약 기간은 2026년 1월 1일부터 2026년 12월 31일까지로 한다.',
  '임대인과 임차인은 아래 표시 부동산에 관하여 다음과 같이 계약을 체결한다.',
  '입금 계좌 국민은행 123456-01-234567 예금주 홍길동',
  '첨부 서류 사업자등록증 사본 1부, 통장 사본 1부',
  '제3조 임차인은 계약 체결 시 계약금을 지급한다.',
  '위 사람은 아래와 같이 신청합니다.',
  '담당자 연락처 010-1234-5678 이메일 hong@example.com'
]
const fonts = ['Malgun Gothic', 'Batang', 'Gulim', 'Dotum', 'Gungsuh']

let seed = 11
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

const layout = []
for (const font of fonts) {
  for (const scan of [false, true]) {
    const canvas = createCanvas(W, H)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = scan ? '#f5f4f0' : '#ffffff'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#151515'
    ctx.textBaseline = 'top'
    let y = 0.8 * DPI
    const expected = []
    for (const pt of [9, 10.5, 12]) {
      const px = (pt * DPI) / 72
      ctx.font = `${px}px "${font}"`
      for (const text of lines) {
        ctx.fillText(text, 0.8 * DPI, y)
        expected.push({ text, pt, px: Math.round(px * 10) / 10, y: Math.round(y) })
        y += px * 1.9
      }
      y += 0.15 * DPI
    }
    let data
    if (scan) {
      const image = ctx.getImageData(0, 0, W, H)
      const d = image.data
      for (let i = 0; i < d.length; i += 4) {
        const n = (rand() - 0.5) * 16
        d[i] = Math.max(0, Math.min(255, d[i] + n))
        d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n))
        d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n))
      }
      ctx.putImageData(image, 0, 0)
      data = canvas.toBuffer('image/jpeg', 80)
    } else {
      data = canvas.toBuffer('image/png')
    }
    const name = `s300-${font.replace(/\s+/g, '').toLowerCase()}${scan ? '-scan' : ''}`
    const file = join(outDir, `${name}.${scan ? 'jpg' : 'png'}`)
    writeFileSync(file, data)
    layout.push({ name, file, lines: expected })
  }
}
writeFileSync(join(outDir, 'layout.json'), JSON.stringify(layout, null, 1))
console.log(`pages: ${layout.length} -> ${outDir}`)
