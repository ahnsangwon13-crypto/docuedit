// Vector PDFs (headless Edge print) with Korean text at 10pt/12pt in 바탕 and 맑은 고딕, plus a 300 DPI
// scanned PDF, for scripts/fontmatch-test/run.mjs. Appends their cases to layout.json.
//
//   powershell -File scripts/fontmatch-test/make-samples.ps1
//   node scripts/fontmatch-test/make-pdf-samples.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'

const dir = process.env.FONTMATCH_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-fontmatch')
const edge = [
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft\\Edge\\Application\\msedge.exe'),
  join(process.env.ProgramFiles ?? '', 'Microsoft\\Edge\\Application\\msedge.exe')
].find(existsSync)
if (!edge) throw new Error('msedge.exe not found')

/** Page coordinates in DocuEdit are PDF points × 2. */
const LOGICAL = 2
const LINES = ['신청인 성명 홍길동', '사업자 등록 번호 확인 및 보조금 지급', '주소 서울특별시 강남구 테헤란로 123']

const cases = [
  { name: 'pdf-malgun-10', family: 'Malgun Gothic', css: "'Malgun Gothic'", pt: 10 },
  { name: 'pdf-malgun-12', family: 'Malgun Gothic', css: "'Malgun Gothic'", pt: 12 },
  { name: 'pdf-batang-10', family: 'Batang', css: 'Batang', pt: 10 },
  { name: 'pdf-batang-12', family: 'Batang', css: 'Batang', pt: 12 }
]

function html(item) {
  const rows = LINES.map((text, i) => `<p style="top:${72 + i * item.pt * 4}pt">${text}</p>`).join('')
  return `<!doctype html><meta charset="utf-8"><style>
@page { size: A4; margin: 0 }
html, body { margin: 0 }
p { position: absolute; left: 72pt; margin: 0; font-family: ${item.css}; font-size: ${item.pt}pt; line-height: 1; white-space: nowrap }
</style><body>${rows}</body>`
}

function printPdf(name, markup) {
  const htmlFile = join(dir, `${name}.html`)
  const pdfFile = join(dir, `${name}.pdf`)
  writeFileSync(htmlFile, markup)
  // Headless Edge sometimes writes the PDF and then never exits; the file is what matters.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (existsSync(pdfFile)) rmSync(pdfFile)
    try {
      execFileSync(
        edge,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--disable-sync',
          '--disable-extensions',
          '--no-pdf-header-footer',
          `--user-data-dir=${join(dir, `edge-profile-${name}-${attempt}`)}`,
          `--print-to-pdf=${pdfFile}`,
          `file:///${htmlFile.replace(/\\/g, '/')}`
        ],
        { timeout: 30_000, stdio: 'ignore' }
      )
    } catch {
      /* timed out after writing, or failed; checked below */
    }
    if (existsSync(pdfFile) && statSync(pdfFile).size > 1000) return pdfFile
  }
  throw new Error(`could not print ${name}`)
}

const layout = JSON.parse(readFileSync(join(dir, 'layout.json'), 'utf8').replace(/^\uFEFF/, '')).filter(
  (item) => !String(item.name).startsWith('pdf-') && !String(item.name).startsWith('scan-')
)
for (const item of cases) {
  const file = printPdf(item.name, html(item))
  layout.push({
    name: item.name,
    file,
    ext: 'pdf',
    family: item.family,
    bold: false,
    pt: item.pt,
    // Word boxes come from the app's own text layer; the runner reads them from the store.
    lines: LINES.map((text) => ({ px: item.pt * LOGICAL, text, family: item.family, bold: false, words: [] }))
  })
}

