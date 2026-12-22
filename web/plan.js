// Town planning: which folders become buildings, what kind, and where they stand.
// Shared by the server and the browser. Pure functions, no I/O.

export const MAX_PLOTS = 36

const SKIP = /(^|\/)(node_modules|vendor|dist|build|out|Pods|\.git|\.next|coverage|__pycache__|target|DerivedData)\/|(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Podfile\.lock|pubspec\.lock|composer\.lock|Gemfile\.lock)$|\.min\.(js|css)$|\.(map|snap)$/
export const counts = (path) => !SKIP.test(path)

const KINDS = [
  ['test', /(^|[/_.-])(tests?|specs?|e2e|__tests__|testing|fixtures|benchmarks?)([/_.-]|$)/i],
  ['docs', /(^|\/)(docs?|documentation|wiki|guides?|history|reports?|adr|notes)(\/|$)|\.(md|mdx|rst|adoc|txt)$/i],
  ['works', /(^|\/)(\.github|\.gitlab|\.circleci|ci|scripts?|tools?|tooling|hooks?|infra|deploy|ops|docker|k8s|terraform|bin|build|config)(\/|$)|(^|\/)(\.[a-z]+rc|Dockerfile|Makefile)|\.(sh|ps1|ya?ml|toml|tf)$|\.config\.[cm]?[jt]s$/i],
  ['art', /(^|\/)(assets?|images?|img|icons?|fonts?|media|public|static|screenshots?|art|sprites?|sounds?|textures?)(\/|$)|\.(png|jpe?g|svg|gif|webp|mp4|ttf|woff2?)$/i],
  ['data', /(^|\/)(db|database|migrations?|models?|schemas?|data|store|storage|repository|repositories|seeds?|prisma|entities)(\/|$)|\.(sql|csv|json|parquet)$/i],
  ['market', /(^|\/)(ui|views?|components?|pages?|screens?|widgets?|styles?|theme|frontend|layouts?|templates?)(\/|$)|\.(css|scss|html|vue|svelte)$/i],
]
export function kindOf(id) {
  if (id === '*') return 'hall'
  const path = id.replace(/\/\*$/, '/')
  // The deepest part of the path decides: src/tests is tests, docs/assets is art.
  const parts = path.split('/').filter(Boolean)
  for (let i = parts.length - 1; i >= 0; i--) {
    const isDir = i < parts.length - 1 || path.endsWith('/') || !parts[i].includes('.')
    const piece = isDir ? parts[i] + '/' : parts[i]
    for (const [kind, re] of KINDS) if (re.test(piece)) return kind
  }
  return 'code'
}

export const districtOf = (id) => (id.includes('/') ? id.slice(0, id.indexOf('/')) : '*')

function tree(files) {
  const root = { path: '', w: 0, n: 0, dirs: new Map(), files: [] }
  for (const [path, w] of files) {
    const parts = path.split('/')
    let node = root
    node.w += w; node.n++
    for (let i = 0; i < parts.length - 1; i++) {
      let next = node.dirs.get(parts[i])
      if (!next) node.dirs.set(parts[i], next = { path: parts.slice(0, i + 1).join('/'), w: 0, n: 0, dirs: new Map(), files: [] })
      node = next
      node.w += w; node.n++
    }
    node.files.push({ path, w, n: 1 })
  }
  return root
}

