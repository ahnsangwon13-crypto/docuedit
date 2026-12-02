const { copyFileSync, mkdirSync, readdirSync, statSync } = require('fs')
const { join } = require('path')

const root = join(__dirname, '..')
const src = join(root, 'node_modules', 'pdfjs-dist')
const destRoot = join(root, 'src', 'renderer', 'public')

function copyDir(kind) {
  const from = join(src, kind)
  const to = join(destRoot, kind)
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const file = join(from, name)
    if (!statSync(file).isFile()) continue
    copyFileSync(file, join(to, name))
  }
}

copyDir('wasm')
copyDir('iccs')