// 300 DPI scan: the 맑은 고딕 11pt page rendered by GDI+ at 300 DPI, wrapped as a full-page JPEG/PNG image.
const scanPt = 11
const scanPng = join(dir, 'pdf-scan-300.png')
const ps = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 2480, 3508
$bmp.SetResolution(300, 300)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.PageUnit = [System.Drawing.GraphicsUnit]::Point
$font = New-Object System.Drawing.Font('Malgun Gothic', ${scanPt}, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Point)
$lines = @('${LINES.join("','")}')
for ($i = 0; $i -lt $lines.Count; $i++) { $g.DrawString($lines[$i], $font, [System.Drawing.Brushes]::Black, [single]72, [single](72 + $i * ${scanPt * 4}), [System.Drawing.StringFormat]::GenericTypographic) }
$bmp.Save('${scanPng}', [System.Drawing.Imaging.ImageFormat]::Png)
`
execFileSync('powershell', ['-NoProfile', '-Command', ps])
const doc = await PDFDocument.create()
const image = await doc.embedPng(readFileSync(scanPng))
const page = doc.addPage([595.28, 841.89])
page.drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 })
const scanPdf = join(dir, 'pdf-scan-300.pdf')
writeFileSync(scanPdf, await doc.save())
layout.push({
  name: 'pdf-scan-300',
  file: scanPdf,
  ext: 'pdf',
  family: 'Malgun Gothic',
  bold: false,
  pt: scanPt,
  lines: LINES.map((text) => ({ px: scanPt * LOGICAL, text, family: 'Malgun Gothic', bold: false, words: [] }))
})

// A 주민등록표(등본)-like form: bordered table, light blue header cells, a pale emblem watermark behind the
// text, 10pt 바탕체-like body text. Printed as a vector PDF (text layer) by Edge.
const formLines = [
  { text: '세대주 성명 박태준', head: true },
  { text: '현주소 인천광역시 서해구 승학로450번길 20-4', head: false },
  { text: '번호 세대주 관계 성명 주민등록번호', head: true },
  { text: '본인 박태준 전입 신고일 2020-02-26', head: false }
]
for (const form of [
  { name: 'pdf-form-batang', family: 'Batang', css: 'Batang', pt: 10 },
  { name: 'pdf-form-malgun', family: 'Malgun Gothic', css: "'Malgun Gothic'", pt: 10 }
]) {
  const rows = formLines
    .map(
      (line, i) =>
        `<tr style="background:${line.head ? '#dbe8f7' : 'transparent'}"><td style="height:${form.pt * 2.2}pt">${line.text}</td></tr>`
    )
    .join('')
  const markup = `<!doctype html><meta charset="utf-8"><style>
