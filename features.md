# Citybase — Feature Tracker

Active work only. Format and rules: [`.cycle/TRACKERS.md`](.cycle/TRACKERS.md). Write with `python .cycle/trackers.py`, never by hand. Shipped and closed entries are removed; their record is `CHANGELOG.md`, Jira, and `python .cycle/trackers.py show <id>`.

## Open

### [FEAT-003] Production packaging and distribution
- [x] **Priority:** low
- **Area:** build
- **File(s):** `package.json` (build config + scripts), CI release workflow (new)
- **Req:** CB-FR-012, CB-CON-005
- **Depends on:** none documented in original finding
- **UI:** none (tooling/verification)
- **Why:** `package:dir` / `package:mac` are intentionally dev-only (no DMG, no
  signing, no notarization, no Windows/Linux targets). README's packaging notes
  defer production distribution to a later phase; this ticket is the placeholder
  so the deferral stays visible in the cycle.
- **Approach:** when prioritised: electron-builder targets for DMG (signed +
  notarized), Windows NSIS/MSI, Linux AppImage; a tag-triggered release
  workflow; auto-update is a separate decision.
- **Library / dependency notes:** electron-builder 26 already in devDependencies
  covers all targets; signing identities/notarization credentials are
  infrastructure, not deps.
- **Acceptance criteria:** deliberately deferred — to be specified when the
  ticket is pulled into a phase. Do not start from this stub without re-scoping.
- **Test plan:** smoke-launch each packaged artifact per OS.
- **Out of scope:** (now) everything — this is a tracked deferral, not ready work.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** Mac app and Windows program built, tested and published by a tag-triggered release workflow. The Mac app is signed and notarized; Windows is unsigned.
- **Docs:** README.md, CONTRIBUTING.md, docs/release-notes.md
