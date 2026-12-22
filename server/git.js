// Reads a repository's history. Every call here is a read; nothing is ever written to a repo.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { counts, kindOf, leafFor, leavesOf, placeAll } from '../web/plan.js'

const posix = (p) => p.split(path.sep).join('/')

export function git(cwd, args) {
  return new Promise((resolve) => {
    const child = spawn('git', ['--no-optional-locks', '-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-C', cwd, ...args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const out = []
    child.stdout.on('data', (d) => out.push(d))
    child.on('error', () => resolve(null))
    child.on('close', (code) => resolve(code === 0 ? Buffer.concat(out).toString('utf8') : null))
  })
}

// ---- which repository does a path belong to? Worktrees count as their main repository.
const roots = new Map()
const tmp = [os.tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders'].map((p) => p + path.sep)
export function rootOf(dir) {
  if (process.platform === 'win32') dir = dir[0].toUpperCase() + dir.slice(1)
  if (roots.has(dir)) return roots.get(dir)
  let found = null
  if (!tmp.some((t) => (dir + path.sep).startsWith(t)) || process.env.CITYBASE_ALLOW_TMP) {
    const dot = path.join(dir, '.git')
    let stat = null
    try { stat = fs.statSync(dot) } catch { /* not here */ }
    if (stat?.isDirectory()) found = { top: dir, main: dir }
    else if (stat?.isFile()) {
      try {
        const gitdir = path.resolve(dir, fs.readFileSync(dot, 'utf8').replace(/^gitdir:\s*/, '').trim())
        const common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim())
        found = { top: dir, main: path.basename(common) === '.git' ? path.dirname(common) : dir }
      } catch { found = { top: dir, main: dir } }
    } else {
      const up = path.dirname(dir)
      found = up === dir ? null : rootOf(up)
    }
  }
  roots.set(dir, found)
  return found
}

/** Repositories at or under a folder, two levels deep. */
export function reposUnder(dir, depth = 2) {
  const own = depth === 2 ? rootOf(dir) : fs.existsSync(path.join(dir, '.git')) && rootOf(dir)
  if (own) return [own.main]
  if (!depth) return []
  let kids = []
  try { kids = fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  return [...new Set(kids.filter((k) => k.isDirectory() && !k.name.startsWith('.') && k.name !== 'node_modules').flatMap((k) => reposUnder(path.join(dir, k.name), depth - 1)))]
}

// ---- who wrote it
export function familyOf(text = '') {
  const s = text.toLowerCase()
  if (/opus/.test(s)) return 'opus'
  if (/sonnet/.test(s)) return 'sonnet'
  if (/haiku/.test(s)) return 'haiku'
  if (/fable/.test(s)) return 'fable'
  if (/claude|anthropic/.test(s)) return 'opus'
  if (/codex|gpt|openai|\bo[134]\b/.test(s)) return 'codex'
  if (/gemini|antigravity|jules/.test(s)) return 'gemini'
  if (/copilot|cursor|devin|aider|grok|opencode/.test(s)) return 'other'
  return null
}
const isBot = (name) => /\[bot\]$|^(dependabot|renovate|github-actions)/i.test(name)

export function unrename(name) {
  if (!name.includes(' => ')) return [null, name]
  const m = name.match(/^(.*)\{(.*) => (.*)\}(.*)$/)
  if (!m) return name.split(' => ')
  const join = (mid) => (m[1] + mid + m[4]).replace(/\/\//g, '/')
  return [join(m[2]), join(m[3])]
}

const FORMAT = '%x01%h%x02%at%x02%aN%x02%s%x02%(trailers:key=Co-Authored-By,valueonly,separator=%x03)'
export function parseLog(text) {
  const live = new Map(), files = [], commits = [], people = [], index = new Map()
  const person = (name, kind, family) => {
    const key = kind + ':' + (family || name)
    if (!index.has(key)) { index.set(key, people.length); people.push({ name, kind, family }) }
    return index.get(key)
  }
  for (const chunk of text.split('\x01').slice(1)) {
    const nl = chunk.indexOf('\n')
    const [hash, at, author, subject, trailers = ''] = (nl < 0 ? chunk : chunk.slice(0, nl)).split('\x02')
    const family = trailers.split('\x03').map((t) => familyOf(t)).find(Boolean) || familyOf(isBot(author) ? '' : author)
    const who = isBot(author) ? person(author, 'bot', 'bot') : family ? person(author, 'ai', family) : person(author, 'human', null)
    const touched = []
    for (const line of nl < 0 ? [] : chunk.slice(nl + 1).split('\n')) {
      const m = line.match(/^(-|\d+)\t(-|\d+)\t(.+)$/)
      if (!m) continue
      const [from, to] = unrename(m[3])
      const binary = m[1] === '-'
      let file = live.get(from ?? to)
      if (from) live.delete(from)
      if (!file) files.push(file = { path: to, lines: 0, churn: 0, born: commits.length })
      file.path = to
      live.set(to, file)
      const before = file.lines
      if (binary) file.lines = 16
      else file.lines = Math.max(0, file.lines + Number(m[1]) - Number(m[2]))
      const add = binary ? Math.max(0, file.lines - before) : Math.min(Number(m[1]), 6000), del = binary ? 0 : Math.min(Number(m[2]), 6000)
      file.churn += add + del
      touched.push(file.latest = [file, add, del, file.lines - before])
    }
    commits.push({ hash, t: Number(at), who, msg: subject, touched })
  }
  return { files, commits, people }
}

/**
 * Commits on two branches can add the same lines, a merge can drop a file, and git does not say
 * when a binary is deleted. So the files as they are now have the last word, applied at the last
 * commit that touched each one.
 */
export function settle(files, text) {
  const now = new Map()
  for (const line of (text || '').split('\n')) { const m = line.match(/^(-|\d+)\t(?:-|\d+)\t(.+)$/); if (m) now.set(m[2], m[1] === '-' ? 16 : Number(m[1])) }
  for (const f of [...files].reverse()) {
    const want = now.get(f.path) ?? 0
    now.delete(f.path) // a path that was deleted and made again belongs to its latest file
    f.latest[3] += want - f.lines; f.lines = want
  }
}

/** A whole repository as a town: buildings with fixed squares, and the commits that raised them. */
export async function readRepo(dir, pinned = {}) {
  const [text, ls, branch, origin] = await Promise.all([
    git(dir, ['log', '--no-merges', '--date-order', '--reverse', '-M', '--numstat', '--format=' + FORMAT, 'HEAD']),
    git(dir, ['ls-files']), git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), git(dir, ['config', '--get', 'remote.origin.url'])])
  if (!text) return null
  const { files, commits, people } = parseLog(text)
  const empty = (await git(dir, ['hash-object', '-t', 'tree', '--stdin']))?.trim()
  settle(files, empty && await git(dir, ['diff', '--numstat', '--no-renames', '--no-ext-diff', empty, 'HEAD']))
  const now = new Set((ls || '').split('\n'))
  const kept = files.filter((f) => counts(f.path))
  const ids = leavesOf(kept.map((f) => [f.path, Math.min(f.churn, 4000) + 1]))
  const set = new Set(ids)
  const first = new Map()
  for (const f of kept) {
    f.leaf = leafFor(f.path, set)
    if (!first.has(f.leaf) || first.get(f.leaf) > f.born) first.set(f.leaf, f.born)
  }
  const order = ids.filter((id) => id === '*' || first.has(id)).sort((a, b) => (a === '*' ? -1 : b === '*' ? 1 : first.get(a) - first.get(b) || (a < b ? -1 : 1)))
  const at = placeAll(order, pinned)
  const num = new Map(order.map((id, i) => [id, i]))
  const plots = order.map((id) => ({ id, kind: kindOf(id), at: at[id], files: 0, top: [] }))
  for (const f of kept) {
    if (!now.has(f.path)) continue
    const p = plots[num.get(f.leaf)]
    p.files++
    p.top.push([f.path, f.lines])
  }
  for (const p of plots) p.top = p.top.sort((a, b) => b[1] - a[1]).slice(0, 5)
  // Parents always come before children here. Clocks do not, so time is only allowed to move forward.
  let clock = 0
  const slim = commits.map((c) => {
    const by = new Map()
    for (const [f, add, del, net] of c.touched) {
      if (!f.leaf) continue
      const i = num.get(f.leaf), v = by.get(i) || [i, 0, 0, 0]
      v[1] += add; v[2] += del; v[3] += net
      by.set(i, v)
    }
    clock = Math.max(clock, Math.min(c.t, Date.now() / 1000 | 0))
    return { h: c.hash, t: clock, w: c.who, m: c.msg.slice(0, 120), p: [...by.values()] }
  })
  const name = origin?.trim().replace(/\/$/, '').replace(/\.git$/, '').split(/[/:]/).pop() || path.basename(dir)
  return { name, branch: (branch || '').trim(), plots, people, commits: slim }
}

export async function dirtyPlots(dir, plots) {
  const out = await git(dir, ['status', '--porcelain', '--untracked-files=normal'])
  const ids = new Set(plots.map((p) => p.id)), n = {}
  for (const line of (out || '').split('\n')) {
    if (!line) continue
    const name = line.slice(3).split(' -> ').pop().replace(/^"|"$/g, '').replace(/\/$/, '')
    if (!counts(name)) continue
    const i = plots.findIndex((p) => p.id === leafFor(name, ids))
    n[i] = (n[i] || 0) + 1
  }
  return n
}
export const headOf = async (dir) => (await git(dir, ['rev-parse', '--short', 'HEAD']))?.trim() || null
export const birthOf = async (dir) => (await git(dir, ['rev-list', '--max-parents=0', 'HEAD']))?.trim().split('\n').pop() || null
export { posix }