@page { size: A4; margin: 0 }
html, body { margin: 0 }
.mark { position: absolute; left: 140pt; top: 50pt; width: 120pt; height: 120pt; border-radius: 50%; background: radial-gradient(circle, #e9eef5 0 40%, #f3e6e6 41% 60%, #eef1f6 61%); }
table { position: absolute; left: 60pt; top: 64pt; border-collapse: collapse; width: 470pt; font-family: ${form.css}; font-size: ${form.pt}pt; }
td { border: 0.7pt solid #555; padding: 0 12pt; line-height: 1; white-space: nowrap; }
</style><body><div class="mark"></div><table>${rows}</table></body>`
  const file = printPdf(form.name, markup)
  // The same page scanned at 300 DPI: an Edge screenshot at 300/96 device scale, saved as JPEG, opened
  // directly (page units = pixels) and as a single-JPEG scan PDF (page units = points × 2).
  const shotPng = join(dir, `${form.name}-shot.png`)
  for (let attempt = 0; attempt < 3 && !existsSync(shotPng); attempt += 1) {
    try {
      execFileSync(
        edge,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--disable-sync',
          '--hide-scrollbars',
          '--force-device-scale-factor=3.125',
          '--window-size=794,1123',
          `--user-data-dir=${join(dir, `edge-profile-${form.name}-shot-${attempt}`)}`,
          `--screenshot=${shotPng}`,
          `file:///${join(dir, `${form.name}.html`).replace(/\\/g, '/')}`
        ],
        { timeout: 30_000, stdio: 'ignore' }
      )
    } catch {
      /* checked below */
    }
  }
  if (existsSync(shotPng)) {
    const scanName = form.name.replace('pdf-form', 'scan-form')
    const jpg = join(dir, `${scanName}.jpg`)
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.Drawing; $b = [System.Drawing.Image]::FromFile('${shotPng}'); $c = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; $p = New-Object System.Drawing.Imaging.EncoderParameters 1; $p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 82L; $b.Save('${jpg}', $c, $p); $b.Dispose()`
    ])
    const scanLines = (px) => formLines.map((line) => ({ px, text: line.text, family: form.family, bold: false, words: [] }))
    layout.push({ name: scanName, file: jpg, ext: 'jpg', fromStore: true, family: form.family, bold: false, pt: form.pt, lines: scanLines((form.pt * 300) / 72) })
    const scanDoc = await PDFDocument.create()
    const jpeg = await scanDoc.embedJpg(readFileSync(jpg))
    const scanPage = scanDoc.addPage([595.28, 841.89])
    scanPage.drawImage(jpeg, { x: 0, y: 0, width: 595.28, height: 841.89 })
    const scanPdfName = `pdf-${scanName}`
    const scanPdfFile = join(dir, `${scanPdfName}.pdf`)
    writeFileSync(scanPdfFile, await scanDoc.save())
    layout.push({ name: scanPdfName, file: scanPdfFile, ext: 'pdf', family: form.family, bold: false, pt: form.pt, lines: scanLines(form.pt * LOGICAL) })
  }
  layout.push({
    name: form.name,
    file,
    ext: 'pdf',
    family: form.family,
    bold: false,
    pt: form.pt,
    lines: formLines.map((line) => ({ px: form.pt * LOGICAL, text: line.text, family: form.family, bold: false, words: [] }))
  })
}

// 300 DPI scanned images opened directly (page units are image pixels): 10pt text on off-white paper, a
// table rule under each line and a light blue cell behind the first line, saved as JPEG like a scanner does.
const scans = [
  { name: 'scan-300-malgun', family: 'Malgun Gothic', pt: 10 },
  { name: 'scan-300-batang', family: 'Batang', pt: 10 },
  { name: 'scan-300-malgun-9', family: 'Malgun Gothic', pt: 9 }
]
for (const item of scans) {
  const file = join(dir, `${item.name}.jpg`)
  const draw = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 2480, 3508
$bmp.SetResolution(300, 300)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(246, 245, 241))
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias
$g.PageUnit = [System.Drawing.GraphicsUnit]::Point
$blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(222, 235, 250))
$g.FillRectangle($blue, [single]60, [single]66, [single]420, [single](${item.pt} * 1.9))
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(90, 90, 90)), 0.6
$font = New-Object System.Drawing.Font('${item.family}', ${item.pt}, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Point)
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(30, 30, 30))
$lines = @('${LINES.join("','")}')
for ($i = 0; $i -lt $lines.Count; $i++) {
  $y = 72 + $i * ${item.pt * 3}
  $g.DrawString($lines[$i], $font, $brush, [single]72, [single]$y, [System.Drawing.StringFormat]::GenericTypographic)
  $g.DrawLine($pen, [single]60, [single]($y + ${item.pt} * 1.7), [single]520, [single]($y + ${item.pt} * 1.7))
}
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
$bmp.Save('${file}', $codec, $params)
`
  execFileSync('powershell', ['-NoProfile', '-Command', draw])
  layout.push({
    name: item.name,
    file,
    ext: 'jpg',
    fromStore: true,
    family: item.family,
    bold: false,
    pt: item.pt,
    // 300 DPI: one point is 300/72 pixels.
    lines: LINES.map((text) => ({ px: (item.pt * 300) / 72, text, family: item.family, bold: false, words: [] }))
  })
}

writeFileSync(join(dir, 'layout.json'), JSON.stringify(layout, null, 1))
console.log(`pdf/scan samples: ${cases.length + 1 + scans.length} -> ${dir}`)
