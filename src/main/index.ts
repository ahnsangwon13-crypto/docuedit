import { join } from 'path'
import { app } from 'electron'
import { disableActiveBundle, resolveActiveBundle } from './bundle'

// A dev or test window must not share userData or bundles with an installed DocuEdit.
if (process.env.DOCUEDIT_USER_DATA) {
  app.setPath('userData', process.env.DOCUEDIT_USER_DATA)
}

function loadBuiltIn(): void {
  delete process.env.DOCUEDIT_BUNDLE_VERSION
  delete process.env.DOCUEDIT_BUNDLE_ROOT
  const builtIn = join(__dirname, 'app.js')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require(builtIn)
}

const useBundles = app.isPackaged || process.env.DOCUEDIT_TEST_BUNDLES === '1'
const active = useBundles ? resolveActiveBundle() : null

if (active) {
  process.env.DOCUEDIT_BUNDLE_VERSION = active.version
  process.env.DOCUEDIT_BUNDLE_ROOT = active.dir
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(active.mainEntry)
  } catch {
    disableActiveBundle()
    loadBuiltIn()
  }
} else {
  loadBuiltIn()
}
