# How it works

```text
git history ──┐
              ├─ server/ (Node, reads only) ── one event stream ── web/ (canvas, no libraries)
agent logs ───┘
```

No dependencies, no build step. Edit a file in `web/` and reload.

| File | Job |
|---|---|
| `server/git.js` | Turns `git log` into buildings and commits. Finds which repo a path belongs to; worktrees count as their main repo. |
| `server/logs.js` | Follows Claude Code and Codex logs. Turns each line into who, what kind of work, and where. |
| `server/world.js` | Joins the two, notices new commits, remembers finished work. |
| `server/http.js` | Serves the page and the stream to this machine only. |
| `web/plan.js` | Town rules: which folders become buildings, their kind, their square, levels and experience. |
| `web/sim.js` | A town at any moment in its history, quest state, and which agent sits in which guild seat. |
| `web/voxel.js`, `buildings.js`, `terrain.js`, `people.js` | The art. All of it is drawn by code. |
| `web/scene.js` | Camera, light, movement, drawing. |
| `web/app.js` | Panels, input, time travel. |

## Rules worth knowing

**Buildings.** The biggest folders are split until the town has a readable number of buildings, between 4 and 36 depending on the size of the project. A building's square is saved, so the map does not rearrange itself when a folder is added.

**Height.** Level is `log2.1(lines / 12)`, from 1 to 10. Lockfiles, build output and vendored code do not count.

**Experience.** 20 for a commit (plus up to 40 for its size when it comes from git), 8 for a passing test run, 4 for an edit, 1 for reading, running or looking something up. Level is `1 + sqrt(xp / 40)`.

Before the first agent log we have, agents are credited from `Co-Authored-By` lines. After it, from the logs. Never both.

**Guild seats.** An agent takes the first free seat of its model family. Two at the same time need two seats, so the guild is as big as the most you ever ran at once, up to six per family.

**Working, waiting, stopped.** Judged from the last line in the log. Four quiet minutes in the middle of work means it stopped, or thirty if a command is still running.

**Test results.** Taken from the runner's own count, or a failing exit status. If the output shows neither, it counts as running something and nothing is claimed.

## Adding another agent

Add its folder to `sources()` and a method to `Reader` in `server/logs.js`. A reader calls `act(time, kind, place)` with one of `scout`, `build`, `run`, `web`, `pass`, `fail` or `commit`. Give its family a look in `web/classes.js`.
