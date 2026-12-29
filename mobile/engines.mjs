import { buildSync } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

/** Cloudflare Pages takes files up to 25 MB. */
const PIECE = 20 * 1024 * 1024

const SANS = ['맑은 고딕', 'Malgun Gothic', '돋움', 'Dotum', '돋움체', 'DotumChe', '굴림', 'Gulim', '굴림체', 'GulimChe', '함초롬돋움', 'HCR Dotum', '나눔고딕']
const SERIF = ['바탕', 'Batang', '바탕체', 'BatangChe', '궁서', 'Gungsuh', '함초롬바탕', 'HCR Batang', '나눔명조']
const rules = (names, to) =>
  names
    .map((name) => `<match target="pattern"><test name="family" qual="any"><string>${name}</string></test><edit name="family" mode="assign" binding="same"><string>${to}</string></edit></match>`)
    .join('')
/** Common Korean fonts are not free to ship, so documents using them get the closest Nanum font. */
const FONT_RULES = `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig>${rules(SANS, 'NanumGothic')}${rules(SERIF, 'NanumMyeongjo')}</fontconfig>`

/**
 * Packs the document engines into dist/engines and returns the names of the packed pieces. Pieces are named .bin
 * because Android unpacks .gz files, and carry a hash so a new release does not download unchanged ones again.
 */
export function packEngines(out) {
  const here = import.meta.dirname
  const office = resolve(here, 'node_modules/@matbee/libreoffice-converter')
  const dir = join(out, 'engines')
  mkdirSync(dir, { recursive: true })
  const list = {}
  const pack = (name, plain) => {
    const hash = createHash('sha256').update(plain).digest('hex').slice(0, 10)
    const cached = join(tmpdir(), `docuedit-engine-${hash}.gz`)
    if (!existsSync(cached)) writeFileSync(cached, gzipSync(plain, { level: 9 }))
    const packed = readFileSync(cached)
    const parts = []
    for (let at = 0; at < packed.length; at += PIECE) {
      parts.push(`${name}.${hash}.${parts.length}.bin`)
      writeFileSync(join(dir, parts.at(-1)), packed.subarray(at, at + PIECE))
    }
    list[name] = { bytes: plain.length, packed: packed.length, parts }
  }
  pack('rhwp.wasm', readFileSync(resolve(here, 'node_modules/@rhwp/core/rhwp_bg.wasm')))
  pack('soffice.wasm', readFileSync(join(office, 'wasm/soffice.wasm')))
  pack('soffice.data', readFileSync(join(office, 'wasm/soffice.data')))
  for (const font of ['NanumGothic-Regular.ttf', 'NanumGothic-Bold.ttf', 'NanumMyeongjo-Regular.ttf']) pack(font, readFileSync(resolve(here, 'fonts', font)))
  pack('korean.conf', Buffer.from(FONT_RULES))

  // By default the engine starts its own main() on a second thread while the converter starts the engine from the
  // first one. The two can end up waiting for each other for good, which happened in up to half of the starts.
  // The converter does not need main(), so it is not run. Threads are woken with messages, because
  // Atomics.waitAsync sometimes loses a wake-up.
  const patches = [
    ['var shouldRunNow=true;', 'var shouldRunNow=false;'],
    ['if(typeof Atomics.waitAsync==="function"){', 'if(false){']
  ]
  for (const name of ['soffice.js', 'soffice.cjs']) {
    let text = readFileSync(join(office, 'wasm', name), 'utf8')
    for (const [from, to] of patches) {
      if (text.split(from).length !== 2) throw new Error(`${name} changed; check the start patches`)
      text = text.replace(from, to)
    }
    writeFileSync(join(dir, name), text)
  }
  for (const name of ['soffice.worker.js', 'soffice.worker.cjs']) copyFileSync(join(office, 'wasm', name), join(dir, name))
  // This worker otherwise takes the end of main() as the sign that the engine is loaded.
  const browser = readFileSync(join(office, 'dist/browser.worker.global.js'), 'utf8')
  const loaded = 'self.Module&&self.Module.calledRun'
  if (!browser.includes(loaded)) throw new Error('browser.worker.global.js changed')
  writeFileSync(join(dir, 'browser.worker.js'), browser)
  buildSync({
    entryPoints: [resolve(here, 'office-node.cjs')],
    outfile: join(dir, 'office-node.cjs'),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'cjs',
    external: ['sharp', './soffice.cjs'],
    logLevel: 'error'
  })
  copyFileSync(resolve(here, 'fonts/OFL.txt'), join(dir, 'NanumFonts-OFL.txt'))
  copyFileSync(resolve(here, 'node_modules/@rhwp/core/LICENSE'), join(dir, 'rhwp-LICENSE.txt'))
  copyFileSync(resolve(here, 'ENGINES-NOTICE.txt'), join(dir, 'NOTICE.txt'))
  writeFileSync(join(dir, 'engines.json'), JSON.stringify(list))
  return Object.values(list).flatMap((item) => item.parts)
}
