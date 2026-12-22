// Draws the world and moves everyone around in it. All coordinates are art pixels.
import { SIZE, boat, building, ruin, scaffold, tree } from './buildings.js'
import { FOOT, H as PH, SLIME, W as PW, bubble, person } from './people.js'
import { GROUND, PITCH, island, water } from './terrain.js'
import { canvas, free, hash2, room, setLight, tint, wipe } from './voxel.js'

const iso = (x, y, z = GROUND) => [(x - y) * 2, x + y - z * 2]
export const PHASES = ['day', 'dusk', 'night', 'dawn']
const TINT = [null, '#ffb59a', '#7075b4', '#e2bfe0']

// ---- light
/** People and slimes are tiny and shared, so they are tinted on first use. */
let shadows = new Map()
function shaded(img, phase) {
  if (!phase) return img
  if (!shadows.has(img)) {
    const c = canvas(img.width, img.height), g = c.getContext('2d')
    g.drawImage(img, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = TINT[phase]; g.fillRect(0, 0, c.width, c.height)
    g.globalCompositeOperation = 'destination-in'; g.drawImage(img, 0, 0)
    shadows.set(img, c)
  }
  return shadows.get(img)
}
/** Small moving parts, painted once per position instead of dot by dot in every frame. */
const stamps = new Map()
function stamp(key, w, h, ox, oy, paint) {
  if (!stamps.has(key)) {
    const at = room(w, h), g = at.img.getContext('2d')
    g.save(); g.translate(at.sx + ox, at.sy + oy); paint(g); g.restore()
    stamps.set(key, { ...at, w, h, ox, oy })
  }
  return stamps.get(key)
}
const TURN = 16, WAVE = 8
const sails = (n, step) => stamp(`sails ${n} ${step}`, Math.ceil(n * 4) + 10, Math.ceil(n * 6) + 10, Math.ceil(n * 2) + 5, Math.ceil(n * 3) + 5, (g) => {
  for (let k = 0; k < 4; k++) {
    const q = (step / TURN + k) * Math.PI / 2, dx = Math.cos(q), dy = Math.sin(q)
    for (let u = 1; u < n; u += 0.5) for (let w = 0; w < (u > 3 ? 3 : 0.5); w += 0.5) { const hx = u * dx - w * dy, hz = u * dy + w * dx; g.fillStyle = tint(w ? (Math.floor(u) % 3 ? '#f6ecd6' : '#d9c7a4') : '#6b4430'); g.fillRect(Math.round(hx * 1.9), Math.round(hx * 0.95 - hz * 1.9), 2, 2) }
  }
  g.fillStyle = tint('#f2b632'); g.fillRect(-1, -1, 3, 3)
})
const flag = (colour, step) => stamp(`flag ${colour} ${step}`, 10, 9, 0, 2, (g) => { for (let k = 0; k < 8; k++) { g.fillStyle = tint(colour); g.fillRect(k, Math.round(Math.sin(step / WAVE * Math.PI * 2 - k * 0.55) * 0.35 * Math.min(k, 4) / 1.6), 1, 5 - (k > 5 ? 1 : 0)) } })
const painted = new Set()
/** The light changed: forget every sprite, to be painted again when next seen. */
function repaint() { for (const v of painted) v.cuts.clear(); painted.clear(); stamps.clear(); wipe(); shadows = new Map() }
function spriteOf(vox, cut) {
  const n = Math.max(1, Math.min(vox.tall, Math.round(cut)))
  vox.cuts ||= new Map()
  // A half-raised building is only seen for a moment, so only the latest one is kept.
  if (!vox.cuts.has(n)) { for (const [k, r] of vox.cuts) if (k !== vox.tall) { free(r.img); free(r.glow?.img); vox.cuts.delete(k) } vox.cuts.set(n, vox.render(n, n === vox.tall)); painted.add(vox) }
  return vox.cuts.get(n)
}
const put = (g, r, x, y, from = r) => g.drawImage(from.img, from.sx, from.sy, r.w, r.h, x - r.ox, y - r.oy, r.w, r.h)
const halo = (() => { let c; return () => { if (c) return c; c = canvas(64, 34); const g = c.getContext('2d'); for (let y = 0; y < 34; y++) for (let x = 0; x < 64; x++) { const d = 1 - Math.hypot((x - 32) / 32, (y - 17) / 17); if (d > 0 && d > hash2(x, y, 3) * 0.55) { g.fillStyle = `rgba(255,190,90,${(0.05 + d * 0.16).toFixed(3)})`; g.fillRect(x, y, 1, 1) } } return c } })()

let uid = 0
export class View {
  constructor(town) {
    this.town = town; this.x = 0; this.y = 0; this.seed = [...town.key].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7) >>> 0
    this.shown = []; this.actors = new Map(); this.slimes = new Map(); this.bits = []; this.words = []
    this.sync(true); this.crew()
  }
  /** The land is only kept while somebody is looking at it. */
  get isl() { return (this.land ||= island(this.active, this.seed % 9973)) }
  drop() { if (this.land) { this.land.frames.forEach(free); this.land = null } }
  stale() { if (this.card) { free(this.card.img); this.card = null } }
  /** Bring buildings in line with the town. New work rises block by block unless `instant`. */
  sync(instant) {
    const t = this.town, active = []
    t.plots.forEach((p, i) => { if (t.work[i] > 0 || p.id === '*') active.push(p.at) })
    const sig = active.map(String).join('|')
    if (sig !== this.sig) { this.sig = sig; this.active = active; this.drop(); this.stale() }
    t.plots.forEach((p, i) => {
      const there = t.work[i] > 0 || p.id === '*', level = there ? (t.isRuin(i) ? -1 : t.level(i)) : 0
      const s = this.shown[i] ||= { level: 0, cut: 0, to: 0, vox: null }
      if (s.level === level && s.id === p.id) return
      this.stale(); if (!instant) this.moving = 3
      const was = s.vox ? s.cut : 0
      s.vox = level === 0 ? null : level < 0 ? ruin(p.id) : building(p.kind, level, t.district(i), p.id)
      s.to = s.vox ? s.vox.tall : 0; s.cut = instant || level < 0 ? s.to : Math.min(was * 0.8, s.to - 2); s.level = level; s.id = p.id
      if (!instant && s.vox && level > 0) s.dust = 1
    })
  }
  spot(i, k = 0) { const [x, y] = this.town.plots[i].at; return k % 5 < 3 ? [x * PITCH - 5 + (k % 5) * 5, y * PITCH + PITCH / 2 + (k % 2)] : [x * PITCH + PITCH / 2 + (k % 2), y * PITCH - 2 + ((k % 5) - 3) * 6] }
  crew() {
    const list = this.town.roster().slice(0, 14), keep = new Set(list.map((h) => h.key))
    for (const h of list) {
      let a = this.actors.get(h.key)
      if (!a) {
        const k = this.actors.size, [x, y] = this.spot(0, k)
        this.actors.set(h.key, a = { id: ++uid, k, x, y, path: [], pose: 'stand', face: 1, back: false, until: 0, rest: 2 + (k * 1.7) % 9, plot: 0 })
      }
      Object.assign(a, h)
    }
    for (const [k, a] of this.actors) if (!keep.has(k) && !a.live) this.actors.delete(k)
  }
  /** Walk along the streets: out of the door, across, then along. */
  send(a, i, k = a.k) {
    const [tx, ty] = this.spot(i, k)
    if (a.plot === i && !a.path.length) return
    a.plot = i
    const lane = (v) => (Math.round(v / PITCH - 0.5) + 0.5) * PITCH
    const y0 = lane(a.y), y1 = lane(ty - 1), x1 = lane(tx + (a.x > tx ? 2 : -2))
    a.path = Math.abs(y0 - y1) < 1 ? [[a.x, y0], [tx, y0], [tx, ty]] : [[a.x, y0], [x1, y0], [x1, y1], [tx, y1], [tx, ty]]
  }
  work(key, i, icon, secs = 4) {
    const a = this.actors.get(key)
    if (!a) return null
    this.send(a, i); a.icon = icon; a.busy = secs; a.rest = 6 + Math.random() * 8
    return a
  }
  say(i, text, color) { const [x, y] = this.town.plots[i].at, [sx, sy] = iso(x * PITCH, y * PITCH); this.words.push({ x: sx, y: sy - (this.shown[i]?.vox?.tall || 6) * 2 - 6, text, color, t: 0 }) }
  burst(sx, sy, n, colors, up = 34) { for (let i = 0; i < n && this.bits.length < 500; i++) this.bits.push({ x: sx + (Math.random() - 0.5) * 10, y: sy, vx: (Math.random() - 0.5) * 40, vy: -Math.random() * up - 8, g: 70, t: 0, life: 0.6 + Math.random() * 0.7, c: colors[Math.floor(Math.random() * colors.length)] }) }
  cheer(key, level) { const a = this.actors.get(key); if (!a) return; a.level = level; a.glow = 1.8; const [x, y] = iso(a.x, a.y); this.words = this.words.filter((w) => w.key !== key); this.words.push({ key, x, y: y - 30, text: 'LEVEL ' + level, color: '#ffe08a', t: 0 }); this.burst(x, y - 10, 26, ['#ffe08a', '#fff6cf', '#f2b632'], 60) }

  update(dt, time) {
    this.moving = Math.max(0, (this.moving || 0) - dt)
    for (const s of this.shown) if (s.vox && s.cut < s.to) s.cut = Math.min(s.to, s.cut + dt * Math.max(12, s.to * 0.9))
    for (const a of this.actors.values()) {
      if (a.glow > 0) a.glow -= dt
      if (a.path.length) {
        const [tx, ty] = a.path[0], dx = tx - a.x, dy = ty - a.y, d = Math.hypot(dx, dy), v = (a.busy || a.live ? 19 : 9) * dt * (1 + Math.min(3, a.path.length > 3 ? 0.6 : 0))
        if (d <= v) { a.x = tx; a.y = ty; a.path.shift() } else { a.x += dx / d * v; a.y += dy / d * v; a.back = dx + dy < -0.01 * d; a.face = dx - dy < 0 ? 1 : -1 }
        a.pose = 'walk'; a.walked = (a.walked || 0) + v
        if (!a.path.length) { a.pose = 'stand'; a.back = false }
        continue
      }
      if (a.busy > 0 || a.live) {
        a.busy = Math.max(0, (a.busy || 0) - dt)
        const doing = a.icon === 'build' || a.icon === 'commit' || a.icon === 'run' || a.icon === 'fail'
        a.pose = doing && a.busy > 0 ? 'work' : 'stand'
        a.back = (a.k % 5 < 3 || a.icon === 'scout') && !['ask', 'report'].includes(a.icon); a.face = a.k % 5 < 3 ? -1 : 1
        if (a.pose === 'work' && Math.floor(time * 3) !== a.hit) { a.hit = Math.floor(time * 3); if (a.hit % 2) { const [x, y] = iso(a.x, a.y); this.burst(x + 6, y - 14, 3, ['#ffe08a', '#f4e3b8', '#d9b98a'], 22) } }
        if (!a.busy && !a.live) a.icon = null
        continue
      }
      a.pose = a.k % 3 === 2 && a.plot === 0 ? 'sit' : 'stand'; a.back = false
      if ((a.rest -= dt) < 0) {
        a.rest = 7 + Math.random() * 16
        const open = this.shown.map((s, i) => (s.vox ? i : -1)).filter((i) => i >= 0)
        this.send(a, Math.random() < 0.45 ? 0 : open[Math.floor(Math.random() * open.length)])
      }
    }
    for (const b of this.bits) { b.t += dt; b.vy += b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt }
    this.bits = this.bits.filter((b) => b.t < b.life)
    for (const w of this.words) w.t += dt
    this.words = this.words.filter((w) => w.t < 2.2)
  }
}

