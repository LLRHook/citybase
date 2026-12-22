# Citybase agent notes

Citybase shows git repositories as pixel towns and coding agents as the people in them. It is a viewer: it reads git history and agent logs, and never runs an agent or writes to a repo.

Read [docs/how-it-works.md](docs/how-it-works.md) before changing anything, and follow [CONTRIBUTING.md](CONTRIBUTING.md).

- `npm test` runs everything. No install is needed.
- `node bin/citybase.js --no-open --port 4800 .` starts it. Set `CITYBASE_HOME` to a temporary folder so tests do not touch `~/.citybase`.
- `web/plan.js`, `web/sim.js` and `web/classes.js` must stay free of browser APIs; the server and tests import them.
- Do not use the global `/commit` skill here: the commit hook wants conventional subjects.
- Trackers (`bugs.md`, `features.md`) are written only with `python .cycle/trackers.py`; see [.cycle/TRACKERS.md](.cycle/TRACKERS.md).
