// Connects the stream of facts to the picture, and draws the panels around it.
import { xpFor } from './plan.js'
import { Scene, plotName } from './scene.js'
import { PITCH } from './terrain.js'
import { CLASSES } from './classes.js'
import { person } from './people.js'
import { STATE, Town, questSize, stages, stateOf } from './sim.js'

const $ = (id) => document.getElementById(id), el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const [k, v] of Object.entries(props)) if (k.includes('-')) e.setAttribute(k, v); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e }
const scene = new Scene($('map')), towns = new Map(), agents = new Map()
let current = null, sel = null, playing = null, follow = false, focus = null, ready = false, moved = false, moreQuests = false
const KIND = { hall: 'Town hall. Loose files at the top of the project.', code: 'House. Code.', test: 'Fort. Tests.', docs: 'Library. Docs and notes.', works: 'Workshop. Scripts, build and config.', data: 'Silos. Data, models and migrations.', market: 'Market. Things people see.', art: 'Tent. Pictures, fonts and media.' }
const num = (n) => Math.round(n).toLocaleString('en-US')
const ago = (ms) => { const m = (Date.now() - ms) / 6e4; return m < 1 ? 'just now' : m < 60 ? `${Math.round(m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : m < 43200 ? `${Math.round(m / 1440)}d ago` : new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) }
const day = (t) => new Date(t * 1000).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
const inset = () => (innerWidth > 760 ? [30, 20, 60, $('side').classList.contains('shut') ? 0 : 300] : [50, 0, 60, 0])
const side = () => inset()[1] - inset()[3]

// ---- facts coming in
function setRepo(data) {
  let t = towns.get(data.key)
  if (t) {
    const was = levels(t), end = t.live
    t.setData(data); t.reset(); t.setAgents([...agents.values()]); if (end) t.seek(t.commits.length)
    const v = scene.views.get(t.key); v.sync(false); v.crew(); scene.layout(); rises(t, was)
  } else {
    towns.set(data.key, t = new Town(data)); t.setAgents([...agents.values()])
    scene.add(t)
    if (!moved) aim(true)
  }
  paint()
}
const levels = (t) => new Map(t.roster().map((h) => [h.key, h.level]))
function rises(t, was) { for (const h of t.roster()) if (was.has(h.key) && h.level > was.get(h.key)) { scene.views.get(t.key).cheer(h.key, h.level); news(`<b>${esc(h.name)}</b> reached level ${h.level}`) } }
function setAgents(list) {
  for (const a of list) agents.set(a.id, a)
  for (const t of towns.values()) { t.setAgents([...agents.values()]); scene.views.get(t.key).crew() }
  station(); paint()
}
function setAgent(a) {
  agents.set(a.id, a)
  for (const key of Object.keys(a.repos)) { const t = towns.get(key); if (!t?.live) continue; const was = levels(t); t.setAgents([...agents.values()]); scene.views.get(key).crew(); rises(t, was) }
  station(); paint()
}
const ICON = { scout: 'scout', build: 'build', run: 'run', web: 'web', testing: 'test', pass: 'pass', fail: 'fail', committing: 'commit', commit: 'commit' }
const VERB = { build: 'is building', scout: 'is reading', pass: 'proved', fail: 'hit a failing test at', commit: 'landed work in', testing: 'is testing', run: 'is busy at', web: 'is looking something up for' }
let lastNews = ''
function onAct(e) {
  const t = towns.get(e.repo), v = scene.views.get(e.repo)
  if (!t || !v || !t.live) return
  let hero = t.seat?.get(e.id)
  if (!hero) { const a = agents.get(e.id); if (!a) return; a.repos[e.repo] ||= { first: e.t, last: e.t, scout: 0, build: 0, run: 0, web: 0, test: 0, pass: 0, fail: 0, commit: 0 }; t.setAgents([...agents.values()]); v.crew(); hero = t.seat.get(e.id) }
  const a = v.work(hero, e.plot, ICON[e.act] || 'think', e.act === 'testing' ? 20 : 6)
  if (e.act === 'fail') { v.slimes.set(e.plot, { by: e.id }); v.stale(); v.say(e.plot, 'test failed', '#ffb1a1') }
  if (e.act === 'pass') { for (const [p, m] of v.slimes) if (p === e.plot || m.by === e.id) v.slimes.delete(p); v.stale(); v.say(e.plot, 'tests pass', '#c9f0a4') }
  if (e.act === 'commit') { v.say(e.plot, 'landed', '#ffe08a'); const [x, y] = t.plots[e.plot].at; v.burst((x - y) * 2 * PITCH, (x + y) * PITCH - 40, 40, ['#ffe08a', '#e2603f', '#8fd0d8', '#fffaf0', '#a4d77d'], 80) }
  const line = `<b>${esc(a?.name || 'Someone')}</b> ${VERB[e.act] || 'is at'} ${esc(plotName(t, e.plot))}${e.repo === current ? '' : ` in ${esc(t.name)}`}`
  if (line !== lastNews && VERB[e.act]) news(lastNews = line)
  if (follow && a) { if (current !== e.repo) choose(e.repo, false); scene.visit(v, v.spot(e.plot), side()) }
}
/** Put everyone who is mid-quest where their log last saw them. */
function station() {
  const busy = new Map()
  for (const a of agents.values()) { const s = stateOf(a); if (a.here && (s === 'working' || s === 'asking' || (s === 'reported' && !a.parent))) busy.set(a.id, s) }
  for (const v of scene.views.values()) {
    for (const x of v.actors.values()) x.live = false
    if (!v.town.live) continue
    for (const [id, s] of busy) {
      const a = agents.get(id), hero = v.town.seat?.get(id), x = a.here[0] === v.town.key && hero && v.actors.get(hero)
      if (!x) continue
      x.live = true; x.quest = id
      if (s === 'asking') x.icon = 'ask'; else if (s === 'reported') { x.icon = 'report'; v.send(x, 0) } else { if (!(x.busy > 0)) { x.icon = 'think' } if (!x.path.length && x.plot !== a.here[1]) v.send(x, a.here[1]) }
    }
  }
}
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
function news(html) { const li = el('li', { innerHTML: `<span>${html}</span>` }); $('news').append(li); while ($('news').children.length > 4) $('news').firstChild.remove(); setTimeout(() => li.remove(), 7000) }

// ---- moving through time
function play(on) {
  const t = towns.get(current)
  if (!t) return
  if (on) { if (t.live) { t.seek(1); const v = scene.views.get(current); v.slimes.clear(); v.stale(); v.sync(true); v.actors.clear(); v.crew() } playing = { t, rate: Math.max(1.6, t.commits.length / 45), acc: 0 }; $('play').textContent = 'pause' } else { playing = null; $('play').textContent = t.live ? 'play history' : 'keep going' }
  clock()
}
function advance(dt) {
  const { t, rate } = playing, v = scene.views.get(t.key)
  playing.acc += dt * rate
  if (playing.acc < 1) return
  const was = levels(t)
  while (playing.acc >= 1 && t.n < t.commits.length) {
    playing.acc--
    const { c, hero } = t.step(), main = [...c.p].sort((a, b) => b[1] - a[1])[0]
    v.crew()
    if (main) v.work(hero, main[0], 'build', 1.6)
    if ((rate < 6 || t.n % Math.ceil(rate / 3) === 0) && c.m !== lastNews) news(esc(lastNews = c.m))
  }
  v.sync(false); rises(t, was)
  if (t.n >= t.commits.length) { t.seek(t.commits.length); v.sync(false); v.crew(); play(false); station(); paint() }
  clock()
}
function clock() {
  const t = towns.get(current); $('time').hidden = !t
  if (!t) return
  $('seek').max = t.commits.length; $('seek').value = t.n
  const c = t.commits[t.n - 1]
  $('when').textContent = t.live ? `today, ${num(t.total)} lines` : `${day(c.t)}, ${num(t.total)} lines`
  $('seek').setAttribute('aria-valuetext', $('when').textContent)
}
function bars() {
  const t = towns.get(current), c = $('bars'), W = c.width = Math.max(40, Math.floor(c.clientWidth / 2)), H = c.height = 15
  if (!t) return
  const g = c.getContext('2d'), n = t.commits.length, size = t.commits.map((k) => Math.log1p(k.p.reduce((s, p) => s + p[1] + p[2], 0)))
  const top = Math.max(...size, 1)
  for (let x = 0; x < W; x++) { let m = 0; for (let i = Math.floor(x / W * n); i <= Math.min(n - 1, Math.floor((x + 1) / W * n)); i++) m = Math.max(m, size[i]); const h = Math.max(1, Math.round(m / top * (H - 1))); g.fillStyle = x % 2 ? '#6d5480' : '#7f6394'; g.fillRect(x, H - h, 1, h) }
}

// ---- panels
function choose(key, move = true) {
  if (playing && playing.t.key !== key) { const t = playing.t; play(false); t.seek(t.commits.length); scene.views.get(t.key).sync(true); scene.views.get(t.key).crew() }
  if (key !== current) { current = key; select(null); moreQuests = false }
  if (move) { moved = true; scene.fit(key, inset()) }
  paint(); requestAnimationFrame(bars); clock(); $('play').textContent = towns.get(key)?.live === false ? 'keep going' : 'play history'
}
function select(s) { sel = s; scene.sel = s?.view ? s : null; card() }
const mood = { working: 'live', asking: 'asks', reported: 'waits' }
const heroOf = (a, key) => { const h = towns.get(key)?.seat?.get(a.id); return h && scene.views.get(key).actors.get(h) }
const questsOf = (key) => [...agents.values()].filter((a) => a.repos[key] && !a.parent).sort((a, b) => b.repos[key].last - a.repos[key].last)
const partyOf = (a) => [...agents.values()].filter((k) => k.parent === a.id)
let queued = false, listed
function paint() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; lists(); card(); clock() }) } }
const pips = (a, key) => el('div', { className: 'steps' }, ...stages(a, key).map(([n, , on]) => el('i', { className: on === 'bad' ? 'bad' : on ? 'on' : '', title: n })))
function lists() {
  const live = (key) => { const s = [...agents.values()].filter((a) => a.here?.[0] === key).map((a) => stateOf(a)); return ['asking', 'working', 'reported'].find((k) => s.includes(k)) }
  const order = [...towns.values()].sort((a, b) => Math.max(b.last * 1000, ...b.sessions.map((s) => s.repos[b.key].last)) - Math.max(a.last * 1000, ...a.sessions.map((s) => s.repos[a.key].last)))
  $('towns').replaceChildren(...(towns.size > 1 ? [el('li', {}, el('button', { className: 'row', 'aria-current': String(!current), onclick: () => { choose(null); scene.fit(null, inset()) } }, el('span', {}, 'the whole map'), el('small', {}, `${towns.size} islands`)))] : []),
    ...order.map((t) => { const s = live(t.key); return el('li', {}, el('button', { className: 'row', 'aria-current': String(current === t.key), onclick: () => choose(t.key) }, el('span', {}, t.name), el('small', { className: mood[s] || '' }, s === 'working' ? 'busy' : s === 'asking' ? 'needs you' : s === 'reported' ? 'reported' : t.rank))) }))
  if (listed !== current) { listed = current; $('towns').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }) }
  const t = towns.get(current)
  $('here').hidden = !t
  if (!t) return
  const qs = questsOf(current), shown = moreQuests ? qs : qs.slice(0, 5)
  $('quests').replaceChildren(...shown.map((a) => { const s = stateOf(a), n = partyOf(a).length; return el('li', {}, el('button', { className: 'row', 'aria-current': String(sel?.quest === a.id), onclick: () => select({ quest: a.id }) }, el('span', {}, a.title || `${heroOf(a, current)?.name || CLASSES[a.family]?.title || 'Someone'}'s ${questSize(a, current)}`), el('small', { className: mood[s] || '' }, s === 'done' || s === 'stopped' ? ago(a.repos[current].last) : s === 'working' ? 'on it' : s === 'asking' ? 'needs you' : 'reported'), n ? el('small', {}, `${n} helper${n > 1 ? 's' : ''}`) : null, pips(a, current))) }),
    ...(qs.length > 5 && !moreQuests ? [el('button', { className: 'more', onclick: () => { moreQuests = true; lists() } }, `${qs.length - 5} older`)] : []),
    ...(qs.length ? [] : [el('p', { className: 'empty' }, 'No agent has worked here lately. The town is built from git alone.')]))
  const crew = t.roster().slice(0, 14)
  $('guild').replaceChildren(...crew.map((h) => { const c = el('canvas', { width: 22, height: 28 }); c.getContext('2d').drawImage(person(h.cls, 'stand', 0, false), 0, 0); const lo = xpFor(h.level), hi = xpFor(h.level + 1); return el('li', {}, el('button', { className: 'row', 'aria-current': String(sel?.actor?.key === h.key), onclick: () => { const v = scene.views.get(current), a = v.actors.get(h.key); if (a) { select({ view: v, actor: a }); scene.visit(v, [a.x, a.y], side()) } } }, c, el('span', {}, h.name), el('b', {}, `level ${h.level}`), el('small', { className: 'sub' }, CLASSES[h.cls].title), el('div', { className: 'xp' }, el('i', { style: `width:${Math.round((h.xp - lo) / (hi - lo) * 100)}%` })))) }))
}
const facts = (rows) => el('dl', {}, ...rows.filter((r) => r && r[1] !== null && r[1] !== undefined && r[1] !== '').flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))]))
function card() {
  const box = $('card'); box.hidden = !sel
  if (!sel) return
  const close = el('button', { className: 'x', onclick: () => { select(null); lists(); $('map').focus() } }, 'close'), out = [close]
  if (sel.plot !== undefined) {
    const t = sel.view.town, i = sel.plot, p = t.plots[i], by = new Map()
    for (const c of t.commits.slice(0, t.n)) if (c.p.some((q) => q[0] === i)) by.set(t.heroOf(c), (by.get(t.heroOf(c)) || 0) + 1)
    const roster = new Map(t.roster().map((h) => [h.key, h])), ruined = t.isRuin(i)
    out.push(el('h2', { className: plotName(t, i).length > 18 ? 'long' : '' }, plotName(t, i)), el('p', {}, ruined ? 'Ruins. Everything here was deleted.' : KIND[p.kind]))
    if (t.live && t.dirty[i]) out.push(el('p', { className: 'note' }, `Scaffolding is up: ${t.dirty[i]} uncommitted change${t.dirty[i] > 1 ? 's' : ''}.`))
    if (sel.view.slimes.has(i)) out.push(el('p', { className: 'note' }, 'A test failed here. The slime leaves when tests pass.'))
    out.push(facts([['level', ruined ? null : `${t.level(i)} of 10`], ['lines', num(t.lines[i])], ['files', t.live ? num(p.files) : null], ['commits', num(t.work[i])], ['last touched', t.seen[i] ? (t.live ? ago(t.seen[i] * 1000) : day(t.seen[i])) : 'never'], ['lights', t.fresh(i) ? 'on, part of the latest work' : 'off, quiet lately']]))
    if (by.size) out.push(el('h3', {}, 'Built by'), el('ul', {}, ...[...by].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => el('li', { className: 't' }, el('span', {}, roster.get(k)?.name || k.split('/').pop()), el('small', {}, `${n} commit${n > 1 ? 's' : ''}`)))))
    if (t.live && p.top.length) out.push(el('h3', {}, 'Biggest files'), el('ul', {}, ...p.top.map(([f, n]) => el('li', {}, el('span', { title: f }, '\u200e' + f), el('small', {}, num(n))))))
  } else if (sel.actor) {
    const t = sel.view.town, a = t.roster().find((h) => h.key === sel.actor.key) || sel.actor, c = CLASSES[a.cls], lo = xpFor(a.level), hi = xpFor(a.level + 1), mine = t.commits.slice(0, t.n).filter((k) => t.heroOf(k) === a.key)
    const jobs = t.live ? t.sessions.filter((s) => t.seat.get(s.id) === a.key) : [], fav = new Map(), quest = sel.actor.live && agents.get(sel.actor.quest)
    for (const k of mine) for (const q of k.p) fav.set(q[0], (fav.get(q[0]) || 0) + 1)
    const sum = (k) => jobs.reduce((n, j) => n + j.repos[t.key][k], 0), home = [...fav].sort((x, y) => y[1] - x[1])[0]
    out.push(el('h2', { className: a.name.length > 14 ? 'long' : '' }, a.name), el('p', {}, a.cls === 'human' ? 'Founder' : `${c.title}. ${c.of}${Number(a.key.split('/')[1]) ? `, number ${Number(a.key.split('/')[1]) + 1} when several work at once` : ''}.`))
    if (quest) out.push(el('p', { className: 'note' }, `${STATE[stateOf(quest)]}${quest.title ? ': ' + quest.title : ''}`))
    out.push(el('div', { className: 'xp' }, el('i', { style: `width:${Math.round((a.xp - lo) / (hi - lo) * 100)}%` })))
    out.push(facts([['level', a.level], ['experience', `${num(a.xp)}, next at ${num(hi)}`], ['commits', mine.length || null], ['quests here', jobs.length || null], ['edits', sum('build') || null], ['test runs passed', sum('pass') || null], ['favourite place', home ? plotName(t, home[0]) : null]]))
    if (a.cls !== 'human' && a.cls !== 'bot') out.push(el('p', {}, 'Levels count work done in this project. They do not make the model smarter.'))
  } else if (sel.quest) {
    const a = agents.get(sel.quest), r = a.repos[current], s = stateOf(a), h = heroOf(a, current), kids = partyOf(a)
    if (!r) { select(null); return }
    out.push(el('h2', { className: 'long' }, a.title || 'Untitled quest'), el('p', {}, `${cap(questSize(a, current))}. ${cap(STATE[s])}. ${h ? h.name + ' leads.' : ''}`), pips(a, current), el('div', {}, ...stages(a, current).map(([n, , on]) => el('span', {}, on === 'bad' ? 'failing' : on ? n : ''))))
    out.push(facts([['started', ago(r.first)], ['last seen', ago(r.last)], ['where', a.here?.[0] === current ? plotName(towns.get(current), a.here[1]) : a.here ? towns.get(a.here[0])?.name : null], ['read', r.scout || null], ['edited', r.build || null], ['commits', r.commit || null], ['tests', r.test ? `${r.pass} passed, ${r.fail} failed` : 'none seen'], ['model', a.model]]))
    if (a.goals.length) out.push(el('h3', {}, 'Steps'), el('ul', {}, ...a.goals.map((g) => el('li', { className: 't' }, el('span', {}, g.text), el('small', { className: g.s === 'completed' ? 'live' : '' }, g.s === 'completed' ? 'done' : g.s === 'in_progress' ? 'now' : 'to do')))))
    if (kids.length) out.push(el('h3', {}, 'Party'), el('ul', {}, ...kids.slice(0, 12).map((k) => el('li', { className: 't' }, el('span', {}, k.title || k.sub || 'helper'), el('small', { className: mood[stateOf(k)] || '' }, `${CLASSES[k.family]?.title || ''}${stateOf(k) === 'working' ? ', on it' : ''}`)))))
  }
  const y = box.scrollTop; box.replaceChildren(...out); box.scrollTop = y
}
$('rules').append(...[['An island', 'One project. It gains land as it gains folders.'], ['A building', 'One folder, or one big file. Height is lines of code. The shape says what lives there: houses are code, forts are tests, libraries are docs.'], ['Roof colour', 'Same colour, same top-level folder.'], ['Lights on', 'Part of the latest three weeks of work. A project nobody has touched for four months goes dark. Best seen at night.'], ['Scaffolding', 'Changes that are not committed yet.'], ['Ruins', 'A folder that was deleted. The land remembers.'], ['A slime', 'A test failed. It stays until tests pass.'], ['People', 'Wizards are Opus, bards Sonnet, scouts Haiku, oracles Fable, knights Codex. Founders are people. Two at work means two agents running.'], ['Levels', 'Experience from work done in this project: 20 for a commit, 8 for passing tests, 4 for an edit, 1 for reading or running something.'], ['A quest', 'One agent session. Its four marks are scouted, built, proved and landed. Each lights up only when the log shows it.']].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]))

