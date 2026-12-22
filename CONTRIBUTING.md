# Contributing

```sh
git config core.hooksPath hooks
cargo test
cargo clippy --all-targets -- -D warnings
node --test   # the page's own rules
```

- Branch from `main` and open a PR. PRs are squash-merged once CI is green.
- Commit subjects look like `feat: add a lighthouse`, at most 72 characters. The hook checks this.
- Keep it light. The page has no libraries or build step; a new crate needs a good reason.
- Anything shown in the world must come from git or a log. If the data does not say, show nothing.
- Do not store code or command output. A session title may fall back to the first 90 characters of the first message, and nothing more.
- New art is drawn by code, in the palette already there. Check it by day and by night.

## Releasing

Set `version` in `Cargo.toml`, merge, then push a matching tag (`git tag v4.2.0 && git push origin v4.2.0`). GitHub builds the Mac and Windows downloads, tests them and publishes the release. `scripts/package-mac.sh <folder>` makes the Mac app locally. `scripts/sign-mac.sh` signs it on GitHub, using the repo secrets named at its top.
