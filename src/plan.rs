//! Town planning: which folders become buildings, what kind, and where they stand. No I/O.
use regex_lite::Regex;
use std::collections::{HashMap, HashSet};

pub const MAX_PLOTS: usize = 36;

macro_rules! re {
    ($s:expr) => {{
        static R: std::sync::LazyLock<regex_lite::Regex> = std::sync::LazyLock::new(|| regex_lite::Regex::new($s).unwrap());
        &*R
    }};
}
pub(crate) use re;

/// Generated and vendored files are not part of the town.
pub fn counts(path: &str) -> bool {
    !re!(r"(^|/)(node_modules|vendor|dist|build|out|Pods|\.git|\.next|coverage|__pycache__|target|DerivedData)/|(^|/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Podfile\.lock|pubspec\.lock|composer\.lock|Gemfile\.lock)$|\.min\.(js|css)$|\.(map|snap)$").is_match(path)
}

fn kind_of_piece(piece: &str) -> Option<&'static str> {
    let kinds: [(&str, &Regex); 6] = [
        ("test", re!(r"(?i)(^|[/_.-])(tests?|specs?|e2e|__tests__|testing|fixtures|benchmarks?)([/_.-]|$)")),
        ("docs", re!(r"(?i)(^|/)(docs?|documentation|wiki|guides?|history|reports?|adr|notes)(/|$)|\.(md|mdx|rst|adoc|txt)$")),
        ("works", re!(r"(?i)(^|/)(\.github|\.gitlab|\.circleci|ci|scripts?|tools?|tooling|hooks?|infra|deploy|ops|docker|k8s|terraform|bin|build|config)(/|$)|(^|/)(\.[a-z]+rc|Dockerfile|Makefile)|\.(sh|ps1|ya?ml|toml|tf)$|\.config\.[cm]?[jt]s$")),
        ("art", re!(r"(?i)(^|/)(assets?|images?|img|icons?|fonts?|media|public|static|screenshots?|art|sprites?|sounds?|textures?)(/|$)|\.(png|jpe?g|svg|gif|webp|mp4|ttf|woff2?)$")),
        ("data", re!(r"(?i)(^|/)(db|database|migrations?|models?|schemas?|data|store|storage|repository|repositories|seeds?|prisma|entities)(/|$)|\.(sql|csv|json|parquet)$")),
        ("market", re!(r"(?i)(^|/)(ui|views?|components?|pages?|screens?|widgets?|styles?|theme|frontend|layouts?|templates?)(/|$)|\.(css|scss|html|vue|svelte)$")),
    ];
    kinds.iter().find(|(_, r)| r.is_match(piece)).map(|(k, _)| *k)
}

/// The deepest part of the path decides: src/tests is tests, docs/assets is art.
pub fn kind_of(id: &str) -> &'static str {
    if id == "*" {
        return "hall";
    }
    let folder = id.ends_with("/*");
    let parts: Vec<&str> = id.trim_end_matches("/*").split('/').filter(|p| !p.is_empty()).collect();
    for (i, part) in parts.iter().enumerate().rev() {
        let is_dir = i + 1 < parts.len() || folder || !part.contains('.');
        let piece = if is_dir { format!("{part}/") } else { part.to_string() };
        if let Some(kind) = kind_of_piece(&piece) {
            return kind;
        }
    }
    "code"
}

fn district_of(id: &str) -> &str {
    id.split_once('/').map_or("*", |(d, _)| d)
}

#[derive(Default)]
struct Node {
    path: String,
    w: u64,
    n: usize,
    dirs: Vec<usize>,
    files: Vec<(String, u64)>,
}

