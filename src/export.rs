//! Saves chosen towns as a static page. Agent titles and prompts are left out on purpose.
use crate::http::FILES;
use crate::logs::Act;
use crate::world::{Hub, Options, World, now};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

pub fn export(out: &Path, dirs: Vec<PathBuf>, hours: f64, from: Vec<(&'static str, PathBuf)>) -> io::Result<String> {
    let mut w = World::new(Options { dirs, only: true, remember: false }, from, Arc::new(Hub::default()));
    let (mut acts, since): (Vec<Act>, i64) = (vec![], now() - (hours * 3.6e6) as i64);
    w.start(|new| acts.extend(new.iter().filter(|e| hours > 0.0 && e.t >= since).cloned()));
    acts.sort_by_key(|e| e.t);
    let mut ids: HashMap<String, String> = HashMap::new();
    let mut short = |id: &str| {
        let n = ids.len();
        ids.entry(id.into()).or_insert_with(|| format!("a{n}")).clone()
    };
    let start = acts.first().map_or(0, |e| e.t);
    let replay: Vec<Value> = acts.iter().filter_map(|e| w.locate(e).map(|(key, plot)| json!([e.t - start, short(&e.id), e.act, key, plot]))).collect();
    let agents: Vec<Value> = w
        .agents()
        .into_iter()
        .filter(|a| !a["repos"].as_object().unwrap().is_empty())
        .map(|mut a| {
            a["id"] = short(a["id"].as_str().unwrap()).into();
            if let Some(p) = a["parent"].as_str() {
                a["parent"] = short(p).into();
            }
            a["title"] = Value::Null;
            a["goals"] = json!([]);
            a
        })
        .collect();
    let mut repos = w.towns();
    repos.iter_mut().for_each(|r| r["dirty"] = json!({}));
    let said = format!("{}: {} towns, {} agents, {} replayed moves", out.display(), repos.len(), agents.len(), replay.len());
    fs::create_dir_all(out)?;
    for (name, _, bytes) in FILES {
        fs::write(out.join(name), bytes)?;
    }
    fs::write(out.join("world.json"), json!({"repos": repos, "agents": agents, "replay": replay}).to_string())?;
    Ok(said)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::{Repo, temp};
    use crate::paths::{home, text};

    #[test]
    fn a_saved_page_has_the_towns_but_no_local_paths_or_titles() {
        let (r, logs, out) = (Repo::new(), temp(), temp().join("page"));
        r.put("a.js", 9);
        r.commit("one");
        fs::write(logs.join("s1.jsonl"), json!({"type": "user", "timestamp": "2026-12-01T10:00:00.000Z", "cwd": text(&r.0), "message": {"content": "a private request"}}).to_string() + "\n" + &json!({"type": "assistant", "timestamp": "2026-12-01T10:00:01.000Z", "cwd": text(&r.0), "message": {"model": "claude-opus-5-6", "content": [{"type": "tool_use", "id": "1", "name": "Read", "input": {"file_path": "a.js"}}]}}).to_string() + "\n").unwrap();
        export(&out, vec![r.0.clone()], 1e6, vec![("claude", logs)]).unwrap();
        let text_ = fs::read_to_string(out.join("world.json")).unwrap();
        let v: Value = serde_json::from_str(&text_).unwrap();
        assert_eq!((v["repos"].as_array().unwrap().len(), v["agents"].as_array().unwrap().len(), v["replay"].as_array().unwrap().len()), (1, 1, 1));
        assert!(!text_.contains("private request") && !text_.contains(&text(&home())) && !text_.contains(&text(&std::env::temp_dir())) && !text_.contains("s1"));
        assert!(out.join("index.html").exists());
    }
}