/** Split the repo's folders, biggest first, until the town has a readable number of buildings. */
export function leavesOf(files, max) {
  const root = tree(files)
  if (!root.n) return ['*']
  // A small project gets a small town, so size on the map means something.
  max ??= Math.max(4, Math.min(MAX_PLOTS, Math.round(3 + Math.sqrt(root.w) / 6)))
  const small = root.n <= 24
  const leaves = new Map()
  const add = (node, id = node.path) => leaves.set(id, node)
  const open = (node) => {
    while (node.dirs.size === 1 && !node.files.length) node = [...node.dirs.values()][0]
    return node
  }
  const split = (id, node) => {
    const inner = open(node)
    const floor = root.w / 150
    const kids = [...inner.dirs.values(), ...inner.files.filter((f) => small || f.w > root.w / (leaves.size < max / 2 ? 60 : 18))]
      .filter((k) => small || k.w >= floor)
      .sort((a, b) => b.w - a.w || (a.path < b.path ? -1 : 1))
      .slice(0, Math.max(0, max - leaves.size))
    if (!kids.length || (kids.length === 1 && kids[0].n === inner.n)) { node.done = true; return }
    leaves.delete(id)
    let w = inner.w, n = inner.n
    for (const k of kids) { add(k); w -= k.w; n -= k.n }
    if (n > 0 && inner.path) leaves.set(inner.path + '/*', { path: inner.path, w, n, done: true })
  }
  split('', { ...root, path: '' })
  leaves.delete('')
  while (leaves.size < max) {
    const next = [...leaves].filter(([, v]) => v.dirs && !v.done && (small || v.w > root.w / 24)).sort((a, b) => b[1].w - a[1].w)[0]
    if (!next) break
    split(next[0], next[1])
  }
  leaves.set('*', root)
  return [...leaves.keys()]
}

/** Which building a file belongs to. Works for files that did not exist when the town was planned. */
export function leafFor(path, ids) {
  if (ids.has(path)) return path
  let dir = path
  while (dir.includes('/')) {
    dir = dir.slice(0, dir.lastIndexOf('/'))
    if (ids.has(dir)) return dir
    if (ids.has(dir + '/*')) return dir + '/*'
  }
  return '*'
}

/**
 * Give each building a square on the grid. Order of arrival decides, neighbours from the
 * same top-level folder stay close, and a building that already has a square keeps it.
 */
export function placeAll(ids, pinned = {}) {
  const taken = new Map([['0,0', '*']])
  const at = { '*': [0, 0] }
  const homes = new Map()
  const settle = (id, x, y) => {
    taken.set(x + ',' + y, id); at[id] = [x, y]
    const d = districtOf(id), h = homes.get(d) || [0, 0, 0]
    homes.set(d, [h[0] + x, h[1] + y, h[2] + 1])
  }
  for (const id of ids) {
    const p = pinned[id]
    if (id !== '*' && Array.isArray(p) && !taken.has(p[0] + ',' + p[1])) settle(id, p[0], p[1])
  }
  for (const id of ids) {
    if (at[id]) continue
    const home = homes.get(districtOf(id))
    let best = null, score = Infinity
    for (const key of taken.keys()) {
      const [tx, ty] = key.split(',').map(Number)
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const x = tx + dx, y = ty + dy
        if (taken.has(x + ',' + y)) continue
        const s = Math.hypot(x, y) + (home ? 1.5 * Math.hypot(x - home[0] / home[2], y - home[1] / home[2]) : 0) + (x + y * 7) * 1e-4
        if (s < score) { score = s; best = [x, y] }
      }
    }
    settle(id, best[0], best[1])
  }
  return at
}

export const xpOfCommit = (add, del) => 20 + Math.min(40, Math.round(Math.sqrt(add + del)))
export const XP = { scout: 1, run: 1, web: 1, build: 4, pass: 8, commit: 20 }
export const levelOf = (xp) => Math.min(99, 1 + Math.floor(Math.sqrt(xp / 40)))
export const xpFor = (level) => (level - 1) ** 2 * 40
/** Building level from lines of code. Each level is roughly double the last. */
export const heightOf = (lines) => (lines <= 0 ? 0 : Math.max(1, Math.min(10, Math.floor(Math.log(lines / 12) / Math.log(2.1)))))
export const RANKS = [[0, 'camp'], [400, 'hamlet'], [2000, 'village'], [8000, 'town'], [30000, 'city'], [120000, 'capital']]
export const rankOf = (lines) => RANKS.filter(([n]) => lines >= n).pop()[1]
