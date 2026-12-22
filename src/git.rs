//! Reads a repository's history. Every call here is a read; nothing is ever written to a repo.
use crate::plan::{Pins, counts, kind_of, leaf_for, leaves_of, place_all, re};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let mut c = Command::new("git");
    c.args(["--no-optional-locks", "-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-C"]);
    c.arg(dir).args(args).stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // no console window
    let out = c.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The model family behind a name, trailer or model id.
pub fn family_of(text: &str) -> Option<&'static str> {
    let s = text.to_lowercase();
    let any = |list: &[&str]| list.iter().any(|w| s.contains(w));
    Some(if s.contains("opus") {
        "opus"
    } else if s.contains("sonnet") {
        "sonnet"
    } else if s.contains("haiku") {
        "haiku"
    } else if s.contains("fable") {
        "fable"
    } else if any(&["claude", "anthropic"]) {
        "opus"
    } else if any(&["codex", "gpt", "openai"]) || re!(r"\bo[134]\b").is_match(&s) {
        "codex"
    } else if any(&["gemini", "antigravity", "jules"]) {
        "gemini"
    } else if any(&["copilot", "cursor", "devin", "aider", "grok", "opencode"]) {
        "other"
    } else {
        return None;
    })
}
fn is_bot(name: &str) -> bool {
    re!(r"(?i)\[bot\]$|^(dependabot|renovate|github-actions)").is_match(name)
}

/// `src/{old => new}/a.js` is how git writes a rename.
fn unrename(name: &str) -> (Option<String>, String) {
    if !name.contains(" => ") {
        return (None, name.into());
    }
    if let Some(m) = re!(r"^(.*)\{(.*) => (.*)\}(.*)$").captures(name) {
        let join = |mid: &str| format!("{}{mid}{}", &m[1], &m[4]).replace("//", "/");
        return (Some(join(&m[2])), join(&m[3]));
    }
    let (from, to) = name.split_once(" => ").unwrap();
    (Some(from.into()), to.into())
}

/// Lines added and removed, and the path. A picture or other binary has no line counts.
fn numstat(line: &str) -> Option<(Option<(i64, i64)>, &str)> {
    let mut p = line.splitn(3, '\t');
    let (a, d, name) = (p.next()?, p.next()?, p.next()?);
    if a == "-" { Some((None, name)) } else { Some((Some((a.parse().ok()?, d.parse().ok()?)), name)) }
}
const PICTURE: i64 = 16;

