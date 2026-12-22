process.env.CITYBASE_ALLOW_TMP = '1'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { exportTown } from '../server/export.js'
import { serve } from '../server/http.js'
import { World } from '../server/world.js'
import { makeRepo } from './helpers.js'

const get = (port, p, headers = {}, method = 'GET') => new Promise((r, no) => { const q = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => { let s = ''; res.on('data', (d) => { s += d; if (p.includes('stream')) q.destroy() }); res.on('close', () => r({ status: res.statusCode, body: s })) }); q.on('error', (e) => (e.code === 'ECONNRESET' ? 0 : no(e))); q.end() })

test('serves the page and the stream, and only to this machine', async () => {
  const { where, g, put } = makeRepo(); put('src/a.js', 9); g('add', '.'); g('commit', '-qm', 'one')
  const world = new World({ dirs: [where], only: true, from: [], remember: false }); await world.start()
  const server = await serve(world, 4890), { port } = server.address()
  assert.equal(server.address().address, '127.0.0.1')
  assert.equal((await get(port, '/')).status, 200); assert.match((await get(port, '/api/stream')).body, /"k":"hello"/)
  assert.equal((await get(port, '/', { host: 'evil.example' })).status, 403)
  assert.equal((await get(port, '/api/stream', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await get(port, '/', {}, 'POST')).status, 403)
  for (const p of ['/../server/http.js', '/%2e%2e/server/http.js', '/..%2fpackage.json', '/nope.js', '/%']) assert.ok([400, 404].includes((await get(port, p)).status), p)
  server.closeAllConnections(); server.close()
})
test('a new commit reaches the town, and reading leaves the repository untouched', async () => {
  const { where, g, put } = makeRepo(); put('a.js', 9); g('add', '.'); g('commit', '-qm', 'one'); put('b.js', 3)
  const before = g('status', '--porcelain') + g('rev-parse', 'HEAD')
  const world = new World({ dirs: [where], only: true, from: [], remember: false }), got = []; await world.start(); world.listeners.add((m) => got.push(m))
  assert.equal(g('status', '--porcelain') + g('rev-parse', 'HEAD'), before)
  g('add', '.'); g('commit', '-qm', 'two'); await world.check([...world.repos.keys()][0])
  assert.equal(got.find((m) => m.k === 'repo').repo.commits.length, 2)
})
test('a saved page carries towns but no local paths', async () => {
  const { where, g, put } = makeRepo(); put('a.js', 9); g('add', '.'); g('commit', '-qm', 'one')
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')), 'page'), log = console.log; console.log = () => {}
  try { await exportTown(out, [where], 0, []) } finally { console.log = log }
  const text = fs.readFileSync(path.join(out, 'world.json'), 'utf8')
  assert.equal(JSON.parse(text).repos.length, 1); assert.ok(!text.includes(os.tmpdir()) && !text.includes(os.homedir())); assert.ok(fs.existsSync(path.join(out, 'index.html')))
})