fn tree(files: &[(String, u64)]) -> Vec<Node> {
    let mut all = vec![Node::default()];
    let mut index: HashMap<String, usize> = HashMap::new();
    for (path, w) in files {
        let mut at = 0;
        all[0].w += w;
        all[0].n += 1;
        for (i, _) in path.match_indices('/') {
            let dir = &path[..i];
            let next = match index.get(dir) {
                Some(&k) => k,
                None => {
                    all.push(Node { path: dir.into(), ..Node::default() });
                    let k = all.len() - 1;
                    index.insert(dir.into(), k);
                    all[at].dirs.push(k);
                    k
                }
            };
            at = next;
            all[at].w += w;
            all[at].n += 1;
        }
        all[at].files.push((path.clone(), *w));
    }
    all
}

struct Leaf {
    id: String,
    w: u64,
    /// The folder behind it, while it can still be split.
    dir: Option<usize>,
}

/// Split the repo's folders, biggest first, until the town has a readable number of buildings.
pub fn leaves_of(files: &[(String, u64)]) -> Vec<String> {
    let all = tree(files);
    let (total, count) = (all[0].w as f64, all[0].n);
    if count == 0 {
        return vec!["*".into()];
    }
    // A small project gets a small town, so size on the map means something.
    let max = ((3.0 + total.sqrt() / 6.0).round() as usize).clamp(4, MAX_PLOTS);
    let small = count <= 24;
    let mut leaves: Vec<Leaf> = vec![];
    let mut next = Some((usize::MAX, 0));
    while let Some((slot, node)) = next {
        let mut inner = node;
        while all[inner].dirs.len() == 1 && all[inner].files.is_empty() {
            inner = all[inner].dirs[0];
        }
        let node = &all[inner];
        let big = total / if (leaves.len() as f64) < max as f64 / 2.0 { 60.0 } else { 18.0 };
        let mut kids: Vec<(String, u64, usize, Option<usize>)> = node.dirs.iter().map(|&d| (all[d].path.clone(), all[d].w, all[d].n, Some(d))).collect();
        kids.extend(node.files.iter().filter(|f| small || f.1 as f64 > big).map(|f| (f.0.clone(), f.1, 1, None)));
        kids.retain(|k| small || k.1 as f64 >= total / 150.0);
        kids.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        kids.truncate(max.saturating_sub(leaves.len()));
        if kids.is_empty() || (kids.len() == 1 && kids[0].2 == node.n) {
            if slot != usize::MAX {
                leaves[slot].dir = None;
            }
        } else {
            if slot != usize::MAX {
                leaves.remove(slot);
            }
            let (mut w, mut n) = (node.w, node.n);
            for (id, kw, kn, dir) in kids {
                w -= kw;
                n -= kn;
                leaves.push(Leaf { id, w: kw, dir });
            }
            if n > 0 && !node.path.is_empty() {
                leaves.push(Leaf { id: format!("{}/*", node.path), w, dir: None });
            }
        }
        next = None;
        if leaves.len() < max {
            let mut best = 0;
            for (i, l) in leaves.iter().enumerate() {
                if let Some(d) = l.dir
                    && (small || l.w as f64 > total / 24.0)
                    && (next.is_none() || l.w > best)
                {
                    best = l.w;
                    next = Some((i, d));
                }
            }
        }
    }
    leaves.into_iter().map(|l| l.id).chain(["*".to_string()]).collect()
}

/// Which building a file belongs to. Works for files that did not exist when the town was planned.
pub fn leaf_for(path: &str, ids: &HashSet<String>) -> String {
    if ids.contains(path) {
        return path.into();
    }
    let mut dir = path;
    while let Some((up, _)) = dir.rsplit_once('/') {
        dir = up;
        if ids.contains(dir) {
            return dir.into();
        }
        let rest = format!("{dir}/*");
        if ids.contains(&rest) {
            return rest;
        }
    }
    "*".into()
}

pub type Pins = HashMap<String, [i32; 2]>;

