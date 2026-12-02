const isSpace = (ch) => ch === ' '

export function normalizeLine(text) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
}

export function stripSpaces(text) {
  return text.replace(/\s+/g, '')
}

export function editOps(gt, hyp) {
  const n = gt.length
  const m = hyp.length
  const d = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = 0; i <= n; i += 1) d[i][0] = i
  for (let j = 0; j <= m; j += 1) d[0][j] = j
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const sub = d[i - 1][j - 1] + (gt[i - 1] === hyp[j - 1] ? 0 : 1)
      d[i][j] = Math.min(sub, d[i - 1][j] + 1, d[i][j - 1] + 1)
    }
  }
  const ops = { dist: d[n][m], sub: 0, charIns: 0, charDel: 0, spaceIns: 0, spaceDel: 0 }
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (gt[i - 1] === hyp[j - 1] ? 0 : 1)) {
      if (gt[i - 1] !== hyp[j - 1]) ops.sub += 1
      i -= 1
      j -= 1
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      if (isSpace(hyp[j - 1])) ops.spaceIns += 1
      else ops.charIns += 1
      j -= 1
    } else {
      if (isSpace(gt[i - 1])) ops.spaceDel += 1
      else ops.charDel += 1
      i -= 1
    }
  }
  return ops
}

function similarity(a, b) {
  const x = stripSpaces(a)
  const y = stripSpaces(b)
  const len = Math.max(x.length, y.length, 1)
  return 1 - editOps(x, y).dist / len
}

export function matchLines(gtLines, hypLines) {
  const used = new Set()
  const pairs = []
  for (const gt of gtLines) {
    let best = -1
    let bestSim = 0.3
    for (let k = 0; k < hypLines.length; k += 1) {
      if (used.has(k)) continue
      const sim = similarity(gt.text, hypLines[k].text)
      if (sim > bestSim) {
        bestSim = sim
        best = k
      }
    }
    if (best >= 0) used.add(best)
    pairs.push({ gt, hyp: best >= 0 ? hypLines[best].text : '' })
  }
  const extra = hypLines.filter((_, k) => !used.has(k)).map((l) => l.text)
  return { pairs, extra }
}

export function scoreImage(gtLines, hypLines) {
  const { pairs, extra } = matchLines(gtLines, hypLines)
  const total = { gtChars: 0, dist: 0, gtNoSpace: 0, distNoSpace: 0, sub: 0, charIns: 0, charDel: 0, spaceIns: 0, spaceDel: 0, exact: 0, lines: 0 }
  const byKind = {}
  const details = []
  for (const { gt, hyp } of pairs) {
    const g = normalizeLine(gt.text)
    const h = normalizeLine(hyp)
    const ops = editOps(g, h)
    const nsOps = editOps(stripSpaces(g), stripSpaces(h))
    total.gtChars += g.length
    total.dist += ops.dist
    total.gtNoSpace += stripSpaces(g).length
    total.distNoSpace += nsOps.dist
    total.sub += ops.sub
    total.charIns += ops.charIns
    total.charDel += ops.charDel
    total.spaceIns += ops.spaceIns
    total.spaceDel += ops.spaceDel
    total.lines += 1
    const exact = g === h
    if (exact) total.exact += 1
    const kind = gt.kind
    byKind[kind] ??= { gtChars: 0, dist: 0, exact: 0, lines: 0 }
    byKind[kind].gtChars += g.length
    byKind[kind].dist += ops.dist
    byKind[kind].lines += 1
    if (exact) byKind[kind].exact += 1
    details.push({ id: gt.id, kind, gt: g, hyp: h, exact, dist: ops.dist, spaceErr: ops.spaceIns + ops.spaceDel })
  }
  return {
    acc: 1 - total.dist / Math.max(1, total.gtChars),
    accNoSpace: 1 - total.distNoSpace / Math.max(1, total.gtNoSpace),
    total,
    byKind,
    details,
    extra
  }
}

export function scoreBoxes(gtLines, words) {
  let gtWords = 0
  let matched = 0
  let good = 0
  let errSum = 0
  const bad = []
  for (const line of gtLines) {
    if (!line.words || !line.em) continue
    const lineY = line.leftMid[1]
    const candidates = words.filter((w) => Math.abs(w.y + w.height / 2 - lineY) <= Math.max(line.height, line.em) * 0.75)
    const taken = new Set()
    for (const gw of line.words) {
      gtWords += 1
      const text = gw.text.normalize('NFC')
      let best = -1
      let bestDist = Infinity
      candidates.forEach((w, idx) => {
        if (taken.has(idx) || w.text.normalize('NFC') !== text) return
        const dist = Math.abs(w.x - gw.x0)
        if (dist < bestDist) {
          bestDist = dist
          best = idx
        }
      })
      if (best < 0) continue
      taken.add(best)
      matched += 1
      const w = candidates[best]
      const err = (Math.abs(w.x - gw.x0) + Math.abs(w.x + w.width - gw.x1)) / 2 / line.em
      errSum += err
      if (err < 0.3) good += 1
      else bad.push({ line: line.id, text, err: Number(err.toFixed(2)), gt: [gw.x0, gw.x1], got: [Math.round(w.x), Math.round(w.x + w.width)] })
    }
  }
  return { gtWords, matched, good, meanErr: matched ? errSum / matched : NaN, bad }
}

export function pct(x) {
  return `${(x * 100).toFixed(1)}%`
}
