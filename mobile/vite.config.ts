import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { packEngines } from './engines.mjs'

const isolated = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }

const { version } = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as { version: string }

/** Adds the manifest, icons and service worker, which lists the built files it keeps for offline use. */
function appShell(): Plugin {
  const out = resolve(__dirname, 'dist')
  return {
    name: 'app-shell',
    apply: 'build',
    closeBundle() {
      cpSync(resolve(__dirname, 'static'), out, { recursive: true })
      const engineParts = packEngines(out)
      // The .wasm.js cores already contain these.
      for (const name of readdirSync(resolve(out, 'tesseract'))) {
        if (name.endsWith('.wasm')) rmSync(resolve(out, 'tesseract', name))
      }
      const assets = readdirSync(resolve(out, 'assets')).map((name) => `./assets/${name}`)
      const precache = ['./', './manifest.webmanifest', './icon-192.png', './pdf.worker.min.mjs', ...assets]
      const worker = resolve(out, 'sw.js')
      writeFileSync(
        worker,
        readFileSync(worker, 'utf8')
          .replace('__VERSION__', `${version}-${Date.now().toString(36)}`)
          .replace('__PRECACHE__', JSON.stringify(precache))
          .replace('__ENGINE_PARTS__', JSON.stringify(engineParts))
      )
    }
  }
}

/** The Hangul engine is packed into dist/engines; its own reference would add a second, uncompressed copy. */
function noSecondHangulEngine(): Plugin {
  return {
    name: 'no-second-hangul-engine',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('@rhwp/core/rhwp.js')) return
      const own = "new URL('rhwp_bg.wasm', import.meta.url)"
      if (!code.includes(own)) throw new Error('@rhwp/core changed; check its wasm reference')
      return { code: code.replace(own, 'undefined'), map: null }
    }
  }
}

export default defineConfig({
  root: __dirname,
  base: './',
  // pdf.js data and the recognition engine are shared with the desktop app.
  publicDir: resolve(__dirname, '../src/renderer/public'),
  plugins: [noSecondHangulEngine(), react(), appShell()],
  build: { outDir: 'dist', emptyOutDir: true, target: ['es2022', 'safari16.4', 'chrome109'] },
  server: { port: 5173, strictPort: true, fs: { allow: [resolve(__dirname, '..')] } },
  preview: { port: 5173, strictPort: true, headers: isolated }
})
