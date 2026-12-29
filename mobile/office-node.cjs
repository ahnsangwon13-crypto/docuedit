// The Office converter inside the Android app. Android's WebView does not allow the threads the engine needs, so the
// app runs this with its own copy of Node. The engine arrives on stdin (see OfficePlugin.java), then one line per file.
const fs = require('fs')
const path = require('path')
const { gunzipSync } = require('zlib')
const { createConverter } = require('@matbee/libreoffice-converter')
const loader = require('./node_modules/@matbee/libreoffice-converter/wasm/loader.cjs')

let held = Buffer.alloc(0)
const source = process.stdin[Symbol.asyncIterator]()

async function more() {
  const { value, done } = await source.next()
  if (done) process.exit(0)
  return value
}

async function line() {
  for (;;) {
    const at = held.indexOf(10)
    if (at >= 0) {
      const text = held.subarray(0, at).toString()
      held = held.subarray(at + 1)
      return text
    }
    held = Buffer.concat([held, await more()])
  }
}

async function take(size) {
  const out = Buffer.allocUnsafe(size)
  let filled = held.copy(out, 0, 0, Math.min(size, held.length))
  held = held.subarray(filled)
  while (filled < size) {
    const piece = await more()
    const used = piece.copy(out, filled, 0, Math.min(piece.length, size - filled))
    if (used < piece.length) held = piece.subarray(used)
    filled += used
  }
  return out
}

const say = (text) => fs.writeSync(1, `@@${text}\n`)
/** Copies only when the bytes share their memory with something else; these are over 100 MB. */
const buffer = (b) => (b.byteLength === b.buffer.byteLength ? b.buffer : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
/** Timings and memory only, for the phone's log. */
const note = (text) => fs.writeSync(1, `${Math.round(process.uptime() * 1000)}ms ${Math.round(process.memoryUsage.rss() / 1e6)}MB ${text}\n`)

async function main() {
  note('node running')
  const files = {}
  for (const { name, size } of JSON.parse(await line())) {
    const packed = await take(size)
    note(`read ${name}`)
    files[name] = gunzipSync(packed)
  }
  note('engine unpacked')
  const wasmBinary = buffer(files['soffice.wasm'])
  let data = buffer(files['soffice.data'])
  const fonts = Object.keys(files)
    .filter((name) => name.endsWith('.ttf'))
    .map((filename) => ({ filename, data: new Uint8Array(files[filename]) }))
  fonts.push({ filename: '../../fontconfig/conf.d/00-korean.conf', data: new Uint8Array(files['korean.conf']) })
  for (const name of Object.keys(files)) delete files[name]
  const converter = await createConverter({
    wasmPath: __dirname,
    fonts,
    onProgress: (progress) => note(progress.message),
    wasmLoader: {
      ...loader,
      createModule: (config) =>
        loader.createModule({
          ...config,
          wasmBinary,
          getPreloadedPackage: () => {
            const once = data
            data = null
            return once
          }
        })
    }
  })
  say('ready')
  for (;;) {
    const job = JSON.parse(await line())
    note('converting')
    try {
      const result = await converter.convert(new Uint8Array(fs.readFileSync(job.input)), { outputFormat: 'pdf', inputFormat: path.extname(job.name).slice(1).toLowerCase() }, job.name)
      fs.writeFileSync(job.output, result.data)
      note('converted')
      say('done')
    } catch (error) {
      say(`failed ${String(error).replace(/\s+/g, ' ').slice(0, 300)}`)
    }
  }
}

main().catch((error) => {
  say(`failed ${String(error?.stack ?? error).replace(/\s+/g, ' ').slice(0, 600)}`)
  process.exit(1)
})
