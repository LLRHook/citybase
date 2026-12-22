// In a release on Windows, no console window opens beside the app.
#![cfg_attr(all(windows, not(debug_assertions), feature = "window"), windows_subsystem = "windows")]
mod export;
mod git;
mod http;
mod logs;
mod paths;
mod plan;
#[cfg(feature = "window")]
mod window;
mod world;

use std::path::PathBuf;
use std::process::{Command, ExitCode, Stdio};
use std::sync::Arc;
use std::sync::mpsc::channel;
use std::{env, thread};
use world::{Hub, Options, World};

const HELP: &str = "citybase: watch your projects grow into towns

  citybase                 this project, plus every project your agents have worked on
  citybase <folder...>     these projects (or folders of projects) too
  citybase export <out> <folder...>
                           save a page you can host anywhere. It includes file names,
                           commit subjects and author names from those repos.

  --only          just the folders named
  --browser       open in your browser instead of a window
  --no-open       only serve it
  --port <n>      default 4747
  --replay <h>    with export: include agent movements from the last <h> hours,
                  without prompts or titles
  --version

It only reads: git history, and the logs Claude Code and Codex keep on this machine.
Nothing leaves your computer.";

/// A windowed program on Windows starts without a console. Borrow the one it was started from,
/// so `citybase --help` and `citybase export` can answer.
#[cfg(all(windows, not(debug_assertions), feature = "window"))]
fn borrow_console() {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn AttachConsole(process: u32) -> i32;
    }
    unsafe { AttachConsole(u32::MAX) };
}

fn main() -> ExitCode {
    #[cfg(all(windows, not(debug_assertions), feature = "window"))]
    borrow_console();
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("citybase: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let (mut folders, mut only, mut browser, mut open, mut port, mut replay) = (vec![], false, cfg!(not(feature = "window")), true, 4747, 0.0);
    let mut args = env::args_os().skip(1);
    while let Some(a) = args.next() {
        let mut value = |name: &str| args.next().and_then(|v| v.into_string().ok()).ok_or(format!("{name} needs a number"));
        match a.to_str() {
            Some("-h" | "--help") => {
                println!("{HELP}");
                return Ok(());
            }
            Some("-V" | "--version") => {
                println!("citybase {}", env!("CARGO_PKG_VERSION"));
                return Ok(());
            }
            Some("--only") => only = true,
            Some("--browser") => browser = true,
            Some("--no-open") => open = false,
            Some("--port") => port = value("--port")?.parse().map_err(|_| "--port needs a number")?,
            Some("--replay") => replay = value("--replay")?.parse().map_err(|_| "--replay needs a number")?,
            Some(f) if f.starts_with("--") => return Err(format!("unknown option {f}. Try --help")),
            _ => folders.push(PathBuf::from(a)),
        }
    }
    let here = env::current_dir().map_err(|e| e.to_string())?;
    let find = |f: &PathBuf| std::path::absolute(f).ok().filter(|p| p.exists()).map(|p| paths::resolve(&here, &paths::text(&p))).ok_or(format!("no such folder: {}", f.display()));
    if folders.first().is_some_and(|f| f.as_os_str() == "export") {
        let [_, out, rest @ ..] = &folders[..] else { return Err("export needs an output folder and a project. Try --help".into()) };
        if rest.is_empty() {
            return Err("export needs at least one project".into());
        }
        let dirs = rest.iter().map(find).collect::<Result<_, _>>()?;
        println!("{}", export::export(out, dirs, replay, logs::sources()).map_err(|e| e.to_string())?);
        return Ok(());
    }
    let dirs = if folders.is_empty() { paths::root_of(&here).map(|r| r.main).into_iter().collect() } else { folders.iter().map(find).collect::<Result<_, _>>()? };

    let hub = Arc::new(Hub::default());
    let port = http::serve(hub.clone(), port).map_err(|e| e.to_string())?;
    let url = format!("http://127.0.0.1:{port}/");
    println!("citybase is at {url}");
    let (drop_off, dropped) = channel();
    let work = move || {
        let mut w = World::new(Options { dirs, only, remember: true }, logs::sources(), hub);
        w.start(|_| {});
        if w.is_empty() {
            println!("No projects found yet. Try: citybase ~/path/to/projects");
        }
        w.run(dropped)
    };
    if !open {
        work();
        return Ok(());
    }
    #[cfg(feature = "window")]
    if !browser {
        thread::spawn(work);
        return window::show(&url, drop_off);
    }
    let _ = (browser, drop_off);
    show_in_browser(&url);
    thread::spawn(work).join().map_err(|_| "stopped unexpectedly".into())
}

fn show_in_browser(url: &str) {
    let (cmd, args): (&str, &[&str]) = if cfg!(target_os = "macos") { ("open", &[url]) } else if cfg!(windows) { ("cmd", &["/c", "start", "", url]) } else { ("xdg-open", &[url]) };
    let _ = Command::new(cmd).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}
