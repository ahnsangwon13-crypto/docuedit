import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { useUnpackedOcrData } from '../../src/renderer/src/lib/ocr'
import App from './App'
import { isApp } from './deliver'
import './styles.css'

if (isApp) useUnpackedOcrData()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// The Android app already carries every file.
if (!isApp && import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').catch(() => undefined)
}
