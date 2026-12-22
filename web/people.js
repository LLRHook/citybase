// Adventurers, drawn pixel by pixel. Each model family has a class you can tell apart from far away.
import { CLASSES } from './classes.js'
import { canvas } from './voxel.js'

export const W = 22, H = 28, FOOT = 26
const cache = new Map()

/** pose: stand, walk (4 frames), work (2 frames), sit. back: seen from behind. */
export function person(cls, pose, frame, back) {
  const key = [cls, pose, frame, back].join('|')
  if (cache.has(key)) return cache.get(key)
  const c = CLASSES[cls] || CLASSES.other, img = canvas(W, H), g = img.getContext('2d')
  const R = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h) }
  const bob = pose === 'walk' ? (frame % 2 ? -1 : 0) : pose === 'stand' ? (frame ? 1 : 0) : pose === 'sit' ? 3 : frame ? 1 : 0
  const BOOT = '#4a3340', y = 8 + bob
  if (pose === 'sit') { R(6, 23, 4, 2, BOOT); R(11, 23, 4, 2, BOOT) } else {
    const l = pose === 'walk' ? [0, -1, 0, 1][frame] : 0
    R(7, 22, 3, 4 - (l < 0 ? 2 : 0), c.dark); R(12, 22, 3, 4 - (l > 0 ? 2 : 0), c.dark)
    R(7, 25 - (l < 0 ? 2 : 0), 3, 1, BOOT); R(12, 25 - (l > 0 ? 2 : 0), 3, 1, BOOT)
  }
  // body
  R(6, y + 9, 10, 7, c.robe); R(13, y + 9, 3, 7, c.dark); R(6, y + 13, 10, 1, c.trim)
  if (cls === 'human') { R(6, y + 9, 10, 2, c.trim); if (!back) R(8, y + 11, 2, 3, c.trim) }
  if (cls === 'codex' && !back) { R(9, y + 10, 3, 5, c.trim) }
  // head
  if (c.hat === 'golem') { R(5, y, 12, 9, c.robe); R(14, y, 3, 9, c.dark); if (!back) { R(6, y + 4, 8, 2, '#3b3544'); R(7, y + 4, 2, 2, c.trim); R(11, y + 4, 2, 2, c.trim) } R(7, y - 1, 3, 1, '#7d9a5a'); R(12, y + 2, 2, 1, '#7d9a5a') } else {
    R(6, y + 1, 10, 8, back ? c.hair : c.skin)
    R(6, y, 10, 3, c.hair); R(14, y + 1, 2, 6, c.hair)
    if (!back && c.hat !== 'helm') { R(7, y + 5, 1, 2, '#2f2338'); R(11, y + 5, 1, 2, '#2f2338'); R(6, y + 7, 1, 1, '#e08a78'); R(12, y + 7, 1, 1, '#e08a78') }
  }
  const hats = {
    wizard() { R(3, y + 1, 16, 2, c.dark); R(5, y, 12, 1, c.robe); R(6, y - 2, 10, 2, c.trim); R(7, y - 4, 8, 2, c.robe); R(8, y - 6, 6, 2, c.robe); R(10, y - 8, 4, 2, c.robe); R(12, y - 8, 3, 1, c.dark); R(12, y - 4, 3, 2, c.dark) },
    beret() { R(5, y - 1, 12, 3, c.robe); R(7, y - 3, 9, 2, c.robe); R(13, y - 2, 4, 3, c.dark); R(15, y - 7, 2, 5, c.trim); R(16, y - 8, 2, 3, '#e2603f') },
    hood() { R(5, y - 1, 12, 3, c.robe); R(5, y + 2, 2, 7, c.robe); R(14, y, 3, 9, c.dark); R(8, y - 2, 7, 1, c.robe); R(14, y - 3, 3, 2, c.dark); if (back) R(6, y, 9, 9, c.robe) },
    moon() { R(5, y - 1, 12, 2, c.hair); R(14, y + 1, 3, 11, c.hair); R(6, y + 2, 10, 1, c.trim); if (!back) { R(8, y, 3, 1, '#fff6cf'); R(8, y - 2, 1, 3, '#fff6cf'); R(9, y - 3, 2, 1, '#fff6cf') } },
    helm() { R(5, y - 1, 12, 10, '#c5cedb'); R(14, y - 1, 3, 10, '#8f9bad'); R(7, y - 2, 8, 1, '#dfe5ec'); if (!back) { R(6, y + 4, 9, 2, '#2f2b45'); R(8, y + 4, 1, 1, '#7ff0d0'); R(11, y + 4, 1, 1, '#7ff0d0') } R(10, y - 6, 2, 5, c.trim); R(12, y - 5, 3, 3, c.trim) },
    star() { R(4, y + 1, 14, 1, c.dark); R(6, y - 3, 10, 4, c.robe); R(8, y - 5, 6, 2, c.robe); R(13, y - 5, 3, 6, c.dark); R(9, y - 2, 1, 3, c.trim); R(8, y - 1, 3, 1, c.trim) },
    band() { R(6, y + 2, 10, 1, c.trim); R(16, y + 2, 2, 3, c.trim) },
    straw() { R(2, y + 1, 18, 2, '#d9a54a'); R(3, y + 1, 12, 1, '#f3cb72'); R(6, y - 3, 10, 4, '#e9bb5c'); R(13, y - 3, 3, 4, '#c98f3c'); R(6, y, 10, 1, c.trim) },
  }
  hats[c.hat]?.()
  // arms and tool
  const up = pose === 'work' && !frame, hand = c.hat === 'helm' || c.hat === 'golem' ? c.dark : c.skin
  R(15, y + 10, 2, 4, c.dark); R(15, y + 14, 2, 1, hand)
  if (pose === 'work') {
    R(4, y + (up ? 6 : 10), 2, 4, c.robe); R(3, y + (up ? 4 : 12), 2, 2, hand)
    if (up) { R(3, y - 3, 1, 8, '#7d4f35'); R(1, y - 5, 5, 3, '#6b7488'); R(1, y - 5, 5, 1, '#aab4c6') } else { R(0, y + 13, 5, 1, '#7d4f35'); R(-1, y + 11, 3, 5, '#6b7488'); R(-1, y + 11, 3, 1, '#aab4c6') }
  } else {
    R(5, y + 10, 2, 4, c.robe); R(4, y + 14, 2, 1, hand)
    if (c.tool === 'staff' && pose !== 'sit') { R(3, y + 2, 1, 16 - bob, '#7d4f35'); R(2, y - 1, 3, 3, c.trim); R(2, y - 1, 1, 1, '#fff6cf') }
    if (c.tool === 'book') { R(3, y + 12, 5, 4, '#a5413a'); R(3, y + 12, 1, 4, '#f4ecd8') }
    if (c.tool === 'lute' && pose !== 'sit') { R(4, y + 11, 5, 4, '#c98a45'); R(8, y + 10, 4, 1, '#7d4f35') }
    if (c.tool === 'glass' && pose !== 'sit') { R(2, y + 13, 4, 2, '#caa24a') }
  }
  // outline
  const d = g.getImageData(0, 0, W, H), o = new Uint8ClampedArray(d.data)
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    const p = (yy * W + xx) * 4
    if (o[p + 3]) continue
    if ((xx && o[p - 1]) || (xx < W - 1 && o[p + 7]) || (yy && o[p - W * 4 + 3]) || (yy < H - 1 && o[p + W * 4 + 3])) { d.data[p] = 47; d.data[p + 1] = 32; d.data[p + 2] = 58; d.data[p + 3] = 255 }
  }
  g.putImageData(d, 0, 0)
  cache.set(key, img)
  return img
}

