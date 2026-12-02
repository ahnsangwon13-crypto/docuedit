import { mkdirSync, existsSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import https from 'node:https'

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const out = join(os.tmpdir(), 'docuedit-ocr-test', 'models')

const MODELS = [
  { dir: 'best', name: 'kor.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_best/raw/main/kor.traineddata' },
  { dir: 'best', name: 'eng.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_best/raw/main/eng.traineddata' },
  { dir: 'best', name: 'Hangul.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_best/raw/main/script/Hangul.traineddata' },
  { dir: 'std', name: 'kor.traineddata', url: 'https://github.com/tesseract-ocr/tessdata/raw/main/kor.traineddata' },
  { dir: 'std', name: 'eng.traineddata', url: 'https://github.com/tesseract-ocr/tessdata/raw/main/eng.traineddata' },
  { dir: 'fast', name: 'kor.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/kor.traineddata' },
  { dir: 'fast', name: 'eng.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata' },
  { dir: 'fast', name: 'Hangul.traineddata', url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/script/Hangul.traineddata' }
]

function download(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { rejectUnauthorized: false, headers: { 'User-Agent': 'DocuEdit' } }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          download(new URL(res.headers.location, url).toString()).then(resolve, reject)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`${url} -> ${res.statusCode}`))
          return
        }
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve(Buffer.concat(chunks)))
      })
      .on('error', reject)
  })
}

for (const m of MODELS) {
  const dir = join(out, m.dir)
  mkdirSync(dir, { recursive: true })
  const to = join(dir, m.name)
  if (existsSync(to) && statSync(to).size > 100000) {
    console.log('have', m.dir, m.name, statSync(to).size)
    continue
  }
  try {
    const buf = await download(m.url)
    writeFileSync(to, buf)
    console.log('got ', m.dir, m.name, buf.length)
  } catch (e) {
    console.log('FAIL', m.dir, m.name, String(e.message))
  }
}