// ---- hands
const map = $('map'), held = new Map()
let from = null, pinch = 0
map.addEventListener('pointerdown', (e) => { map.setPointerCapture(e.pointerId); held.set(e.pointerId, [e.clientX, e.clientY]); from = [e.clientX, e.clientY, false]; if (held.size === 2) { const [a, b] = [...held.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]) } })
map.addEventListener('pointermove', (e) => {
  if (!held.size) { scene.hover = scene.pick(e.clientX, e.clientY); map.classList.toggle('over', !!scene.hover); return }
  const was = held.get(e.pointerId); if (!was) return
  held.set(e.pointerId, [e.clientX, e.clientY])
  if (held.size === 2) { const [a, b] = [...held.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (Math.abs(d - pinch) > 46) { scene.zoom(d > pinch ? 1 : -1, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d } from[2] = true; return }
  if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4) { from[2] = true; moved = true; setFollow(false); map.classList.add('drag') }
  if (from[2]) scene.pan(e.clientX - was[0], e.clientY - was[1])
})
const up = (e) => {
  held.delete(e.pointerId); map.classList.remove('drag')
  if (from && !from[2] && e.type === 'pointerup') {
    const hit = scene.pick(e.clientX, e.clientY)
    if (hit && hit.view.town.key !== current) choose(hit.view.town.key, scene.zoomed < 1)
    select(hit && (hit.actor || hit.plot !== undefined) ? hit : null); lists()
  }
  if (!held.size) from = null
}
map.addEventListener('pointerup', up); map.addEventListener('pointercancel', up)
let wheel = 0
map.addEventListener('wheel', (e) => { e.preventDefault(); moved = true; if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { scene.pan(-e.deltaX, -e.deltaY); return } wheel += e.deltaY * (e.ctrlKey ? 5 : 1); if (Math.abs(wheel) > 50) { scene.zoom(wheel < 0 ? 1 : -1, e.clientX, e.clientY); wheel = 0 } }, { passive: false })
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('legend').open || /INPUT|BUTTON/.test(e.target.tagName) && e.key !== 'Escape') return
  const go = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key]
  if (go) scene.pan(...go); else if (e.key === '+' || e.key === '=') scene.zoom(1, innerWidth / 2, innerHeight / 2); else if (e.key === '-') scene.zoom(-1, innerWidth / 2, innerHeight / 2); else if (e.key === ' ') play(!playing); else if (e.key === 'Escape') { if (sel) select(null); else { choose(null); scene.fit(null, inset()) } } else return
  moved = true; e.preventDefault()
})
function setFollow(on) { follow = on; $('follow').setAttribute('aria-pressed', String(on)) }
$('follow').onclick = () => { setFollow(!follow); if (follow) for (const a of [...agents.values()].sort((a, b) => b.last - a.last)) if (a.here && stateOf(a) === 'working') { choose(a.here[0], false); const v = scene.views.get(a.here[0]); scene.visit(v, v.spot(a.here[1]), side()); break } }
const hourPhase = () => { const h = new Date().getHours(); return h < 5 || h >= 20 ? 2 : h < 8 ? 3 : h >= 17 ? 1 : 0 }
$('light').onclick = () => { scene.phase = (scene.phase + 1) % 4; $('light').textContent = ['day', 'dusk', 'night', 'dawn'][scene.phase] }
$('key').onclick = () => $('legend').showModal()
$('fold').onclick = () => { const shut = $('side').classList.toggle('shut'); $('fold').textContent = shut ? 'show' : 'hide'; $('fold').setAttribute('aria-expanded', String(!shut)) }
$('play').onclick = () => play(!playing)
$('time').onsubmit = (e) => e.preventDefault()
$('seek').oninput = () => { const t = towns.get(current), v = scene.views.get(current), n = Number($('seek').value), back = n < t.n; if (playing) play(false); t.seek(n); v.slimes.clear(); v.stale(); if (back) v.actors.clear(); v.sync(true); v.crew(); $('play').textContent = t.live ? 'play history' : 'keep going'; clock(); lists(); card() }

