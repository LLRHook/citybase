// Every building is a small voxel model. `level` (1-10) comes from lines of code.
import { Vox, hash2, rng } from './voxel.js'

export const SIZE = 16 // footprint in voxels
const S = SIZE

const WOOD = ['#8a5a3b', '#7d4f35', '#94633f'], STONE = ['#a49a94', '#958b89', '#b0a69c'], CREAM = ['#eadcb9', '#e4d3ac', '#efe3c5']
const planks = (tones = WOOD) => (x, y, z) => tones[(z + ((x + y) >> 2)) % 7 === 0 ? 1 : hash2(x + y, z) > 0.8 ? 2 : 0]
const brick = (tones = STONE) => (x, y, z) => tones[(z % 2 === 0 ? (x + y) % 4 === 0 : (x + y + 2) % 4 === 0) ? 1 : hash2(x * 3 + y, z, 4) > 0.86 ? 2 : 0]
const plaster = (tones = CREAM) => (x, y, z) => tones[hash2(x + y * 9, z, 2) > 0.9 ? 1 : 0]
const tiles = ([a, b, c]) => (x, y, z) => (z % 2 ? ((x + y) % 3 === 0 ? b : a) : hash2(x, y * 5 + z) > 0.75 ? c : b)
const LIGHT = '#ffd36b', DOOR = '#5a3428', IRON = '#4b4a5e', GOLD = '#f2b632'

/** Roof families: each top-level folder of a project gets one, so neighbourhoods read by colour. */
export const ROOFS = [
  ['#cf5b3f', '#b84a38', '#de7450'], ['#4b6fae', '#3d5c98', '#6186c0'], ['#dba03a', '#c4892f', '#ecb850'], ['#5b8f6b', '#4a7a5c', '#72a57e'],
  ['#8a5a94', '#764a82', '#a06fa8'], ['#3f8a92', '#33757e', '#549fa5'], ['#b8506e', '#a0425e', '#cb6884'], ['#6b6f86', '#5a5d74', '#80849a']]

const beams = (v, x, y, w, d, z, h, c = '#6b4430') => {
  for (const [bx, by] of [[x, y + d - 1], [x + w - 1, y + d - 1], [x + w - 1, y]]) v.box(bx, by, z, 1, 1, h, c)
  v.box(x, y + d - 1, z + h - 1, w, 1, 1, c); v.box(x + w - 1, y, z + h - 1, 1, d, 1, c)
}
const windows = (v, x, y, w, d, z, tall = 2, gap = 3, lit = 0.75, r = Math.random) => {
  for (let i = 2; i < w - 2; i += gap) for (let k = 0; k < tall; k++) { const on = k ? null : (v._on = r() < lit); (on ?? v._on) ? v.glow(x + i, y + d - 1, z + k, LIGHT) : v.set(x + i, y + d - 1, z + k, '#53627e') }
  for (let i = 2; i < d - 2; i += gap) for (let k = 0; k < tall; k++) { const on = k ? null : (v._on = r() < lit); (on ?? v._on) ? v.glow(x + w - 1, y + i, z + k, LIGHT) : v.set(x + w - 1, y + i, z + k, '#53627e') }
}
function gable(v, x, y, w, d, z, c, along = 'x', wall = CREAM[0]) {
  const span = along === 'x' ? d : w, up = Math.ceil(span / 2) + 1
  for (let k = 0; k < up; k++) {
    if (along === 'x') { v.box(x - 1, y - 1 + k, z + k, w + 2, 1, 1, c); v.box(x - 1, y + d - k, z + k, w + 2, 1, 1, c); v.box(x, y + k, z + k, w, d - 2 * k, 1, wall); if (y - 1 + k >= y + d - k) break }
    else { v.box(x - 1 + k, y - 1, z + k, 1, d + 2, 1, c); v.box(x + w - k, y - 1, z + k, 1, d + 2, 1, c); v.box(x + k, y, z + k, w - 2 * k, d, 1, wall); if (x - 1 + k >= x + w - k) break }
  }
  return z + up
}
function hip(v, x, y, w, d, z, c, steep = 1) {
  let k = 0
  for (; w + 2 - 2 * k > 0 && d + 2 - 2 * k > 0; k++) v.box(x - 1 + k, y - 1 + k, z + k * steep, w + 2 - 2 * k, d + 2 - 2 * k, steep, c)
  return z + k * steep
}
function drum(v, cx, cy, r, z, h, c) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 1) v.box(cx + x, cy + y, z, 1, 1, h, c) }
function dome(v, cx, cy, r, z, c) { for (let k = 0; k <= r; k++) drum(v, cx, cy, Math.round(Math.sqrt(r * r - k * k)), z + k, 1, c); return z + r + 1 }
const crenels = (v, x, y, w, d, z, c) => { for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) if ((i === 0 || j === 0 || i === w - 1 || j === d - 1) && (i + j) % 3 !== 2) v.set(x + i, y + j, z, c(x + i, y + j, z)) }
const chimney = (v, x, y, z, h) => { v.box(x, y, z, 2, 2, h, brick(['#a5604e', '#8e4f43', '#b87360'])); v.box(x, y, z + h, 2, 2, 1, '#6b5a5c'); v.smoke = [x + 1, y + 1, z + h + 1] }
const door = (v, x, y, z = 0, c = DOOR) => { v.box(x, y, z, 2, 1, 4, c); v.set(x + 1, y, z + 2, GOLD) }
const pole = (v, x, y, z, h, c) => { v.flag = [x, y, z, h * 2 + 2, c] }

