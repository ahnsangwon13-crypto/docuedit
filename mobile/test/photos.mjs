// Makes photo-like pictures of an invented document, with the true paper corners and digit positions.
// Runs inside a browser page; the caller passes it through as source text.
export const CASES = [
  // corners: TL, TR, BR, BL as shares of the photo. desk: base colour. grain: desk pattern strength.
  { name: 'dark-slight', desk: [58, 44, 36], grain: 14, corners: [[0.09, 0.08], [0.93, 0.09], [0.92, 0.95], [0.07, 0.93]], shade: 0.15 },
  { name: 'dark-tilted', desk: [52, 40, 34], grain: 14, corners: [[0.16, 0.05], [0.96, 0.12], [0.86, 0.96], [0.05, 0.88]], shade: 0.35 },
  { name: 'dark-slanted', desk: [44, 46, 52], grain: 8, corners: [[0.2, 0.14], [0.82, 0.13], [0.97, 0.94], [0.04, 0.96]], shade: 0.3 },
  { name: 'dark-shadow', desk: [60, 48, 40], grain: 14, corners: [[0.08, 0.1], [0.9, 0.06], [0.95, 0.92], [0.12, 0.96]], shade: 0.65 },
  { name: 'wood', desk: [150, 112, 76], grain: 34, corners: [[0.12, 0.07], [0.94, 0.11], [0.9, 0.95], [0.06, 0.9]], shade: 0.3 },
  { name: 'light-desk', desk: [196, 192, 184], grain: 6, corners: [[0.1, 0.09], [0.92, 0.06], [0.95, 0.93], [0.08, 0.95]], shade: 0.25 },
  { name: 'white-desk', desk: [228, 226, 222], grain: 4, corners: [[0.1, 0.08], [0.93, 0.1], [0.91, 0.95], [0.07, 0.92]], shade: 0.2 },
  { name: 'clutter', desk: [72, 62, 58], grain: 12, corners: [[0.13, 0.12], [0.9, 0.09], [0.93, 0.9], [0.1, 0.93]], shade: 0.3, clutter: true },
  { name: 'strong-tilt', desk: [50, 42, 38], grain: 12, corners: [[0.3, 0.06], [0.97, 0.22], [0.74, 0.95], [0.04, 0.78]], shade: 0.25 },
  { name: 'cut-off', desk: [56, 46, 40], grain: 12, corners: [[0.08, 0.1], [0.92, 0.08], [0.95, 1.06], [0.06, 1.07]], shade: 0.25 },
  { name: 'full-scan', desk: null, corners: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0 },
  { name: 'no-paper', desk: [90, 100, 80], grain: 40, corners: null, shade: 0.3 }
]