function aim(jump) { const key = focus && towns.has(focus) ? focus : null; if (key) { current = key; requestAnimationFrame(bars) } scene.fit(key || (towns.size === 1 ? [...towns.keys()][0] : null), inset(), jump) }
const handle = (m) => {
  if (m.k === 'hello') { focus = m.focus || focus; if (focus && towns.has(focus) && !moved) aim(true) }
  if (m.k === 'repo') setRepo(m.repo)
  if (m.k === 'dirty') { const t = towns.get(m.repo); if (t) { t.dirty = m.dirty; scene.views.get(m.repo).stale(); paint() } }
  if (m.k === 'agents') setAgents(m.list)
  if (m.k === 'agent') setAgent(m.a)
  if (m.k === 'act') onAct(m)
  if (m.k === 'look') { choose(m.repo); if (!m.repo) scene.fit(null, inset()) }
  if (m.k === 'note') news(esc(m.text))
  if (m.k === 'scan') { $('scan').textContent = m.v < 1 ? `reading agent logs, ${Math.round(m.v * 100)}%` : towns.size ? '' : `No projects yet.${window.canDrop ? '' : ' Start it as: citybase ~/path/to/projects'}`; if (m.v === 1 && !ready) { ready = true; if (!current && !moved) aim(false) } }
}

