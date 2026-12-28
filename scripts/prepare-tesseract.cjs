process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const { copyFileSync, mkdirSync, existsSync, statSync, openSync, readSync, closeSync, unlinkSync } = require('fs')
const { join } = require('path')
const https = require('https')

const root = join(__dirname, '..')
const dest = join(root, 'src', 'renderer', 'public', 'tesseract')

mkdirSync(dest, { recursive: true })

function copy(from, name) {
  const to = join(dest, name)
  copyFileSync(from, to)
}

copy(join(root, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js'), 'worker.min.js')
// ocr.ts runs with OEM=1 (LSTM only, legacyCore: false), so only the LSTM + SIMD-LSTM cores are needed.
for (const unused of [
  'tesseract-core.wasm.js',
  'tesseract-core-simd.wasm.js',
  'tesseract-core.wasm',
  'tesseract-core-simd.wasm'
]) {
  const stale = join(dest, unused)
  if (existsSync(stale)) unlinkSync(stale)
}
for (const name of [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-lstm.wasm',
  'tesseract-core-simd-lstm.wasm'
]) {
  const from = join(root, 'node_modules', 'tesseract.js-core', name)
  if (existsSync(from)) copy(from, name)
}

const langs = [
  {
    name: 'eng.traineddata.gz',
    minSize: 1_000_000,
    urls: [
      'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
      'https://unpkg.com/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz'
    ]
  },
  {
    name: 'kor.traineddata.gz',
    minSize: 2_500_000,
    urls: [
      'https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0_best/kor.traineddata.gz',
      'https://github.com/naptha/tessdata/raw/gh-pages/4.0.0_best/kor.traineddata.gz',
      'https://cdn.jsdelivr.net/npm/@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz',
      'https://unpkg.com/@tesseract.js-data/kor@1.0.0/4.0.0_best_int/kor.traineddata.gz'
    ]
  }
]

function isGzipFile(path) {
  if (!existsSync(path)) return false
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(2)
    const n = readSync(fd, buf, 0, 2, 0)
    return n >= 2 && buf[0] === 0x1f && buf[1] === 0x8b
  } finally {
    closeSync(fd)
  }
}

function download(url, to) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { rejectUnauthorized: false, headers: { 'User-Agent': 'DocuEdit' } },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          download(res.headers.location, to).then(resolve, reject)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`${url} -> ${res.statusCode}`))
          return
        }
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          require('fs').writeFileSync(to, Buffer.concat(chunks))
          resolve()
        })
      }
    )
    req.on('error', reject)
  })
}

async function ensureLang(lang) {
  const to = join(dest, lang.name)
  const minSize = lang.minSize || 1000
  if (existsSync(to) && isGzipFile(to) && statSync(to).size >= minSize) return
  let lastError = null
  const tmp = `${to}.tmp`
  for (const url of lang.urls) {
    try {
      await download(url, tmp)
      if (existsSync(tmp) && isGzipFile(tmp) && statSync(tmp).size >= minSize) {
        copyFileSync(tmp, to)
        unlinkSync(tmp)
        return
      }
      if (existsSync(tmp) && isGzipFile(tmp) && statSync(tmp).size > 1000 && !existsSync(to)) {
        copyFileSync(tmp, to)
      }
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch (error) {
      lastError = error
      if (existsSync(tmp)) unlinkSync(tmp)
    }
  }
  if (existsSync(to) && isGzipFile(to) && statSync(to).size > 1000) return
  throw lastError || new Error(`${lang.name} 내려받기 실패`)
}

async function main() {
  for (const lang of langs) await ensureLang(lang)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
