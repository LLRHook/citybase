//! Which repository does a path belong to? Worktrees count as their main repository.
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::{env, fs};

pub fn home() -> PathBuf {
    env::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

/// Where citybase keeps what it remembers.
pub fn data_dir() -> PathBuf {
    env::var_os("CITYBASE_HOME").map_or_else(|| home().join(".citybase"), PathBuf::from)
}

/// Git Bash spells C:/Users as /c/Users.
pub fn expand(p: &str, windows: bool) -> PathBuf {
    let b = p.as_bytes();
    if let Some(rest) = p.strip_prefix("~/") {
        home().join(rest)
    } else if windows && b.len() > 2 && b[0] == b'/' && b[2] == b'/' && b[1].is_ascii_alphabetic() {
        PathBuf::from(format!("{}:{}", b[1].to_ascii_uppercase() as char, &p[2..]))
    } else {
        PathBuf::from(p)
    }
}

/// Join and tidy a path without touching the disk.
pub fn resolve(base: &Path, p: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for c in base.join(expand(p, cfg!(windows))).components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            #[cfg(windows)]
            Component::Prefix(p) => out.push(p.as_os_str().to_ascii_uppercase()),
            c => out.push(c),
        }
    }
    out
}

pub fn text(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[derive(Clone, PartialEq, Debug)]
pub struct Root {
    pub top: PathBuf,
    pub main: PathBuf,
}

thread_local!(static ROOTS: RefCell<HashMap<PathBuf, Option<Root>>> = RefCell::default());
/// Forget what we know, so a repository made later is noticed.
pub fn forget() {
    ROOTS.with_borrow_mut(HashMap::clear);
}

fn temporary(dir: &Path) -> bool {
    let set = env::var_os("CITYBASE_ALLOW_TMP").is_some() || cfg!(test);
    !set && ["/tmp", "/private/tmp", "/private/var/folders", "/var/folders"].iter().map(PathBuf::from).chain([env::temp_dir()]).any(|t| dir.starts_with(t))
}

pub fn root_of(dir: &Path) -> Option<Root> {
    if let Some(known) = ROOTS.with_borrow(|r| r.get(dir).cloned()) {
        return known;
    }
    let found = if temporary(dir) {
        None
    } else {
        let dot = dir.join(".git");
        match fs::metadata(&dot) {
            Ok(m) if m.is_dir() => Some(Root { top: dir.into(), main: dir.into() }),
            Ok(_) => Some(Root { top: dir.into(), main: main_of(dir, &dot).unwrap_or_else(|| dir.into()) }),
            Err(_) => dir.parent().and_then(root_of),
        }
    };
    ROOTS.with_borrow_mut(|r| r.insert(dir.into(), found.clone()));
    found
}

fn main_of(dir: &Path, dot: &Path) -> Option<PathBuf> {
    let link = fs::read_to_string(dot).ok()?;
    let gitdir = resolve(dir, link.trim().strip_prefix("gitdir:")?.trim());
    let common = resolve(&gitdir, fs::read_to_string(gitdir.join("commondir")).ok()?.trim());
    (common.file_name()? == ".git").then(|| common.parent().map(Into::into))?
}

/// Repositories at or under a folder, two levels deep.
pub fn repos_under(dir: &Path) -> Vec<PathBuf> {
    if let Some(r) = root_of(dir) {
        return vec![r.main];
    }
    let mut out = vec![];
    look(dir, 2, &mut out);
    out
}
fn look(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(list) = fs::read_dir(dir) else { return };
    let mut kids: Vec<_> = list.flatten().filter(|k| k.path().is_dir()).collect();
    kids.sort_by_key(|k| k.file_name());
    for k in kids {
        let (name, path) = (k.file_name(), k.path());
        if name.to_string_lossy().starts_with('.') || name == "node_modules" {
            continue;
        }
        if path.join(".git").exists() {
            if let Some(r) = root_of(&path)
                && !out.contains(&r.main)
            {
                out.push(r.main);
            }
        } else if depth > 1 {
            look(&path, depth - 1, out);
        }
    }
}