const models = {
  // Plain code: timber houses that turn into town houses, then towers.
  code(v, L, roof, r) {
    const R = tiles(roof), flip = r() > 0.5
    if (L <= 1) { v.box(4, 5, 0, 8, 7, 1, '#7a6a5c'); v.box(4, 5, 1, 8, 7, 3, planks()); door(v, 7, 11, 1); v.set(11, 8, 2, LIGHT); return gable(v, 4, 5, 8, 7, 4, R, 'x', WOOD[0]) }
    if (L <= 3) {
      const h = 4 + L, w = 8 + L
      v.box(3, 4, 0, w, 9, 1, brick()); v.box(3, 4, 1, w, 9, h, plaster()); beams(v, 3, 4, w, 9, 1, h); windows(v, 3, 4, w, 9, 3, 2, 3, 0.8, r); door(v, 4, 12, 1)
      chimney(v, 5, 5, h, 8); return gable(v, 3, 4, w, 9, h + 1, R, 'x')
    }
    if (L <= 6) {
      const n = L - 2, f = 6
      v.box(2, 3, 0, 12, 11, 1, brick()); v.box(3, 4, 1, 10, 9, f, brick()); door(v, 7, 12, 1); windows(v, 3, 4, 10, 9, 3, 2, 3, 0.85, r)
      let z = 1 + f
      for (let i = 1; i < n; i++) { v.box(2, 3, z, 12, 11, f - 1, plaster(i % 2 ? CREAM : ['#e2c9a4', '#d9bd95', '#eed9b8'])); beams(v, 2, 3, 12, 11, z, f - 1); windows(v, 2, 3, 12, 11, z + 1, 2, 3, 0.8, r); z += f - 1 }
      chimney(v, 4, 5, z, 9); return gable(v, 2, 3, 12, 11, z, R, flip ? 'x' : 'y')
    }
    const base = 7, n = (L - 5) * 6
    v.box(1, 2, 0, 14, 13, 2, brick()); v.box(1, 2, 2, 14, 13, base, brick(['#b7a690', '#a5947f', '#c5b59e'])); windows(v, 1, 2, 14, 13, 4, 3, 3, 0.9, r); door(v, 7, 14, 2)
    hip(v, 1, 2, 14, 13, 2 + base, R); v.box(4, 5, 9, 8, 7, n, brick(['#cbb79a', '#b9a487', '#d8c6aa']))
    for (let z = 15; z < 7 + n; z += 6) { windows(v, 4, 5, 8, 7, z, 3, 3, 0.8, r); v.box(4, 5, z + 4, 8, 7, 1, '#8d7a68') }
    const top = hip(v, 4, 5, 8, 7, 9 + n, R, 2); pole(v, 8, 8, top - 2, 6, roof[2]); return top + 4
  },
  // Tests: a stone fort. The bigger the suite, the higher the walls.
  test(v, L, roof) {
    const B = brick(), h = 2 + L
    if (L <= 1) { for (let i = 0; i < 12; i += 2) { v.box(2 + i, 13, 0, 1, 1, 4, WOOD[i % 3]); v.box(13, 2 + i, 0, 1, 1, 4, WOOD[i % 3]) } v.box(7, 7, 0, 1, 1, 5, WOOD[0]); v.box(6, 7, 3, 3, 1, 1, '#d8b26a'); v.box(7, 7, 5, 1, 1, 1, '#d8b26a'); return 6 }
    v.box(1, 1, 0, 14, 14, 1, '#8b8078'); v.box(1, 1, 1, 14, 1, h, B); v.box(1, 1, 1, 1, 14, h, B); v.box(1, 14, 1, 14, 1, h, B); v.box(14, 1, 1, 1, 14, h, B)
    v.box(2, 2, 1, 12, 12, 1, '#b79a6c'); crenels(v, 1, 1, 14, 14, h + 1, B)
    v.box(6, 14, 1, 4, 1, Math.min(5, h), '#3b2c33'); v.box(7, 7, 1, 1, 1, 4, WOOD[0]); v.box(6, 7, 4, 3, 1, 1, '#d8b26a')
    let top = h + 2
    const tower = (x, y, t) => { v.box(x, y, 0, 4, 4, h + t, B); v.box(x - 0, y + 3, h + t - 3, 4, 1, 1, '#6e6468'); crenels(v, x, y, 4, 4, h + t, B); v.glow(x + 1, y + 3, h + t - 2, LIGHT); v.glow(x + 3, y + 1, h + t - 2, LIGHT); top = Math.max(top, h + t + 1) }
    tower(0, 0, 2 + L); if (L > 2) tower(12, 0, 3); if (L > 4) tower(0, 12, 3); if (L > 6) tower(12, 12, 2)
    if (L > 7) { v.box(5, 4, 1, 7, 7, h + 9, B); crenels(v, 5, 4, 7, 7, h + 10, B); windows(v, 5, 4, 7, 7, h + 5, 2, 2, 1, () => 0); top = h + 11 }
    pole(v, L > 7 ? 8 : 1, L > 7 ? 7 : 1, L > 7 ? h + 10 : h + 2 + L, 7, roof[0]); return top + 6
  },
  // Docs: a library with columns, then a copper dome.
  docs(v, L, roof, r) {
    const W = plaster(['#efe6d2', '#e2d6bd', '#f7f0e0'])
    if (L <= 1) { v.box(5, 7, 0, 1, 1, 6, WOOD[0]); v.box(10, 7, 0, 1, 1, 6, WOOD[0]); v.box(4, 7, 3, 8, 1, 3, WOOD[2]); v.box(5, 8, 3, 2, 1, 2, '#f4ecd8'); v.box(8, 8, 4, 2, 1, 1, '#f4ecd8'); v.box(8, 8, 3, 1, 1, 1, '#f4ecd8'); return gable(v, 4, 7, 8, 1, 6, tiles(roof), 'x') }
    const h = 5 + Math.min(L, 6)
    v.box(1, 2, 0, 14, 13, 1, '#cfc2a8'); v.box(2, 3, 1, 12, 11, 1, '#ddd1b8'); v.box(3, 4, 2, 10, 8, h, W); windows(v, 3, 4, 10, 8, 4, h - 4, 2, 0.9, r)
    for (let i = 0; i <= 10; i += 2) v.box(2 + i, 13, 2, 1, 1, h, i % 4 ? '#f7f0e0' : '#ece2cc')
    v.box(2, 3, 2 + h, 12, 11, 1, '#d6c8ab'); let z = 3 + h
    if (L > 3) { drum(v, 8, 8, 5, z, 3, W); for (let i = -4; i <= 4; i += 2) v.glow(8 + i, 13 - (Math.abs(i) > 2 ? 1 : 0), z + 1, LIGHT); z = dome(v, 8, 8, 5, z + 3, tiles(['#6fae98', '#5b9884', '#86c2ab'])); v.box(8, 8, z - 1, 1, 1, 4, GOLD); z += 2 } else z = gable(v, 2, 3, 12, 11, z, tiles(roof), 'y', '#e2d6bd')
    if (L > 7) for (const [x, y] of [[1, 2], [12, 2], [12, 12]]) { v.box(x, y, 1, 3, 3, h + 10, W); hip(v, x, y, 3, 3, h + 11, tiles(['#6fae98', '#5b9884', '#86c2ab']), 2) }
    return z
  },
  // Scripts, CI and config: the workshop. Once it matters, it gets a windmill.
  works(v, L, roof, r) {
    v.box(2, 4, 0, 12, 10, 1, '#7a6a5c')
    if (L <= 3) { const h = 3 + L; v.box(3, 5, 1, 9, 7, h, planks()); beams(v, 3, 5, 9, 7, 1, h, '#5c3b2c'); v.box(5, 11, 1, 4, 1, 3, '#3a2a2a'); v.glow(6, 11, 1, '#ff8b3d'); v.glow(7, 11, 1, '#ffb14d'); v.box(12, 12, 1, 2, 2, 2, WOOD[2]); chimney(v, 9, 6, h, 8); return gable(v, 3, 5, 9, 7, 1 + h, tiles(roof), 'x', WOOD[1]) }
    const h = 10 + L * 2, C = plaster(['#e9dcc0', '#d9caa9', '#f1e7d0'])
    for (let k = 0; k < h; k++) drum(v, 7, 8, Math.round(5.4 - 2 * k / h), 1 + k, 1, k < 4 ? brick() : C)
    v.box(6, 13, 1, 3, 1, 4, DOOR); v.glow(7, 11, 9, LIGHT); v.glow(10, 8, 11, LIGHT)
    if (L > 6) { v.box(11, 4, 1, 4, 9, 7, planks()); gable(v, 11, 4, 4, 9, 8, tiles(roof), 'y', WOOD[1]) }
    for (let k = 0; k < 6; k++) drum(v, 7, 8, Math.max(0, 5 - k), 1 + h + k, 1, tiles(roof))
    v.sails = [7, 13, h - 1, Math.min(13, 8 + L / 2)]; return h + 7
  },
  // Data: round silos and granaries.
  data(v, L, roof) {
    const n = L <= 2 ? 1 : L <= 5 ? 2 : L <= 8 ? 3 : 4, W = (x, y, z) => (z % 4 === 0 ? '#8d8f9f' : hash2(x + y, z, 7) > 0.85 ? '#d3d5dc' : '#c2c5cf')
    v.box(1, 1, 0, 14, 14, 1, '#8b8078'); let top = 0
    const spots = n === 1 ? [[8, 8, 5]] : [[5, 5, 4], [11, 11, 3], [11, 5, 3], [5, 11, 3]]
    for (let i = 0; i < n; i++) { const [x, y, q] = spots[i], h = 5 + L * 2 - i * 3; drum(v, x, y, q, 1, Math.max(4, h), W); v.glow(x, y + q, 3, LIGHT); v.glow(x + q, y, 3, LIGHT); top = Math.max(top, dome(v, x, y, q, 1 + Math.max(4, h), tiles(roof))) }
    return top
  },
  // Things people see: a market hall with striped awnings.
  market(v, L, roof, r) {
    const stripe = (x, y) => ((x + (y > 12 ? 0 : y)) % 4 < 2 ? roof[0] : '#f6ecd6')
    if (L <= 2) { for (const [x, y] of [[3, 12], [12, 12], [12, 5], [3, 5]]) v.box(x, y, 0, 1, 1, 6, WOOD[0]); v.box(4, 9, 0, 8, 3, 2, planks()); v.box(5, 10, 2, 1, 1, 1, '#e2603f'); v.box(7, 10, 2, 1, 1, 1, '#f0b43c'); v.box(9, 10, 2, 1, 1, 1, '#7fae5a'); for (let k = 0; k < 3; k++) v.box(2, 4 + k * 2, 8 - k, 12, 2 + (k === 2 ? 4 : 0), 1, stripe); return 9 }
    const n = Math.ceil((L - 1) / 2), W = plaster(['#f3dcc0', '#e8cba8', '#f9e8d2'])
    v.box(1, 2, 0, 14, 13, 1, '#b8a58c'); let z = 1
    v.box(2, 3, z, 12, 9, 6, W); for (let i = 3; i < 13; i += 3) v.box(i, 11, 2, 2, 1, 3, '#8fd0d8') && v.glow(i, 11, 2, LIGHT); for (let i = 5; i < 11; i += 3) v.glow(13, i, 3, LIGHT)
    v.box(1, 12, 6, 14, 2, 1, stripe); v.box(1, 14, 5, 14, 1, 1, stripe); v.box(3, 13, 1, 3, 2, 2, planks()); v.box(3, 13, 3, 3, 2, 1, '#e2703f'); v.box(9, 13, 1, 3, 2, 2, planks()); v.box(9, 13, 3, 3, 2, 1, '#8fb45a'); z = 7
    for (let i = 1; i < n; i++) { v.box(2, 3, z, 12, 9, 1, '#c89f78'); v.box(3, 4, z + 1, 10, 7, 5, W); windows(v, 3, 4, 10, 7, z + 2, 3, 2, 0.85, r); z += 6 }
    v.box(2, 3, z, 12, 9, 1, '#c89f78'); z = hip(v, 3, 4, 10, 7, z + 1, tiles(roof)); if (L > 5) pole(v, 8, 7, z - 1, 6, roof[0]); return z + 4
  },
  // Pictures, fonts, media: a painted tent.
  art(v, L, roof) {
    const rad = Math.min(7, 4 + Math.ceil(L / 3)), h = 3 + Math.ceil(L / 2), P = (x, y) => (Math.floor((Math.atan2(y - 8, x - 8) + Math.PI) / (Math.PI / 6)) % 2 ? roof[0] : '#f8efdc')
    drum(v, 8, 8, rad, 0, h, P); drum(v, 8, 8, rad, h, 1, () => GOLD)
    let z = h + 1; for (let k = rad; k >= 0; k--) { drum(v, 8, 8, k, z, k < 3 ? 2 : 1, P); z += k < 3 ? 2 : 1 }
    v.box(7, 8 + rad, 0, 2, 1, 4, '#3b2c33'); for (let i = -2; i <= 2; i += 4) v.glow(8 + i, 8 + rad - 1, h - 1, LIGHT); pole(v, 8, 8, z, 5, GOLD); return z + 5
  },
  // Loose files at the top of the repo: the town hall, always in the middle.
  hall(v, L, roof, r) {
    if (L <= 1) { for (const [x, y] of [[6, 7], [9, 7], [7, 9], [8, 6]]) v.box(x, y, 0, 1, 1, 1, '#8b8078'); v.box(7, 7, 0, 2, 2, 1, WOOD[1]); v.glow(7, 7, 1, '#ff8b3d'); v.glow(8, 8, 1, '#ffb14d'); v.glow(8, 7, 1, '#ffd36b'); v.glow(8, 7, 2, '#ffb14d'); v.fire = [8, 8, 3]; for (let k = 0; k < 5; k++) { v.box(2 + k, 2, k, 1, 5, 1, '#e8d9b4'); v.box(10 - k - 0, 2, k, 1, 5, 1, '#d9c79c') } return 5 }
    const h = 6 + Math.min(L, 5), t = 10 + L * 2, W = plaster(['#f0e2c4', '#e4d2ac', '#f8edd6'])
    v.box(1, 3, 0, 14, 12, 1, '#b8a58c'); v.box(2, 4, 1, 12, 9, 2, brick()); v.box(2, 4, 3, 12, 9, h - 2, W); beams(v, 2, 4, 12, 9, 3, h - 2); windows(v, 2, 4, 12, 9, 4, 3, 3, 0.9, r)
    gable(v, 2, 4, 12, 9, 1 + h, tiles(roof), 'x', '#e4d2ac'); v.box(6, 9, 1, 5, 5, t, W); beams(v, 6, 9, 5, 5, 1, t); door(v, 7, 13, 1)
    v.box(7, 13, t - 4, 3, 1, 3, '#fbf6e8'); v.set(8, 13, t - 3, '#33285c'); v.set(8, 13, t - 2, '#33285c'); v.set(9, 13, t - 3, '#33285c'); v.box(10, 10, t - 4, 1, 3, 3, '#fbf6e8'); v.set(10, 11, t - 3, '#33285c')
    const top = hip(v, 6, 9, 5, 5, 1 + t, tiles(roof), 2); pole(v, 8, 11, top - 1, 7, GOLD); return top + 6
  },
}

