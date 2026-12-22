// What a town looks like at a moment in its history, and who was there. No drawing here.
import { XP, heightOf, levelOf, rankOf, xpOfCommit } from './plan.js'
import { CLASSES } from './classes.js'

const DAY = 86400
export class Town {
  constructor(data) { this.key = data.key; this.heroes = new Map(); this.setData(data); this.sessions = []; this.live = true; this.seek(this.commits.length) }
  setData(d) {
    this.name = d.name; this.branch = d.branch; this.plots = d.plots; this.people = d.people; this.commits = d.commits; this.dirty = d.dirty || {}
    this.districts = [...new Set(d.plots.map((p) => (p.id.includes('/') ? p.id.split('/')[0] : '*')))]
    this.first = this.commits[0].t; this.last = this.commits.at(-1).t
    const n = new Map(); for (const c of this.commits) n.set(c.w, (n.get(c.w) || 0) + 1)
    this.humans = this.people.map((p, i) => [p, n.get(i) || 0]).filter(([p]) => p.kind === 'human').sort((a, b) => b[1] - a[1]).slice(0, 4).map(([p]) => p.name)
  }
  district(i) { const id = this.plots[i].id; return this.districts.indexOf(id.includes('/') ? id.split('/')[0] : '*') }
  reset() { this.n = 0; this.lines = this.plots.map(() => 0); this.seen = this.plots.map(() => 0); this.work = this.plots.map(() => 0); this.born = this.plots.map(() => 0); this.xp = new Map() }
  heroOf(c) { const p = this.people[c.w]; return p.kind === 'human' ? 'human/' + (this.humans.includes(p.name) ? p.name : this.humans[0]) : (p.kind === 'bot' ? 'bot' : p.family) + '/0' }
  step() {
    const c = this.commits[this.n++]
    let add = 0, del = 0
    for (const [i, a, d, net] of c.p) { this.lines[i] = Math.max(0, this.lines[i] + net); this.seen[i] = c.t; this.work[i]++; this.born[i] ||= c.t; add += a; del += d }
    const hero = this.heroOf(c)
    // Once we have an agent's own logs, those count instead of its commit trailers, so nothing is paid twice.
    if (!(this.people[c.w].kind === 'ai' && this.logsFrom && c.t >= this.logsFrom)) this.gain(hero, xpOfCommit(add, del))
    return { c, hero }
  }
  seek(n) { n = Math.max(1, Math.min(this.commits.length, n)); if (this.n === undefined || n < this.n) this.reset(); while (this.n < n) this.step(); this.live = this.n === this.commits.length }
  get now() { return this.live ? Date.now() / 1000 : this.commits[Math.max(0, this.n - 1)].t }
  gain(hero, n) { const a = this.xp.get(hero) || 0; this.xp.set(hero, a + n); return levelOf(a + n) > levelOf(a) ? levelOf(a + n) : 0 }
  level(i) { return this.plots[i].id === '*' ? Math.max(1, heightOf(this.lines[i])) : heightOf(this.lines[i]) }
  isRuin(i) { return this.work[i] > 0 && this.lines[i] <= 0 && this.plots[i].id !== '*' }
  /** Lit: touched in the last three weeks of work. A project nobody has opened for four months goes dark. */
  fresh(i) { const latest = this.commits[Math.max(0, this.n - 1)].t; return latest - this.seen[i] < 21 * DAY && this.now - latest < 120 * DAY }
  get total() { return this.lines.reduce((a, b) => a + b, 0) }
  get rank() { return rankOf(this.total) }

  /**
   * Seat agents in the guild. An agent takes the first free seat of its family, so the number
   * of seats is the most you ever had working here at once.
   */
  setAgents(all) {
    this.sessions = all.filter((a) => a.repos[this.key]).sort((a, b) => a.repos[this.key].first - b.repos[this.key].first)
    this.logsFrom = this.sessions.length ? this.sessions[0].repos[this.key].first / 1000 : 0
    const seats = new Map(); this.seat = new Map(); this.bonus = new Map()
    for (const a of this.sessions) {
      const f = CLASSES[a.family] ? a.family : 'other', r = a.repos[this.key], list = seats.get(f) || []
      let i = list.findIndex((end) => end < r.first)
      if (i < 0) i = list.length < 6 ? list.length : list.indexOf(Math.min(...list))
      list[i] = Math.max(list[i] || 0, r.last); seats.set(f, list)
      const hero = f + '/' + i
      this.seat.set(a.id, hero)
      this.bonus.set(hero, (this.bonus.get(hero) || 0) + r.scout * XP.scout + r.run * XP.run + r.web * XP.web + r.build * XP.build + r.pass * XP.pass + r.commit * XP.commit)
    }
    const n = this.n; this.reset(); this.seek(n)
  }
  roster() {
    const keys = new Set([...this.xp.keys(), ...(this.live ? this.bonus?.keys() || [] : [])])
    return [...keys].map((k) => { const [cls, seat] = k.split(/\/(.*)/s), xp = this.xpOf(k); return { key: k, cls, name: cls === 'human' ? seat : CLASSES[cls].names[Number(seat) % CLASSES[cls].names.length], xp, level: levelOf(xp) } }).filter((h) => h.xp > 0).sort((a, b) => b.xp - a.xp)
  }
  xpOf(k) { return (this.xp.get(k) || 0) + (this.live ? this.bonus?.get(k) || 0 : 0) }
}

const MIN = 6e4
/** What an agent is doing now, judged only from its log. */
export function stateOf(a, now = Date.now()) {
  const idle = now - a.last
  if (a.phase === 'ask' && idle < 1440 * MIN) return 'asking'
  if (a.phase === 'work' && idle < (a.busy ? 30 : 4) * MIN) return 'working'
  if (a.phase === 'report' && idle < 30 * MIN) return 'reported'
  if (a.phase === 'stopped' || (a.phase === 'work' && idle < 1440 * MIN)) return 'stopped'
  return 'done'
}
export const STATE = { asking: 'needs your answer', working: 'on it', reported: 'waiting for you', stopped: 'stopped partway', done: 'finished' }

/** The four stages of a quest. Each lights up only when the log shows it happened. */
export function stages(a, key) {
  const r = key ? a.repos[key] : Object.values(a.repos)[0]
  if (!r) return []
  return [['scouted', r.scout, r.scout > 0], ['built', r.build, r.build > 0], ['proved', r.pass, r.pass > 0 ? true : r.fail > 0 ? 'bad' : false], ['landed', r.commit, r.commit > 0]]
}
export const questSize = (a, key) => { const r = a.repos[key] || {}, n = (r.build || 0) + 10 * (r.commit || 0); return n < 6 ? 'errand' : n < 60 ? 'quest' : 'epic' }
