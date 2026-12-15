// Drives a DocuEdit dev instance through 수정하기 on the generated samples and checks the font family,
// weight and size each edit box opens with.
//
//   powershell -File scripts/fontmatch-test/make-samples.ps1
//   npm run build
//   $env:DOCUEDIT_USER_DATA="$env:TEMP\docuedit-devdata"; npx electron . --remote-debugging-port=9334 <every PNG in %TEMP%\docuedit-fontmatch>
//   node scripts/fontmatch-test/run.mjs [sample-name]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect, sleep } from './cdp.mjs'

const dir = process.env.FONTMATCH_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-fontmatch')
const layout = JSON.parse(readFileSync(join(dir, 'layout.json'), 'utf8').replace(/^\uFEFF/, ''))
const only = process.argv[2]
const c = await connect()
const logs = []
const sizeLogs = []
c.on((msg) => {
  if (msg.method !== 'Runtime.consoleAPICalled') return
  const text = msg.params.args.map((arg) => arg.value ?? '').join(' ')
  if (text.startsWith('[fontMatch]')) logs.push(JSON.parse(text.slice('[fontMatch]'.length)))
  if (text.startsWith('[fontMatch:size]')) sizeLogs.push(JSON.parse(text.slice('[fontMatch:size]'.length)))
})
await c.send('Runtime.enable')
// Otherwise a press-and-move over selected text starts a native drag that blocks further input.
await c.send('Input.setInterceptDrags', { enabled: true })

const js = (fn, ...args) => c.evaluate(`(${fn})(${args.map((arg) => JSON.stringify(arg)).join(',')})`)

async function selectTab(name) {
  const ok = await js((tab) => {
    const el = [...document.querySelectorAll('.doc-tab')].find((item) => item.querySelector('.doc-tab-name')?.textContent === tab)
    el?.querySelector('.doc-tab-name')?.click()
    return Boolean(el)
  }, name)
  if (!ok) throw new Error(`tab ${name} not found`)
  await sleep(400)
}

async function redactTool() {
  await js(() => {
    const button = [...document.querySelectorAll('.tb-btn')].find((item) => item.textContent?.trim() === '수정하기')
    if (button && !button.classList.contains('active')) button.click()
  })
  await sleep(200)
}

const stage = () => js(() => document.querySelector('.stage-inner').getBoundingClientRect().toJSON())

async function toClient(x, y, pageWidth) {
  const r = await stage()
  const s = r.width / pageWidth
  return { x: r.left + x * s, y: r.top + y * s, scale: s }
}

async function waitOcr(word, pageWidth) {
  for (let i = 0; i < 120; i += 1) {
    const p = await toClient(word.x + word.width / 2, word.y + word.height * 0.55, pageWidth)
    await c.mouse('mouseMoved', p.x, p.y, { button: 'none' })
    await sleep(100)
    if (await js(() => Boolean(document.querySelector('.hit-text')))) return
    await sleep(400)
  }
  throw new Error('OCR did not finish')
}

