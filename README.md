# citybase

Your projects, as pixel towns. Your coding agents, as the people building them.

![A repository's history playing: an empty island fills with houses, forts and libraries as commits land](docs/history.webp)

That is a real repo, first commit to today. Every building is a folder, every block is code somebody wrote.

**[Walk around in two of my projects](https://llrhook.github.io/citybase/)**, right in the browser.

## Get it

- **[Download for Mac](https://github.com/LLRHook/citybase/releases/latest/download/citybase-mac.zip)** (macOS 13 or newer)
- **[Download for Windows](https://github.com/LLRHook/citybase/releases/latest/download/citybase-windows.zip)** (10 or 11)

It is one small program, a few megabytes at most, and it needs [git](https://git-scm.com/downloads). The Windows download is not signed yet, so its first launch shows a warning; [here is how to get past it](docs/release-notes.md).

Projects your agents have worked on show up by themselves. To add another, drop its folder on the window. Leave it open next to whatever you code in and it keeps up on its own.

### From a terminal

With [Rust](https://rustup.rs) installed, on Mac, Windows or Linux:

```sh
cargo install --git https://github.com/LLRHook/citybase
citybase ~/path/to/your/project
```

On Linux, install `libwebkit2gtk-4.1-dev` first. To use your browser instead of a window, add `--no-default-features` to the install, or `--browser` when you run it.

## What you are looking at

| In the world | What it means |
|---|---|
| An island | One project. It gains land as it gains folders. |
| A building | One folder, or one big file. Taller means more lines. |
| Its shape | Houses are code, forts are tests, libraries are docs, workshops and windmills are scripts and CI, silos are data, markets are UI, tents are images. |
| Roof colour | Same colour, same top-level folder. |
| Scaffolding | Changes that are not committed yet. |
| Ruins | A folder that was deleted. |
| A slime | A test failed. It stays until tests pass. |
| Lights at night | Part of the latest three weeks of work. |
| People | Wizards are Claude Opus, bards Sonnet, scouts Haiku, oracles Fable, knights Codex. Founders are humans. |
| A quest | One agent session. It gets four marks: scouted, built, proved, landed. |

Agents level up from work they did in that project. An old codebase starts with veterans; a new one starts with a campfire and a level 1. Run three agents at once and three people show up.

![The same town at night, with lights on where people have been working](docs/night.webp)

## It only watches

citybase does not run agents. Claude Code and Codex already write down what they do, including when another app like T3 Code runs them, and citybase reads that. So you keep your own tools, and nothing needs hooking up.

- It never writes to your projects.
- It keeps counts, session titles, to-do steps and folder names. It does not keep your code or command output. If a session has no title, the first line of your message becomes its name.
- The page is only served to your own computer. Nothing is uploaded.
- It says a test passed only when the log shows it passed.

What it remembers lives in `~/.citybase`. Delete that folder to start over, or just `folders.json` in it to forget the folders you dropped in.

## Share a town

```sh
citybase export ./my-town ~/path/to/project
```

This saves a web page you can host anywhere. It contains file names, commit subjects and author names from that repo, so only share repos you would share anyway. Add `--replay 48` to include how agents moved around in the last 48 hours: which model, which folder and when, without prompts or titles.

## More

- [How it works](docs/how-it-works.md)
- [Contributing](CONTRIBUTING.md)

The font is [Departure Mono](https://departuremono.com) by Helena Zhang (SIL Open Font License).
