// src/renderer/src/lib/ocrImage.ts
function rgbaToGray(src) {
  const { width, height } = src;
  const out = new Uint8ClampedArray(width * height);
  const px = src.data;
  for (let i = 0, j = 0; j < out.length; i += 4, j += 1) {
    const a = px[i + 3] / 255;
    const r = px[i] * a + 255 * (1 - a);
    const g = px[i + 1] * a + 255 * (1 - a);
    const b = px[i + 2] * a + 255 * (1 - a);
    out[j] = r * 0.299 + g * 0.587 + b * 0.114 + 0.5;
  }
  return { width, height, data: out };
}
function sinc(x) {
  if (x === 0) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
}
function cubic(x, b, c) {
  const ax = Math.abs(x);
  if (ax < 1) {
    return ((12 - 9 * b - 6 * c) * ax * ax * ax + (-18 + 12 * b + 6 * c) * ax * ax + (6 - 2 * b)) / 6;
  }
  if (ax < 2) {
    return ((-b - 6 * c) * ax * ax * ax + (6 * b + 30 * c) * ax * ax + (-12 * b - 48 * c) * ax + (8 * b + 24 * c)) / 6;
  }
  return 0;
}
function kernelOf(kind) {
  switch (kind) {
    case "bilinear":
      return { support: 1, fn: (x) => Math.max(0, 1 - Math.abs(x)) };
    case "mitchell":
      return { support: 2, fn: (x) => cubic(x, 1 / 3, 1 / 3) };
    case "catmull":
      return { support: 2, fn: (x) => cubic(x, 0, 0.5) };
    default:
      return { support: 3, fn: (x) => Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0 };
  }
}
function buildWeights(srcLen, dstLen, kind) {
  const { support: baseSupport, fn } = kernelOf(kind);
  const scale = srcLen / dstLen;
  const filterScale = Math.max(1, scale);
  const support = baseSupport * filterScale;
  const stride = Math.ceil(support) * 2 + 2;
  const start = new Int32Array(dstLen);
  const count = new Int32Array(dstLen);
  const values = new Float32Array(dstLen * stride);
  for (let i = 0; i < dstLen; i += 1) {
    const center = (i + 0.5) * scale;
    let lo = Math.floor(center - support + 0.5);
    let hi = Math.floor(center + support + 0.5);
    if (lo < 0) lo = 0;
    if (hi > srcLen) hi = srcLen;
    const n = Math.max(1, hi - lo);
    let sum = 0;
    for (let k = 0; k < n; k += 1) {
      const w = fn((lo + k - center + 0.5) / filterScale);
      values[i * stride + k] = w;
      sum += w;
    }
    if (sum === 0) {
      values[i * stride] = 1;
      sum = 1;
    }
    for (let k = 0; k < n; k += 1) values[i * stride + k] /= sum;
    start[i] = Math.min(lo, srcLen - 1);
    count[i] = n;
  }
  return { start, count, stride, values };
}
function resizeGray(src, dstW, dstH, kind = "lanczos3") {
  const w = Math.max(1, Math.round(dstW));
  const h = Math.max(1, Math.round(dstH));
  if (w === src.width && h === src.height) return { width: w, height: h, data: new Uint8ClampedArray(src.data) };
  const hw = buildWeights(src.width, w, kind);
  const vw = buildWeights(src.height, h, kind);
  const tmp = new Float32Array(w * src.height);
  const s = src.data;
  for (let y = 0; y < src.height; y += 1) {
    const row = y * src.width;
    const outRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const from = hw.start[x];
      const n = hw.count[x];
      const base = x * hw.stride;
      let acc = 0;
      for (let k = 0; k < n; k += 1) acc += s[row + from + k] * hw.values[base + k];
      tmp[outRow + x] = acc;
    }
  }
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y += 1) {
    const from = vw.start[y];
    const n = vw.count[y];
    const base = y * vw.stride;
    const outRow = y * w;
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let k = 0; k < n; k += 1) acc += tmp[(from + k) * w + x] * vw.values[base + k];
      out[outRow + x] = acc + 0.5;
    }
  }
  return { width: w, height: h, data: out };
}
function padGray(src, pad, fill = 255) {
  if (pad <= 0) return src;
  const w = src.width + pad * 2;
  const h = src.height + pad * 2;
  const out = new Uint8ClampedArray(w * h);
  out.fill(fill);
  for (let y = 0; y < src.height; y += 1) {
    out.set(src.data.subarray(y * src.width, (y + 1) * src.width), (y + pad) * w + pad);
  }
  return { width: w, height: h, data: out };
}
function encodePgm(img) {
  const header = `P5
${img.width} ${img.height}
255
`;
  const out = new Uint8Array(header.length + img.data.length);
  for (let i = 0; i < header.length; i += 1) out[i] = header.charCodeAt(i);
  out.set(img.data, header.length);
  return out;
}
function histogram(img) {
  const hist = new Uint32Array(256);
  const d = img.data;
  for (let i = 0; i < d.length; i += 1) hist[d[i]] += 1;
  return hist;
}
function percentileFromHistogram(hist, total, p) {
  const target = total * p;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 255;
}
function otsuThreshold(hist, total) {
  let sum = 0;
  for (let t = 0; t < 256; t += 1) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

// src/renderer/src/lib/ocrInk.ts
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function cropThreshold(gray, x0, y0, x1, y1) {
  const hist = new Uint32Array(256);
  let total = 0;
  for (let y = y0; y < y1; y += 1) {
    const row = y * gray.width;
    for (let x = x0; x < x1; x += 1) {
      hist[gray.data[row + x]] += 1;
      total += 1;
    }
  }
  if (total === 0) return 128;
  let acc = 0;
  let p2 = 0;
  let p60 = 255;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= total * 0.02 && p2 === 0) p2 = v;
    if (acc >= total * 0.6) {
      p60 = v;
      break;
    }
  }
  const otsu = otsuThreshold(hist, total);
  const mid = (p2 + p60) / 2;
  return clamp(Math.round(Math.min(otsu, (otsu + mid) / 2 + 12)), 60, 215);
}
function measureLineInk(gray, box, padX, padY) {
  const x0 = clamp(Math.floor(box.x0 - padX), 0, gray.width - 1);
  const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, gray.width);
  const y0 = clamp(Math.floor(box.y0 - padY), 0, gray.height - 1);
  const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, gray.height);
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < 2 || height < 2) return null;
  const threshold = cropThreshold(gray, x0, y0, x1, y1);
  const cols = new Uint16Array(width);
  const rows = new Uint16Array(height);
  for (let y = 0; y < height; y += 1) {
    const row = (y0 + y) * gray.width + x0;
    for (let x = 0; x < width; x += 1) {
      if (gray.data[row + x] < threshold) {
        rows[y] += 1;
        cols[x] += 1;
      }
    }
  }
  const rowLimit = Math.max(3, width * 0.01);
  let top = 0;
  let bottom = height - 1;
  while (top < height - 1 && rows[top] < rowLimit) top += 1;
  while (bottom > top && rows[bottom] < rowLimit) bottom -= 1;
  return { x0, y0, width, height, cols, rows, threshold, top, bottom, textHeight: bottom - top + 1 };
}
function gapRuns(ink, maxInkPerColumn = 0) {
  const runs = [];
  let first = 0;
  while (first < ink.width && ink.cols[first] <= maxInkPerColumn) first += 1;
  let last = ink.width - 1;
  while (last > first && ink.cols[last] <= maxInkPerColumn) last -= 1;
  let start = -1;
  for (let x = first; x <= last; x += 1) {
    const empty = ink.cols[x] <= maxInkPerColumn;
    if (empty && start < 0) start = x;
    if (!empty && start >= 0) {
      runs.push({ start: ink.x0 + start, end: ink.x0 + x });
      start = -1;
    }
  }
  return runs;
}
function inkExtent(ink, maxInkPerColumn = 0) {
  let first = 0;
  while (first < ink.width && ink.cols[first] <= maxInkPerColumn) first += 1;
  let last = ink.width - 1;
  while (last > first && ink.cols[last] <= maxInkPerColumn) last -= 1;
  if (first >= ink.width || last < first) return null;
  return { start: ink.x0 + first, end: ink.x0 + last + 1 };
}