async function readBox(pageWidth) {
  return js((width) => {
    const inner = document.querySelector('.stage-inner')
    const r = inner.getBoundingClientRect()
    const s = r.width / width
    const area = document.querySelector('textarea.overlay-text:focus') ?? document.querySelector('textarea.overlay-text')
    if (!area) return null
    const style = getComputedStyle(area)
    const host = area.closest('[data-overlay-id]') ?? area.parentElement
    const hostRect = host.getBoundingClientRect()
    const erases = [...inner.querySelectorAll('.overlay-erase, [class*="erase"]')].map((el) => el.getBoundingClientRect())
    const page = (rect) => ({ x: (rect.left - r.left) / s, y: (rect.top - r.top) / s, width: rect.width / s, height: rect.height / s })
    return {
      text: area.value,
      family: style.fontFamily.split(',')[0].replace(/"/g, '').trim(),
      bold: Number(style.fontWeight) >= 600,
      size: parseFloat(style.fontSize) / s,
      box: page(hostRect),
      erase: erases.map(page)
    }
  }, pageWidth)
}

async function settle() {
  const before = logs.length
  for (let i = 0; i < 30 && logs.length === before; i += 1) await sleep(100)
  await sleep(250)
  return logs.length > before ? logs[logs.length - 1] : null
}

async function cancel() {
  await c.key('Escape', 'Escape', 27)
  await sleep(250)
}

/** The shown page item (page coordinates, OCR words), read from PageCanvas's React hooks. */
async function currentPage() {
  return js(() => {
    const el = document.querySelector('.stage-inner')
    const key = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
    for (let fiber = key ? el[key] : null; fiber; fiber = fiber.return) {
      if (typeof fiber.type !== 'function') continue
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const value = hook.memoizedState
        if (value && typeof value === 'object' && 'imageUrl' in value && 'overlays' in value) {
          return { id: value.id, width: value.width, height: value.height, ocrSource: value.ocrSource, ocrWords: value.ocrWords ?? null }
        }
      }
    }
    return null
  })
}

/** PDF samples: word boxes come from the app (text layer or OCR), matched to the known line texts. */
async function pdfLines(sample) {
  let page = null
  for (let i = 0; i < 120; i += 1) {
    page = await currentPage()
    if (page?.ocrWords?.length) break
    await sleep(500)
  }
  if (!page?.ocrWords?.length) throw new Error(`${sample.name}: no words`)
  sample.pageWidth = page.width
  sample.ocrSource = page.ocrSource
  const words = page.ocrWords
  return sample.lines
    .map((line) => {
      const first = line.text.split(' ')[0]
      const start = words.findIndex((word) => word.text === first)
      if (start < 0) return null
      const row = words.filter((word) => Math.abs(word.y + word.height / 2 - (words[start].y + words[start].height / 2)) < words[start].height * 0.5)
      return { ...line, words: row.map((word) => ({ text: word.text, x: word.x, y: word.y, width: word.width, height: word.height })) }
    })
    .filter(Boolean)
}