const memo = new Map()
export function building(kind, level, district, seed) {
  const key = [kind, level, district, seed].join('|')
  if (memo.has(key)) return memo.get(key)
  const v = new Vox(S + 2, S + 2, 90)
  const roof = ROOFS[district % ROOFS.length]
  if (level > 0) (models[kind] || models.code)(v, level, roof, rng(seed))
  v.tall = v.top()
  memo.set(key, v)
  return v
}

/** What is left when a folder is deleted: broken walls, and grass doing well. */
export function ruin(seed) {
  const key = 'ruin|' + seed
  if (memo.has(key)) return memo.get(key)
  const v = new Vox(S + 2, S + 2, 12), r = rng(seed), B = (x, y, z) => (hash2(x, y, z) > 0.62 ? '#7d9a5a' : brick(['#9a948f', '#8a8583', '#a8a29a'])(x, y, z))
  for (let i = 0; i < 12; i++) { v.box(3 + i, 3, 0, 1, 1, Math.floor(1 + r() * 5), B); v.box(3, 3 + i, 0, 1, 1, Math.floor(1 + r() * 5), B); if (r() > 0.45) v.box(3 + i, 13, 0, 1, 1, Math.floor(1 + r() * 2), B); if (r() > 0.5) v.box(13, 3 + i, 0, 1, 1, Math.floor(1 + r() * 2), B) }
  for (let i = 0; i < 9; i++) v.set(4 + Math.floor(r() * 9), 4 + Math.floor(r() * 9), 0, r() > 0.5 ? '#8fb45a' : '#9a948f')
  v.tall = v.top(); memo.set(key, v); return v
}

