# Demo map

`world.json` is the map shown at https://llrhook.github.io/citybase/: [linky](https://github.com/LLRHook/linky) and [checksinmyhead](https://github.com/LLRHook/checksinmyhead), both public.

It holds what those repos already show (file names, commit subjects, author names), plus how agents moved between folders: which model, which folder, what kind of work, and when. No prompts, titles, code or local paths.

To refresh it, use clean clones first so unpushed work stays out, then your working copies so your agents are recognised:

```sh
citybase export /tmp/map clones/checksinmyhead clones/linky ~/code/checksinmyhead ~/code/linky --replay 1000
cp /tmp/map/world.json demo/
```