const PAGE_WIDTH = 1000
// The image from the bug report (Malgun Gothic 28pt = 37.3px, drawn by GDI+ at 60,60), if present.
const reportImage = join(process.env.TEMP ?? '.', 'docuedit-sample.png')
const samples = [
  ...layout,
  {
    name: 'docuedit-sample',
    family: 'Malgun Gothic',
    bold: false,
    lines: [
      {
        px: 37.3,
        words: [
          { text: '신청인', x: 68, y: 66, width: 108, height: 37 },
          { text: '성명', x: 190, y: 66, width: 72, height: 37 },
          { text: '홍길동', x: 276, y: 66, width: 110, height: 37 }
        ]
      }
    ],
    optional: reportImage
  }
]
const rows = []
for (const sample of samples) {
  if (only && sample.name !== only) continue
  try {
    await selectTab(`${sample.name}.${sample.ext ?? 'png'}`)
  } catch (error) {
    if (sample.optional || only === undefined) {
      console.error(`.. skip ${sample.name}: ${error.message}`)
      continue
    }
    throw error
  }
  // A box left open by an earlier run puts its format bar over the first line.
  await cancel()
  await redactTool()
  if (sample.ext === 'pdf' || sample.fromStore) sample.lines = await pdfLines(sample)
  const PAGE_WIDTH = sample.pageWidth ?? 1000
  await waitOcr(sample.lines[0].words[0], PAGE_WIDTH)
  for (const line of sample.lines) {
    const cases = line.words.map((word) => ({ label: word.text, words: [word], whole: word }))
    for (const word of line.words) {
      const chars = Array.from(word.text)
      if (chars.length < 3 && !(word === line.words[line.words.length - 1] && chars.length >= 2)) continue
      const step = word.width / chars.length
      const mid = Math.floor(chars.length / 2)
      cases.push({ label: `${chars[mid]}(in ${word.text})`, words: [{ ...word, x: word.x + step * mid, width: step }], whole: word, char: chars[mid] })
    }
    cases.push({ label: line.words.map((word) => word.text).join(' '), words: line.words, drag: true })
    for (const item of cases) {
      await redactTool()
      sizeLogs.length = 0
      const first = item.words[0]
      const last = item.words[item.words.length - 1]
      const cy = first.y + first.height * 0.55
      if (item.drag) {
        const a = await toClient(first.x + 3, cy, PAGE_WIDTH)
        const b = await toClient(last.x + last.width - 3, cy, PAGE_WIDTH)
        await c.drag(a.x, a.y, b.x, b.y)
      } else {
        const p = await toClient(first.x + first.width / 2, cy, PAGE_WIDTH)
        await c.click(p.x, p.y)
      }
      const log = await settle()
      const box = await readBox(PAGE_WIDTH)
      if (!box) {
        rows.push({ sample: sample.name, label: item.label, error: 'no edit box' })
        await cancel()
        continue
      }
      const glyph = item.char && box.text === item.char ? last : item.whole ?? last
      const glyphRight = glyph.x + glyph.width
      const eraseRight = Math.max(...box.erase.map((rect) => rect.x + rect.width), 0)
      rows.push({
        sample: sample.name,
        source: sample.ocrSource,
        expectFamily: line.family ?? sample.family,
        expectBold: line.bold ?? sample.bold,
        expectPx: line.px,
        label: item.label,
        text: box.text,
        family: box.family,
        bold: box.bold,
        size: Math.round(box.size * 10) / 10,
        boxOver: Math.round(box.box.x + box.box.width - glyphRight),
        eraseOver: Math.round(eraseRight - glyphRight),
        sizing: sizeLogs.length ? sizeLogs[sizeLogs.length - 1] : null,
        log: log && { best: log.best, confident: log.confident, ink: log.inkRatio, top: log.top?.slice(0, 3), words: log.words, perSize: log.perSize, mode: log.lineMode, ms: log.ms }
      })
      const row = rows[rows.length - 1]
      console.error(`.. ${sample.name} ${item.label}: ${row.family}${row.bold ? ' bold' : ''} ${row.size}`)
      if (sample.name === 'docuedit-sample' && item.char === '길' && process.env.FONTMATCH_SHOT) {
        await c.screenshot(process.env.FONTMATCH_SHOT)
      }
      await cancel()
    }
  }
}

// Every Malgun regular case must match exactly; the other fonts are reported. A click that opens no box
// means OCR found no word there, which is not a font matching result.
const fail = []
for (const row of rows) {
  if (row.error) continue
  row.ok = row.family === row.expectFamily && row.bold === row.expectBold && Math.abs(row.size - row.expectPx) <= row.expectPx * 0.1
  if (!row.ok && row.expectFamily === 'Malgun Gothic' && !row.expectBold) fail.push(row)
}
for (const row of rows) {
  const got = row.error ?? `${row.family}${row.bold ? ' bold' : ''} ${row.size}`
  const extra = row.error ? '' : `  box+${row.boxOver} erase+${row.eraseOver}${row.log ? ` [${row.log.best} ink ${row.log.ink} ${row.log.ms}ms]` : ''}`
  console.log(`${row.error ? '--' : row.ok ? 'OK' : 'XX'} ${row.sample.padEnd(15)} ${String(row.label).padEnd(24)} ${got}${extra}`)
}
writeFileSync(join(dir, 'result.json'), JSON.stringify(rows, null, 1))
console.log(
  `${rows.length} cases, ${rows.filter((row) => row.ok).length} exact, ${rows.filter((row) => row.error).length} without an OCR word, malgun failures: ${fail.length}`
)
c.ws.close()
process.exit(fail.length ? 1 : 0)