/// Give each building a square. Order of arrival decides, neighbours from the same top-level
/// folder stay close, and a building that already has a square keeps it.
pub fn place_all(ids: &[String], pinned: &Pins) -> Pins {
    let mut at: Pins = HashMap::from([("*".to_string(), [0, 0])]);
    let mut order = vec![[0, 0]];
    let mut taken: HashSet<[i32; 2]> = HashSet::from([[0, 0]]);
    let mut homes: HashMap<String, (f64, f64, f64)> = HashMap::new();
    let mut settle = |id: &str, p: [i32; 2], order: &mut Vec<[i32; 2]>, taken: &mut HashSet<[i32; 2]>, homes: &mut HashMap<String, (f64, f64, f64)>| {
        order.push(p);
        taken.insert(p);
        at.insert(id.into(), p);
        let h = homes.entry(district_of(id).into()).or_default();
        *h = (h.0 + p[0] as f64, h.1 + p[1] as f64, h.2 + 1.0);
    };
    let mut waiting = vec![];
    for id in ids.iter().filter(|id| *id != "*") {
        match pinned.get(id) {
            Some(p) if !taken.contains(p) => settle(id, *p, &mut order, &mut taken, &mut homes),
            _ => waiting.push(id),
        }
    }
    for id in waiting {
        let home = homes.get(district_of(id)).map(|h| (h.0 / h.2, h.1 / h.2));
        let (mut best, mut score) = ([0, 0], f64::INFINITY);
        for t in &order {
            for (dx, dy) in [(1, 0), (0, 1), (-1, 0), (0, -1)] {
                let p = [t[0] + dx, t[1] + dy];
                if taken.contains(&p) {
                    continue;
                }
                let (x, y) = (p[0] as f64, p[1] as f64);
                let s = x.hypot(y) + home.map_or(0.0, |h| 1.5 * (x - h.0).hypot(y - h.1)) + (x + y * 7.0) * 1e-4;
                if s < score {
                    (best, score) = (p, s);
                }
            }
        }
        settle(id, best, &mut order, &mut taken, &mut homes);
    }
    at
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_becomes_the_kind_of_building_it_holds() {
        for (id, kind) in [("*", "hall"), ("src/*", "code"), ("src/services", "code"), ("src/tests", "test"), ("docs/assets", "art"), ("docs/history", "docs"), (".github", "works"), ("src/views", "market"), ("backend/migrations", "data"), ("README.md", "docs"), ("src/login.test.ts", "test"), ("app/main.go", "code")] {
            assert_eq!(kind_of(id), kind, "{id}");
        }
    }
    #[test]
    fn generated_files_are_not_buildings() {
        assert!(!counts("package-lock.json") && !counts("a/node_modules/x.js") && !counts("target/debug/x") && counts("src/main.js"));
    }
    #[test]
    fn every_file_has_a_home_even_one_that_did_not_exist_yet() {
        let files: Vec<_> = ["a/x", "a/y", "b", "c/deep/er"].iter().flat_map(|d| (0..20).map(move |i| (format!("{d}/f{i}.js"), 100))).collect();
        let ids = leaves_of(&files);
        let set: HashSet<String> = ids.iter().cloned().collect();
        assert!(set.contains("*") && ids.len() > 3 && ids.len() <= MAX_PLOTS + 1);
        assert!(files.iter().all(|(f, _)| set.contains(&leaf_for(f, &set))));
        assert_eq!(leaf_for("brand/new.js", &set), "*");
        assert_eq!(leaf_for("a/x/new.js", &set), leaf_for("a/x/f0.js", &set));
    }
    #[test]
    fn no_two_buildings_share_a_square_and_a_placed_one_never_moves() {
        let mut ids: Vec<String> = vec!["*".into()];
        ids.extend((0..30).map(|i| format!("d{}/m{i}", i % 4)));
        let at = place_all(&ids, &Pins::new());
        assert_eq!(at.values().collect::<HashSet<_>>().len(), ids.len());
        ids.extend(["d1/new".into(), "zzz".into()]);
        let later = place_all(&ids, &at);
        assert!(at.iter().all(|(id, p)| later[id] == *p));
    }
}
