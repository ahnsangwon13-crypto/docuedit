import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    // Bundle all npm dependencies into out/main/app.js so lightweight updates loaded from %APPDATA%\bundles never hit MODULE_NOT_FOUND.
    plugins: [externalizeDepsPlugin({ exclude: ['mammoth', 'jszip', 'pdf-lib'] })],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          app: resolve(__dirname, 'src/main/app.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    optimizeDeps: {
      include: ['pdfjs-dist/legacy/build/pdf.mjs']
    },
    plugins: [react()]
  }
})
