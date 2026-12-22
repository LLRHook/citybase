process.env.CITYBASE_ALLOW_TMP = '1'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { dirtyPlots, familyOf, readRepo, reposUnder, rootOf, unrename } from '../server/git.js'
import { Town } from '../web/sim.js'
import { makeRepo } from './helpers.js'

test('renames keep their history', () => {
  assert.deepEqual(unrename('src/{old => new}/a.js'), ['src/old/a.js', 'src/new/a.js'])
  assert.deepEqual(unrename('src/{ => lib}/a.js'), ['src/a.js', 'src/lib/a.js'])
  assert.deepEqual(unrename('a.js => b.js'), ['a.js', 'b.js'])
  assert.deepEqual(unrename('plain.js'), [null, 'plain.js'])
})
test('model families are read from commit trailers', () => {
  assert.equal(familyOf('Claude Opus 4.6 <noreply@anthropic.com>'), 'opus'); assert.equal(familyOf('Codex'), 'codex'); assert.equal(familyOf('Ada Lovelace'), null)
})
test('a repository becomes a town whose lines match the files on disk', async () => {
  const { where, g, put } = makeRepo()
  put('README.md', 10); put('src/a.js', 40); g('add', '.'); g('commit', '-qm', 'one')
  put('src/a.js', 60); put('tests/a.test.js', 30); g('add', '.'); g('commit', '-qm', 'two\n\nCo-Authored-By: Claude Opus 5 <noreply@anthropic.com>')
  put('old/gone.js', 50); g('add', '.'); g('commit', '-qm', 'three'); g('rm', '-rq', 'old'); g('mv', 'src/a.js', 'src/b.js'); g('commit', '-qm', 'four')
  const data = await readRepo(where)
  assert.equal(data.commits.length, 4)
  const t = new Town({ key: 'k', ...data })
  assert.equal(t.total, 100)
  const gone = t.plots.findIndex((p) => p.id.startsWith('old'))
  assert.ok(t.isRuin(gone), 'a deleted folder is a ruin')
  assert.ok(t.roster().some((h) => h.cls === 'opus') && t.roster().some((h) => h.name === 'Ada'))
  t.seek(1); assert.equal(t.total, 50); assert.equal(t.live, false)
  t.seek(3); assert.equal(t.total, 150); assert.equal(t.isRuin(gone), false)
  t.seek(99); assert.equal(t.total, 100); assert.equal(t.live, true)
  fs.appendFileSync(path.join(where, 'src/b.js'), 'x\n')
  assert.equal(Object.values(await dirtyPlots(where, data.plots)).reduce((a, b) => a + b, 0), 1)
})
test('a worktree counts as its main repository', () => {
  const { where, g, put } = makeRepo()
  put('a.js', 1); g('add', '.'); g('commit', '-qm', 'one')
  const side = where + '-side'; g('worktree', 'add', '-q', side)
  assert.equal(rootOf(side).main, where); assert.equal(rootOf(side).top, side)
  assert.equal(rootOf(path.join(where, 'nope')).main, where)
})
test('folders of projects are searched, and an empty repository is not a town', async () => {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')))
  for (const n of ['one', 'group/two']) { fs.mkdirSync(path.join(top, n), { recursive: true }); makeRepo(path.join(top, n)) }
  assert.deepEqual(reposUnder(top).map((p) => path.basename(p)).sort(), ['one', 'two'])
  assert.equal(await readRepo(path.join(top, 'one')), null)
})
test('merged branches, deleted pictures and wrong clocks still add up', async () => {
  const { where, g, put } = makeRepo(), total = async () => { const t = new Town({ key: 'k', ...await readRepo(where) }); const n = t.total; t.seek(1); t.seek(99); assert.equal(t.total, n); return n }
  put('a.js', 1); g('add', '.'); g('commit', '-qm', 'one')
  g('checkout', '-qb', 'side'); put('b.js', 10); g('add', '.'); g('commit', '-qm', 'side'); g('checkout', '-q', 'main'); put('b.js', 10); g('add', '.'); g('commit', '-qm', 'main'); g('merge', '-q', '--no-edit', 'side')
  assert.equal(await total(), 11)
  fs.writeFileSync(path.join(where, 'p.png'), Buffer.from([0, 1, 2, 0, 3])); g('add', '.'); g('commit', '-qm', 'picture'); assert.equal(await total(), 27)
  g('rm', '-q', 'p.png'); g('commit', '-qm', 'no picture'); assert.equal(await total(), 11)
  put('c.js', 10); g('add', '.'); g('commit', '-qm', 'late', '--date', '2030-01-02T00:00:00Z'); g('rm', '-q', 'c.js'); g('commit', '-qm', 'early', '--date', '2001-01-01T00:00:00Z')
  assert.equal(await total(), 11)
})
