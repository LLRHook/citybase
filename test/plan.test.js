import assert from 'node:assert/strict'
import test from 'node:test'
import { counts, heightOf, kindOf, leafFor, leavesOf, levelOf, placeAll, xpFor } from '../web/plan.js'

test('a folder becomes the kind of building it holds', () => {
  for (const [id, kind] of [['*', 'hall'], ['src/*', 'code'], ['src/services', 'code'], ['src/tests', 'test'], ['docs/assets', 'art'], ['docs/history', 'docs'], ['.github', 'works'], ['src/views', 'market'], ['backend/migrations', 'data'], ['README.md', 'docs'], ['src/login.test.ts', 'test'], ['app/main.go', 'code']]) assert.equal(kindOf(id), kind, id)
})
test('generated files are not buildings', () => {
  assert.equal(counts('package-lock.json'), false); assert.equal(counts('a/node_modules/x.js'), false); assert.equal(counts('src/main.js'), true)
})
test('every file has a home, including files that did not exist yet', () => {
  const files = []
  for (const d of ['a/x', 'a/y', 'b', 'c/deep/er']) for (let i = 0; i < 20; i++) files.push([`${d}/f${i}.js`, 100])
  const ids = leavesOf(files), set = new Set(ids)
  assert.ok(ids.includes('*') && ids.length > 3 && ids.length <= 37)
  for (const [f] of files) assert.ok(set.has(leafFor(f, set)))
  assert.equal(leafFor('brand/new.js', set), '*')
  assert.equal(leafFor('a/x/new.js', set), leafFor('a/x/f0.js', set))
})
test('no two buildings share a square, and a placed building never moves', () => {
  const ids = ['*', ...Array.from({ length: 30 }, (_, i) => `d${i % 4}/m${i}`)], at = placeAll(ids)
  assert.equal(new Set(Object.values(at).map(String)).size, ids.length)
  const later = placeAll([...ids, 'd1/new', 'zzz'], at)
  for (const id of ids) assert.deepEqual(later[id], at[id])
})
test('levels and heights only go up', () => {
  for (let l = 1; l < 50; l++) { assert.equal(levelOf(xpFor(l)), l); assert.equal(levelOf(xpFor(l + 1) - 1), l) }
  let last = 0
  for (let n = 0; n < 60000; n += 37) { const h = heightOf(n); assert.ok(h >= last && h <= 10); last = h }
  assert.equal(heightOf(0), 0)
})
