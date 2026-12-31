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

### [FEAT-1798744743] Show a link preview for the public Citybase demo
- [x] **Priority:** med
- **Area:** demo, release
- **File(s):** demo/build.mjs, demo/verify.mjs, demo/social.jpg, demo/package.json, demo/package-lock.json, .github/workflows/demo.yml, demo/README.md, .gitignore
- **Req:** none (public demo share preview, PR #87)
- **Depends on:** none (standalone Pages build)
- **UI:** The public demo link has a title, description and night view of the town.
- **Why:** People who share the GitHub Pages demo need to see what the link opens before loading the map.
- **Approach:** Build the share metadata with Linkylib for Pages only. Keep the saved map and the local and exported viewer unchanged.
- **Library / dependency notes:** Use the integrity-pinned Linkylib 0.2.0-rc.0 GitHub archive at build time. No client-side dependency.
- **Acceptance criteria:** The demo HTML contains one canonical link, Open Graph tags, a large Twitter card and a Discord component. The public image is a 1200 by 630 JPEG. Only the Pages deployment job can write the site.
- **Test plan:** Run the demo tests and build, compare the assets, run the existing page and Rust tests, then check the deployed URL and image with Linkylib. Observe real chat rendering separately.
- **Out of scope:** Desktop changes, map exports, app releases and sending chat messages.
- **Bump:** minor
- **Status:** shipped-pending-migration
- **Implementation:** The Pages build generates a static preview and copies the saved map and night image. Pull requests test the generated site without deploying it.
- **Docs:** demo/README.md