// ---- a saved page has a world.json and replays it; otherwise we listen to the local server
async function replay(list) {
  for (let i = 0; list.length; i = (i + 1) % list.length) {
    const [t, id, act, repo, plot] = list[i], next = list[i + 1]?.[0] ?? t + 9e3
    const a = agents.get(id)
    if (a) { a.last = Date.now(); a.phase = 'work'; a.here = [repo, plot]; a.busy = 0; onAct({ id, t, act, repo, plot }); station() }
    if (i % 6 === 0) paint()
    await new Promise((r) => setTimeout(r, Math.max(350, Math.min(2200, (next - t) / 6))))
    while (document.hidden) await new Promise((r) => setTimeout(r, 500))
  }
}
async function start() {
  scene.resize(); await document.fonts.load('11px "Departure Mono"').catch(() => {})
  scene.phase = new URLSearchParams(location.search).has('night') ? 2 : hourPhase(); $('light').textContent = ['day', 'dusk', 'night', 'dawn'][scene.phase]
  if (innerWidth <= 760) $('fold').click()
  $('drop').hidden = !window.canDrop
  const saved = await fetch('world.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
  if (saved) {
    focus = saved.repos[0].key
    handle({ k: 'agents', list: saved.agents }); for (const repo of saved.repos) handle({ k: 'repo', repo }); handle({ k: 'agents', list: saved.agents }); handle({ k: 'scan', v: 1 })
    $('scan').replaceChildren('A saved map. ', el('a', { href: 'https://github.com/LLRHook/citybase' }, 'Make one of your own projects'))
    setTimeout(() => replay(saved.replay), 1500)
  } else { const s = new EventSource('api/stream'); s.onmessage = (e) => handle(JSON.parse(e.data)); s.onerror = () => { $('scan').textContent = 'citybase stopped. Start it again and this page will catch up.' } }
}
addEventListener('resize', () => { scene.resize(); bars() })
// Smooth while you are steering, calmer while you watch, calmer still beside another window.
let then = performance.now(), touched = 0
for (const k of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(k, () => { touched = performance.now() }, { passive: true, capture: true })
function frame(now) {
  requestAnimationFrame(frame)
  const rate = held.size || scene.goal || now - touched < 400 ? 60 : document.hasFocus() || playing ? 30 : 15
  if (now - then < 1000 / rate - 4) return
  const dt = Math.min(0.1, (now - then) / 1000); then = now
  if (playing) advance(dt)
  scene.draw(dt)
}
setInterval(() => { station(); paint() }, 5000)
start().then(() => requestAnimationFrame(frame))
Object.assign(window, { citybase: { scene, towns, agents, choose, select, play, handle } })
