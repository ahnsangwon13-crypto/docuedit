// Saves a screenshot of the test instance and prints the mode bar and tab names.
import { join } from 'node:path'
import { connect } from './cdp.mjs'

const c = await connect()
const file = join(process.env.TEMP ?? '.', 'docuedit-fontmatch', 'shot.png')
await c.screenshot(file)
console.log(
  await c.evaluate(
    `JSON.stringify({ mode: document.querySelector('.mode-bar')?.textContent, tabs: [...document.querySelectorAll('.doc-tab')].map((e) => e.className + ':' + e.textContent) })`
  )
)
console.log(file)
c.ws.close()
