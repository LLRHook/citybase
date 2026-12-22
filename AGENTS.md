# Citybase agent notes

Citybase shows git repositories as pixel towns and coding agents as the people in them. It is a viewer: it reads git history and agent logs, and never runs an agent or writes to a repo.

Read [docs/how-it-works.md](docs/how-it-works.md) before changing anything, and follow [CONTRIBUTING.md](CONTRIBUTING.md).

- `cargo test`, `cargo clippy --all-targets -- -D warnings` and `node --test` must pass.
- `cargo run -- --no-open --port 4800 .` serves it without a window. Set `CITYBASE_HOME` to a temporary folder so tests do not touch `~/.citybase`.
- `web/plan.js`, `web/sim.js` and `web/classes.js` must stay free of browser APIs; the tests import them.
- A new file in `web/` must be added to the list in `src/http.rs`.
- Do not use the global `/commit` skill here: the commit hook wants conventional subjects.
- Trackers (`bugs.md`, `features.md`) are written only with `python .cycle/trackers.py`; see [.cycle/TRACKERS.md](.cycle/TRACKERS.md).