struct File {
    path: String,
    lines: i64,
    churn: u64,
    born: usize,
    latest: (usize, usize),
    leaf: usize,
}
struct Touch {
    file: usize,
    add: i64,
    del: i64,
    net: i64,
}
struct Raw<'a> {
    hash: &'a str,
    t: i64,
    who: usize,
    msg: &'a str,
    touched: Vec<Touch>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Person {
    pub name: String,
    pub kind: &'static str,
    pub family: Option<&'static str>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Plot {
    pub id: String,
    pub kind: &'static str,
    pub at: [i32; 2],
    pub files: usize,
    pub top: Vec<(String, i64)>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Commit {
    h: String,
    t: i64,
    w: usize,
    m: String,
    /// Building, lines added, lines removed, change in size.
    pub p: Vec<[i64; 4]>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Town {
    pub name: String,
    pub branch: String,
    pub plots: Vec<Plot>,
    pub people: Vec<Person>,
    pub commits: Vec<Commit>,
}

fn parse_log(text: &str) -> (Vec<File>, Vec<Raw<'_>>, Vec<Person>) {
    let (mut files, mut commits, mut people): (Vec<File>, Vec<Raw>, Vec<Person>) = Default::default();
    let (mut live, mut index): (HashMap<String, usize>, HashMap<String, usize>) = Default::default();
    for chunk in text.split('\x01').skip(1) {
        let (head, body) = chunk.split_once('\n').unwrap_or((chunk, ""));
        let mut f = head.split('\x02');
        let mut field = || f.next().unwrap_or("");
        let (hash, at, author, msg, trailers) = (field(), field(), field(), field(), field());
        let bot = is_bot(author);
        let family = trailers.split('\x03').find_map(family_of).or_else(|| if bot { None } else { family_of(author) });
        let (kind, family) = if bot { ("bot", Some("bot")) } else if family.is_some() { ("ai", family) } else { ("human", None) };
        let who = *index.entry(format!("{kind}:{}", family.unwrap_or(author))).or_insert_with(|| {
            people.push(Person { name: author.into(), kind, family });
            people.len() - 1
        });
        let mut touched: Vec<Touch> = vec![];
        for (lines, name) in body.lines().filter_map(numstat) {
            let (from, to) = unrename(name);
            let known = live.get(from.as_ref().unwrap_or(&to)).copied();
            if let Some(from) = &from {
                live.remove(from);
            }
            let id = known.unwrap_or_else(|| {
                files.push(File { path: String::new(), lines: 0, churn: 0, born: commits.len(), latest: (0, 0), leaf: usize::MAX });
                files.len() - 1
            });
            live.insert(to.clone(), id);
            let file = &mut files[id];
            file.path = to;
            let before = file.lines;
            file.lines = lines.map_or(PICTURE, |(a, d)| (before + a - d).max(0));
            let net = file.lines - before;
            let (add, del) = lines.map_or((net.max(0), 0), |(a, d)| (a.min(6000), d.min(6000)));
            file.churn += (add + del) as u64;
            file.latest = (commits.len(), touched.len());
            touched.push(Touch { file: id, add, del, net });
        }
        commits.push(Raw { hash, t: at.parse().unwrap_or(0), who, msg, touched });
    }
    (files, commits, people)
}

/// Commits on two branches can add the same lines, a merge can drop a file, and git does not say
/// when a binary is deleted. So the files as they are now have the last word, applied at the last
/// commit that touched each one.
fn settle(files: &mut [File], commits: &mut [Raw], now: &str) {
    let mut now: HashMap<&str, i64> = now.lines().filter_map(numstat).map(|(n, path)| (path, n.map_or(PICTURE, |n| n.0))).collect();
    for f in files.iter_mut().rev() {
        // A path that was deleted and made again belongs to its latest file.
        let want = now.remove(f.path.as_str()).unwrap_or(0);
        commits[f.latest.0].touched[f.latest.1].net += want - f.lines;
        f.lines = want;
    }
}

/// A whole repository as a town: buildings with fixed squares, and the commits that raised them.
pub fn read_repo(dir: &Path, pinned: &Pins) -> Option<Town> {
    let format = "--format=%x01%h%x02%at%x02%aN%x02%s%x02%(trailers:key=Co-Authored-By,valueonly,separator=%x03)";
    let (log, now, list, branch, origin) = std::thread::scope(|s| {
        let log = s.spawn(|| git(dir, &["log", "--no-merges", "--date-order", "--reverse", "-M", "--numstat", format, "HEAD"]));
        let now = s.spawn(|| {
            let empty = git(dir, &["hash-object", "-t", "tree", "--stdin"])?;
            git(dir, &["diff", "--numstat", "--no-renames", "--no-ext-diff", empty.trim(), "HEAD"])
        });
        let list = git(dir, &["ls-files"]).unwrap_or_default();
        let branch = git(dir, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_default();
        let origin = git(dir, &["config", "--get", "remote.origin.url"]).unwrap_or_default();
        (log.join().unwrap(), now.join().unwrap(), list, branch, origin)
    });
    let log = log.filter(|l| !l.is_empty())?;
    let (mut files, mut commits, people) = parse_log(&log);
    settle(&mut files, &mut commits, &now.unwrap_or_default());

    let kept: Vec<usize> = (0..files.len()).filter(|&i| counts(&files[i].path)).collect();
    let ids = leaves_of(&kept.iter().map(|&i| (files[i].path.clone(), files[i].churn.min(4000) + 1)).collect::<Vec<_>>());
    let set: HashSet<String> = ids.iter().cloned().collect();
    let homes: Vec<String> = kept.iter().map(|&i| leaf_for(&files[i].path, &set)).collect();
    let mut first: HashMap<&str, usize> = HashMap::new();
    for (&i, home) in kept.iter().zip(&homes) {
        let b = first.entry(home).or_insert(usize::MAX);
        *b = (*b).min(files[i].born);
    }
    let mut order: Vec<String> = ids.iter().filter(|id| *id != "*" && first.contains_key(id.as_str())).cloned().collect();
    order.sort_by(|a, b| first[a.as_str()].cmp(&first[b.as_str()]).then_with(|| a.cmp(b)));
    order.insert(0, "*".into());
    let at = place_all(&order, pinned);
    let num: HashMap<&str, usize> = order.iter().enumerate().map(|(i, id)| (id.as_str(), i)).collect();
    let mut plots: Vec<Plot> = order.iter().map(|id| Plot { id: id.clone(), kind: kind_of(id), at: at[id], files: 0, top: vec![] }).collect();
    let tracked: HashSet<&str> = list.lines().collect();
    for (&i, home) in kept.iter().zip(&homes) {
        let f = &mut files[i];
        f.leaf = num[home.as_str()];
        if tracked.contains(f.path.as_str()) {
            plots[f.leaf].files += 1;
            plots[f.leaf].top.push((f.path.clone(), f.lines));
        }
    }
    for p in &mut plots {
        p.top.sort_by_key(|t| std::cmp::Reverse(t.1));
        p.top.truncate(5);
    }
    // Parents always come before children here. Clocks do not, so time only moves forward.
    let today = SystemTime::now().duration_since(UNIX_EPOCH).map_or(i64::MAX, |d| d.as_secs() as i64);
    let mut clock = 0;
    let commits = commits
        .iter()
        .map(|c| {
            let mut p: Vec<[i64; 4]> = vec![];
            for t in c.touched.iter().filter(|t| files[t.file].leaf != usize::MAX) {
                let leaf = files[t.file].leaf as i64;
                let i = p.iter().position(|q| q[0] == leaf).unwrap_or_else(|| {
                    p.push([leaf, 0, 0, 0]);
                    p.len() - 1
                });
                p[i] = [leaf, p[i][1] + t.add, p[i][2] + t.del, p[i][3] + t.net];
            }
            clock = clock.max(c.t.min(today));
            Commit { h: c.hash.into(), t: clock, w: c.who, m: c.msg.chars().take(120).collect(), p }
        })
        .collect();
    let named = origin.trim().trim_end_matches('/').trim_end_matches(".git").rsplit(['/', ':']).next().filter(|n| !n.is_empty());
    let name = named.map_or_else(|| dir.file_name().map_or("project".into(), |n| n.to_string_lossy().into_owned()), Into::into);
    Some(Town { name, branch: branch.trim().into(), plots, people, commits })
}

/// How many uncommitted changes each building has.
pub fn dirty(dir: &Path, ids: &HashSet<String>, num: &HashMap<String, usize>) -> BTreeMap<usize, u32> {
    let mut n = BTreeMap::new();
    for line in git(dir, &["status", "--porcelain", "--untracked-files=normal"]).unwrap_or_default().lines() {
        let Some(name) = line.get(3..) else { continue };
        let name = name.rsplit(" -> ").next().unwrap().trim_matches('"').trim_end_matches('/');
        if counts(name) {
            *n.entry(num[&leaf_for(name, ids)]).or_default() += 1;
        }
    }
    n
}
pub fn head(dir: &Path) -> Option<String> {
    git(dir, &["rev-parse", "HEAD"]).map(|s| s.trim().into())
}
pub fn birth(dir: &Path) -> Option<String> {
    git(dir, &["rev-list", "--max-parents=0", "HEAD"])?.lines().last().map(Into::into)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::paths::{repos_under, root_of};
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};

    static N: AtomicU32 = AtomicU32::new(0);
    pub fn temp() -> PathBuf {
        let p = std::env::temp_dir().join(format!("cb-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&p).unwrap();
        let p = fs::canonicalize(p).unwrap();
        PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\"))
    }
    pub struct Repo(pub PathBuf);
    impl Repo {
        pub fn new() -> Self {
            Self::at(temp())
        }
        pub fn at(p: PathBuf) -> Self {
            fs::create_dir_all(&p).unwrap();
            let r = Self(p);
            r.git(&["init", "-q", "-b", "main"]);
            r
        }
        pub fn git(&self, args: &[&str]) -> String {
            let o = Command::new("git").arg("-C").arg(&self.0).args(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", "-c", "core.autocrlf=false"]).args(args).output().unwrap();
            assert!(o.status.success(), "{args:?} {}", String::from_utf8_lossy(&o.stderr));
            String::from_utf8_lossy(&o.stdout).into()
        }
        pub fn put(&self, file: &str, lines: usize) {
            let p = self.0.join(file);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, (0..lines).map(|i| format!("line {i} of {file}\n")).collect::<String>()).unwrap();
        }
        pub fn commit(&self, msg: &str) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-qm", msg]);
        }
    }
    fn lines(t: &Town) -> Vec<i64> {
        let mut n = vec![0; t.plots.len()];
        t.commits.iter().flat_map(|c| &c.p).for_each(|p| n[p[0] as usize] += p[3]);
        assert!(n.iter().all(|&n| n >= 0));
        n
    }
    fn total(r: &Repo) -> i64 {
        lines(&read_repo(&r.0, &Pins::new()).unwrap()).iter().sum()
    }

    #[test]
    fn renames_are_understood() {
        let pair = |a: &str, b: &str| (Some(a.to_string()), b.to_string());
        assert_eq!(unrename("src/{old => new}/a.js"), pair("src/old/a.js", "src/new/a.js"));
        assert_eq!(unrename("src/{ => lib}/a.js"), pair("src/a.js", "src/lib/a.js"));
        assert_eq!(unrename("a.js => b.js"), pair("a.js", "b.js"));
        assert_eq!(unrename("plain.js"), (None, "plain.js".into()));
    }
    #[test]
    fn families_are_read_from_trailers() {
        assert_eq!(family_of("Claude Opus 4.6 <noreply@anthropic.com>"), Some("opus"));
        assert_eq!(family_of("Codex"), Some("codex"));
        assert_eq!(family_of("Ada Lovelace"), None);
    }
    #[test]
    fn a_town_has_the_lines_that_are_on_disk() {
        let r = Repo::new();
        r.put("README.md", 10);
        r.put("src/a.js", 40);
        r.commit("one");
        r.put("src/a.js", 60);
        r.put("tests/a.test.js", 30);
        r.commit("two\n\nCo-Authored-By: Claude Opus 5 <noreply@anthropic.com>");
        r.put("old/gone.js", 50);
        r.commit("three");
        r.git(&["rm", "-rq", "old"]);
        r.git(&["mv", "src/a.js", "src/b.js"]);
        r.commit("four");
        let t = read_repo(&r.0, &Pins::new()).unwrap();
        assert_eq!((t.commits.len(), total(&r)), (4, 100));
        let gone = t.plots.iter().position(|p| p.id.starts_with("old")).expect("a deleted folder keeps its place");
        assert_eq!((lines(&t)[gone], t.plots[gone].files), (0, 0));
        assert!(t.people.iter().any(|p| p.family == Some("opus")) && t.people.iter().any(|p| p.kind == "human" && p.name == "Ada"));
        r.put("src/b.js", 61);
        let num: HashMap<String, usize> = t.plots.iter().enumerate().map(|(i, p)| (p.id.clone(), i)).collect();
        assert_eq!(dirty(&r.0, &num.keys().cloned().collect(), &num).values().sum::<u32>(), 1);
    }
    #[test]
    fn merges_deleted_pictures_and_wrong_clocks_still_add_up() {
        let r = Repo::new();
        r.put("a.js", 1);
        r.commit("one");
        r.git(&["checkout", "-qb", "side"]);
        r.put("b.js", 10);
        r.commit("side");
        r.git(&["checkout", "-q", "main"]);
        r.put("b.js", 10);
        r.commit("main");
        r.git(&["merge", "-q", "--no-edit", "side"]);
        assert_eq!(total(&r), 11);
        fs::write(r.0.join("p.png"), [0, 1, 2, 0, 3]).unwrap();
        r.commit("picture");
        assert_eq!(total(&r), 27);
        fs::remove_file(r.0.join("p.png")).unwrap();
        r.commit("no picture");
        assert_eq!(total(&r), 11);
        r.put("c.js", 10);
        r.git(&["add", "-A"]);
        r.git(&["commit", "-qm", "late", "--date", "2030-01-02T00:00:00Z"]);
        fs::remove_file(r.0.join("c.js")).unwrap();
        r.git(&["add", "-A"]);
        r.git(&["commit", "-qm", "early", "--date", "2001-01-01T00:00:00Z"]);
        assert_eq!(total(&r), 11);
    }
    #[test]
    fn a_worktree_counts_as_its_main_repository() {
        let r = Repo::new();
        r.put("a.js", 1);
        r.commit("one");
        let side = PathBuf::from(format!("{}-side", r.0.display()));
        r.git(&["worktree", "add", "-q", side.to_str().unwrap()]);
        let found = root_of(&side).unwrap();
        assert_eq!((found.main, found.top), (r.0.clone(), side));
        assert_eq!(root_of(&r.0.join("nope")).unwrap().main, r.0);
    }
    #[test]
    fn folders_of_projects_are_searched_and_an_empty_one_is_not_a_town() {
        let top = temp();
        Repo::at(top.join("one"));
        Repo::at(top.join("group").join("two"));
        assert_eq!(repos_under(&top), [top.join("group").join("two"), top.join("one")]);
        assert!(read_repo(&top.join("one"), &Pins::new()).is_none());
    }
}
