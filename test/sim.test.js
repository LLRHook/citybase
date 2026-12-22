import assert from 'node:assert/strict'
import test from 'node:test'
import { heightOf, levelOf, rankOf, xpFor } from '../web/plan.js'
import { Town, questSize, stages, stateOf } from '../web/sim.js'

const plots = [{ id: '*', kind: 'hall', at: [0, 0] }, { id: 'src', kind: 'code', at: [1, 0] }, { id: 'old', kind: 'code', at: [0, 1] }]
const people = [{ name: 'Ada', kind: 'human' }, { name: 'Ada', kind: 'ai', family: 'opus' }]
const commits = [[1, 0, [[0, 10, 0, 10], [1, 40, 0, 40]]], [2, 1, [[1, 20, 0, 20]]], [3, 0, [[2, 50, 0, 50]]], [4, 0, [[2, 0, 50, -50]]]].map(([t, w, p]) => ({ h: String(t), t, w, m: 'x', p }))
const town = () => new Town({ key: 'k', name: 'k', plots, people, commits })
const work = (o) => ({ first: 0, last: 0, scout: 0, build: 0, run: 0, web: 0, test: 0, pass: 0, fail: 0, commit: 0, ...o })

test('levels and heights only go up', () => {
  for (let l = 1; l < 50; l++) { assert.equal(levelOf(xpFor(l)), l); assert.equal(levelOf(xpFor(l + 1) - 1), l) }
  let last = 0
  for (let n = 0; n < 60000; n += 37) { const h = heightOf(n); assert.ok(h >= last && h <= 10); last = h }
  assert.equal(heightOf(0), 0); assert.equal(rankOf(0), 'camp'); assert.equal(rankOf(2e5), 'capital')
})
test('history can be walked in both directions', () => {
  const t = town()
  assert.equal(t.total, 70); assert.equal(t.live, true); assert.ok(t.isRuin(2), 'a deleted folder is a ruin')
  t.seek(1); assert.equal(t.total, 50); assert.equal(t.live, false)
  t.seek(3); assert.equal(t.total, 120); assert.equal(t.isRuin(2), false)
  t.seek(99); assert.equal(t.total, 70); assert.ok(t.roster().some((h) => h.cls === 'opus') && t.roster().some((h) => h.name === 'Ada'))
})
test('agents working at the same time get their own seat; one after another share it', () => {
  const a = (id, first, last) => ({ id, family: 'opus', repos: { k: work({ first, last, build: 100 }) } })
  const t = town(); t.setAgents([a('1', 10, 20), a('2', 15, 30), a('3', 21, 40)])
  assert.deepEqual(['1', '2', '3'].map((i) => t.seat.get(i)), ['opus/0', 'opus/1', 'opus/0'])
  assert.equal(t.xpOf('opus/0'), 800); t.setAgents([a('1', 10, 20)]); assert.equal(t.xpOf('opus/0'), 400, 'recounting never pays twice')
})
test('a quest shows only what happened', () => {
  const on = (o) => stages({ repos: { k: work(o) } }, 'k').map((s) => s[2])
  assert.deepEqual(on({ scout: 1, build: 2 }), [true, true, false, false]); assert.deepEqual(on({ fail: 1 }), [false, false, 'bad', false]); assert.deepEqual(on({ fail: 1, pass: 1, commit: 1 }), [false, false, true, true])
  assert.equal(questSize({ repos: { k: work({ build: 2 }) } }, 'k'), 'errand'); assert.equal(questSize({ repos: { k: work({ commit: 9 }) } }, 'k'), 'epic')
})
test('state follows the clock', () => {
  const now = 1e12, s = (phase, mins, busy) => stateOf({ phase, last: now - mins * 6e4, busy }, now)
  assert.equal(s('work', 1), 'working'); assert.equal(s('work', 10), 'stopped'); assert.equal(s('work', 10, 1), 'working'); assert.equal(s('report', 5), 'reported'); assert.equal(s('report', 90), 'done'); assert.equal(s('ask', 90), 'asking')
})
