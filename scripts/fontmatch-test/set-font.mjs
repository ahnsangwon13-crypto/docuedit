// Sets the remembered font family (as a user who last picked it would have), or clears it.
//   node scripts/fontmatch-test/set-font.mjs NanumBarunGothicOTF
import { connect } from './cdp.mjs'

const c = await connect()
const family = process.argv[2]
const value = await c.evaluate(
  family
    ? `localStorage.setItem('docuedit.lastFontFamily', ${JSON.stringify(family)}), localStorage.getItem('docuedit.lastFontFamily')`
    : `localStorage.removeItem('docuedit.lastFontFamily'), localStorage.getItem('docuedit.lastFontFamily')`
)
console.log('lastFontFamily =', value)
c.ws.close()
