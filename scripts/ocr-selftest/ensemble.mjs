import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { editOps } from './metrics.mjs'
const dir = join(os.tmpdir(), 'docuedit-ocr-test', 'runs')
const files = (process.argv[2] ? process.argv[2].split(',') : readdirSync(dir).filter(f => f.startsWith('hangul-s'))).map(f => f.endsWith('.json') ? f : f + '.json')
const runs = files.map(f => ({ f, data: JSON.parse(readFileSync(join(dir, f), 'utf8')) }))
const byKey = new Map()
for (const run of runs) for (const img of run.data) for (const d of img.score.details) {
  const key = img.name + '|' + d.id
  if (!byKey.has(key)) byKey.set(key, { gt: d.gt, cands: [] })
  byKey.get(key).cands.push(d.hyp)
}
let n = 0, oracle = 0, maj = 0, majChars = 0, gtChars = 0, majDist = 0
const perRun = runs.map(() => 0)
for (const [, v] of byKey) {
  n += 1
  gtChars += v.gt.length
  const counts = new Map()
  v.cands.forEach((c, i) => { counts.set(c, (counts.get(c) || 0) + 1); if (c === v.gt) perRun[i] += 1 })
  if (v.cands.includes(v.gt)) oracle += 1
  let best = null, bestN = 0
  for (const [c, k] of counts) if (k > bestN || (k === bestN && c.length > (best?.length ?? 0))) { best = c; bestN = k }
  if (best === v.gt) maj += 1
  majDist += editOps(v.gt, best ?? '').dist
}
console.log('runs', files.join(' '))
console.log('lines', n, 'perRun exact', perRun.join(','), 'oracle', oracle, 'majority', maj, 'majorityCharAcc', ((1 - majDist / gtChars) * 100).toFixed(2) + '%')
