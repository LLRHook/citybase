// Follows the logs coding agents already write to disk (Claude Code and Codex, including
// when another app such as T3 Code runs them). Turns each line into "who did what, where".
// File contents and command output are never kept. A session without a title is named after
// the first 90 characters of its first message; no other message text is kept.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { familyOf, posix, rootOf } from './git.js'

const HOME = os.homedir()
const DAY = 864e5, BOOK = 1
export const TEST = /\b(vitest|jest|pytest|mocha|playwright test|phpunit|rspec|ctest|node --test|(go|cargo|flutter|dart|dotnet|swift|deno|bun|mix|gradlew?|mvn) (\S+ )?test|(npm|pnpm|yarn)( run)? t(est)?\b[\w:]*)/
const LOOK = /^\s*(cat|head|tail|less|sed -n|rg|grep|ls|find|fd|tree|wc|stat|file|jq|git (-\S+ \S+ )?(log|show|diff|status|blame|ls-files|grep))\b/
const WRITE = /\b(sed -i|perl -[a-z]*i|tee|apply_patch|git (-C \S+ )?(mv|rm)|mv|cp|rm|mkdir|touch)\s|>\s*[\w./~$"'-]+\.\w+|<<-?\s*['"]?\w+/
const COMMIT = /\bgit\s+(-\S+\s+\S+\s+)*commit\b|\bgh pr (create|merge)\b/