export class Scene {
  constructor(el) {
    this.el = el; this.g = el.getContext('2d', { alpha: false }); this.views = new Map(); this.cam = { x: 0, y: 0, z: 3 }; this.goal = null
    this.sea = water(); this.phase = 0; this.time = 0; this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.clouds = [0, 1, 2].map((s) => { const c = canvas(260, 110), g = c.getContext('2d'); for (let y = 0; y < 110; y += 2) for (let x = 0; x < 260; x += 2) { const e = 1 - Math.hypot((x - 130) / 130, (y - 55) / 55); let v = 0; for (let o = 0; o < 3; o++) v += Math.sin((x + s * 90) / (34 >> o) + o) * Math.cos((y - s * 40) / (17 >> o) + o * 2) / (1 << o); if (e + v * 0.22 > 0.42) { g.fillStyle = '#1f3a5c'; g.fillRect(x, y, 2, 2) } } return c })
  }
  /**
   * Up close, one art pixel covers several screen pixels, so a sharp screen gains nothing from a
   * full-size canvas. We draw small and let the browser enlarge it: a quarter of the memory and work.
   */
  sharp(on) {
    const full = Math.min(3, devicePixelRatio || 1), r = on || !Number.isInteger(full) ? full : 1
    if (r !== this.dpr) { if (this.dpr) this.cam.z *= r / this.dpr; this.dpr = r; this.resize() }
  }
  get zoomed() { return this.cam.z / this.dpr }
  resize() { const r = (this.dpr ||= Math.min(3, devicePixelRatio || 1)); this.el.width = Math.round(this.el.clientWidth * r); this.el.height = Math.round(this.el.clientHeight * r) }
  add(town) { const v = new View(town); this.views.set(town.key, v); this.layout(); return v }
  /** Oldest project in the middle, newer ones around it, none touching. */
  layout() {
    const done = []
    for (const v of [...this.views.values()].sort((a, b) => a.town.first - b.town.first)) {
      const at = v.town.plots.map((p) => p.at), u = at.map(([x, y]) => x - y), s = at.map(([x, y]) => x + y)
      const w = (Math.max(...u) - Math.min(...u)) * PITCH + 90, h = (Math.max(...s) - Math.min(...s)) * PITCH / 2 + 74, mx = (Math.max(...u) + Math.min(...u)) * PITCH, my = (Math.max(...s) + Math.min(...s)) / 2 * PITCH
      let x = 0, y = 0
      for (let k = 0; k < 4000; k++) {
        const r = Math.sqrt(k) * 26, q = k * 2.39996
        x = Math.cos(q) * r * 1.5; y = Math.sin(q) * r * 0.8
        if (done.every((d) => ((x - d.x) / (w + d.w)) ** 2 + ((y - d.y) / (h + d.h)) ** 2 > 1)) break
      }
      done.push({ x, y, w, h }); v.x = Math.round(x - mx); v.y = Math.round(y - my); v.w = w; v.h = h; v.mx = mx; v.my = my
    }
  }
  bounds() { const b = [1e9, 1e9, -1e9, -1e9]; for (const v of this.views.values()) { const x = v.x + v.mx, y = v.y + v.my; b[0] = Math.min(b[0], x - v.w); b[1] = Math.min(b[1], y - v.h - 60); b[2] = Math.max(b[2], x + v.w); b[3] = Math.max(b[3], y + v.h + 30) } return b }
  fit(key, inset = [0, 0, 0, 0], jump) {
    this.sharp(true)
    let b
    if (key) { const v = this.views.get(key); b = [v.x + v.mx - v.w, v.y + v.my - v.h - 50, v.x + v.mx + v.w, v.y + v.my + v.h + 6] } else b = this.bounds()
    const W = this.el.width - (inset[1] + inset[3]) * this.dpr, H = this.el.height - (inset[0] + inset[2]) * this.dpr
    let z = Math.min(W / (b[2] - b[0]), H / (b[3] - b[1]))
    z = this.snap(z)
    this.go((b[0] + b[2]) / 2 - (inset[3] - inset[1]) * this.dpr / 2 / z, (b[1] + b[3]) / 2 - (inset[0] - inset[2]) * this.dpr / 2 / z, z, jump)
  }
  /** Whole art pixels only, in steps the small canvas can show too. */
  snap(z) { const r = this.dpr; return z >= r ? Math.min(6, Math.floor(z / r)) * r : z >= 1 ? 1 : Math.max(0.25, z) }
  /** Go and stand at a spot in a town. `side` is how far the panels push the middle, in CSS pixels. */
  visit(view, [x, y], side = 0, least = 2) { this.sharp(true); const z = this.snap(Math.max(least * this.dpr, Math.min(5 * this.dpr, this.cam.z))); this.go(view.x + (x - y) * 2 + side * this.dpr / 2 / z, view.y + x + y - 22, z) }
  go(x, y, z = this.cam.z, jump) { if (jump || this.calm) { this.cam = { x, y, z }; this.goal = null } else this.goal = { x, y, z, from: { ...this.cam }, t: 0 } }
  zoom(dir, px, py) {
    this.goal = null
    this.sharp(true)
    const steps = [0.25, 0.35, 0.5, 1, ...[1, 2, 3, 4, 5, 6].map((n) => n * this.dpr)].filter((s, i, a) => a.indexOf(s) === i), c = this.cam
    const now = dir > 0 ? steps.find((s) => s > c.z + 0.01) : [...steps].reverse().find((s) => s < c.z - 0.01)
    if (!now) return
    const dx = px * this.dpr - this.el.width / 2, dy = py * this.dpr - this.el.height / 2
    this.cam = { x: c.x + dx / c.z - dx / now, y: c.y + dy / c.z - dy / now, z: now }
  }
  pan(dx, dy) { this.goal = null; this.cam.x -= dx * this.dpr / this.cam.z; this.cam.y -= dy * this.dpr / this.cam.z }
  toWorld(px, py) { return [(px * this.dpr - this.el.width / 2) / this.cam.z + this.cam.x, (py * this.dpr - this.el.height / 2) / this.cam.z + this.cam.y] }
  toScreen(x, y) { return [((x - this.cam.x) * this.cam.z + this.el.width / 2) / this.dpr, ((y - this.cam.y) * this.cam.z + this.el.height / 2) / this.dpr] }

