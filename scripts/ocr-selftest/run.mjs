import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { decodeImage } from './decode.mjs'
import { scoreImage, scoreBoxes, pct } from './metrics.mjs'

const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const coreDir = join(root, 'src', 'renderer', 'public', 'tesseract')

function parseArgs(argv) {
  const args = { engine: 'legacy', workers: 2, verbose: false, opts: {} }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--verbose' || a === '-v') args.verbose = true
    else if (a === '--engine') args.engine = argv[++i]
    else if (a === '--images') args.images = argv[++i].split(',')
    else if (a === '--dir') args.dir = argv[++i]
    else if (a === '--workers') args.workers = Number(argv[++i])
    else if (a === '--langs') args.langs = argv[++i]
    else if (a === '--langpath') args.langPath = argv[++i]
    else if (a === '--json') args.json = argv[++i]
    else if (a === '--nogzip') args.nogzip = true
    else if (a === '--opt') {
      const [k, v] = argv[++i].split('=')
      args.opts[k] = v
    }
  }
  return args
}

async function buildPool(n, langs, langPath, gzip) {
  const workers = []
  for (let i = 0; i < n; i += 1) {
    workers.push(
      await createWorker(langs, 1, { langPath, corePath: coreDir, gzip, cacheMethod: 'none' })
    )
  }
  return workers
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const dir = args.dir ?? join(os.tmpdir(), 'docuedit-ocr-test')
  const names = args.images ?? JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8').replace(/^\uFEFF/, ''))
  const engines = await import('./engines.mjs')
  const engine = engines.ENGINES[args.engine]
  if (!engine) throw new Error(`unknown engine ${args.engine}; have ${Object.keys(engines.ENGINES).join(', ')}`)
  const langs = args.langs ?? engine.langs ?? 'kor+eng'
  const langPath = args.langPath ?? join(root, 'src', 'renderer', 'public', 'tesseract')

  const pool = await buildPool(Math.min(args.workers, names.length), langs, langPath, !args.nogzip)
  const queue = names.slice()
  const results = []
  const t0 = Date.now()

  async function runSlot(worker) {
    while (queue.length) {
      const name = queue.shift()
      const gtPath = join(dir, `${name}.gt.json`)
      const gt = JSON.parse(readFileSync(gtPath, 'utf8').replace(/^\uFEFF/, ''))
      const imgPath = join(dir, gt.image)
      const rgba = decodeImage(imgPath)
      const started = Date.now()
      let out
      try {
        out = await engine.run(worker, rgba, { ...args.opts, name })
      } catch (error) {
        console.error(`[${name}] ERROR`, error)
        out = { lines: [] }
      }
      const ms = Date.now() - started
      const score = scoreImage(gt.lines, out.lines)
      const boxes = out.words ? scoreBoxes(gt.lines, out.words) : null
      results.push({ name, ms, score, boxes, out })
      process.stderr.write(`done ${name} ${ms}ms\n`)
    }
  }

  await Promise.all(pool.map(runSlot))
  await Promise.all(pool.map((w) => w.terminate()))

  results.sort((a, b) => a.name.localeCompare(b.name))
  console.log(`\n== engine=${args.engine} langs=${langs} opts=${JSON.stringify(args.opts)} (${((Date.now() - t0) / 1000).toFixed(1)}s) ==`)
  console.log('image'.padEnd(18), 'acc'.padStart(7), 'accNS'.padStart(7), 'exact'.padStart(7), 'addr'.padStart(6), 'sp+'.padStart(4), 'sp-'.padStart(4), 'sub'.padStart(4), 'ins'.padStart(4), 'del'.padStart(4), 'box'.padStart(8), 'bErr'.padStart(6), 'ms'.padStart(7))
  const agg = { gtChars: 0, dist: 0, exact: 0, lines: 0, addrExact: 0, addrLines: 0, sp: 0, spd: 0, gtWords: 0, good: 0, matched: 0, errSum: 0 }
  for (const r of results) {
    const t = r.score.total
    const addr = r.score.byKind.address ?? { exact: 0, lines: 0 }
    const b = r.boxes
    console.log(
      r.name.padEnd(18),
      pct(r.score.acc).padStart(7),
      pct(r.score.accNoSpace).padStart(7),
      `${t.exact}/${t.lines}`.padStart(7),
      `${addr.exact}/${addr.lines}`.padStart(6),
      String(t.spaceIns).padStart(4),
      String(t.spaceDel).padStart(4),
      String(t.sub).padStart(4),
      String(t.charIns).padStart(4),
      String(t.charDel).padStart(4),
      (b ? `${b.good}/${b.gtWords}` : '-').padStart(8),
      (b && b.matched ? b.meanErr.toFixed(2) : '-').padStart(6),
      String(r.ms).padStart(7)
    )
    agg.gtChars += t.gtChars
    agg.dist += t.dist
    agg.exact += t.exact
    agg.lines += t.lines
    agg.addrExact += addr.exact
    agg.addrLines += addr.lines
    agg.sp += t.spaceIns
    agg.spd += t.spaceDel
    if (b) {
      agg.gtWords += b.gtWords
      agg.good += b.good
      agg.matched += b.matched
      agg.errSum += b.meanErr * b.matched
    }
    if (args.verbose) {
      for (const d of r.score.details) {
        if (d.exact && d.kind !== 'address') continue
        console.log(`   ${d.exact ? 'OK ' : 'XX '}${d.id.padEnd(13)} GT : ${d.gt}`)
        if (!d.exact) console.log(`   ${' '.repeat(16)} HYP: ${d.hyp}`)
      }
      if (r.score.extra.length) console.log(`   extra lines: ${JSON.stringify(r.score.extra)}`)
      if (b) for (const x of b.bad) console.log(`   BOX ${x.line} ${x.text} err=${x.err}em gt=${x.gt} got=${x.got}`)
    }
  }
  console.log(
    'TOTAL'.padEnd(18),
    pct(1 - agg.dist / agg.gtChars).padStart(7),
    ''.padStart(7),
    `${agg.exact}/${agg.lines}`.padStart(7),
    `${agg.addrExact}/${agg.addrLines}`.padStart(6),
    String(agg.sp).padStart(4),
    String(agg.spd).padStart(4),
    ''.padStart(14),
    (agg.gtWords ? `${agg.good}/${agg.gtWords}` : '-').padStart(8),
    (agg.matched ? (agg.errSum / agg.matched).toFixed(2) : '-').padStart(6)
  )
  if (args.json) {
    writeFileSync(args.json, JSON.stringify(results.map((r) => ({ name: r.name, ms: r.ms, score: r.score })), null, 1))
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

