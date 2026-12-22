#!/usr/bin/env node
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { rootOf } from '../server/git.js'
import { World } from '../server/world.js'
import { serve } from '../server/http.js'
import { exportTown } from '../server/export.js'

const HELP = `citybase: watch your projects grow into towns

  citybase                 this project, plus every project your agents have worked on
  citybase <folder...>     these projects (or folders of projects) too
  citybase --only <folder> just these
  citybase export <out> <folder...>   save a shareable page

  --port <n>    default 4747
  --no-open     do not open a browser

It only reads: git history, and the logs Claude Code and Codex keep on this machine.
Nothing leaves your computer.`
const HELP_EXPORT = `citybase export <out> <folder...>

  Writes a static page with the towns you name. It includes folder and file names,
  commit subjects and author names from those repos.

  --replay <hours>   also include agent movements from the last <hours> (no prompts or titles)`

const { values: o, positionals: args } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '4747' }, 'no-open': { type: 'boolean' }, only: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, replay: { type: 'string' } } })
if (o.help) { console.log(args[0] === 'export' ? HELP_EXPORT : HELP); process.exit() }
const missing = (args[0] === 'export' ? args.slice(2) : args).filter((d) => !fs.existsSync(d))
if (missing.length) { console.error(`No such folder: ${missing.join(', ')}`); process.exit(1) }
if (args[0] === 'export') {
  if (args.length < 3) { console.error(HELP_EXPORT); process.exit(1) }
  await exportTown(path.resolve(args[1]), args.slice(2), Number(o.replay || 0))
  process.exit()
}

const here = args.length ? args : rootOf(process.cwd()) ? [process.cwd()] : []
const world = new World({ dirs: here, only: o.only })
const server = await serve(world, Number(o.port))
const url = `http://localhost:${server.address().port}`
console.log(`citybase is at ${url}  (ctrl+c to stop)`)
if (!o['no-open']) {
  const [cmd, ...rest] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url]
  spawn(cmd, rest, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref()
}
await world.start()
world.run()
if (!world.repos.size) console.log('No projects found yet. Try: citybase ~/path/to/projects')
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { world.stop(); process.exit(0) })