// src/renderer/src/lib/ocrText.ts
var DEFAULT_SPACING = {
  joinBelowEm: 0.08,
  splitAboveEm: 0.55,
  splitAnywhereEm: 0.85
};
function isHangul(ch) {
  const c = ch.charCodeAt(0);
  return c >= 44032 && c <= 55203 || c >= 12592 && c <= 12687 || c >= 4352 && c <= 4607;
}
function isWide(ch) {
  const c = ch.charCodeAt(0);
  return isHangul(ch) || c >= 19968 && c <= 40959 || c >= 12288 && c <= 12351 || c === 8251;
}
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
function isLatin(ch) {
  return ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z";
}
var NARROW_LATIN = /* @__PURE__ */ new Set(["i", "l", "j", "I", "!", "|", "1"]);
var SLIM_LATIN = /* @__PURE__ */ new Set(["t", "f", "r", "J"]);
var BROAD_LATIN = /* @__PURE__ */ new Set(["m", "w", "M", "W"]);
var TINY_PUNCT = /* @__PURE__ */ new Set([",", ".", ":", ";", "'", "`", "\xB7"]);
function charWidthEm(ch) {
  if (isWide(ch)) return 1;
  if (isDigit(ch)) return 0.57;
  if (NARROW_LATIN.has(ch)) return 0.3;
  if (SLIM_LATIN.has(ch)) return 0.4;
  if (BROAD_LATIN.has(ch)) return 0.88;
  if (ch >= "A" && ch <= "Z") return 0.66;
  if (isLatin(ch)) return 0.54;
  if (TINY_PUNCT.has(ch)) return 0.3;
  switch (ch) {
    case "-":
    case "_":
      return 0.42;
    case "(":
    case ")":
    case "[":
    case "]":
      return 0.38;
    case "/":
      return 0.42;
    case "%":
      return 0.85;
    case "@":
      return 0.95;
    case "~":
      return 0.8;
    case "&":
      return 0.7;
    case "+":
    case "=":
      return 0.6;
    default:
      return 0.55;
  }
}
function textWidthEm(text) {
  let sum = 0;
  for (const ch of text) sum += charWidthEm(ch);
  return sum;
}
function charClass(ch) {
  if (isWide(ch)) return "han";
  if (isDigit(ch)) return "digit";
  if (isLatin(ch)) return "latin";
  return "punct";
}
var LINE_ART = /^[|_\u00a6\u2016\u2014\u2015\u2500-\u257f\\\/\[\]{}()<>~`'".,:;=+*\-\u00b7\s]+$/;
function isNoiseToken(text) {
  if (!text) return true;
  if (text.length <= 3 && LINE_ART.test(text) && /[|_\u00a6\u2016\u2500-\u257f]/.test(text)) return true;
  return false;
}
function segmentCost(width, expected, unit, emWidth) {
  const sigma = unit * (0.3 + 0.06 * emWidth);
  const d = (width - expected) / sigma;
  return d * d;
}
function alignTokens(tokens, gaps, inkStart, inkEnd, emPx) {
  const k = tokens.length;
  const widths = tokens.map((t) => textWidthEm(t));
  const totalEm = widths.reduce((a, b) => a + b, 0) + 0.32 * Math.max(0, k - 1);
  const unit = Math.max(emPx * 0.7, Math.min(emPx * 1.4, (inkEnd - inkStart) / Math.max(0.5, totalEm)));
  if (k === 1) {
    return { spans: [{ text: tokens[0], start: inkStart, end: inkEnd }], boundaries: [], fit: 0 };
  }
  const m = gaps.length;
  const gapReward = (g) => -6 * Math.min((g.end - g.start) / emPx, 0.8);
  if (m < k - 1) {
    const spans2 = [];
    const total = widths.reduce((a, b) => a + b, 0) + 0.32 * (k - 1);
    let cursor = inkStart;
    const span = inkEnd - inkStart;
    for (let j = 0; j < k; j += 1) {
      const w = widths[j] / total * span;
      spans2.push({ text: tokens[j], start: cursor, end: cursor + w });
      cursor += w + 0.32 / total * span;
    }
    return { spans: spans2, boundaries: [], fit: Infinity };
  }
  const INF = 1e18;
  const f = Array.from({ length: k }, () => new Float64Array(m).fill(INF));
  const back = Array.from({ length: k }, () => new Int32Array(m).fill(-1));
  for (let i = 0; i < m; i += 1) {
    const a = gaps[i].start - inkStart;
    f[1][i] = segmentCost(a, widths[0] * unit, unit, widths[0]) + gapReward(gaps[i]);
  }
  for (let j = 1; j < k - 1; j += 1) {
    for (let i = j; i < m; i += 1) {
      let best = INF;
      let arg = -1;
      for (let p = j - 1; p < i; p += 1) {
        if (f[j][p] >= INF) continue;
        const a = gaps[i].start - gaps[p].end;
        const cost = f[j][p] + segmentCost(a, widths[j] * unit, unit, widths[j]);
        if (cost < best) {
          best = cost;
          arg = p;
        }
      }
      if (arg >= 0) {
        f[j + 1][i] = best + gapReward(gaps[i]);
        back[j + 1][i] = arg;
      }
    }
  }
  let bestTotal = INF;
  let last = -1;
  for (let i = k - 2; i < m; i += 1) {
    if (f[k - 1][i] >= INF) continue;
    const a = inkEnd - gaps[i].end;
    const total = f[k - 1][i] + segmentCost(a, widths[k - 1] * unit, unit, widths[k - 1]);
    if (total < bestTotal) {
      bestTotal = total;
      last = i;
    }
  }
  if (last < 0) {
    return alignTokens(tokens, [], inkStart, inkEnd, emPx);
  }
  const boundaries = new Array(k - 1);
  let cur = last;
  for (let j = k - 1; j >= 1; j -= 1) {
    boundaries[j - 1] = cur;
    cur = back[j][cur];
  }
  const spans = [];
  let start = inkStart;
  for (let j = 0; j < k; j += 1) {
    const end = j < k - 1 ? gaps[boundaries[j]].start : inkEnd;
    spans.push({ text: tokens[j], start, end });
    if (j < k - 1) start = gaps[boundaries[j]].end;
  }
  return { spans, boundaries, fit: bestTotal / k };
}
function isHangulOnly(text) {
  const chars = Array.from(text).filter((ch) => ch.trim());
  return chars.length > 0 && chars.every((ch) => isHangul(ch));
}
function repairScriptSpaces(text) {
  const chars = Array.from(text.normalize("NFC"));
  let out = "";
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const prev = i > 0 ? chars[i - 1] : "";
    if (prev && prev !== " " && ch !== " " && isHangul(prev) && (isDigit(ch) || isLatin(ch))) out += " ";
    out += ch;
  }
  return out.replace(/ +/g, " ").trim();
}
function proportionalSpans(tokens, start, end) {
  const widths = tokens.map((token) => textWidthEm(token));
  const total = widths.reduce((sum, width) => sum + width, 0) + 0.32 * Math.max(0, tokens.length - 1);
  const span = Math.max(1, end - start);
  const spans = [];
  let cursor = start;
  for (let i = 0; i < tokens.length; i += 1) {
    const width = widths[i] / total * span;
    spans.push({ text: tokens[i], start: cursor, end: cursor + width });
    cursor += width + 0.32 / total * span;
  }
  return spans;
}
function lastChar(text) {
  return Array.from(text).pop() ?? "";
}
function firstChar(text) {
  return Array.from(text)[0] ?? "";
}
function splitIndexInToken(text, start, end, gap, emPx, allowAnywhere) {
  const chars = Array.from(text);
  if (chars.length < 2) return -1;
  const total = chars.reduce((s, c) => s + charWidthEm(c), 0);
  const frac = Math.max(0, Math.min(1, ((gap.start + gap.end) / 2 - start) / Math.max(1, end - start)));
  const target = frac * total;
  let acc = 0;
  let nearest = -1;
  let nearestDist = Infinity;
  let transition = -1;
  let transitionDist = Infinity;
  for (let i = 1; i < chars.length; i += 1) {
    acc += charWidthEm(chars[i - 1]);
    const dist = Math.abs(acc - target);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = i;
    }
    const a = charClass(chars[i - 1]);
    const b = charClass(chars[i]);
    const isTransition = a === "han" && (b === "digit" || b === "latin") || (a === "digit" || a === "latin") && b === "han";
    const afterPunct = a === "punct" && ",.;:)]".includes(chars[i - 1]) && b !== "punct";
    if ((isTransition || afterPunct) && dist < transitionDist) {
      transitionDist = dist;
      transition = i;
    }
  }
  const tolerance = Math.max(0.9, (gap.end - gap.start) / emPx + 0.6);
  if (transition > 0 && transitionDist <= tolerance) return transition;
  if (allowAnywhere && nearest > 0 && nearestDist <= 1.2) return nearest;
  return -1;
}
function reflowLine(gray, line, spacing = DEFAULT_SPACING) {
  const text = repairScriptSpaces(line.text.replace(/\s+/g, " ").trim());
  if (!text || isNoiseToken(text)) return null;
  const words = text.split(" ").filter((part) => part.length > 0);
  const boxH = Math.max(1, line.bbox.y1 - line.bbox.y0);
  const ink = measureLineInk(gray, line.bbox, boxH * 0.45, Math.round(boxH * 0.08));
  const y = ink ? ink.y0 + ink.top : line.bbox.y0;
  const height = ink && ink.textHeight >= 4 ? ink.textHeight : boxH;
  const emPx = Math.max(4, height / 0.96);
  let spans;
  let aligned = false;
  if (ink && ink.textHeight >= 4) {
    const noise = Math.max(0, Math.floor(ink.textHeight * 0.03));
    const extent = inkExtent(ink, noise);
    const gaps = extent ? gapRuns(ink, noise).filter((gap) => gap.end - gap.start >= 1) : [];
    if (extent) {
      const fit = alignTokens(words, gaps, extent.start, extent.end, emPx);
      spans = fit.spans.map((span) => ({ ...span }));
      aligned = fit.boundaries.length === spans.length - 1 && fit.fit !== Infinity;
    } else {
      spans = proportionalSpans(words, line.bbox.x0, line.bbox.x1);
    }
  } else {
    spans = proportionalSpans(words, line.bbox.x0, line.bbox.x1);
  }
  if (aligned && spans.length > 1) {
    const merged = [{ ...spans[0] }];
    for (let i = 1; i < spans.length; i += 1) {
      const prev = merged[merged.length - 1];
      const cur = spans[i];
      const gapW = (cur.start - prev.end) / emPx;
      if (gapW < spacing.joinBelowEm && isHangulOnly(prev.text) && isHangulOnly(cur.text)) {
        prev.text += cur.text;
        prev.end = cur.end;
      } else {
        merged.push({ ...cur });
      }
    }
    spans = merged;
  }
  const tokens = [];
  for (const span of spans) {
    if (!span.text || isNoiseToken(span.text)) continue;
    tokens.push({
      text: span.text,
      x: span.start,
      y,
      width: Math.max(2, span.end - span.start),
      height
    });
  }
  if (tokens.length === 0) return null;
  return { tokens, text: tokens.map((token) => token.text).join(" ") };
}
function tokenizeLine(gray, line, spacing = DEFAULT_SPACING) {
  const text = line.text.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const words = text.split(" ");
  const boxH = Math.max(1, line.bbox.y1 - line.bbox.y0);
  const ink = measureLineInk(gray, line.bbox, boxH * 0.4, 0);
  if (!ink || ink.textHeight < 4) return null;
  const emPx = ink.textHeight / 0.96;
  const noise = Math.max(0, Math.floor(ink.textHeight * 0.03));
  const extent = inkExtent(ink, noise);
  if (!extent) return null;
  const gaps = gapRuns(ink, noise).filter((g) => g.end - g.start >= 1);
  const y = ink.y0 + ink.top;
  const height = ink.textHeight;
  const aligned = alignTokens(words, gaps, extent.start, extent.end, emPx);
  let spans = aligned.spans.map((s) => ({ ...s }));
  if (aligned.boundaries.length === spans.length - 1 && spans.length > 1) {
    const merged = [spans[0]];
    for (let j = 1; j < spans.length; j += 1) {
      const prev = merged[merged.length - 1];
      const cur = spans[j];
      const gapW = (cur.start - prev.end) / emPx;
      const a = lastChar(prev.text);
      const b = firstChar(cur.text);
      if (gapW < spacing.joinBelowEm && isHangul(a) && isHangul(b)) {
        prev.text += cur.text;
        prev.end = cur.end;
      } else {
        merged.push({ ...cur });
      }
    }
    spans = merged;
  }
  const usedGap = new Set(aligned.boundaries);
  const extra = [];
  for (const span of spans) {
    const inside = gaps.map((g, idx) => ({ g, idx })).filter(({ g, idx }) => !usedGap.has(idx) && g.start > span.start + emPx * 0.25 && g.end < span.end - emPx * 0.25).filter(({ g }) => (g.end - g.start) / emPx >= spacing.splitAboveEm).sort((a, b) => a.g.start - b.g.start);
    if (inside.length === 0 || aligned.fit === Infinity) {
      extra.push(span);
      continue;
    }
    let remaining = { ...span };
    const pieces = [];
    for (const { g } of inside) {
      const gw = (g.end - g.start) / emPx;
      const idx = splitIndexInToken(remaining.text, remaining.start, remaining.end, g, emPx, gw >= spacing.splitAnywhereEm);
      if (idx <= 0) continue;
      const chars = Array.from(remaining.text);
      pieces.push({ text: chars.slice(0, idx).join(""), start: remaining.start, end: g.start });
      remaining = { text: chars.slice(idx).join(""), start: g.end, end: remaining.end };
    }
    pieces.push(remaining);
    extra.push(...pieces);
  }
  const tokens = [];
  for (const span of extra) {
    if (isNoiseToken(span.text)) continue;
    tokens.push({
      text: span.text,
      x: span.start,
      y,
      width: Math.max(2, span.end - span.start),
      height
    });
  }
  if (tokens.length === 0) return null;
  return { tokens, text: tokens.map((t) => t.text).join(" ") };
}

// src/renderer/src/lib/ocrEngine.ts
var DEFAULT_ENGINE = {
  psm: 4,
  fallbackPsms: [6, 11],
  targetLineHeight: 34,
  maxLineHeight: 56,
  downTo: 44,
  minScale: 1,
  maxScale: 3,
  maxEdge: 3200,
  pad: 16,
  normalize: false,
  kernel: "lanczos3",
  minLineConfidence: 8
};
function normalizeContrast(gray) {
  const hist = histogram(gray);
  const total = gray.data.length;
  const black = percentileFromHistogram(hist, total, 3e-3);
  let white = 255;
  let best = -1;
  for (let v = 128; v < 256; v += 1) {
    let s = 0;
    for (let k = -3; k <= 3; k += 1) s += hist[Math.max(0, Math.min(255, v + k))];
    if (s > best) {
      best = s;
      white = v;
    }
  }
  const lo = Math.min(black, white - 40);
  const span = Math.max(1, white - lo);
  const out = new Uint8ClampedArray(gray.data.length);
  const src = gray.data;
  for (let i = 0; i < out.length; i += 1) out[i] = (src[i] - lo) / span * 255;
  return { width: gray.width, height: gray.height, data: out };
}
function estimateLineHeight(gray) {
  const hist = histogram(gray);
  const total = gray.data.length;
  const threshold = Math.max(90, Math.min(200, otsuThreshold(hist, total)));
  const { width, height } = gray;
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    const base = y * width;
    let n = 0;
    for (let x = 0; x < width; x += 1) if (gray.data[base + x] < threshold) n += 1;
    rows[y] = n;
  }
  const limit = Math.max(2, width * 4e-3);
  const bands = [];
  let start = -1;
  let ink = 0;
  for (let y = 0; y <= height; y += 1) {
    const on = y < height && rows[y] >= limit;
    if (on) {
      if (start < 0) start = y;
      ink += rows[y];
    } else if (start >= 0) {
      const h = y - start;
      if (h >= 6 && h <= 220) bands.push({ h, ink });
      start = -1;
      ink = 0;
    }
  }
  if (bands.length === 0) return 0;
  bands.sort((a, b) => a.h - b.h);
  const sum = bands.reduce((s, b) => s + b.ink, 0);
  let acc = 0;
  for (const band of bands) {
    acc += band.ink;
    if (acc >= sum / 2) return band.h;
  }
  return bands[bands.length - 1].h;
}
function chooseScale(lineHeight, srcW, srcH, cfg) {
  let scale = 1;
  if (lineHeight > cfg.maxLineHeight) scale = cfg.downTo / lineHeight;
  else if (lineHeight > 0 && lineHeight < 12) scale = Math.min(cfg.maxScale, Math.min(2.4, 2200 / Math.max(srcW, srcH)));
  const edge = Math.max(srcW, srcH) * scale;
  if (edge > cfg.maxEdge) scale = cfg.maxEdge / Math.max(srcW, srcH);
  return Math.max(0.35, Math.min(cfg.maxScale, scale));
}
function prepareForOcr(gray, cfg = DEFAULT_ENGINE) {
  const base = cfg.normalize ? normalizeContrast(gray) : gray;
  const lineHeight = estimateLineHeight(base);
  const scale = chooseScale(lineHeight, base.width, base.height, cfg);
  const w = Math.max(1, Math.round(base.width * scale));
  const h = Math.max(1, Math.round(base.height * scale));
  const resized = Math.abs(scale - 1) < 0.02 ? base : resizeGray(base, w, h, cfg.kernel);
  const image = padGray(resized, cfg.pad, 255);
  return { image, scale: resized.width / base.width, pad: cfg.pad, srcW: base.width, srcH: base.height, lineHeight };
}
function collectLines(blocks) {
  const lines = [];
  const list = blocks ?? [];
  for (const block of list) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const raw of paragraph.lines ?? []) {
        const line = raw;
        if (!line.text || !line.bbox) continue;
        lines.push({
          text: line.text,
          confidence: line.confidence ?? 0,
          bbox: line.bbox,
          words: (line.words ?? []).filter((word) => word.text && word.bbox)
        });
      }
    }
  }
  return lines;
}
function groupWordBoxes(raw, tokens) {
  let index = 0;
  const grouped = [];
  for (const token of tokens) {
    let acc = "";
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    while (index < raw.length && acc.length < token.text.length) {
      const piece = raw[index].text.replace(/\s+/g, "");
      if (!piece) {
        index += 1;
        continue;
      }
      if (!token.text.startsWith(acc + piece)) return null;
      const box = raw[index].bbox;
      x0 = Math.min(x0, box.x0);
      y0 = Math.min(y0, box.y0);
      x1 = Math.max(x1, box.x1);
      y1 = Math.max(y1, box.y1);
      acc += piece;
      index += 1;
    }
    if (acc !== token.text || !Number.isFinite(x0)) return null;
    grouped.push({
      text: token.text,
      x: x0,
      y: y0,
      width: Math.max(2, x1 - x0),
      height: Math.max(4, y1 - y0),
      space: true
    });
  }
  return grouped;
}
function scriptScore(text) {
  let n = 0;
  for (const ch of text) {
    if (isHangul(ch) || /[A-Za-z0-9]/.test(ch)) n += 1;
  }
  return n;
}
async function runPass(worker, prepared, psm, cfg) {
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    preserve_interword_spaces: "1",
    user_defined_dpi: "300",
    tessedit_do_invert: "0"
  });
  const result = await worker.recognize(encodePgm(prepared.image), {}, { text: true, blocks: true });
  const raw = collectLines(result.data.blocks).sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  const lines = [];
  let score = 0;
  const inv = 1 / prepared.scale;
  for (const line of raw) {
    if (line.confidence < cfg.minLineConfidence) continue;
    const built = reflowLine(prepared.image, line, cfg.spacing);
    if (!built) continue;
    const grouped = groupWordBoxes(line.words, built.tokens);
    const source = grouped ? grouped : built.tokens.map((t) => ({
      text: t.text,
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      space: true
    }));
    const words = source.map((t) => ({
      text: t.text,
      x: (t.x - prepared.pad) * inv,
      y: (t.y - prepared.pad) * inv,
      width: Math.max(2, t.width * inv),
      height: Math.max(4, t.height * inv),
      space: true
    }));
    lines.push({ text: built.text, words });
    score += scriptScore(built.text);
  }
  return { lines, score };
}
async function recognizeGray(worker, gray, cfg = DEFAULT_ENGINE) {
  const prepared = prepareForOcr(gray, cfg);
  let best = await runPass(worker, prepared, cfg.psm, cfg);
  if (best.score < 8) {
    for (const psm of cfg.fallbackPsms) {
      const next = await runPass(worker, prepared, psm, cfg);
      if (next.score > best.score) best = next;
      if (best.score >= 8) break;
    }
  }
  return {
    text: best.lines.map((l) => l.text).join("\n"),
    words: best.lines.flatMap((l) => l.words)
  };
}

// src/renderer/src/lib/ocrSelect.ts
function midY(box) {
  return box.y + box.height / 2;
}
function sameLine(a, b) {
  return Math.abs(midY(a) - midY(b)) <= Math.max(a.height, b.height) * 0.55;
}
function sortReadingOrder(words) {
  if (words.length <= 1) return words.slice();
  const sorted = words.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const word of sorted) {
    const line = lines[lines.length - 1];
    if (!line) {
      lines.push([word]);
      continue;
    }
    if (line.some((item) => sameLine(item, word))) line.push(word);
    else lines.push([word]);
  }
  for (const line of lines) line.sort((a, b) => a.x - b.x);
  return lines.flat();
}
function joinWords(words) {
  if (words.length === 0) return "";
  let text = words[0].text;
  for (let i = 1; i < words.length; i += 1) {
    const prev = words[i - 1];
    const cur = words[i];
    if (!sameLine(prev, cur)) {
      text += `
${cur.text}`;
      continue;
    }
    if (cur.space !== void 0) {
      text += cur.space ? ` ${cur.text}` : cur.text;
      continue;
    }
    const gap = cur.x - (prev.x + prev.width);
    const tight = gap <= Math.max(2, Math.min(prev.height, cur.height) * 0.18);
    text += tight ? cur.text : ` ${cur.text}`;
  }
  return text;
}
export {
  DEFAULT_ENGINE,
  DEFAULT_SPACING,
  alignTokens,
  charWidthEm,
  chooseScale,
  cropThreshold,
  encodePgm,
  estimateLineHeight,
  gapRuns,
  histogram,
  inkExtent,
  isHangul,
  isNoiseToken,
  joinWords,
  measureLineInk,
  normalizeContrast,
  otsuThreshold,
  padGray,
  percentileFromHistogram,
  prepareForOcr,
  recognizeGray,
  reflowLine,
  repairScriptSpaces,
  resizeGray,
  rgbaToGray,
  sameLine,
  sortReadingOrder,
  textWidthEm,
  tokenizeLine
};
