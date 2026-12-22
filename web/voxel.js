// Voxels to pixels. One voxel is a 4x1 top and two 2x2 sides, which tiles exactly at 2:1.

export const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const SKY = rgb('#fff0c4'), DUSK = rgb('#33285c')
const pack = (c, a = 255) => (a << 24 | Math.max(0, Math.min(255, c[2])) << 16 | Math.max(0, Math.min(255, c[1])) << 8 | Math.max(0, Math.min(255, c[0]))) >>> 0

/** Light comes from the upper left: tops go warm, right sides fall into violet shade. */
function shades(hex) {
  const c = rgb(hex)
  return { top: pack(mix(c, SKY, 0.16)), edge: pack(mix(c, SKY, 0.42)), left: pack(mix(c, DUSK, 0.1)), leftLow: pack(mix(c, DUSK, 0.24)), right: pack(mix(c, DUSK, 0.4)), rightLow: pack(mix(c, DUSK, 0.54)), topLow: pack(mix(c, DUSK, 0.22)), line: pack(mix(c, DUSK, 0.78)) }
}
const cache = new Map()
const shade = (hex) => { let s = cache.get(hex); if (!s) cache.set(hex, s = shades(hex)); return s }

export function canvas(w, h) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  return c
}

export class Vox {
  constructor(w, d, h) { this.w = w; this.d = d; this.h = h; this.v = new Array(w * d * h).fill(null); this.lit = new Set() }
  i(x, y, z) { return x + y * this.w + z * this.w * this.d }
  in(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.d && z < this.h }
  get(x, y, z) { return this.in(x, y, z) ? this.v[this.i(x, y, z)] : null }
  set(x, y, z, c) { if (this.in(x, y, z)) { this.v[this.i(x, y, z)] = c; this.lit.delete(this.i(x, y, z)) } return this }
  glow(x, y, z, c) { this.set(x, y, z, c); if (this.in(x, y, z)) this.lit.add(this.i(x, y, z)); return this }
  /** Fill a box. The colour may be a function of position, which is how brick and shingle are made. */
  box(x0, y0, z0, w, d, h, c) {
    for (let z = z0; z < z0 + h; z++) for (let y = y0; y < y0 + d; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, z, typeof c === 'function' ? c(x, y, z) : c)
    return this
  }
  top() { for (let z = this.h - 1; z >= 0; z--) for (let i = z * this.w * this.d, e = i + this.w * this.d; i < e; i++) if (this.v[i]) return z + 1; return 0 }

  /** Draw up to `cut` layers. Returns the sprite, its glowing parts, and where voxel 0,0,0 sits. */
  render(cut = this.h, outline = true) {
    const { w, d } = this, h = Math.min(this.h, cut)
    const W = (w + d) * 2 + 4, H = w + d + h * 2 + 6, ox = d * 2 + 2, oy = h * 2 + 3
    const px = new Uint32Array(W * H), em = new Uint32Array(W * H), line = new Uint32Array(W * H)
    let glows = false
    const at = (x, y, z) => (z < h ? this.get(x, y, z) : null)
    for (let s = 0; s < w + d - 1; s++) for (let z = 0; z < h; z++) for (let x = Math.max(0, s - d + 1); x <= Math.min(w - 1, s); x++) {
      const y = s - x, c = this.v[this.i(x, y, z)]
      if (!c) continue
      const openT = !at(x, y, z + 1), openL = !at(x, y + 1, z), openR = !at(x + 1, y, z)
      const lit = this.lit.has(this.i(x, y, z)), k = shade(c)
      const X = ox + (x - y) * 2 - 2, Y = oy + s - (z + 1) * 2
      const put = (dx, dy, v) => { const p = (Y + dy) * W + X + dx; px[p] = v; line[p] = k.line; em[p] = lit ? v : 0 }
      if (openT) {
        const under = at(x - 1, y, z + 1) || at(x, y - 1, z + 1)
        const rim = !under && ((openL && !at(x, y + 1, z - 1)) || (openR && !at(x + 1, y, z - 1)) || (openL && openR))
        const v = lit ? k.edge : under ? k.topLow : rim ? k.edge : k.top
        for (let i = 0; i < 4; i++) put(i, 0, v)
      }
      if (openL) { const low = at(x, y + 1, z - 1) || (z === 0) || at(x - 1, y + 1, z); const v = lit ? k.top : low ? k.leftLow : k.left; put(0, 1, v); put(1, 1, v); put(0, 2, v); put(1, 2, v) }
      if (openR) { const low = at(x + 1, y, z - 1) || (z === 0) || at(x + 1, y - 1, z); const v = lit ? k.top : low ? k.rightLow : k.right; put(2, 1, v); put(3, 1, v); put(2, 2, v); put(3, 2, v) }
      if (lit) glows = true
    }
    if (outline) {
      const src = px.slice()
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = y * W + x
        if (src[p]) continue
        const n = (x > 0 && src[p - 1] && p - 1) || (x < W - 1 && src[p + 1] && p + 1) || (y > 0 && src[p - W] && p - W) || (y < H - 1 && src[p + W] && p + W)
        if (n) px[p] = line[n]
      }
    }
    const sheet = (data) => { const c = canvas(W, H); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer), W, H), 0, 0); return c }
    return { img: sheet(px), px, glow: glows ? sheet(em) : null, ox, oy, w: W, h: H, tall: h * 2 }
  }
}

export function rng(seed) {
  let s = 2166136261
  for (const ch of String(seed)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619)
  return () => { s |= 0; s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
export const hash2 = (x, y, s = 0) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1274126177); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296 }
export function noise(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), f = (t) => t * t * (3 - 2 * t), u = f(x - xi), v = f(y - yi)
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), e = hash2(xi + 1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v
}