export function makePhoto(c) {
  const W = 2250
  const H = 3000
  const DW = 1654
  const DH = 2339
  const paper = new OffscreenCanvas(DW, DH)
  const g = paper.getContext('2d')
  g.fillStyle = '#fbfaf7'
  g.fillRect(0, 0, DW, DH)
  const secrets = []
  const line = (text, x, y, size, bold) => {
    g.font = `${bold ? 'bold ' : ''}${size}px "Malgun Gothic"`
    g.fillStyle = '#1c1c22'
    g.fillText(text, x, y)
    const at = text.search(/\d{6}-\d{7}/)
    if (at >= 0) {
      const from = x + g.measureText(text.slice(0, at + 7)).width
      secrets.push([from, y - size * 0.8, from + g.measureText(text.slice(at + 7, at + 14)).width, y + size * 0.1].map((v, i) => v / (i % 2 ? DH : DW)))
    }
  }
  line('주민등록표 (예시)', 560, 210, 62, true)
  line('아래 내용은 화면 확인용으로 지어낸 것입니다.', 170, 330, 30)
  g.strokeStyle = '#7d8aa0'
  g.lineWidth = 3
  const top = 420
  const rows = [['관계', '성명', '주민등록번호'], ['본인', '홍길동', '850315-1234567'], ['배우자', '김예시', '870922-2345678'], ['자녀', '홍보기', '150704-3456789'], ['자녀', '홍새롬', '180211-4567890']]
  g.fillStyle = '#c9dbef'
  g.fillRect(170, top, DW - 340, 92)
  rows.forEach((row, r) => {
    g.strokeRect(170, top + r * 92, DW - 340, 92)
    row.forEach((text, k) => line(text, [200, 520, 900][k], top + r * 92 + 58, 34))
  })
  for (const x of [490, 870]) g.strokeRect(170, top, x - 170, rows.length * 92)
  ;['주소: 서울특별시 중구 세종대로 110', '연락처: 010-1234-5678', '제출 목적: 임대차 계약 서류 제출', '위 내용이 사실과 다름없음을 확인합니다.', '2026년 12월 29일'].forEach((t, i) => line(t, 170, 1010 + i * 76, 32))
  g.strokeStyle = '#c33'
  g.lineWidth = 8
  g.strokeRect(1240, 1900, 170, 170)
  g.fillStyle = '#c33'
  g.font = 'bold 60px "Malgun Gothic"'
  g.fillText('예시', 1262, 2005)

  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const src = g.getImageData(0, 0, DW, DH).data
  const out = new ImageData(W, H)
  const d = out.data
  const solve = (from, to) => {
    const A = []
    from.forEach(([x, y], i) => {
      const [u, v] = to[i]
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v])
    })
    for (let i = 0; i < 8; i += 1) {
      let p = i
      for (let r = i; r < 8; r += 1) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r
      ;[A[i], A[p]] = [A[p], A[i]]
      for (let r = 0; r < 8; r += 1) if (r !== i) { const f = A[r][i] / A[i][i]; for (let k = i; k < 9; k += 1) A[r][k] -= f * A[i][k] }
    }
    return [...A.map((r, i) => r[8] / r[i]), 1]
  }
  const quad = c.corners?.map(([x, y]) => [x * W, y * H])
  const m = quad ? solve(quad, [[0, 0], [DW, 0], [DW, DH], [0, DH]]) : null
  const items = c.clutter ? [[0, 0, 420, 260, [210, 60, 50]], [1900, 40, 330, 700, [230, 230, 225]], [30, 2750, 900, 220, [40, 90, 170]]] : []
  for (let y = 0; y < H; y += 1) {
    const wave = Math.sin(y / 37 + Math.sin(y / 211) * 4)
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4
      let r, gg, b
      let on = false
      if (m) {
        const w = m[6] * x + m[7] * y + 1
        const u = (m[0] * x + m[1] * y + m[2]) / w
        const v = (m[3] * x + m[4] * y + m[5]) / w
        if (u >= 0 && v >= 0 && u < DW - 1 && v < DH - 1) {
          on = true
          const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, k = (y0 * DW + x0) * 4
          const mix = (o) => (src[k + o] * (1 - fx) + src[k + 4 + o] * fx) * (1 - fy) + (src[k + DW * 4 + o] * (1 - fx) + src[k + DW * 4 + 4 + o] * fx) * fy
          r = mix(0); gg = mix(1); b = mix(2)
        }
      }
      if (!on) {
        const n = c.desk ? wave * c.grain * 0.6 + Math.sin((x + y * 0.13) / 90) * c.grain * 0.4 : 0
        ;[r, gg, b] = (c.desk ?? [250, 250, 248]).map((v) => v + n)
        for (const [ix, iy, iw, ih, col] of items) if (x >= ix && y >= iy && x < ix + iw && y < iy + ih) [r, gg, b] = col
      }
      // Uneven light: darker towards one corner, plus the soft shadow of whoever holds the phone.
      const far = Math.hypot(x / W - 0.15, y / H - 0.1)
      const hand = Math.max(0, 1 - Math.hypot((x / W - 0.75) / 0.5, (y / H - 0.75) / 0.45))
      const light = c.shade ? 0.93 - c.shade * (far * 0.45 + Math.min(1, hand * 2.2) * 0.45) : 1
      const noise = c.shade ? (rand() - 0.5) * 12 : 0
      d[i] = r * light * (c.shade ? 1.02 : 1) + noise
      d[i + 1] = gg * light + noise
      d[i + 2] = b * light * (c.shade ? 0.95 : 1) + noise
      d[i + 3] = 255
    }
  }
  const raw = new OffscreenCanvas(W, H)
  raw.getContext('2d').putImageData(out, 0, 0)
  const photo = new OffscreenCanvas(W, H)
  const p = photo.getContext('2d')
  p.filter = c.shade ? 'blur(1.1px)' : 'none'
  p.drawImage(raw, 0, 0)
  return photo.convertToBlob({ type: 'image/jpeg', quality: 0.86 }).then(async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return { jpeg: btoa(s), secrets: c.corners ? secrets : [] }
  })
}
