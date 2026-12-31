# Demo map

`world.json` is the map shown at https://llrhook.github.io/citybase/: [linky](https://github.com/LLRHook/linky) and [checksinmyhead](https://github.com/LLRHook/checksinmyhead), both public.

It holds what those repos already show (file names, commit subjects, author names), plus how agents moved between folders: which model, which folder, what kind of work, and when. No prompts, titles, code or local paths.

To refresh it, use clean clones first so unpushed work stays out, then your working copies so your agents are recognised:

```sh
citybase export /tmp/map clones/checksinmyhead clones/linky ~/code/checksinmyhead ~/code/linky --replay 1000
cp /tmp/map/world.json demo/
```

## Public link preview

When someone shares [the demo](https://llrhook.github.io/citybase/), a crawler can read the title, picture and Discord card before the map runs. Linkylib generates these tags only for the Pages copy. The local viewer and exported maps keep their own HTML. No package or external service runs in the browser.

From the repository root with Node 24 and a fresh checkout, run

```sh
npm ci --prefix demo --ignore-scripts --no-audit --no-fund
npm test --prefix demo
npm run build --prefix demo
```

The build expects a new `site/` directory. Use a fresh destination on subsequent runs. Only the contents of `web/`, the saved `world.json` and the 1200 by 630 JPEG belong in it. The image is a crop of the existing night screenshot in `docs/night.webp`. The shot shows the town without the panels.

The demo lockfile pins the built GitHub prerelease by integrity. Run the tests when changing that dependency. After a Pages deployment, check `node demo/node_modules/linkylib/dist/cli.js check https://llrhook.github.io/citybase/ --strict` and confirm the preview in the target apps.