const art = (rows, pal) => { const c = canvas(rows[0].length, rows.length), g = c.getContext('2d'); rows.forEach((r, y) => [...r].forEach((ch, x) => { if (pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1) } })); return c }
const INK = '#2f203a', I = { x: INK, r: '#d8453a', g: '#4d9a52', y: '#dd9a22', b: '#3d6fb8', w: '#fff', o: '#b87340' }
export const ICONS = {
  build: art(['..xxx..', '.xxxxx.', '.xxxxx.', '...o...', '...o...', '...o...', '...o...'], I),
  scout: art(['..xxx..', '.x...x.', 'x..b..x', 'x.bbb.x', 'x..b..x', '.x...x.', '..xxx..'], I),
  run: art(['x......', '.x.....', '..x....', '.x.....', 'x......', '...xxxx', '.......'], I),
  test: art(['.xxxxx.', '..x.x..', '..x.x..', '.x...x.', '.xgggx.', 'xgggggx', 'xxxxxxx'], I),
  pass: art(['......g', '.....gg', 'g...gg.', 'gg.gg..', '.ggg...', '..g....', '.......'], I),
  fail: art(['rr...rr', '.rr.rr.', '..rrr..', '..rrr..', '.rr.rr.', 'rr...rr', '.......'], I),
  commit: art(['xrrrr..', 'xrrrrr.', 'xrrrr..', 'x......', 'x......', 'x......', 'x......'], I),
  web: art(['..xxx..', '.xbxbx.', 'xbbxbbx', 'xxxxxxx', 'xbbxbbx', '.xbxbx.', '..xxx..'], I),
  think: art(['.......', '.......', 'xx.xx.x', 'xx.xx.x', '.......', '.......', '.......'], I),
  ask: art(['..rrr..', '..rrr..', '..rrr..', '..rrr..', '.......', '..rrr..', '..rrr..'], I),
  report: art(['xxxxxxx', 'xyyyyyx', 'xx.y.xx', 'x.xxx.x', 'x.....x', 'xxxxxxx', '.......'], I),
}
const bubbles = new Map()
export function bubble(icon) {
  if (bubbles.has(icon)) return bubbles.get(icon)
  const c = canvas(13, 15), g = c.getContext('2d')
  g.fillStyle = INK; g.fillRect(1, 0, 11, 12); g.fillRect(0, 1, 13, 10); g.fillRect(5, 12, 3, 1); g.fillRect(6, 13, 1, 1)
  g.fillStyle = '#fffaf0'; g.fillRect(1, 1, 11, 10); g.fillRect(6, 11, 1, 2)
  g.drawImage(ICONS[icon] || ICONS.think, 3, 2)
  bubbles.set(icon, c); return c
}
export const SLIME = [
  art(['.....xxxx.....', '...xxmmmmxx...', '..xmmllmmmmx..', '.xmmlmmmmmmmx.', '.xmxxmmxxmmmx.', 'xmmxxmmxxmmmmx', 'xmmmmxxmmmmmdx', 'xmmmmmmmmmmddx', '.xxxxxxxxxxxx.'], { x: '#3c1f4a', m: '#b257c0', l: '#e8a5ea', d: '#8b3f9e' }),
  art(['..............', '..............', '....xxxxxx....', '..xxmmllmmxx..', '.xmmlmmmmmmmx.', 'xmmxxmmxxmmmmx', 'xmmxxmmxxmmmdx', 'xmmmmxxmmmmddx', '.xxxxxxxxxxxx.'], { x: '#3c1f4a', m: '#b257c0', l: '#e8a5ea', d: '#8b3f9e' })]
