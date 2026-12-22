// Gathers repositories and agents into one world and tells browsers when something changes.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { birthOf, dirtyPlots, headOf, readRepo, reposUnder } from './git.js'
import { Watcher, sources } from './logs.js'
import { leafFor } from '../web/plan.js'

export const HOME = process.env.CITYBASE_HOME || path.join(os.homedir(), '.citybase')
const load = (name, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(HOME, name), 'utf8')) } catch { return fallback } }
const save = (name, value) => {
  fs.mkdirSync(HOME, { recursive: true })
  const file = path.join(HOME, name), tmp = file + '.' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  fs.renameSync(tmp, file)
}
const inHome = (p) => p.startsWith(os.homedir() + path.sep)

export class World {
  constructor({ dirs = [], only = false, from = sources(), remember = true }) {
    this.dirs = dirs.map((d) => path.resolve(d)); this.only = only; this.remember = remember
    this.repos = new Map(); this.byDir = new Map(); this.listeners = new Set(); this.progress = 0
    this.pins = remember ? load('towns.json', {}) : {}
    this.watch = new Watcher({ from, book: remember ? load('agents.json', {}) : {}, onAct: (e) => this.act(e), onAgent: (a, busy) => this.send({ k: 'agent', a: this.show(a, busy) }) })
  }
  send(msg) { for (const fn of this.listeners) fn(msg) }

  async add(dir) {
    if (this.byDir.has(dir)) return this.byDir.get(dir)
    this.byDir.set(dir, null)
    const birth = await birthOf(dir)
    if (!birth) return null
    const key = path.basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + crypto.createHash('sha1').update(birth).digest('hex').slice(0, 6)
    // Two clones of one project are one town. The first one asked for wins.
    const twin = [...this.repos.values()].find((r) => r.birth === birth)
    if (twin) { this.byDir.set(dir, twin.key); return twin.key }
    this.repos.set(key, { key, dir, birth })
    this.byDir.set(dir, key)
    await this.refresh(key)
    return this.repos.has(key) ? key : null
  }
  async refresh(key) {
    const r = this.repos.get(key), head = await headOf(r.dir)
    const town = await readRepo(r.dir, this.pins[r.birth])
    if (!town?.commits.length) { this.repos.delete(key); this.byDir.set(r.dir, null); return }
    const dirty = await dirtyPlots(r.dir, town.plots)
    Object.assign(r, { head, town, dirty, ids: new Set(town.plots.map((p) => p.id)), num: new Map(town.plots.map((p, i) => [p.id, i])) })
    this.pins[r.birth] = Object.fromEntries(town.plots.map((p) => [p.id, p.at]))
    this.send({ k: 'repo', repo: this.town(r) })
  }
  town(r) { return { key: r.key, ...r.town, dirty: r.dirty } }
  plotOf(r, file) { return r.num.get(leafFor(file || '', r.ids)) ?? 0 }

  show(a, busy = 0) {
    const repos = {}
    for (const [dir, v] of Object.entries(a.repos)) {
      const key = this.byDir.get(dir)
      if (key) repos[key] = repos[key] ? sum(repos[key], v) : v
    }
    const here = a.here && this.byDir.get(a.here.repo)
    return { id: a.id, src: a.src, parent: a.parent, family: a.family, model: a.model, title: a.title, sub: a.sub, first: a.first, last: a.last, phase: a.phase, busy, goals: a.goals, repos, here: here && this.repos.get(here)?.num ? [here, this.plotOf(this.repos.get(here), a.here.path)] : null }
  }
  act(e) {
    const key = this.byDir.get(e.repo)
    if (key === undefined && e.repo && inHome(e.repo) && !this.only) { this.add(e.repo); return }
    const r = key && this.repos.get(key)
    if (!r?.num) return
    this.send({ k: 'act', id: e.id, t: e.t, act: e.act, repo: key, plot: this.plotOf(r, e.path), file: e.path })
    if (e.act === 'commit') setTimeout(() => this.check(key), 400)
  }
  async check(key) {
    const r = this.repos.get(key)
    if (!r || r.checking) return
    r.checking = true
    try {
      const head = await headOf(r.dir)
      if (head && head !== r.head) return await this.refresh(key)
      const dirty = await dirtyPlots(r.dir, r.town.plots)
      if (JSON.stringify(dirty) !== JSON.stringify(r.dirty)) { r.dirty = dirty; this.send({ k: 'dirty', repo: key, dirty }) }
    } finally { r.checking = false }
  }
  agents() { return Object.values(this.watch.agents).filter((a) => a.last).map((a) => this.show(a)).filter((a) => Object.keys(a.repos).length || a.here) }
  snapshot() {
    return [{ k: 'hello', focus: this.focus || null, home: os.userInfo().username }, ...[...this.repos.values()].filter((r) => r.town).map((r) => ({ k: 'repo', repo: this.town(r) })), { k: 'agents', list: this.agents() }, { k: 'scan', v: this.progress }]
  }

  async start() {
    const asked = [...new Set(this.dirs.flatMap((d) => reposUnder(d)))]
    await pool(asked, (d) => this.add(d))
    if (this.dirs.length && asked.length) this.focus = asked.length === 1 ? this.byDir.get(asked[0]) : null
    this.send({ k: 'hello', focus: this.focus || null })
    await this.watch.scan((v) => { this.progress = v * 0.98; this.send({ k: 'scan', v: this.progress }) })
    if (!this.only) {
      const seen = new Map()
      for (const a of Object.values(this.watch.agents)) for (const [dir, v] of Object.entries(a.repos)) if (inHome(dir) && fs.existsSync(dir)) seen.set(dir, Math.max(seen.get(dir) || 0, v.last))
      await pool([...seen].sort((a, b) => b[1] - a[1]).map(([d]) => d), (d) => this.add(d))
    }
    this.progress = 1
    this.send({ k: 'agents', list: this.agents() })
    this.send({ k: 'scan', v: 1 })
    this.keep()
  }
  keep() { if (this.remember) { save('agents.json', this.watch.book()); save('towns.json', this.pins) } }
  run() {
    this.timers = [
      setInterval(() => this.watch.poll(), 700),
      setInterval(() => {
        const hot = new Set(this.agents().filter((a) => Date.now() - a.last < 36e5).flatMap((a) => Object.keys(a.repos)))
        this.turn = (this.turn || 0) + 1
        for (const key of this.repos.keys()) if (hot.has(key) || key === this.focus || this.turn % 12 === 0) this.check(key)
      }, 5000),
      setInterval(() => this.keep(), 60000)]
  }
  stop() { this.timers?.forEach(clearInterval); this.keep() }
}
const sum = (a, b) => { const o = { ...a }; for (const k in b) o[k] = k === 'first' ? Math.min(a[k], b[k]) : k === 'last' ? Math.max(a[k], b[k]) : (a[k] || 0) + b[k]; return o }
async function pool(list, fn, n = 6) { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()).catch(() => {}) })) }
