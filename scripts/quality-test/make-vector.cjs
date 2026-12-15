// Vector A4 PDF with small Korean text, printed by Chromium.
//   npx electron scripts/quality-test/make-vector.cjs [pages]
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('fs')
const { join } = require('path')

const pages = Number(process.argv.find((arg) => /^\d+$/.test(arg)) ?? 20)
const outDir = process.env.QUALITY_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-quality')

const lines = [
  '신청인 성명 홍길동 (생년월일 1980. 01. 01.)',
  '주소 경기도 광명시 광명로14길 25, 101동 703호',
  '연락처 010-1234-5678 / 이메일 hong@example.com',
  '위 사람은 아래와 같이 보조금 지급을 신청합니다.',
  '서울특별시 강남구 테헤란로 123 401동 1203호',
  '신청 금액 금 오십만원정 (₩500,000)'
]

function pageHtml(index) {
  const blocks = [7, 8, 9, 10, 12]
    .map(
      (pt) =>
        `<h3>${pt}pt 본문</h3>` +
        lines.map((line) => `<p style="font-size:${pt}pt">${line}</p>`).join('')
    )
    .join('')
  const table =
    '<table><tr><th>구분</th><th>내용</th><th>금액</th></tr>' +
    [1, 2, 3, 4]
      .map((n) => `<tr><td>항목 ${n}</td><td>사업비 집행 내역 ${n}번 세부 설명</td><td>${n * 125000}원</td></tr>`)
      .join('') +
    '</table>'
  return `<section><h1>보조금 신청서 ${index + 1} / ${pages}</h1>${blocks}${table}</section>`
}

const html = `<!doctype html><meta charset="utf-8"><style>
  @page { size: A4; margin: 0 }
  body { margin: 0; font-family: 'Malgun Gothic', sans-serif; color: #111 }
  section { box-sizing: border-box; width: 210mm; height: 297mm; padding: 18mm 20mm; page-break-after: always; overflow: hidden }
  h1 { font-size: 16pt; margin: 0 0 4mm; border-bottom: 1.2pt solid #000; padding-bottom: 2mm }
  h3 { font-size: 8pt; color: #555; margin: 3mm 0 1mm }
  p { margin: 0.6mm 0 }
  table { border-collapse: collapse; width: 100%; margin-top: 4mm; font-size: 8pt }
  td, th { border: 0.6pt solid #333; padding: 1.2mm 2mm }
</style>${Array.from({ length: pages }, (_, i) => pageHtml(i)).join('')}`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } })
  mkdirSync(outDir, { recursive: true })
  const file = join(outDir, `vector-${pages}.pdf`)
  writeFileSync(file, pdf)
  console.log(`${file} ${(pdf.length / 1024).toFixed(0)}KB`)
  app.quit()
})