/** Poles and planks around a building with uncommitted changes. */
export function scaffold(height) {
  const h = Math.max(6, Math.min(30, Math.round(height * 0.6))), key = 'scaffold|' + h
  if (memo.has(key)) return memo.get(key)
  const v = new Vox(S + 3, S + 3, h + 3), c = '#d9a75c', k = '#b98645'
  for (let i = 1; i <= S; i += 7) { v.box(i, S + 1, 0, 1, 1, h + 1, c); v.box(S + 1, i, 0, 1, 1, h + 1, c) }
  for (let z = 5; z < h; z += 9) { v.box(1, S + 1, z, S + 1, 1, 1, k); v.box(S + 1, 1, z, 1, S + 1, 1, k); v.box(3 + (z % 5), S, z + 1, 2, 1, 1, '#8a5a3b') }
  v.tall = h + 1; memo.set(key, v); return v
}

export function tree(kind, seed) {
  const key = 'tree|' + kind + seed
  if (memo.has(key)) return memo.get(key)
  const v = new Vox(9, 9, 20), r = rng(kind + seed)
  if (kind === 'pine') { const h = 8 + Math.floor(r() * 5); v.box(4, 4, 0, 1, 1, 3, '#6b4430'); for (let k = 0; k < h; k++) { const q = Math.max(0, Math.round((h - k) / h * 3.2 - (k % 3 === 2 ? 1 : 0))); drum(v, 4, 4, q, 2 + k, 1, (x, y, z) => (hash2(x, y, z) > 0.7 ? '#4f8a5e' : '#3f7653')) } }
  else if (kind === 'rock') { drum(v, 4, 4, 2, 0, 1, '#958b89'); drum(v, 4, 4, 1, 1, 1, '#a9a09a') }
  else if (kind === 'bush') { drum(v, 4, 4, 1, 0, 2, (x, y, z) => (hash2(x, y, z) > 0.75 ? '#e2708a' : '#6d9a4e')) }
  else { const P = { oak: ['#7fae52', '#6d9a4a', '#97c063'], plum: ['#e58fa4', '#d67a94', '#f3adba'], gold: ['#e0a640', '#cc9034', '#f0bd59'] }[kind], h = 3 + Math.floor(r() * 3), q = 3 + (r() > 0.6 ? 1 : 0); v.box(4, 4, 0, 1, 1, h + 1, '#6b4430'); for (let z = -q; z <= q; z++) for (let y = -q; y <= q; y++) for (let x = -q; x <= q; x++) if (x * x + y * y + z * z * 1.4 <= q * q + hash2(x + 9, y + 9, z) * 2) v.set(4 + x, 4 + y, h + q + z, P[hash2(x, y, z) > 0.8 ? 2 : hash2(y, x, z) > 0.7 ? 1 : 0]) }
  v.tall = v.top(); memo.set(key, v); return v
}

export function boat(c = '#f6ecd6') {
  const key = 'boat|' + c
  if (memo.has(key)) return memo.get(key)
  const v = new Vox(12, 7, 16)
  v.box(1, 2, 0, 9, 3, 1, WOOD[1]); v.box(0, 1, 1, 12, 5, 1, WOOD[0]); v.box(1, 2, 1, 10, 3, 1, '#b98a5c'); v.box(5, 3, 2, 1, 1, 12, '#6b4430')
  for (let k = 0; k < 8; k++) v.box(6, 3, 4 + k, Math.max(1, 5 - Math.floor(k * 0.6)), 1, 1, k % 4 === 3 ? '#e07b54' : c)
  v.box(3, 3, 5, 2, 1, 6, c); v.tall = 14; memo.set(key, v); return v
}
