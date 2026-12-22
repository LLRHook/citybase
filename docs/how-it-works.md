# How it works

```text
git history ──┐
              ├─ src/ (Rust, reads only) ── one event stream ── web/ (canvas, no libraries)
agent logs ───┘
```

The page is built into the program, and shown by the web view your system already has. There is no Electron, no Node and no bundled browser.

| File | Job |
|---|---|
| `src/plan.rs` | Town rules: which folders become buildings, their kind and their square. |
| `src/git.rs` | Turns `git log` into buildings and commits. |
| `src/paths.rs` | Which repo a path belongs to. Worktrees count as their main repo. |
| `src/logs.rs` | Follows Claude Code and Codex logs. Turns each line into who, what kind of work, and where. |
| `src/world.rs` | Joins the two, notices new commits, remembers finished work. |
| `src/http.rs`, `src/window.rs`, `src/export.rs` | Serves the page to this machine only, shows it in a window, saves it as a file. |
| `web/plan.js`, `web/sim.js` | Levels and experience, a town at any moment in its history, quest state, guild seats. |
| `web/voxel.js`, `buildings.js`, `terrain.js`, `people.js` | The art. All of it is drawn by code. |
| `web/scene.js`, `web/app.js` | Camera, light, movement; panels, input, time travel. |

While developing, `cargo run` reads `web/` from disk, so a reload shows your edit.

## Rules worth knowing

**Buildings.** The biggest folders are split until the town has a readable number of buildings, between 4 and 36 depending on the size of the project. A building's square is saved, so the map does not rearrange itself when a folder is added.

**Height.** Level is `log2.1(lines / 12)`, from 1 to 10. Lockfiles, build output and vendored code do not count.

**Experience.** 20 for a commit (plus up to 40 for its size when it comes from git), 8 for a passing test run, 4 for an edit, 1 for reading, running or looking something up. Level is `1 + sqrt(xp / 40)`.

Before the first agent log we have, agents are credited from `Co-Authored-By` lines. After it, from the logs. Never both.

**Guild seats.** An agent takes the first free seat of its model family. Two at the same time need two seats, so the guild is as big as the most you ever ran at once, up to six per family.

**Working, waiting, stopped.** Judged from the last line in the log. Four quiet minutes in the middle of work means it stopped, or thirty if a command is still running.

**Test results.** Taken from the runner's own count, or a failing exit status. If the output shows neither, it counts as running something and nothing is claimed.

## Staying light

- Logs are read once and then followed. Most lines are skipped before they are parsed.
- Only islands you can see are kept in memory. On the whole map, each one is a small picture.
- Up close the page draws at pixel-art size and the browser enlarges it.
- It draws 60 times a second while you steer, 30 while you watch, 15 when another window has focus, and not at all when hidden.

## Adding another agent

Add its folder to `sources()` and a method to `Reader` in `src/logs.rs`. A reader calls `act(time, kind, place)` with one of `scout`, `build`, `run`, `web`, `pass`, `fail` or `commit`. Give its family a look in `web/classes.js`.