// Git Bash spells C:/Users as /c/Users.
export const expand = (p, win = process.platform === 'win32') => (p.startsWith('~/') ? path.join(HOME, p.slice(2)) : win && /^\/[a-z]\//i.test(p) ? p[1].toUpperCase() + ':' + p.slice(2) : p)
export function placeOf(file, cwd) {
  const abs = path.resolve(cwd || '/', expand(file))
  const root = rootOf(path.dirname(abs)) || rootOf(abs)
  if (!root) return null
  const rel = posix(path.relative(root.top, abs))
  return { repo: root.main, path: rel.startsWith('..') ? '' : rel }
}

/** What a shell command is for, and which file or folder it is about. */
export function readCommand(command, cwd) {
  const text = String(command).slice(0, 4000)
  const cd = text.match(/(?:^|[;&|\n]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/)
  let base = cwd
  if (cd && !cd[1].includes('$')) base = path.resolve(cwd || '/', expand(cd[1].replace(/^["']|["']$/g, '')))
  const act = COMMIT.test(text) ? 'commit' : TEST.test(text) ? 'test' : WRITE.test(text.replace(/\d?>\s*(&\d|\/dev\/null)/g, '')) ? 'build' : LOOK.test(text.replace(/^\s*cd\s+\S+\s*(&&|;)\s*/, '')) ? 'scout' : 'run'
  let place = null
  for (const m of text.matchAll(/(?:^|[\s"'=(>:])((?:[A-Za-z]:[\\/]|~\/|\/|\.{0,2}\/?[\w@.-]+\/|[\w@-]+\.)[\w@.~\\/+-]*)/g)) {
    const token = m[1].replace(/[.,:]+$/, '')
    if (token.length < 3 || token.startsWith('/dev/') || /^\d+\.\d/.test(token)) continue
    const abs = path.resolve(base || '/', expand(token))
    if (!fs.existsSync(abs)) continue
    const p = placeOf(abs, base)
    if (p && (!place || (!place.path && p.path))) place = p
    if (place?.path) break
  }
  if (!place && base) { const r = rootOf(base); if (r) place = { repo: r.main, path: '' } }
  return { act, place }
}

/** Only claims a result it can see: an exit status, or a count printed by the test runner. */
export function verdict(isError, output) {
  if (isError) return false
  const s = typeof output === 'string' ? output : JSON.stringify(output ?? '')
  if (/\b[1-9]\d* (failed|failing|failures?|errors?)\b|^(FAIL|not ok)\b|\bfail [1-9]/m.test(s)) return false
  if (/\b[1-9]\d* (passed|passing)\b|\bpass [1-9]|^ok\s|test result: ok|All tests passed/m.test(s)) return true
  return null
}

const clean = (s) => String(s).replace(/<(\w[\w-]*)[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90)
const fresh = (id, src) => ({ id, src, parent: null, family: null, model: null, title: null, sub: null, first: 0, last: 0, phase: 'work', repos: {}, goals: [], here: null, open: {} })

export class Reader {
  constructor(id, src, onAct, saved) {
    this.a = saved || fresh(id, src)
    this.onAct = onAct
    // Commands still running are remembered with the agent, so a restart does not lose their result.
    this.a.open ||= {}
  }
  touch(t) { const a = this.a; if (!a.first || t < a.first) a.first = t; if (t > a.last) a.last = t }
  act(t, act, place, ok) {
    const a = this.a
    if (place) a.here = place
    const at = a.here
    if (!at) return
    const r = a.repos[at.repo] ||= { first: t, last: t, scout: 0, build: 0, run: 0, web: 0, test: 0, pass: 0, fail: 0, commit: 0 }
    r.last = Math.max(r.last, t); r.first = Math.min(r.first, t)
    if (act === 'pass' || act === 'fail') { r[act]++; r.test++ } else if (act in r) r[act]++
    this.onAct?.({ id: a.id, t, act, repo: at.repo, path: at.path, ok })
  }
  start(t, id, act, place) {
    this.a.open[id] = { act, place: place || this.a.here }
    if (act === 'test' || act === 'commit') { if (place) this.a.here = place; this.onAct?.({ id: this.a.id, t, act: act === 'test' ? 'testing' : 'committing', repo: this.a.here?.repo, path: this.a.here?.path }) }
    else if (act) this.act(t, act, place)
  }
  finish(t, id, isError, output) {
    const p = this.a.open[id]
    delete this.a.open[id]
    if (!p) return
    if (p.act === 'test') { const v = verdict(isError, output); if (v === null) this.act(t, 'run', p.place); else this.act(t, v ? 'pass' : 'fail', p.place) }
    if (p.act === 'commit' && !isError) this.act(t, 'commit', p.place)
  }
  get waiting() { return Object.keys(this.a.open).length }
  feed(line) { return this.a.src === 'claude' ? this.claude(line) : this.codex(line) }

  claude(line) {
    const head = line.length > 400 ? line.slice(0, 400) : line
    if (/"type":"(api-request|attachment|data-flow|file-history|queue-op|progress)/.test(head)) return
    const isTurn = line.includes('"type":"assistant"') || line.includes('"type":"user"')
    if (!isTurn && !/"type":"(ai-title|custom-title)"/.test(head)) return
    if (line.includes('"type":"api-request')) return
    let d
    try { d = JSON.parse(line) } catch { return }
    const a = this.a
    if (d.type === 'ai-title' && !a.named) a.title = clean(d.aiTitle || '') || a.title
    if (d.type === 'custom-title') { a.title = clean(d.customTitle || '') || a.title; a.named = true }
    if (d.type !== 'assistant' && d.type !== 'user') return
    const t = Date.parse(d.timestamp)
    if (!t) return
    this.touch(t)
    const cwd = d.cwd
    if (!a.here && cwd) { const r = rootOf(cwd); if (r) a.here = { repo: r.main, path: '' } }
    const parts = d.message?.content
    if (d.type === 'assistant') {
      const model = d.message?.model
      if (model && model !== '<synthetic>') { a.model = model; a.family = familyOf(model) || 'other' }
      a.phase = d.isApiErrorMessage ? 'stopped' : 'work'
      for (const p of Array.isArray(parts) ? parts : []) if (p.type === 'tool_use') this.claudeTool(t, p, cwd)
      if (d.message?.stop_reason === 'end_turn' && !this.waiting) a.phase = 'report'
      return
    }
    if (d.isMeta) return
    if (typeof parts === 'string' || parts?.some?.((p) => p.type === 'text')) {
      const text = typeof parts === 'string' ? parts : parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ')
      if (text.startsWith('[Request interrupted')) { a.phase = 'stopped'; a.open = {}; return }
      a.phase = 'work'
      if (!a.title && !a.parent) a.title = clean(text) || null
    }
    for (const p of Array.isArray(parts) ? parts : []) if (p.type === 'tool_result') { if (a.phase === 'ask') a.phase = 'work'; this.finish(t, p.tool_use_id, !!p.is_error, p.content) }
  }
  claudeTool(t, p, cwd) {
    const i = p.input || {}, a = this.a
    switch (p.name) {
      case 'Read': case 'NotebookRead': return this.start(t, p.id, 'scout', i.file_path && placeOf(i.file_path, cwd))
      case 'Grep': case 'Glob': case 'LS': return this.start(t, p.id, 'scout', placeOf(i.path || cwd || '/', cwd))
      case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': return this.start(t, p.id, 'build', placeOf(i.file_path || i.notebook_path || cwd || '/', cwd))
      case 'Bash': case 'PowerShell': { const c = readCommand(i.command || '', cwd); return this.start(t, p.id, c.act, c.place) }
      case 'WebSearch': case 'WebFetch': return this.start(t, p.id, 'web')
      case 'AskUserQuestion': case 'ExitPlanMode': a.phase = 'ask'; return this.start(t, p.id, null)
      case 'TodoWrite': a.goals = (i.todos || []).map((g) => ({ text: clean(g.content), s: g.status })); return
      case 'TaskCreate': a.goals.push({ text: clean(i.subject || ''), s: 'pending' }); return
      case 'TaskUpdate': { const g = a.goals[Number(i.taskId) - 1]; if (g && i.status) g.s = i.status; return }
      default: return this.start(t, p.id, null)
    }
  }

  codex(line) {
    const head = line.slice(0, 300)
    if (/"type":"(reasoning|token_count|world_state|message)"/.test(head)) return
    let d
    try { d = JSON.parse(line) } catch { return }
    const p = d.payload || {}, a = this.a, t = Date.parse(d.timestamp) || p.completed_at_ms
    if (!t) return
    if (d.type === 'session_meta') {
      if (a.cwd) return // a fork repeats its parent's header
      a.cwd = p.cwd || '/'; this.touch(t)
      const spawn = p.source?.subagent?.thread_spawn
      if (spawn) { a.parent = spawn.parent_thread_id; a.sub = spawn.agent_role || 'helper'; a.title ||= clean(spawn.agent_path?.split('/').pop() || spawn.agent_nickname || '') }
      const r = p.cwd && rootOf(p.cwd)
      if (r) a.here = { repo: r.main, path: '' }
      a.family = 'codex'
      return
    }
    this.touch(t)
    if (d.type === 'turn_context') { if (p.model) { a.model = p.model; a.family = familyOf(p.model) || 'codex' } if (p.cwd) a.cwd = p.cwd; return }
    if (d.type === 'event_msg') {
      if (p.type === 'task_started') a.phase = 'work'
      if (p.type === 'task_complete') a.phase = 'report'
      if (p.type === 'turn_aborted') a.phase = 'stopped'
      if (p.type === 'user_message' && !a.title) a.title = clean(p.message || '') || null
      const it = p.type === 'item_completed' && p.item
      if (!it) return
      if (it.type === 'UserMessage' && !a.title) a.title = clean((it.content || []).map((c) => c.text || '').join(' ')) || null
      if (it.type === 'CommandExecution') { a.items = true; this.shell(t, it.command, it.cwd, it.exit_code !== 0, it.aggregated_output) }
      if (it.type === 'FileChange') { a.items = true; for (const f of Object.keys(it.changes || {})) this.act(t, 'build', placeOf(f, this.a.cwd)) }
      if (it.type === 'Extension' && /search/.test(it.kind || '')) this.act(t, 'web')
      return
    }
    if (d.type !== 'response_item') return
    let args = {}
    try { args = JSON.parse(p.arguments || '{}') } catch { /* free text */ }
    if (p.name === 'update_plan') a.goals = (args.plan || []).map((g) => ({ text: clean(g.step), s: g.status }))
    if (/request_user_input/.test(p.name || '')) a.phase = 'ask'
    if (a.items) return
    if (p.type === 'function_call' && (args.cmd || args.command)) {
      const c = readCommand([].concat(args.cmd || args.command).pop(), args.workdir || this.a.cwd)
      this.start(t, p.call_id, c.act, c.place)
    }
    // A slow command answers "still running" first; its result comes back through a later write_stdin.
    if (p.name === 'write_stdin' && a.open['session ' + args.session_id]) { a.open[p.call_id] = a.open['session ' + args.session_id]; delete a.open['session ' + args.session_id] }
    if (p.name === 'apply_patch') for (const m of String(p.input || '').matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) this.act(t, 'build', placeOf(m[1].trim(), this.a.cwd))
    if (/_output$/.test(p.type || '') && a.open[p.call_id]) {
      const text = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? ''), running = text.slice(0, 600).match(/running with session ID (\d+)/i)
      if (running) { a.open['session ' + running[1]] = a.open[p.call_id]; delete a.open[p.call_id] } else this.finish(t, p.call_id, /exit(ed)? (with )?code:? [1-9]/i.test(text.slice(0, 600)), text)
    }
  }
  shell(t, command, cwd, bad, output) {
    const c = readCommand([].concat(command).pop() || '', cwd || this.a.cwd)
    if (c.act === 'test') { const v = verdict(bad, output); this.act(t, v === null ? 'run' : v ? 'pass' : 'fail', c.place) }
    else if (c.act === 'commit') { if (!bad) this.act(t, 'commit', c.place) }
    else this.act(t, c.act, c.place)
  }
}

// ---- files on disk
function* walk(dir, depth = 6) {
  let list = []
  try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of list) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (depth) yield* walk(p, depth - 1) } else if (e.name.endsWith('.jsonl')) yield p
  }
}
export function sources() {
  const list = []
  const claude = new Set([process.env.CLAUDE_CONFIG_DIR, path.join(HOME, '.claude'), path.join(HOME, '.config', 'claude')].filter(Boolean))
  try { for (const n of fs.readdirSync(HOME)) if (/^\.claude-/.test(n)) claude.add(path.join(HOME, n)) } catch { /* no home */ }
  for (const d of claude) list.push(['claude', path.join(d, 'projects')])
  const codex = process.env.CODEX_HOME || path.join(HOME, '.codex')
  list.push(['codex', path.join(codex, 'sessions')], ['codex', path.join(codex, 'archived_sessions')])
  return list
}

/** Watches every log. `book` is what we remember from last time, so finished work survives log clean-up. */
export class Watcher {
  constructor({ book = {}, from = sources(), onAct, onAgent, days = 45 }) {
    Object.assign(this, { from, onAct, onAgent, days })
    // Counts are only safe to add to if they were made by the same rules.
    if (book.v !== BOOK) book = {}
    this.agents = book.agents || {}
    this.offsets = book.offsets || {}
    this.readers = new Map()
    this.live = false
  }
  files() {
    const since = Date.now() - this.days * DAY, out = []
    for (const [src, dir] of this.from) for (const file of walk(dir)) {
      let s
      try { s = fs.statSync(file) } catch { continue }
      if (s.mtimeMs > since) // Keyed by name: Codex moves finished sessions to another folder.
      out.push({ src, file, key: src + ' ' + path.basename(file), size: s.size, at: s.mtimeMs })
    }
    return out.sort((a, b) => b.at - a.at)
  }
  idOf(src, file) {
    const base = path.basename(file, '.jsonl')
    return src === 'codex' ? base.match(/[0-9a-f]{8}-[0-9a-f-]{27}$/)?.[0] || base : base
  }
  reader({ src, file, key }) {
    if (this.readers.has(key)) return this.readers.get(key)
    const id = this.idOf(src, file)
    const r = new Reader(id, src, (e) => this.live && this.onAct?.(e), this.agents[id])
    this.agents[id] = r.a
    if (src === 'claude' && file.includes(path.sep + 'subagents' + path.sep)) {
      r.a.parent = path.basename(path.dirname(path.dirname(file)))
      try {
        const m = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'))
        r.a.sub = m.agentType || 'helper'; r.a.title = clean(m.description || '') || null
      } catch { r.a.sub ||= 'helper' }
    }
    this.readers.set(key, r)
    return r
  }
  async read(f) {
    let at = this.offsets[f.key] || 0
    if (at === f.size) return false
    // Rewritten and shorter: start that session over, so nothing is counted twice.
    if (at > f.size) { at = 0; this.readers.delete(f.key); delete this.agents[this.idOf(f.src, f.file)] }
    const r = this.reader(f), fd = await fs.promises.open(f.file, 'r')
    try {
      const chunk = Buffer.allocUnsafe(1 << 21)
      let rest = Buffer.alloc(0)
      for (let pos = at; ;) {
        const { bytesRead } = await fd.read(chunk, 0, chunk.length, pos)
        if (!bytesRead) break
        pos += bytesRead
        const data = rest.length ? Buffer.concat([rest, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead)
        let from = 0
        for (let nl; (nl = data.indexOf(10, from)) >= 0; from = nl + 1) if (nl > from) r.feed(data.toString('utf8', from, nl))
        at += from
        rest = Buffer.from(data.subarray(from))
        at = pos - rest.length
      }
      this.offsets[f.key] = at
    } finally { await fd.close() }
    return r.a
  }
  async scan(onProgress) {
    const list = this.files()
    let done = 0, total = list.reduce((n, f) => n + f.size - Math.min(f.size, this.offsets[f.key] || 0), 0) || 1
    for (const f of list) {
      const n = f.size - Math.min(f.size, this.offsets[f.key] || 0)
      try { await this.read(f) } catch { /* rotated away while we looked */ }
      done += n
      onProgress?.(done / total)
    }
    this.live = true
  }
  async poll() {
    if (this.busy) return
    this.busy = true
    try {
      for (const f of this.files()) {
        if (Date.now() - f.at > DAY) break
        try { const a = await this.read(f); if (a) this.onAgent?.(a, this.readers.get(f.key).waiting) } catch { /* try again next time */ }
      }
    } finally { this.busy = false }
  }
  book() { return { v: BOOK, agents: this.agents, offsets: this.offsets } }
}