  pick(px, py) {
    const [wx, wy] = this.toWorld(px, py)
    for (const v of this.views.values()) {
      const x = wx - v.x, y = wy - v.y
      let best = null
      for (const a of v.actors.values()) { const [sx, sy] = iso(a.x, a.y); if (x > sx - 8 && x < sx + 8 && y > sy - 24 && y < sy + 3 && (!best || a.x + a.y > best.d)) best = { d: a.x + a.y, view: v, actor: a } }
      if (best && this.zoomed >= 0.5) return best
      v.shown.forEach((s, i) => {
        if (!s.vox) return
        const [X, Y] = v.town.plots[i].at, [sx, sy] = iso(X * PITCH - SIZE / 2, Y * PITCH - SIZE / 2), r = spriteOf(s.vox, s.cut), lx = Math.floor(x - sx + r.ox), ly = Math.floor(y - sy + r.oy)
        if (lx >= 0 && ly >= 0 && lx < r.w && ly < r.h && r.solid[ly * r.w + lx] && (!best || X + Y > best.d)) best = { d: X + Y, view: v, plot: i }
      })
      if (best) return best
      if (((x - v.mx) / v.w) ** 2 + ((y - v.my) / v.h) ** 2 < 0.8) return { view: v }
    }
    return null
  }

