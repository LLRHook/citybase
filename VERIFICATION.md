# Verification

1. `npm test` passes on macOS, Windows and Linux (CI runs all three).
2. `node bin/citybase.js .` opens this repo's town. Drag, zoom, click a building, a person and a quest.
3. Press play. The town empties, then rebuilds to the same line count.
4. Run Claude Code or Codex in a repo that is showing. A person walks to the folder it touches within a few seconds; an uncommitted change puts scaffolding up; a commit takes it down.
5. Step through day, dusk, night and dawn. Check a phone-sized window.
6. `node bin/citybase.js export /tmp/town .`, serve that folder, and search `world.json` for your home folder. It must not be there.
