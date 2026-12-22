// The island under a town. The coast follows the buildings, so land appears as folders do.
import { canvas, hash2, noise, rgb, scratch, sheet, tint } from './voxel.js'

export const PITCH = 26, GROUND = 3
const pack = ([r, g, b], a = 255) => (a << 24 | b << 16 | g << 8 | r) >>> 0
const C = Object.fromEntries(Object.entries({
  g1: '#93b859', g2: '#89ae52', g3: '#a2c565', tuft: '#739a47', bloom: '#f4e08a', rose: '#e58fa4', path: '#d9b98a', path2: '#cda878', stone: '#b8a893', sand: '#ecd7a2', sand2: '#e0c68d',
  dirtL: '#a9764f', dirtR: '#7c5147', dirtL2: '#94633f', dirtR2: '#6b433f', rockL: '#8f8380', rockR: '#645a6b', grassL: '#759a48', grassR: '#557a47', wetL: '#c6a978', wetR: '#947e74',
  hill: '#b3d06f', shallow: '#4fb3b0', shallow2: '#3fa1a8', foam: '#dff5e6', ring: '#8fd6c9',
}).map(([k, v]) => [k, pack(rgb(v))]))

export const plotCentre = ([x, y]) => [x * PITCH, y * PITCH]

export function island(plots, seed) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const [x, y] of plots) { x0 = Math.min(x0, x * PITCH); x1 = Math.max(x1, x * PITCH); y0 = Math.min(y0, y * PITCH); y1 = Math.max(y1, y * PITCH) }
  const M = 30
  x0 -= M; y0 -= M; x1 += M; y1 += M
  const w = x1 - x0 + 1, d = y1 - y0 + 1, hs = scratch('height', Int8Array, w * d), away = scratch('away', Float32Array, w * d)
  const has = new Set(plots.map(([x, y]) => x + ',' + y))
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
    const x = i + x0, y = j + y0
    let best = 1e9
    const px = Math.round(x / PITCH), py = Math.round(y / PITCH)
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (has.has((px + a) + ',' + (py + b))) {
      const dx = Math.max(0, Math.abs(x - (px + a) * PITCH) - 9), dy = Math.max(0, Math.abs(y - (py + b) * PITCH) - 9), q = Math.hypot(dx, dy)
      if (q < best) best = q
    }
    away[j * w + i] = best
    const reach = 8 + noise(x / 11, y / 11, seed) * 9 + noise(x / 4, y / 4, seed + 1) * 2.5
    if (best > reach) continue
    const edge = reach - best
    let h = edge < 2.2 ? 1 : edge < 3.4 ? 2 : GROUND
    // A few low hills behind the town, never in front of it.
    if (best > 5.5 && edge > 4 && (y < y0 + M + 4 || x < x0 + M + 4)) h += Math.round(Math.max(0, noise(x / 7, y / 7, seed + 2) - 0.35) * 7)
    hs[j * w + i] = h
  }
  const at = (x, y) => { const i = x - x0, j = y - y0; return i < 0 || j < 0 || i >= w || j >= d ? 0 : hs[j * w + i] }
  const near = (x, y) => { const i = x - x0, j = y - y0; return i < 0 || j < 0 || i >= w || j >= d ? 99 : away[j * w + i] }
  const street = (x, y) => {
    const mx = ((x % PITCH) + PITCH) % PITCH, my = ((y % PITCH) + PITCH) % PITCH, half = PITCH / 2
    const n = noise(x / 3, y / 3, 9) * 0.9
    return near(x, y) < 6.5 && (Math.abs(mx - half) < 1.5 + n || Math.abs(my - half) < 1.5 + n)
  }

  const W = (w + d) * 2 + 4, H = w + d + 40, ox = d * 2 + 2, oy = 24
  const px = scratch('px', Uint32Array, W * H), mask = scratch('mask', Uint8Array, W * H)
  for (let s = 0; s < w + d - 1; s++) for (let i = Math.max(0, s - d + 1); i <= Math.min(w - 1, s); i++) {
    const j = s - i, h = hs[j * w + i]
    if (!h) continue
    const x = i + x0, y = j + y0, X = ox + (i - j) * 2 - 2, Y = oy + s - h * 2
    const r = hash2(x, y, seed), n = noise(x / 6, y / 6, seed + 5)
    let top = h <= 1 ? (r > 0.7 ? C.sand2 : C.sand) : h === 2 ? (r > 0.5 ? C.sand : C.g2) : h > GROUND ? (r > 0.85 ? C.g3 : C.hill) : n > 0.62 ? C.g3 : n < 0.34 ? C.g2 : C.g1
    if (h === GROUND) {
      if (street(x, y)) top = r > 0.92 ? C.stone : r > 0.66 ? C.path2 : C.path
      else if (r > 0.965) top = C.tuft
      else if (r < 0.008 && near(x, y) > 1) top = n > 0.5 ? C.bloom : C.rose
    }
    for (let q = 0; q < 4; q++) { px[Y * W + X + q] = top; mask[Y * W + X + q] = 1 }
    if (h === GROUND && top === C.tuft) px[Y * W + X + (r > 0.98 ? 0 : 2)] = C.g3
    const hl = at(x, y + 1), hr = at(x + 1, y)
    const face = (z, low, left) => (z >= GROUND - 1 && h >= GROUND && z === h - 1 ? (left ? C.grassL : C.grassR) : h <= 2 ? (left ? C.wetL : C.wetR) : (hash2(x + y, z, 3) > 0.7 ? (left ? C.dirtL2 : C.dirtR2) : left ? C.dirtL : C.dirtR))
    for (let z = h - 1; z >= hl; z--) for (let q = 0; q < 2; q++) { const Q = Y + 1 + (h - 1 - z) * 2 + q; const c = face(z, hl, true); px[Q * W + X] = px[Q * W + X + 1] = c; mask[Q * W + X] = mask[Q * W + X + 1] = 1 }
    for (let z = h - 1; z >= hr; z--) for (let q = 0; q < 2; q++) { const Q = Y + 1 + (h - 1 - z) * 2 + q; const c = face(z, hr, false); px[Q * W + X + 2] = px[Q * W + X + 3] = c; mask[Q * W + X + 2] = mask[Q * W + X + 3] = 1 }
  }
  // Distance from land, in screen pixels, for shallows and foam. Rows count double: the sea is seen at an angle.
  const D = scratch('coast', Float32Array, W * H, 99)
  for (let p = 0; p < D.length; p++) if (mask[p]) D[p] = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x; if (x) D[p] = Math.min(D[p], D[p - 1] + 1); if (y) D[p] = Math.min(D[p], D[p - W] + 2) }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const p = y * W + x; if (x < W - 1) D[p] = Math.min(D[p], D[p + 1] + 1); if (y < H - 1) D[p] = Math.min(D[p], D[p + W] + 2) }
  // Two pictures of the whole island, one per foam frame.
  const frames = [0, 2].map((f) => {
    const o = scratch('foam', Uint32Array, W * H)
    o.set(px)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x, v = D[p]
      if (!v || v > 30) continue
      const n = noise(x / 9, y / 5, seed + 7) * 6, a = v + n
      const wave = 2 + f * 1.6
      if (v <= 2.2 + (hash2(x >> 2, y + f, 1) > 0.6 ? 1 : 0)) o[p] = C.foam
      else if (Math.abs(v + n * 0.8 - 6 - wave) < 0.8 && hash2(x >> 3, y >> 1, f) > 0.3) o[p] = C.ring
      else if (a < 13) o[p] = C.shallow
      else if (a < 19 || (a < 23 && (x + y) % 2 === 0)) o[p] = C.shallow2
    }
    return sheet(o, W, H).img
  })
  const trees = []
  const kinds = seed % 3 === 0 ? ['pine', 'pine', 'oak', 'gold'] : seed % 3 === 1 ? ['oak', 'oak', 'plum', 'pine'] : ['oak', 'gold', 'plum', 'pine']
  for (let y = y0 + 2; y < y1; y += 3) for (let x = x0 + 2; x < x1; x += 3) {
    const jx = x + Math.floor(hash2(x, y, 21) * 3), jy = y + Math.floor(hash2(x, y, 22) * 3), h = at(jx, jy)
    if (h < GROUND || near(jx, jy) < 6 || street(jx, jy)) continue
    const r = hash2(jx, jy, seed + 30), grove = noise(jx / 9, jy / 9, seed + 31)
    if (r > 0.25 + grove * 0.55) continue
    trees.push({ x: jx, y: jy, z: h, kind: r < 0.03 ? 'rock' : r < 0.09 ? 'bush' : kinds[Math.floor(hash2(jx, jy, 33) * 4)], s: Math.floor(hash2(jx, jy, 34) * 3) })
  }
  return { frames, ox: ox + (y0 - x0) * 2, oy: oy - x0 - y0, W, H, trees }
}

/** Open water: a tile of small glints, four frames. */
export function water() {
  const W = 128, H = 64
  return [0, 1, 2, 3].map((f) => {
    const c = canvas(W, H), g = c.getContext('2d')
    g.fillStyle = tint('#2f8a9b'); g.fillRect(0, 0, W, H)
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(hash2(i, 1, 40) * W), y = Math.floor(hash2(i, 2, 40) * H), n = 3 + Math.floor(hash2(i, 3, 40) * 6), on = (f + i) % 4
      g.fillStyle = tint(on === 0 ? '#6cc3c2' : on === 3 ? '#37949f' : '#3f9fa8')
      const len = on === 0 ? n : n - 2
      for (let k = 0; k < len; k++) g.fillRect((x + k + (on === 2 ? 1 : 0)) % W, (y + (k > len / 2 ? 1 : 0)) % H, 1, 1)
      g.fillStyle = tint('#2a7f93'); g.fillRect((x + 2) % W, (y + 2) % H, Math.max(1, len - 1), 1)
    }
    return c
  })
}