  draw(dt) {
    this.time += dt
    const { g, time, phase } = this
    if (phase !== this.was) { this.was = phase; setLight(TINT[phase]); repaint(); this.sea.forEach(free); this.sea = water(); for (const v of this.views.values()) { v.drop(); v.stale() } }
    if (this.goal) {
      const q = this.goal; q.t = Math.min(1, q.t + dt / 0.9)
      const e = q.t < 0.5 ? 4 * q.t ** 3 : 1 - (-2 * q.t + 2) ** 3 / 2
      const z = Math.exp(Math.log(q.from.z) + (Math.log(q.z) - Math.log(q.from.z)) * e)
      // Keep the zoom centred on the straight line between the two views.
      const k = Math.abs(1 / q.z - 1 / q.from.z) < 1e-6 ? e : (1 / z - 1 / q.from.z) / (1 / q.z - 1 / q.from.z)
      this.cam = { x: q.from.x + (q.x - q.from.x) * k, y: q.from.y + (q.y - q.from.y) * k, z }
      if (q.t === 1) { this.cam = { x: q.x, y: q.y, z: q.z }; this.goal = null }
    }
    if (!this.goal) this.sharp(this.cam.z / this.dpr < 1)
    const c = this.cam, W = this.el.width, H = this.el.height, tx = Math.round(W / 2 - c.x * c.z), ty = Math.round(H / 2 - c.y * c.z)
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = c.z < 1; g.globalAlpha = 1
    const tile = this.sea[Math.floor(time * (this.calm ? 0 : 2)) % 4], pat = g.createPattern(tile, 'repeat')
    pat.setTransform(new DOMMatrix([c.z, 0, 0, c.z, tx, ty])); g.fillStyle = pat; g.fillRect(0, 0, W, H)
    this.inView = []
    let budget = 2 // map pictures to make in one frame
    for (const v of [...this.views.values()].sort((a, b) => a.y + a.my - b.y - b.my)) {
      const X = tx + (v.x + v.mx) * c.z, Y = ty + (v.y + v.my) * c.z
      if (X - (v.w + 60) * c.z > W || X + (v.w + 60) * c.z < 0 || Y - (v.h + 190) * c.z > H || Y + (v.h + 60) * c.z < 0) { v.update(dt, time); if (time - (v.looked || 0) > 5) v.drop(); continue }
      this.inView.push(v)
      if (c.z <= 0.5 && !v.moving) {
        v.update(dt, time)
        if (!v.card && budget > 0) { budget--; this.photograph(v) }
        if (v.card) { g.setTransform(c.z, 0, 0, c.z, tx + v.x * c.z, ty + v.y * c.z); g.drawImage(v.card.img, v.card.x, v.card.y, v.card.img.width * 2, v.card.img.height * 2); for (const a of v.actors.values()) if (a.live) this.drawActor(v, a, true) }
        if (time - (v.looked || 0) > 5) v.drop()
        continue
      }
      v.looked = time
      g.setTransform(c.z, 0, 0, c.z, tx + v.x * c.z, ty + v.y * c.z)
      this.drawTown(v, dt)
    }
    if (!this.calm && c.z >= 1 && phase !== 2) {
      g.setTransform(c.z, 0, 0, c.z, tx, ty); g.globalAlpha = 0.1
      const [wx0, wy0] = [c.x - W / 2 / c.z, c.y - H / 2 / c.z], vw = W / c.z + 520, vh = H / c.z + 220
      this.clouds.forEach((cl, i) => { const mod = (n, m) => ((n % m) + m) % m; g.drawImage(cl, Math.round(wx0 - 260 + mod(time * (5 + i) + i * 410 - wx0, vw)), Math.round(wy0 - 110 + mod(i * 230 + time * 1.5 - wy0, vh))) })
      g.globalAlpha = 1
    }
    this.labels(tx, ty)
  }

