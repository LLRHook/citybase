// Saves chosen towns as a static page. Agent titles and prompts are left out on purpose.
import fs from 'node:fs'
import path from 'node:path'
import { World } from './world.js'
import { WEB } from './http.js'

export async function exportTown(out, dirs, hours = 0, from) {
  const world = new World({ dirs, only: true, remember: false, ...(from && { from }) })
  const acts = [], since = Date.now() - hours * 36e5
  world.watch.onAct = (e) => { if (e.t >= since) acts.push(e) }
  world.watch.live = hours > 0
  await world.start()
  const ids = new Map(), short = (id) => { if (!ids.has(id)) ids.set(id, 'a' + ids.size); return ids.get(id) }
  const replay = []
  for (const e of acts.sort((a, b) => a.t - b.t)) {
    const key = world.byDir.get(e.repo), r = key && world.repos.get(key)
    if (r?.num) replay.push([e.t, short(e.id), e.act, key, world.plotOf(r, e.path)])
  }
  const agents = world.agents().filter((a) => Object.keys(a.repos).length).map((a) => ({ ...a, id: short(a.id), parent: a.parent && ids.has(a.parent) ? short(a.parent) : a.parent ? 'x' : null, title: null, goals: [] }))
  fs.cpSync(WEB, out, { recursive: true })
  const data = { repos: [...world.repos.values()].map((r) => ({ ...world.town(r), dirty: {} })), agents, replay }
  fs.writeFileSync(path.join(out, 'world.json'), JSON.stringify(data))
  console.log(`${out}: ${data.repos.length} towns, ${agents.length} agents, ${replay.length} replayed moves, ${(JSON.stringify(data).length / 1024).toFixed(0)} KB`)
}
