//! Gathers repositories and agents into one world and tells viewers when something changes.
use crate::git::{Town, birth, dirty, head, read_repo};
use crate::logs::{Act, Agent, Book, Watcher, Work};
use crate::paths::{data_dir, forget, home, repos_under};
use crate::plan::{Pins, leaf_for};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{fs, thread};

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn load<T: DeserializeOwned + Default>(name: &str) -> T {
    fs::read(data_dir().join(name)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save(name: &str, value: &impl Serialize) -> std::io::Result<()> {
    fs::create_dir_all(data_dir())?;
    let (file, tmp) = (data_dir().join(name), data_dir().join(format!("{name}.{}", std::process::id())));
    let mut how = fs::OpenOptions::new();
    how.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600); // yours alone, from the first byte
    how.open(&tmp)?.write_all(&serde_json::to_vec(value)?)?;
    fs::rename(tmp, file)
}

type Msg = Arc<str>;
/// Everything a viewer needs to catch up, already written out, plus the viewers themselves.
#[derive(Default)]
pub struct Hub(Mutex<Shared>);
#[derive(Default)]
struct Shared {
    hello: Option<Msg>,
    scan: Option<Msg>,
    repos: BTreeMap<String, Msg>,
    agents: BTreeMap<String, Msg>,
    viewers: Vec<SyncSender<Msg>>,
}
/// A viewer this far behind is let go. The page reconnects by itself and starts from a fresh snapshot.
const BEHIND: usize = 2000;
impl Hub {
    fn send(&self, msg: Value, keep: impl FnOnce(&mut Shared, &Msg)) {
        let msg: Msg = msg.to_string().into();
        let mut s = self.0.lock().unwrap();
        keep(&mut s, &msg);
        s.viewers.retain(|v| v.try_send(msg.clone()).is_ok());
    }
    pub fn join(&self) -> (Vec<Msg>, Receiver<Msg>) {
        let (tx, rx) = sync_channel(BEHIND);
        let mut s = self.0.lock().unwrap();
        s.viewers.push(tx);
        let list = s.agents.values().map(|a| &**a).collect::<Vec<_>>().join(",");
        let agents: Msg = format!("{{\"k\":\"agents\",\"list\":[{list}]}}").into();
        (s.hello.iter().chain(s.repos.values()).chain([&agents]).chain(&s.scan).cloned().collect(), rx)
    }
}

struct Repo {
    dir: PathBuf,
    birth: String,
    head: Option<String>,
    town: Town,
    dirty: BTreeMap<usize, u32>,
    ids: HashSet<String>,
    num: HashMap<String, usize>,
}
impl Repo {
    fn read(dir: &Path, birth: String, pins: &Pins) -> Option<Self> {
        let head = head(dir);
        let town = read_repo(dir, pins)?;
        let ids: HashSet<String> = town.plots.iter().map(|p| p.id.clone()).collect();
        let num: HashMap<String, usize> = town.plots.iter().enumerate().map(|(i, p)| (p.id.clone(), i)).collect();
        let dirty = dirty(dir, &ids, &num);
        Some(Self { dir: dir.into(), birth, head, town, dirty, ids, num })
    }
    fn plot(&self, path: &str) -> usize {
        self.num[&leaf_for(path, &self.ids)]
    }
    fn show(&self, key: &str) -> Value {
        let mut v = serde_json::to_value(&self.town).unwrap();
        v["key"] = key.into();
        v["dirty"] = json!(self.dirty);
        v
    }
}

#[derive(Default)]
pub struct Options {
    pub dirs: Vec<PathBuf>,
    pub only: bool,
    pub remember: bool,
}
pub struct World {
    opt: Options,
    /// Folders added by dropping them on the window. Remembered between runs.
    added: Vec<PathBuf>,
    hub: Arc<Hub>,
    repos: BTreeMap<String, Repo>,
    /// Folder to town. A folder that is not a town is remembered as such.
    by_dir: HashMap<PathBuf, Option<String>>,
    pins: HashMap<String, Pins>,
    pub watch: Watcher,
    focus: Option<String>,
}
impl World {
    pub fn new(opt: Options, from: Vec<(&'static str, PathBuf)>, hub: Arc<Hub>) -> Self {
        let (book, pins) = if opt.remember { (load::<Book>("agents.json"), load("towns.json")) } else { Default::default() };
        let added = if opt.remember && !opt.only { load("folders.json") } else { vec![] };
        Self { opt, added, hub, repos: BTreeMap::new(), by_dir: HashMap::new(), pins, watch: Watcher::new(from, book), focus: None }
    }
    pub fn towns(&self) -> Vec<Value> {
        self.repos.iter().map(|(k, r)| r.show(k)).collect()
    }
    pub fn is_empty(&self) -> bool {
        self.repos.is_empty()
    }

    /// Read several repositories at once, showing each as soon as it is ready.
    fn add(&mut self, dirs: Vec<PathBuf>) {
        let mut fresh: Vec<PathBuf> = vec![];
        for d in dirs {
            if !self.by_dir.contains_key(&d) && !fresh.contains(&d) {
                fresh.push(d);
            }
        }
        for batch in fresh.chunks(6) {
            let births: Vec<Option<String>> = thread::scope(|s| batch.iter().map(|d| s.spawn(|| birth(d))).collect::<Vec<_>>().into_iter().map(|h| h.join().unwrap()).collect());
            let mut todo = vec![];
            for (dir, b) in batch.iter().zip(births) {
                let Some(b) = b else {
                    self.by_dir.insert(dir.clone(), None);
                    continue;
                };
                let slug: String = dir.file_name().unwrap_or_default().to_string_lossy().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
                // Two clones of one project are one town. The first one asked for wins.
                let twin = self.repos.iter().find(|(_, r)| r.birth == b).map(|(k, _)| k.clone()).or_else(|| todo.iter().find(|(_, _, o)| *o == b).map(|(k, _, _): &(String, PathBuf, String)| k.clone()));
                let key = twin.clone().unwrap_or_else(|| format!("{slug}-{}", &b[..6]));
                self.by_dir.insert(dir.clone(), Some(key.clone()));
                if twin.is_none() {
                    todo.push((key, dir.clone(), b));
                }
            }
            let none = Pins::new();
            let pins = &self.pins;
            let read: Vec<Option<Repo>> = thread::scope(|s| todo.iter().map(|(_, d, b)| s.spawn(|| Repo::read(d, b.clone(), pins.get(b).unwrap_or(&none)))).collect::<Vec<_>>().into_iter().map(|h| h.join().unwrap()).collect());
            for ((key, dir, _), r) in todo.into_iter().zip(read) {
                match r {
                    Some(r) => self.put(key, r),
                    None => drop(self.by_dir.insert(dir, None)),
                }
            }
        }
    }
    fn put(&mut self, key: String, r: Repo) {
        self.pins.insert(r.birth.clone(), r.town.plots.iter().map(|p| (p.id.clone(), p.at)).collect());
        self.repos.insert(key.clone(), r);
        self.tell_repo(&key, |r, key| json!({"k": "repo", "repo": r.show(key)}));
    }
    /// Say one thing about a repository, and keep its full state for viewers who arrive later.
    fn tell_repo(&self, key: &str, msg: impl Fn(&Repo, &str) -> Value) {
        let r = &self.repos[key];
        let full: Msg = json!({"k": "repo", "repo": r.show(key)}).to_string().into();
        self.hub.send(msg(r, key), |s, _| {
            s.repos.insert(key.into(), full);
        });
    }
    fn key_of(&self, dir: &str) -> Option<&String> {
        self.by_dir.get(Path::new(dir))?.as_ref()
    }

    pub fn show(&self, a: &Agent) -> Option<Value> {
        let mut repos: BTreeMap<&String, Work> = BTreeMap::new();
        for (dir, w) in &a.repos {
            if let Some(k) = self.key_of(dir) {
                repos.entry(k).and_modify(|v| *v = v.plus(*w)).or_insert(*w);
            }
        }
        let here = a.here.as_ref().and_then(|h| self.key_of(&h.repo).and_then(|k| Some(json!([k, self.repos.get(k)?.plot(&h.path)]))));
        (a.last > 0 && (!repos.is_empty() || here.is_some())).then(|| json!({"id": a.id, "src": a.src, "parent": a.parent, "family": a.family, "model": a.model, "title": a.title, "sub": a.sub, "first": a.first, "last": a.last, "phase": a.phase, "busy": a.open.len(), "goals": a.goals, "repos": repos, "here": here}))
    }
    pub fn agents(&self) -> Vec<Value> {
        self.watch.book.agents.values().filter_map(|a| self.show(a)).collect()
    }
    fn tell_agents(&self) {
        let list = self.agents();
        let kept: BTreeMap<String, Msg> = list.iter().map(|a| (a["id"].as_str().unwrap().into(), a.to_string().into())).collect();
        self.hub.send(json!({"k": "agents", "list": list}), |s, _| s.agents = kept);
    }
    fn tell_agent(&self, id: &str) {
        let Some(v) = self.watch.book.agents.get(id).and_then(|a| self.show(a)) else { return };
        let kept: Msg = v.to_string().into();
        self.hub.send(json!({"k": "agent", "a": v}), |s, _| {
            s.agents.insert(id.into(), kept);
        });
    }
    fn tell_scan(&self, v: f64) {
        self.hub.send(json!({"k": "scan", "v": v}), |s, m| s.scan = Some(m.clone()));
    }
    /// One move, as (town, building).
    pub fn locate(&self, e: &Act) -> Option<(&String, usize)> {
        let k = self.key_of(&e.place.repo)?;
        Some((k, self.repos.get(k)?.plot(&e.place.path)))
    }

    fn asked(&self) -> Vec<PathBuf> {
        let mut asked: Vec<PathBuf> = vec![];
        for r in self.opt.dirs.iter().chain(&self.added).flat_map(|d| repos_under(d)) {
            if !asked.contains(&r) {
                asked.push(r);
            }
        }
        asked
    }

    /// First look at everything. `on_act` sees every move found on the way.
    pub fn start(&mut self, mut on_act: impl FnMut(&[Act])) {
        let asked = self.asked();
        self.add(asked.clone());
        let named: HashSet<PathBuf> = self.opt.dirs.iter().flat_map(|d| repos_under(d)).collect();
        if named.len() == 1 {
            self.focus = named.iter().next().and_then(|d| self.by_dir[d].clone());
        }
        self.hub.send(json!({"k": "hello", "focus": self.focus}), |s, m| s.hello = Some(m.clone()));
        let logs = self.watch.all();
        let total = logs.iter().map(|l| self.watch.unread(l)).sum::<u64>().max(1) as f64;
        let (mut done, mut told) = (0, Instant::now());
        for l in &logs {
            done += self.watch.unread(l);
            let mut acts = vec![];
            self.watch.read(l, &mut acts);
            on_act(&acts);
            if told.elapsed() > Duration::from_millis(100) {
                told = Instant::now();
                self.tell_scan(done as f64 / total * 0.98);
            }
        }
        if !self.opt.only {
            let mut seen: HashMap<&String, i64> = HashMap::new();
            for (dir, w) in self.watch.book.agents.values().flat_map(|a| &a.repos) {
                let t = seen.entry(dir).or_default();
                *t = w.last.max(*t);
            }
            let mut seen: Vec<_> = seen.into_iter().map(|(d, t)| (PathBuf::from(d), t)).filter(|(d, _)| d.starts_with(home()) && d.exists()).collect();
            seen.sort_by_key(|s| std::cmp::Reverse(s.1));
            self.add(seen.into_iter().map(|s| s.0).collect());
        }
        self.tell_agents();
        self.tell_scan(1.0);
        self.keep();
    }
    fn keep(&self) {
        if self.opt.remember
            && let Err(e) = save("agents.json", &self.watch.book).and_then(|()| save("towns.json", &self.pins))
        {
            eprintln!("could not save to {}: {e}", data_dir().display());
        }
    }

    /// New log lines since last time.
    pub fn poll(&mut self) -> bool {
        let mut any = false;
        for l in self.watch.recent() {
            let mut acts = vec![];
            let Some(id) = self.watch.read(&l, &mut acts) else { continue };
            any = true;
            if !self.opt.only {
                let new: Vec<PathBuf> = acts.iter().map(|e| PathBuf::from(&e.place.repo)).filter(|d| !self.by_dir.contains_key(d) && d.starts_with(home())).collect();
                self.add(new);
            }
            let mut landed = HashSet::new();
            for e in &acts {
                if let Some((key, plot)) = self.locate(e) {
                    self.hub.send(json!({"k": "act", "id": e.id, "t": e.t, "act": e.act, "repo": key, "plot": plot}), |_, _| {});
                    if e.act == "commit" {
                        landed.insert(key.clone());
                    }
                }
            }
            self.tell_agent(&id);
            landed.iter().for_each(|k| self.check(k));
        }
        any
    }
    /// Has this repository changed? Reads it again only if it has.
    pub fn check(&mut self, key: &str) {
        let Some(r) = self.repos.get_mut(key) else { return };
        // A folder that is away for a moment (moved, unplugged, mid-rebase) keeps its last town.
        let Some(now) = head(&r.dir) else { return };
        if Some(now) != r.head {
            if let Some(r) = Repo::read(&r.dir, r.birth.clone(), self.pins.get(&r.birth).unwrap_or(&Pins::new())) {
                self.put(key.into(), r);
            }
            return;
        }
        let d = dirty(&r.dir, &r.ids, &r.num);
        if d != r.dirty {
            r.dirty = d;
            self.tell_repo(key, |r, key| json!({"k": "dirty", "repo": key, "dirty": r.dirty}));
        }
    }
    /// Somebody dropped a folder on the window.
    fn welcome(&mut self, dir: PathBuf) {
        let found = repos_under(&dir);
        self.by_dir.retain(|_, v| v.is_some());
        self.add(found.clone());
        let towns: Vec<&String> = found.iter().filter_map(|d| self.by_dir.get(d)?.as_ref()).collect();
        let Some(first) = towns.first() else {
            return self.hub.send(json!({"k": "note", "text": "No project with git history in that folder."}), |_, _| {});
        };
        self.hub.send(json!({"k": "look", "repo": if towns.len() == 1 { Some(first) } else { None }}), |_, _| {});
        if !self.added.contains(&dir) && !self.opt.dirs.contains(&dir) {
            self.added.push(dir);
            if self.opt.remember
                && let Err(e) = save("folders.json", &self.added)
            {
                eprintln!("could not remember that folder: {e}");
            }
        }
        self.tell_agents();
    }
    pub fn run(mut self, dropped: Receiver<PathBuf>) -> ! {
        let (mut turn, mut changed, mut saved, mut looked) = (0u32, false, Instant::now(), Instant::now());
        loop {
            thread::sleep(Duration::from_millis(700));
            while let Ok(dir) = dropped.try_recv() {
                self.welcome(dir);
            }
            changed |= self.poll();
            if looked.elapsed() > Duration::from_secs(5) {
                (looked, turn) = (Instant::now(), turn + 1);
                let since = now() - 3_600_000;
                let hot: HashSet<&String> = self.watch.book.agents.values().filter(|a| a.last > since).flat_map(|a| a.repos.keys()).filter_map(|d| self.key_of(d)).collect();
                let due: Vec<String> = self.repos.keys().filter(|k| turn % 12 == 0 || hot.contains(k) || self.focus.as_ref() == Some(k)).cloned().collect();
                due.iter().for_each(|k| self.check(k));
            }
            if saved.elapsed() > Duration::from_secs(60) {
                saved = Instant::now();
                forget();
                // Try again with anything that was not a town a minute ago.
                self.by_dir.retain(|_, v| v.is_some());
                self.add(self.asked());
                if std::mem::take(&mut changed) {
                    self.keep();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::Repo as Fixture;

    #[test]
    fn a_new_commit_reaches_viewers_and_reading_changes_nothing() {
        let r = Fixture::new();
        r.put("a.js", 9);
        r.commit("one");
        r.put("b.js", 3);
        let state = || r.git(&["status", "--porcelain"]) + &r.git(&["rev-parse", "HEAD"]) + &r.git(&["count-objects"]);
        let before = state();
        let hub = Arc::new(Hub::default());
        let mut w = World::new(Options { dirs: vec![r.0.clone()], only: true, remember: false }, vec![], hub.clone());
        w.start(|_| {});
        assert_eq!(state(), before);
        let (snapshot, news) = hub.join();
        let kinds: Vec<String> = snapshot.iter().map(|m| serde_json::from_str::<Value>(m).unwrap()["k"].as_str().unwrap().into()).collect();
        assert_eq!(kinds, ["hello", "repo", "agents", "scan"]);
        assert!(snapshot[1].contains("\"dirty\":{\"0\":1}"));
        r.commit("two");
        let key = w.repos.keys().next().unwrap().clone();
        w.check(&key);
        let m: Value = serde_json::from_str(&news.try_recv().unwrap()).unwrap();
        assert_eq!((m["k"].as_str(), m["repo"]["commits"].as_array().unwrap().len()), (Some("repo"), 2));
        w.check(&key);
        assert!(news.try_recv().is_err(), "quiet when nothing changed");
        // The folder goes away and comes back with more in it.
        let away = r.0.with_extension("away");
        fs::rename(&r.0, &away).unwrap();
        w.check(&key);
        assert_eq!((w.repos.len(), news.try_recv().is_err()), (1, true));
        fs::rename(&away, &r.0).unwrap();
        r.put("c.js", 1);
        r.commit("three");
        w.check(&key);
        assert!(news.try_recv().unwrap().contains("three"));
    }
    #[test]
    fn a_dropped_folder_becomes_a_town() {
        let (r, hub) = (Fixture::new(), Arc::new(Hub::default()));
        r.put("a.js", 1);
        r.commit("one");
        let mut w = World::new(Options::default(), vec![], hub.clone());
        let (_, news) = hub.join();
        let heard = || news.try_iter().map(|m| serde_json::from_str::<Value>(&m).unwrap()["k"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        w.welcome(crate::git::tests::temp());
        assert_eq!((w.repos.len(), w.added.len(), heard()), (0, 0, vec!["note".into()]));
        w.welcome(r.0.clone());
        w.welcome(r.0.clone());
        assert_eq!((w.repos.len(), w.added.len()), (1, 1));
        assert_eq!(heard(), ["repo", "look", "agents", "look", "agents"]);
    }
    #[test]
    fn a_viewer_who_stops_reading_is_let_go() {
        let hub = Hub::default();
        let (_, stuck) = hub.join();
        for i in 0..BEHIND + 5 {
            hub.send(json!(i), |_, _| {});
        }
        assert!(hub.0.lock().unwrap().viewers.is_empty());
        assert_eq!(stuck.iter().count(), BEHIND);
    }
}