  /** A half-size picture of an island for the whole map, so far-away towns cost almost nothing. */
  photograph(v) {
    const L = v.isl, up = 120, img = canvas(Math.ceil(L.W / 2), Math.ceil((L.H + up) / 2)), g = img.getContext('2d'), mine = this.g
    g.imageSmoothingQuality = 'high'; g.setTransform(0.5, 0, 0, 0.5, L.ox / 2, (L.oy + up) / 2)
    const { hover, sel } = this
    this.g = g; this.hover = this.sel = null; this.drawTown(v, 0, true); Object.assign(this, { g: mine, hover, sel })
    v.card = { img, x: -L.ox, y: -L.oy - up }; v.drop()
  }

  drawTown(v, dt, still) {
    const { g, time, phase } = this, t = v.town, L = v.isl, f = this.calm ? 0 : Math.floor(time * 1.2) % 2
    if (!still) v.update(dt, time)
    const list = []
    const sail = () => { const q = time * 0.05 + v.seed, bx = v.mx + Math.cos(q) * (v.w * 0.98), by = v.my + Math.sin(q) * (v.h * 1.08); return [bx, by, Math.sin(q) < 0] }
    const [bx, by, behind] = sail(), b = spriteOf(boat(), 99), ship = () => { g.save(); g.translate(Math.round(bx), Math.round(by + Math.sin(time * 2) * 0.8)); if (Math.cos(time * 0.05 + v.seed + Math.PI / 2) < 0) g.scale(-1, 1); put(g, b, 0, 0); g.restore() }
    g.drawImage(L.frames[f], -L.ox, -L.oy)
    if (behind) ship()
    for (const k of L.trees) list.push([k.x + k.y, 0, k])
    v.shown.forEach((s, i) => { if (s.vox) { const [X, Y] = t.plots[i].at; list.push([(X + Y) * PITCH, 1, s, i, X * PITCH, Y * PITCH]) } })
    if (!still) for (const a of v.actors.values()) list.push([a.x + a.y, 2, a])
    for (const [i, m] of v.slimes) { const [x, y] = v.spot(i, 2); list.push([x + y + 1, 3, m, x + 3, y + 1]) }
    list.sort((p, q) => p[0] - q[0])
    for (const o of list) {
      if (o[1] === 0) { const k = o[2], r = spriteOf(tree(k.kind, k.s), 99), [x, y] = iso(k.x - 4, k.y - 4, k.z); put(g, r, x, y) }
      else if (o[1] === 1) this.drawBuilding(v, o[2], o[3], o[4], o[5], dt)
      else if (o[1] === 2) this.drawActor(v, o[2])
      else { const [x, y] = iso(o[3], o[4]), hop = Math.abs(Math.sin(time * 4)); g.fillStyle = 'rgba(30,20,50,.25)'; g.fillRect(Math.round(x) - 6, Math.round(y) - 1, 12, 2); g.drawImage(shaded(SLIME[hop > 0.4 ? 0 : 1], phase), Math.round(x) - 7, Math.round(y - 8 - hop * 4)) }
    }
    if (!behind) ship()
    // Anyone at work shows faintly through the buildings in front of them.
    if (!still) for (const a of v.actors.values()) if (a.live || a.busy > 0 || this.sel?.actor === a) this.drawActor(v, a, true)
    if (phase === 2 || phase === 1) { g.globalCompositeOperation = 'lighter'; if (phase === 1) g.globalAlpha = 0.5; v.shown.forEach((s, i) => { if (s.vox && s.level > 0 && t.fresh(i)) { const [X, Y] = t.plots[i].at, [x, y] = iso(X * PITCH + 5, Y * PITCH + 5); g.drawImage(halo(), Math.round(x) - 32, Math.round(y) - 19) } }); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over' }
    for (const p of v.bits) { g.fillStyle = p.c; g.globalAlpha = Math.min(1, (p.life - p.t) * 3); const n = p.n || 1; g.fillRect(Math.round(p.x), Math.round(p.y), n, n) }
    g.globalAlpha = 1
  }

  drawBuilding(v, s, i, X, Y, dt) {
    const { g, phase, time } = this, t = v.town, r = spriteOf(s.vox, s.cut), [x, y] = iso(X - SIZE / 2, Y - SIZE / 2), at = (a, b, z) => [x + (a - b) * 2, y + a + b - z * 2]
    const lit = t.fresh(i) && s.level > 0, whole = s.cut >= s.to
    put(g, r, x, y)
    if (r.glow && phase !== 3 && lit) put(g, r, x, y, r.glow)
    if (this.hover?.view === v && this.hover.plot === i || this.sel?.view === v && this.sel.plot === i) this.bracket(X, Y)
    if (!whole && !this.calm && Math.random() < dt * 40) { const [px, py] = at(2 + Math.random() * 13, 2 + Math.random() * 13, s.cut); v.burst(px, py, 1, ['#e9d8b4', '#cdb48a', '#fff6e0'], 14) }
    if (t.dirty[i] && t.live && s.level >= 0) { const k = scaffold(s.vox.tall), q = spriteOf(k, 99); put(g, q, x, y) }
    if (!whole) return
    if (s.vox.flag) {
      const [fx, fy, fz, n, col] = s.vox.flag, [px, py] = at(fx + 0.5, fy + 0.5, fz)
      g.fillStyle = tint('#efe6d6'); g.fillRect(Math.round(px), Math.round(py) - n, 1, n)
      put(g, flag(col, this.calm ? 0 : Math.floor((time * 0.8 + i * 0.16) * WAVE) % WAVE), Math.round(px) + 1, Math.round(py) - n)
    }
    if (s.vox.sails) {
      const [fx, fy, fz, n] = s.vox.sails, [px, py] = at(fx + 1, fy + 1, fz), turn = this.calm ? 0.25 : time * (lit ? 0.57 : 0.08)
      put(g, sails(n, Math.floor((turn + i * 0.3) * TURN) % TURN), Math.round(px), Math.round(py))
    }
    if (s.vox.smoke && lit && !this.calm && Math.random() < dt * 2.2) { const [px, py] = at(...s.vox.smoke); v.bits.push({ x: px, y: py, vx: 3 + Math.random() * 3, vy: -9, g: -1, t: 0, life: 2.4, c: phase === 2 ? '#7f86b8' : '#efe9e2', n: 2 }) }
    if (s.vox.fire && !this.calm && Math.random() < dt * 9) { const [px, py] = at(...s.vox.fire); v.bits.push({ x: px + Math.random() * 4 - 2, y: py, vx: Math.random() * 6 - 3, vy: -14, g: -4, t: 0, life: 0.9, c: ['#ffb14d', '#ff8b3d', '#ffe08a'][Math.floor(Math.random() * 3)] }) }
  }
  bracket(X, Y) {
    const { g } = this, n = PITCH / 2 - 2
    g.fillStyle = '#fff6cf'
    for (const [a, b, da, db] of [[-n, -n, 1, 1], [n, -n, -1, 1], [n, n, -1, -1], [-n, n, 1, -1]]) for (let k = 0; k < 5; k++) { let [x, y] = iso(X + a + da * k, Y + b); g.fillRect(x - 1, y, 3, 1); [x, y] = iso(X + a, Y + b + db * k); g.fillRect(x - 1, y, 3, 1) }
  }
  drawActor(v, a, ghost) {
    const { g, phase, time } = this, [sx, sy] = iso(a.x, a.y), x = Math.round(sx), y = Math.round(sy)
    const frame = a.pose === 'walk' ? Math.floor((a.walked || 0) / 2.6) % 4 : a.pose === 'work' ? Math.floor(time * 3 + a.k * 0.3) % 2 : a.pose === 'sit' ? 0 : this.calm ? 0 : Math.floor(time * 1.4 + a.k * 0.37) % 2
    if (!ghost) { g.fillStyle = 'rgba(30,20,50,.26)'; g.fillRect(x - 6, y - 1, 12, 3); g.fillRect(x - 4, y - 2, 8, 5) }
    if (a.glow > 0 && ghost) { g.globalAlpha = Math.min(1, a.glow) * 0.75; for (let k = -7; k < 8; k++) { g.fillStyle = Math.abs(k) < 4 ? '#fff6cf' : '#ffe08a'; const n = 60 + hash2(k + 9, Math.floor(time * 14)) * 30; g.fillRect(x + k, y - n, 1, n) } g.globalAlpha = 1 }
    if (ghost && this.sel?.actor === a) { g.fillStyle = '#fff6cf'; for (let k = 0; k < 24; k++) { const q = k / 24 * Math.PI * 2 + time; if (k % 3) g.fillRect(Math.round(x + Math.cos(q) * 10), Math.round(y + Math.sin(q) * 5), 1, 1) } }
    const img = shaded(person(a.cls, a.pose, frame, a.back), phase)
    g.save(); if (ghost) g.globalAlpha = 0.5; g.translate(x, y); if (a.face < 0) g.scale(-1, 1); g.drawImage(img, -PW / 2, -FOOT + 1); g.restore()
    if (ghost && a.icon && !(a.path.length && a.pose === 'walk' && a.icon !== 'ask' && !a.live)) { const hop = a.icon === 'ask' || a.icon === 'report' ? Math.round(Math.abs(Math.sin(time * 4)) * 3) : 0; g.drawImage(bubble(a.icon), x - 6, y - PH - 12 - hop) }
  }

  text(s, x, y, size, color, align = 'center') { const { g } = this; g.font = `${size}px "Departure Mono", monospace`; g.textAlign = align; g.textBaseline = 'alphabetic'; g.lineJoin = 'round'; g.strokeStyle = '#2a1c36'; g.lineWidth = Math.max(3, size / 3.6); g.strokeText(s, x, y); g.fillStyle = color; g.fillText(s, x, y) }
  labels(tx, ty) {
    const { g, cam } = this, u = 11 * Math.max(1, Math.round(this.dpr))
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false
    const pos = (v, x, y) => [Math.round(tx + (v.x + x) * cam.z), Math.round(ty + (v.y + y) * cam.z)]
    for (const v of this.inView) {
      if (this.zoomed <= 1 && this.views.size > 1) { const [x, y] = pos(v, v.mx, v.my + v.h * 0.72 + 14); this.text(v.town.name, x, y + u, u, '#fffaf0'); this.text(v.town.rank, x, y + u * 2.2, u, '#9fe0d3') }
      for (const w of v.words) { const [x, y] = pos(v, w.x, w.y - w.t * 14); g.globalAlpha = Math.min(1, (2.2 - w.t) * 2); this.text(w.text, x, y, u, w.color); g.globalAlpha = 1 }
      if (this.zoomed >= 1) for (const a of v.actors.values()) {
        const on = this.hover?.actor === a || this.sel?.actor === a
        if (!on && !a.live && !(a.busy > 0)) continue
        const [sx, sy] = iso(a.x, a.y), [x, y] = pos(v, sx, sy)
        this.text(`${a.name} ${a.level}`, x, y + u * 1.5, u, on ? '#ffe08a' : '#fffaf0')
      }
    }
    const h = this.hover
    if (h?.plot !== undefined && this.inView.includes(h.view)) {
      const [X, Y] = h.view.town.plots[h.plot].at, s = h.view.shown[h.plot], [sx, sy] = iso(X * PITCH, Y * PITCH), [x, y] = pos(h.view, sx, sy - (s?.vox?.tall || 4) * 2 - 14)
      this.text(plotName(h.view.town, h.plot), x, y, u, '#ffe08a')
    }
  }
}
export const plotName = (town, i) => { const id = town.plots[i].id; return id === '*' ? 'town hall' : id.replace(/\/\*$/, '/') }
