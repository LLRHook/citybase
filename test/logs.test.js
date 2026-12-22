process.env.CITYBASE_ALLOW_TMP = '1'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Reader, Watcher, expand, readCommand, verdict } from '../server/logs.js'
import { Town, questSize, stages, stateOf } from '../web/sim.js'

const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')))
fs.mkdirSync(path.join(repo, '.git')); fs.mkdirSync(path.join(repo, 'src')); fs.writeFileSync(path.join(repo, 'src/a.js'), '')
const T = Date.parse('2026-12-01T10:00:00Z'), at = (s) => new Date(T + s * 1000).toISOString()
const say = (s, content, more = {}) => JSON.stringify({ type: 'assistant', timestamp: at(s), cwd: repo, message: { model: 'claude-opus-5-6', content, ...more } })
const use = (id, name, input) => ({ type: 'tool_use', id, name, input })
const back = (s, id, content, is_error) => JSON.stringify({ type: 'user', timestamp: at(s), cwd: repo, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } })

test('shell commands are sorted by what they are for', () => {
  const act = (c) => readCommand(c, repo).act
  assert.equal(act('npm test'), 'test'); assert.equal(act('cd src && npx vitest run 2>&1 | tail -5'), 'test')
  assert.equal(act('git add -A && git commit -m "x"'), 'commit'); assert.equal(act('cat src/a.js'), 'scout'); assert.equal(act('rg foo src 2>/dev/null'), 'scout')
  assert.equal(act("sed -i '' s/a/b/ src/a.js"), 'build'); assert.equal(act('node server.js'), 'run')
  assert.deepEqual(readCommand('cat src/a.js', repo).place, { repo, path: 'src/a.js' })
  assert.deepEqual(readCommand(`cat ${repo}/src/a.js`, '/').place, { repo, path: 'src/a.js' })
  assert.equal(expand('/c/Users/me/a.js', true), 'C:/Users/me/a.js'); assert.equal(expand('/c/Users/me/a.js', false), '/c/Users/me/a.js')
})
test('a test result is only claimed when the log shows one', () => {
  assert.equal(verdict(false, 'Tests  12 passed (12)'), true); assert.equal(verdict(false, '1 failed, 11 passed'), false); assert.equal(verdict(false, 'ℹ pass 9\nℹ fail 0'), true)
  assert.equal(verdict(true, 'boom'), false); assert.equal(verdict(false, 'hello'), null); assert.equal(verdict(true, '1 passed\nERROR: coverage below threshold'), false); assert.equal(verdict(false, '0 failed, 3 passed'), true)
})
test('a Claude session is read as a quest', () => {
  const acts = [], r = new Reader('s1', 'claude', (e) => acts.push(e.act))
  r.feed(JSON.stringify({ type: 'user', timestamp: at(0), cwd: repo, message: { content: 'please fix the login' } }))
  r.feed(say(1, [use('1', 'Read', { file_path: repo + '/src/a.js' })])); r.feed(back(2, '1', 'secret file contents'))
  r.feed(say(3, [use('2', 'Edit', { file_path: repo + '/src/a.js' })])); r.feed(back(4, '2', 'ok'))
  r.feed(say(5, [use('3', 'Bash', { command: 'npm test' })])); r.feed(back(6, '3', '2 failed', true))
  r.feed(say(7, [use('4', 'Bash', { command: 'npm test' })])); r.feed(back(8, '4', '5 passed'))
  r.feed(say(9, [use('5', 'Bash', { command: 'git commit -am x' })])); r.feed(back(10, '5', '[main 1] x'))
  const w = r.a.repos[repo]
  assert.deepEqual([w.scout, w.build, w.test, w.pass, w.fail, w.commit], [1, 1, 2, 1, 1, 1])
  assert.deepEqual(acts, ['scout', 'build', 'testing', 'fail', 'testing', 'pass', 'committing', 'commit'])
  assert.equal(r.a.title, 'please fix the login'); assert.equal(r.a.family, 'opus'); assert.equal(r.a.phase, 'work')
  assert.ok(!JSON.stringify(r.a).includes('secret'), 'file contents are not kept')
  r.feed(say(11, [{ type: 'text', text: 'done' }], { stop_reason: 'end_turn' })); assert.equal(r.a.phase, 'report')
  r.feed(say(12, [use('6', 'AskUserQuestion', {})])); assert.equal(r.a.phase, 'ask'); r.feed(back(13, '6', 'yes')); assert.equal(r.a.phase, 'work')
  assert.deepEqual(stages({ repos: { k: w } }, 'k').map((s) => s[2]), [true, true, true, true]); assert.equal(questSize({ repos: { k: w } }, 'k'), 'quest')
})
test('a Codex session is read the same way, in both log styles', () => {
  const r = new Reader('c1', 'codex'), f = (type, payload, s) => r.feed(JSON.stringify({ type, timestamp: at(s), payload }))
  f('session_meta', { cwd: repo, source: { subagent: { thread_spawn: { parent_thread_id: 'p', agent_path: '/root/helper' } } } }, 0); f('turn_context', { model: 'gpt-6.1-sol', cwd: repo }, 1)
  f('response_item', { type: 'function_call', name: 'exec_command', call_id: 'a', arguments: JSON.stringify({ cmd: 'cat src/a.js' }) }, 2)
  f('response_item', { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/a.js\n' }, 3)
  f('event_msg', { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'npm test'], cwd: repo, exit_code: 0, aggregated_output: '4 passed' } }, 4)
  f('event_msg', { type: 'task_complete' }, 5)
  const w = r.a.repos[repo]
  assert.deepEqual([w.scout, w.build, w.pass], [1, 1, 1]); assert.equal(r.a.parent, 'p'); assert.equal(r.a.family, 'codex'); assert.equal(r.a.phase, 'report')
})
test('logs are followed as they grow, half-written lines wait, and finished work outlives the log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')), file = path.join(dir, 'p', 's9.jsonl'), seen = []
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file, say(1, [use('1', 'Read', { file_path: repo + '/src/a.js' })]) + '\n')
  const w = new Watcher({ from: [['claude', dir]], onAct: (e) => seen.push(e.act) })
  await w.scan(); assert.equal(w.agents.s9.repos[repo].scout, 1); assert.equal(seen.length, 0, 'old work is not replayed as live')
  const line = say(2, [use('2', 'Edit', { file_path: repo + '/src/a.js' })]) + '\n'
  fs.appendFileSync(file, line.slice(0, 40)); await w.poll(); assert.equal(seen.length, 0)
  fs.appendFileSync(file, line.slice(40)); await w.poll(); assert.deepEqual(seen, ['build'])
  const book = JSON.parse(JSON.stringify(w.book())); fs.rmSync(file)
  const again = new Watcher({ from: [['claude', dir]], book }); await again.scan(); assert.equal(again.agents.s9.repos[repo].build, 1)
})
test('agents working at the same time get their own seat; one after another share it', () => {
  const town = () => new Town({ key: 'k', name: 'k', plots: [{ id: '*', kind: 'hall', at: [0, 0] }], people: [{ name: 'Ada', kind: 'human' }], commits: [{ h: 'a', t: 1, w: 0, m: 'x', p: [[0, 5, 0, 5]] }] })
  const a = (id, first, last) => ({ id, family: 'opus', repos: { k: { first, last, scout: 0, build: 100, run: 0, web: 0, test: 0, pass: 0, fail: 0, commit: 0 } } })
  const t = town(); t.setAgents([a('1', 10, 20), a('2', 15, 30), a('3', 21, 40)])
  assert.deepEqual(['1', '2', '3'].map((i) => t.seat.get(i)), ['opus/0', 'opus/1', 'opus/0'])
  assert.equal(t.xpOf('opus/0'), 800); t.setAgents([a('1', 10, 20)]); assert.equal(t.xpOf('opus/0'), 400, 'recounting never pays twice')
})
test('state follows the clock', () => {
  const now = 1e12, s = (phase, mins, busy) => stateOf({ phase, last: now - mins * 6e4, busy }, now)
  assert.equal(s('work', 1), 'working'); assert.equal(s('work', 10), 'stopped'); assert.equal(s('work', 10, 1), 'working'); assert.equal(s('report', 5), 'reported'); assert.equal(s('report', 90), 'done'); assert.equal(s('ask', 90), 'asking')
})
test('a result that arrives after a restart still counts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')), file = path.join(dir, 's8.jsonl'), from = [['claude', dir]]
  fs.writeFileSync(file, say(1, [use('1', 'Bash', { command: 'npm test' })]) + '\n')
  const w = new Watcher({ from }); await w.scan()
  fs.appendFileSync(file, back(2, '1', '3 passed') + '\n')
  const again = new Watcher({ from, book: JSON.parse(JSON.stringify(w.book())) }); await again.scan()
  assert.equal(again.agents.s8.repos[repo].pass, 1)
})
test('a slow Codex command is followed to its end', () => {
  const r = new Reader('c2', 'codex'), f = (payload, s) => r.feed(JSON.stringify({ type: 'response_item', timestamp: at(s), payload }))
  r.feed(JSON.stringify({ type: 'session_meta', timestamp: at(0), payload: { cwd: repo } }))
  f({ type: 'function_call', name: 'exec_command', call_id: 'a', arguments: JSON.stringify({ cmd: 'npm test' }) }, 1); f({ type: 'function_call_output', call_id: 'a', output: 'Process running with session ID 77' }, 2)
  f({ type: 'function_call', name: 'write_stdin', call_id: 'b', arguments: JSON.stringify({ session_id: 77 }) }, 3); f({ type: 'function_call_output', call_id: 'b', output: 'Process running with session ID 77' }, 4)
  assert.equal(r.waiting, 1)
  f({ type: 'function_call', name: 'write_stdin', call_id: 'c', arguments: JSON.stringify({ session_id: 77 }) }, 5); f({ type: 'function_call_output', call_id: 'c', output: 'Process exited with code 0\n3 passed' }, 6)
  const w = r.a.repos[repo]; assert.deepEqual([w.pass, w.run, r.waiting], [1, 0, 0])
})
test('a shortened log and a moved log are not counted twice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')), file = path.join(dir, 's7.jsonl'), one = say(1, [use('1', 'Read', { file_path: repo + '/src/a.js' })]) + '\n', two = say(2, [use('2', 'Read', { file_path: repo + '/src/a.js' })]) + '\n'
  fs.writeFileSync(file, one + two)
  const w = new Watcher({ from: [['claude', dir]] }); await w.scan(); assert.equal(w.agents.s7.repos[repo].scout, 2)
  fs.mkdirSync(path.join(dir, 'archive')); fs.renameSync(file, path.join(dir, 'archive', 's7.jsonl')); await w.poll(); assert.equal(w.agents.s7.repos[repo].scout, 2)
  fs.writeFileSync(path.join(dir, 'archive', 's7.jsonl'), one); await w.poll(); assert.equal(w.agents.s7.repos[repo].scout, 1)
})
