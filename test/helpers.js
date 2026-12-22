import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function makeRepo(where = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-')))) {
  const g = (...a) => execFileSync('git', ['-C', where, '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...a], { stdio: 'pipe' }).toString()
  const put = (f, n) => { fs.mkdirSync(path.dirname(path.join(where, f)), { recursive: true }); fs.writeFileSync(path.join(where, f), Array.from({ length: n }, (_, i) => `line ${i} of ${f}`).join('\n') + '\n') }
  g('init', '-q', '-b', 'main')
  return { where, g, put }
}
