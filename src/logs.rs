//! Follows the logs coding agents already write to disk (Claude Code and Codex, including when
//! another app such as T3 Code runs them). Turns each line into "who did what, where".
//! File contents and command output are never kept. A session without a title is named after the
//! first 90 characters of its first message; no other message text is kept.
use crate::git::family_of;
use crate::paths::{expand, home, resolve, root_of, text};
use crate::plan::re;
use memchr::memmem::find;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

const BOOK: u32 = 1;
const DAY: Duration = Duration::from_secs(86400);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub repo: String,
    pub path: String,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Work {
    pub first: i64,
    pub last: i64,
    pub scout: u32,
    pub build: u32,
    pub run: u32,
    pub web: u32,
    pub test: u32,
    pub pass: u32,
    pub fail: u32,
    pub commit: u32,
}
impl Work {
    pub fn plus(self, o: Self) -> Self {
        Self { first: self.first.min(o.first), last: self.last.max(o.last), scout: self.scout + o.scout, build: self.build + o.build, run: self.run + o.run, web: self.web + o.web, test: self.test + o.test, pass: self.pass + o.pass, fail: self.fail + o.fail, commit: self.commit + o.commit }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Goal {
    pub text: String,
    pub s: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Open {
    act: Option<String>,
    place: Option<Place>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Agent {
    pub id: String,
    pub src: String,
    pub parent: Option<String>,
    pub family: Option<String>,
    pub model: Option<String>,
    pub title: Option<String>,
    pub sub: Option<String>,
    pub first: i64,
    pub last: i64,
    pub phase: String,
    pub repos: BTreeMap<String, Work>,
    pub goals: Vec<Goal>,
    pub here: Option<Place>,
    /// Commands still running. Kept with the agent, so a restart does not lose their result.
    pub open: BTreeMap<String, Open>,
    named: bool,
    items: bool,
    cwd: Option<String>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Act {
    pub id: String,
    pub t: i64,
    pub act: &'static str,
    pub place: Place,
}

pub fn place_of(file: &str, cwd: &Path) -> Option<Place> {
    let abs = resolve(cwd, file);
    let root = abs.parent().and_then(root_of).or_else(|| root_of(&abs))?;
    let path = abs.strip_prefix(&root.top).map(|p| text(p).replace('\\', "/")).unwrap_or_default();
    Some(Place { repo: text(&root.main), path })
}
fn cut(s: &str, n: usize) -> &str {
    s.char_indices().nth(n).map_or(s, |(i, _)| &s[..i])
}

/// What a shell command is for, and which file or folder it is about.
pub fn read_command(command: &str, cwd: Option<&Path>) -> (&'static str, Option<Place>) {
    let t = cut(command, 4000);
    let slash = Path::new("/");
    let mut base = cwd.map(Path::to_path_buf);
    if let Some(m) = re!(r#"(?:^|[;&|\n]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)"#).captures(t)
        && !m[1].contains('$')
    {
        base = Some(resolve(cwd.unwrap_or(slash), m[1].trim_matches(['"', '\''])));
    }
    let quiet = re!(r"\d?>\s*(&\d|/dev/null)").replace_all(t, "");
    let act = if re!(r"\bgit\s+(-\S+\s+\S+\s+)*commit\b|\bgh pr (create|merge)\b").is_match(t) {
        "commit"
    } else if re!(r"\b(vitest|jest|pytest|mocha|playwright test|phpunit|rspec|ctest|node --test|(go|cargo|flutter|dart|dotnet|swift|deno|bun|mix|gradlew?|mvn) (\S+ )?test|(npm|pnpm|yarn)( run)? t(est)?\b[\w:]*)").is_match(t) {
        "test"
    } else if re!(r#"\b(sed -i|perl -[a-z]*i|tee|apply_patch|git (-C \S+ )?(mv|rm)|mv|cp|rm|mkdir|touch)\s|>\s*[\w./~$"'-]+\.\w+|<<-?\s*['"]?\w+"#).is_match(&quiet) {
        "build"
    } else if re!(r"^\s*(cat|head|tail|less|sed -n|rg|grep|ls|find|fd|tree|wc|stat|file|jq|git (-\S+ \S+ )?(log|show|diff|status|blame|ls-files|grep))\b").is_match(&re!(r"^\s*cd\s+\S+\s*(&&|;)\s*").replace(t, "")) {
        "scout"
    } else {
        "run"
    };
    let from = base.as_deref().unwrap_or(slash);
    let mut place: Option<Place> = None;
    for m in re!(r#"(?:^|[\s"'=(>:])((?:[A-Za-z]:[\\/]|~/|/|\.{0,2}/?[\w@.-]+/|[\w@-]+\.)[\w@.~\\/+-]*)"#).captures_iter(t) {
        let token = m.get(1).unwrap().as_str().trim_end_matches(['.', ',', ':']);
        if token.len() < 3 || token.starts_with("/dev/") || re!(r"^\d+\.\d").is_match(token) || !resolve(from, token).exists() {
            continue;
        }
        if let Some(p) = place_of(token, from)
            && place.as_ref().is_none_or(|q| q.path.is_empty() && !p.path.is_empty())
        {
            place = Some(p);
        }
        if place.as_ref().is_some_and(|p| !p.path.is_empty()) {
            break;
        }
    }
    if place.is_none() {
        place = base.as_deref().and_then(root_of).map(|r| Place { repo: text(&r.main), path: String::new() });
    }
    (act, place)
}

/// Only claims a result it can see: an exit status, or a count printed by the test runner.
pub fn verdict(is_error: bool, output: &str) -> Option<bool> {
    if is_error || re!(r"(?m)\b[1-9]\d* (failed|failing|failures?|errors?)\b|^(FAIL|not ok)\b|\bfail [1-9]").is_match(output) {
        Some(false)
    } else if re!(r"(?m)\b[1-9]\d* (passed|passing)\b|\bpass [1-9]|^ok\s|test result: ok|All tests passed").is_match(output) {
        Some(true)
    } else {
        None
    }
}

/// A short plain-text title. Tagged blocks are machinery, not words.
fn clean(s: &str) -> Option<String> {
    let mut s = s.to_string();
    while let Some(m) = re!(r"<(\w[\w-]*)[^>]*>").captures(&s) {
        let open = m.get(0).unwrap().range();
        let close = format!("</{}>", &m[1]);
        let end = s[open.end..].find(&close).map_or(open.end, |i| open.end + i + close.len());
        s.replace_range(open.start..end, " ");
    }
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(cut(&s, 90).to_string()).filter(|s| !s.is_empty())
}

/// "2026-12-22T21:08:21.123Z" as milliseconds.
pub fn millis(s: &str) -> Option<i64> {
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, m, d) = (n(0, 4)?, n(5, 7)?, n(8, 10)?);
    let y = if m <= 2 { y - 1 } else { y };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * ((m + 9) % 12) + 2) / 5 + d - 1 - 719468;
    Some((((days * 24 + n(11, 13)?) * 60 + n(14, 16)?) * 60 + n(17, 19)?) * 1000 + n(20, 23).unwrap_or(0))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeLine {
    r#type: String,
    timestamp: Option<String>,
    cwd: Option<String>,
    #[serde(default)]
    is_meta: bool,
    #[serde(default)]
    is_api_error_message: bool,
    ai_title: Option<String>,
    custom_title: Option<String>,
    message: Option<ClaudeMessage>,
}
#[derive(Deserialize)]
struct ClaudeMessage {
    model: Option<String>,
    stop_reason: Option<String>,
    #[serde(default)]
    content: Value,
}
#[derive(Deserialize)]
struct CodexLine {
    r#type: String,
    timestamp: Option<String>,
    #[serde(default)]
    payload: Value,
}
fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key)?.as_str()
}
fn plain(v: &Value) -> String {
    v.as_str().map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, Into::into)
}
fn known(act: &str) -> &'static str {
    ["scout", "build", "run", "web", "test", "commit"].into_iter().find(|a| *a == act).unwrap_or("run")
}

/// Reads one log into one agent. `out` collects what happened, for people watching live.
pub struct Reader<'a> {
    pub a: &'a mut Agent,
    pub out: &'a mut Vec<Act>,
}
impl Reader<'_> {
    fn act(&mut self, t: i64, act: &'static str, place: Option<Place>) {
        let a = &mut *self.a;
        if place.is_some() {
            a.here = place;
        }
        let Some(at) = a.here.clone() else { return };
        let w = a.repos.entry(at.repo.clone()).or_insert(Work { first: t, last: t, ..Work::default() });
        w.last = w.last.max(t);
        w.first = w.first.min(t);
        match act {
            "scout" => w.scout += 1,
            "build" => w.build += 1,
            "run" => w.run += 1,
            "web" => w.web += 1,
            "commit" => w.commit += 1,
            "pass" => (w.pass, w.test) = (w.pass + 1, w.test + 1),
            "fail" => (w.fail, w.test) = (w.fail + 1, w.test + 1),
            _ => {}
        }
        self.out.push(Act { id: a.id.clone(), t, act, place: at });
    }
    fn start(&mut self, t: i64, id: &str, act: Option<&'static str>, place: Option<Place>) {
        self.a.open.insert(id.into(), Open { act: act.map(Into::into), place: place.clone().or_else(|| self.a.here.clone()) });
        match act {
            Some("test" | "commit") => {
                if place.is_some() {
                    self.a.here = place;
                }
                if let Some(at) = self.a.here.clone() {
                    self.out.push(Act { id: self.a.id.clone(), t, act: if act == Some("test") { "testing" } else { "committing" }, place: at });
                }
            }
            Some(act) => self.act(t, act, place),
            None => {}
        }
    }
    fn finish(&mut self, t: i64, id: &str, is_error: bool, output: &str) {
        let Some(o) = self.a.open.remove(id) else { return };
        match o.act.as_deref() {
            Some("test") => self.tested(t, is_error, output, o.place),
            Some("commit") if !is_error => self.act(t, "commit", o.place),
            _ => {}
        }
    }
    fn tested(&mut self, t: i64, is_error: bool, output: &str, place: Option<Place>) {
        self.act(t, verdict(is_error, output).map_or("run", |ok| if ok { "pass" } else { "fail" }), place);
    }
    fn touch(&mut self, t: i64) {
        self.a.first = if self.a.first == 0 { t } else { self.a.first.min(t) };
        self.a.last = self.a.last.max(t);
    }
    pub fn feed(&mut self, line: &[u8]) {
        if self.a.src == "claude" {
            self.claude(line);
        } else {
            self.codex(line);
        }
    }

    fn claude(&mut self, line: &[u8]) -> Option<()> {
        // Most of a log is copies of requests. Skipping those early is most of the speed.
        let head = &line[..line.len().min(400)];
        if ["api-request", "attachment", "data-flow", "file-history", "queue-op", "progress"].iter().any(|k| find(head, format!("\"type\":\"{k}").as_bytes()).is_some()) {
            return None;
        }
        let turn = find(line, b"\"type\":\"assistant\"").is_some() || find(line, b"\"type\":\"user\"").is_some();
        let titled = find(head, b"\"type\":\"ai-title\"").is_some() || find(head, b"\"type\":\"custom-title\"").is_some();
        if (!turn && !titled) || find(line, b"\"type\":\"api-request").is_some() {
            return None;
        }
        let d: ClaudeLine = serde_json::from_slice(line).ok()?;
        match d.r#type.as_str() {
            "ai-title" if !self.a.named => self.a.title = d.ai_title.as_deref().and_then(clean).or(self.a.title.take()),
            "custom-title" => {
                self.a.title = d.custom_title.as_deref().and_then(clean).or(self.a.title.take());
                self.a.named = true;
            }
            _ => {}
        }
        if d.r#type != "assistant" && d.r#type != "user" {
            return None;
        }
        let t = millis(d.timestamp.as_deref()?)?;
        self.touch(t);
        let cwd = PathBuf::from(d.cwd.as_deref().unwrap_or("/"));
        if self.a.here.is_none() && d.cwd.is_some() {
            self.a.here = root_of(&cwd).map(|r| Place { repo: text(&r.main), path: String::new() });
        }
        let m = d.message?;
        let none = vec![];
        let parts = m.content.as_array().unwrap_or(&none);
        if d.r#type == "assistant" {
            if let Some(model) = m.model.filter(|m| m != "<synthetic>") {
                self.a.family = Some(family_of(&model).unwrap_or("other").into());
                self.a.model = Some(model);
            }
            self.a.phase = if d.is_api_error_message { "stopped" } else { "work" }.into();
            for p in parts.iter().filter(|p| str_of(p, "type") == Some("tool_use")) {
                self.claude_tool(t, p, &cwd);
            }
            if m.stop_reason.as_deref() == Some("end_turn") && self.a.open.is_empty() {
                self.a.phase = "report".into();
            }
            return None;
        }
        if d.is_meta {
            return None;
        }
        let words: Vec<&str> = match m.content.as_str() {
            Some(s) => vec![s],
            None => parts.iter().filter(|p| str_of(p, "type") == Some("text")).filter_map(|p| str_of(p, "text")).collect(),
        };
        if !words.is_empty() {
            let words = words.join(" ");
            if words.starts_with("[Request interrupted") {
                self.a.phase = "stopped".into();
                self.a.open.clear();
                return None;
            }
            self.a.phase = "work".into();
            if self.a.title.is_none() && self.a.parent.is_none() {
                self.a.title = clean(&words);
            }
        }
        for p in parts.iter().filter(|p| str_of(p, "type") == Some("tool_result")) {
            if self.a.phase == "ask" {
                self.a.phase = "work".into();
            }
            let bad = p.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            self.finish(t, str_of(p, "tool_use_id").unwrap_or(""), bad, &plain(&p["content"]));
        }
        None
    }
    fn claude_tool(&mut self, t: i64, p: &Value, cwd: &Path) {
        let (id, name, i) = (str_of(p, "id").unwrap_or(""), str_of(p, "name").unwrap_or(""), &p["input"]);
        let here = || text(cwd);
        match name {
            "Read" | "NotebookRead" => self.start(t, id, Some("scout"), str_of(i, "file_path").and_then(|f| place_of(f, cwd))),
            "Grep" | "Glob" | "LS" => self.start(t, id, Some("scout"), place_of(str_of(i, "path").unwrap_or(&here()), cwd)),
            "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => self.start(t, id, Some("build"), place_of(str_of(i, "file_path").or(str_of(i, "notebook_path")).unwrap_or(&here()), cwd)),
            "Bash" | "PowerShell" => {
                let (act, place) = read_command(str_of(i, "command").unwrap_or(""), Some(cwd));
                self.start(t, id, Some(act), place);
            }
            "WebSearch" | "WebFetch" => self.start(t, id, Some("web"), None),
            "AskUserQuestion" | "ExitPlanMode" => {
                self.a.phase = "ask".into();
                self.start(t, id, None, None);
            }
            "TodoWrite" => self.a.goals = goals(&i["todos"], "content"),
            "TaskCreate" => self.a.goals.push(Goal { text: str_of(i, "subject").and_then(clean).unwrap_or_default(), s: "pending".into() }),
            "TaskUpdate" => {
                let n = plain(&i["taskId"]).parse::<usize>().unwrap_or(0);
                if let (Some(g), Some(s)) = (n.checked_sub(1).and_then(|n| self.a.goals.get_mut(n)), str_of(i, "status")) {
                    g.s = s.into();
                }
            }
            _ => self.start(t, id, None, None),
        }
    }

    fn codex(&mut self, line: &[u8]) {
        let head = &line[..line.len().min(300)];
        if ["reasoning", "token_count", "world_state", "message"].iter().any(|k| find(head, format!("\"type\":\"{k}\"").as_bytes()).is_some()) {
            return;
        }
        let Ok(d) = serde_json::from_slice::<CodexLine>(line) else { return };
        let p = &d.payload;
        let Some(t) = d.timestamp.as_deref().and_then(millis).or_else(|| p["completed_at_ms"].as_i64()) else { return };
        let kind = str_of(p, "type").unwrap_or("");
        if d.r#type == "session_meta" {
            if self.a.cwd.is_some() {
                return; // a fork repeats its parent's header
            }
            self.touch(t);
            let cwd = str_of(p, "cwd").unwrap_or("/");
            self.a.cwd = Some(cwd.into());
            let spawn = &p["source"]["subagent"]["thread_spawn"];
            if spawn.is_object() {
                self.a.parent = str_of(spawn, "parent_thread_id").map(Into::into);
                self.a.sub = Some(str_of(spawn, "agent_role").unwrap_or("helper").into());
                let name = str_of(spawn, "agent_path").and_then(|p| p.rsplit('/').next()).or(str_of(spawn, "agent_nickname"));
                self.a.title = self.a.title.take().or_else(|| name.and_then(clean));
            }
            if let Some(r) = root_of(Path::new(cwd)) {
                self.a.here = Some(Place { repo: text(&r.main), path: String::new() });
            }
            self.a.family = Some("codex".into());
            return;
        }
        self.touch(t);
        let cwd = PathBuf::from(self.a.cwd.as_deref().unwrap_or("/"));
        match d.r#type.as_str() {
            "turn_context" => {
                if let Some(m) = str_of(p, "model") {
                    self.a.family = Some(family_of(m).unwrap_or("codex").into());
                    self.a.model = Some(m.into());
                }
                if let Some(c) = str_of(p, "cwd") {
                    self.a.cwd = Some(c.into());
                }
            }
            "event_msg" => match kind {
                "task_started" => self.a.phase = "work".into(),
                "task_complete" => self.a.phase = "report".into(),
                "turn_aborted" => self.a.phase = "stopped".into(),
                "user_message" => self.a.title = self.a.title.take().or_else(|| str_of(p, "message").and_then(clean)),
                "item_completed" => self.codex_item(t, &p["item"], &cwd),
                _ => {}
            },
            "response_item" => self.codex_call(t, kind, p, &cwd),
            _ => {}
        }
    }
    fn codex_item(&mut self, t: i64, it: &Value, cwd: &Path) {
        match str_of(it, "type").unwrap_or("") {
            "UserMessage" if self.a.title.is_none() => {
                let words: Vec<&str> = it["content"].as_array().into_iter().flatten().filter_map(|c| str_of(c, "text")).collect();
                self.a.title = clean(&words.join(" "));
            }
            "CommandExecution" => {
                self.a.items = true;
                let command = it["command"].as_array().and_then(|c| c.last()).unwrap_or(&it["command"]).as_str().unwrap_or("");
                let bad = it["exit_code"].as_i64() != Some(0);
                let (act, place) = read_command(command, Some(str_of(it, "cwd").map_or(cwd, Path::new)));
                match act {
                    "test" => self.tested(t, bad, str_of(it, "aggregated_output").unwrap_or(""), place),
                    "commit" if bad => {}
                    act => self.act(t, act, place),
                }
            }
            "FileChange" => {
                self.a.items = true;
                for f in it["changes"].as_object().into_iter().flat_map(|c| c.keys()) {
                    self.act(t, "build", place_of(f, cwd));
                }
            }
            "Extension" if str_of(it, "kind").is_some_and(|k| k.contains("search")) => self.act(t, "web", None),
            _ => {}
        }
    }
    fn codex_call(&mut self, t: i64, kind: &str, p: &Value, cwd: &Path) {
        let args: Value = str_of(p, "arguments").and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
        let (name, call) = (str_of(p, "name").unwrap_or(""), str_of(p, "call_id").unwrap_or(""));
        if name == "update_plan" {
            self.a.goals = goals(&args["plan"], "step");
        }
        if name.contains("request_user_input") {
            self.a.phase = "ask".into();
        }
        if self.a.items {
            return;
        }
        let command = args.get("cmd").or(args.get("command")).and_then(|c| c.as_array().map_or(c.as_str(), |c| c.last()?.as_str()));
        if let (Some(command), "function_call") = (command, kind) {
            let (act, place) = read_command(command, Some(str_of(&args, "workdir").map_or(cwd, Path::new)));
            self.start(t, call, Some(known(act)), place);
        }
        // A slow command answers "still running" first; its result comes back through a later write_stdin.
        if name == "write_stdin"
            && let Some(o) = self.a.open.remove(&format!("session {}", plain(&args["session_id"])))
        {
            self.a.open.insert(call.into(), o);
        }
        if name == "apply_patch" {
            for m in re!(r"(?m)^\*\*\* (?:Update|Add|Delete) File: (.+)$").captures_iter(str_of(p, "input").unwrap_or("")) {
                self.act(t, "build", place_of(m[1].trim(), cwd));
            }
        }
        if kind.ends_with("_output") && self.a.open.contains_key(call) {
            let said = plain(&p["output"]);
            let start = cut(&said, 600);
            if let Some(m) = re!(r"(?i)running with session ID (\d+)").captures(start) {
                let o = self.a.open.remove(call).unwrap();
                self.a.open.insert(format!("session {}", &m[1]), o);
            } else {
                let bad = re!(r"(?i)exit(ed)? (with )?code:? [1-9]").is_match(start);
                self.finish(t, call, bad, &said);
            }
        }
    }
}
fn goals(list: &Value, key: &str) -> Vec<Goal> {
    list.as_array().into_iter().flatten().map(|g| Goal { text: str_of(g, key).and_then(clean).unwrap_or_default(), s: str_of(g, "status").unwrap_or("pending").into() }).collect()
}

/// Where the logs are: (which agent, folder).
pub fn sources() -> Vec<(&'static str, PathBuf)> {
    let (home, var) = (home(), |k| std::env::var_os(k).map(PathBuf::from));
    let mut claude: Vec<PathBuf> = var("CLAUDE_CONFIG_DIR").into_iter().chain([home.join(".claude"), home.join(".config").join("claude")]).collect();
    claude.extend(fs::read_dir(&home).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(".claude-")).map(|e| e.path()));
    claude.sort();
    claude.dedup();
    let codex = var("CODEX_HOME").unwrap_or_else(|| expand("~/.codex", false));
    claude.into_iter().map(|d| ("claude", d.join("projects"))).chain([("codex", codex.join("sessions")), ("codex", codex.join("archived_sessions"))]).collect()
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Book {
    v: u32,
    pub agents: BTreeMap<String, Agent>,
    /// How far each log has been read. Keyed by name: Codex moves finished sessions to another folder.
    offsets: HashMap<String, u64>,
}
#[derive(Clone)]
pub struct Log {
    src: &'static str,
    file: PathBuf,
    size: u64,
    at: SystemTime,
}
impl Log {
    fn key(&self) -> String {
        format!("{} {}", self.src, self.file.file_name().unwrap_or_default().to_string_lossy())
    }
    fn id(&self) -> String {
        let base = self.file.file_stem().unwrap_or_default().to_string_lossy();
        if self.src == "codex"
            && let Some(m) = re!(r"[0-9a-f]{8}-[0-9a-f-]{27}$").find(&base)
        {
            return m.as_str().into();
        }
        base.into()
    }
}

/// Watches every log. The book is what we remember from last time, so finished work survives log clean-up.
pub struct Watcher {
    pub book: Book,
    from: Vec<(&'static str, PathBuf)>,
    hot: Vec<Log>,
    walked: Option<Instant>,
}
impl Watcher {
    pub fn new(from: Vec<(&'static str, PathBuf)>, book: Book) -> Self {
        // Counts are only safe to add to if they were made by the same rules.
        let book = if book.v == BOOK { book } else { Book { v: BOOK, ..Book::default() } };
        Self { book, from, hot: vec![], walked: None }
    }
    /// Logs touched within `age`, newest first.
    pub fn logs(&self, age: Duration) -> Vec<Log> {
        fn walk(dir: &Path, depth: u8, f: &mut impl FnMut(PathBuf)) {
            for e in fs::read_dir(dir).into_iter().flatten().flatten() {
                let Ok(kind) = e.file_type() else { continue };
                if kind.is_dir() && depth > 0 {
                    walk(&e.path(), depth - 1, f);
                } else if e.path().extension().is_some_and(|x| x == "jsonl") {
                    f(e.path());
                }
            }
        }
        let (mut out, since) = (vec![], SystemTime::now() - age);
        for &(src, ref dir) in &self.from {
            walk(dir, 6, &mut |file| {
                if let Ok(m) = fs::metadata(&file)
                    && let Ok(at) = m.modified()
                    && at > since
                {
                    out.push(Log { src, file, size: m.len(), at });
                }
            });
        }
        out.sort_by_key(|l| std::cmp::Reverse(l.at));
        out
    }
    pub fn unread(&self, l: &Log) -> u64 {
        l.size.saturating_sub(self.book.offsets.get(&l.key()).copied().unwrap_or(0))
    }
    /// Read what is new in one log. Returns the agent's id if anything was.
    pub fn read(&mut self, l: &Log, out: &mut Vec<Act>) -> Option<String> {
        let (key, id) = (l.key(), l.id());
        let mut at = self.book.offsets.get(&key).copied().unwrap_or(0);
        if at == l.size {
            return None;
        }
        // Rewritten and shorter: start that session over, so nothing is counted twice.
        if at > l.size {
            at = 0;
            self.book.agents.remove(&id);
        }
        let mut file = BufReader::with_capacity(1 << 18, File::open(&l.file).ok()?);
        file.seek(SeekFrom::Start(at)).ok()?;
        let a = self.book.agents.entry(id.clone()).or_insert_with(|| introduce(l, id.clone()));
        let mut r = Reader { a, out };
        let mut line = Vec::new();
        loop {
            line.clear();
            match file.read_until(b'\n', &mut line) {
                Ok(n) if n > 0 && line.last() == Some(&b'\n') => {
                    at += n as u64;
                    r.feed(&line[..n - 1]);
                }
                _ => break, // the end, or a line that is still being written
            }
        }
        self.book.offsets.insert(key, at);
        Some(id)
    }
    /// Logs that may be growing. All folders are searched every few seconds; in between, only logs
    /// written in the last hour are looked at.
    pub fn recent(&mut self) -> Vec<Log> {
        if self.walked.is_none_or(|t| t.elapsed() > Duration::from_secs(4)) {
            self.walked = Some(Instant::now());
            let all = self.logs(DAY);
            self.hot = all.iter().filter(|l| l.at.elapsed().is_ok_and(|age| age < DAY / 24)).cloned().collect();
            return all;
        }
        for l in &mut self.hot {
            l.size = fs::metadata(&l.file).map_or(l.size, |m| m.len());
        }
        self.hot.clone()
    }
    pub fn all(&self) -> Vec<Log> {
        self.logs(DAY * 45)
    }
}
fn introduce(l: &Log, id: String) -> Agent {
    let mut a = Agent { id, src: l.src.into(), phase: "work".into(), ..Agent::default() };
    let dir = l.file.parent().unwrap_or(Path::new(""));
    if l.src == "claude" && dir.ends_with("subagents") {
        a.parent = dir.parent().and_then(Path::file_name).map(|n| n.to_string_lossy().into());
        let meta: Value = fs::read(l.file.with_extension("meta.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        a.sub = Some(str_of(&meta, "agentType").unwrap_or("helper").into());
        a.title = str_of(&meta, "description").and_then(clean);
    }
    a
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::temp;
    use serde_json::json;
    use std::io::Write;

    fn repo() -> PathBuf {
        let r = temp();
        fs::create_dir_all(r.join(".git")).unwrap();
        fs::create_dir_all(r.join("src")).unwrap();
        fs::write(r.join("src/a.js"), "").unwrap();
        r
    }
    fn at(s: i64) -> String {
        format!("2026-12-01T10:00:{s:02}.000Z")
    }
    fn call(r: &Path, s: i64, id: &str, name: &str, input: Value) -> String {
        json!({"type": "assistant", "timestamp": at(s), "cwd": text(r), "message": {"model": "claude-opus-5-6", "content": [{"type": "tool_use", "id": id, "name": name, "input": input}]}}).to_string()
    }
    fn back(r: &Path, s: i64, id: &str, said: &str, bad: bool) -> String {
        json!({"type": "user", "timestamp": at(s), "cwd": text(r), "message": {"content": [{"type": "tool_result", "tool_use_id": id, "content": said, "is_error": bad}]}}).to_string()
    }
    fn read(src: &str, lines: &[String]) -> (Agent, Vec<&'static str>) {
        let (mut a, mut out) = (Agent { id: "x".into(), src: src.into(), phase: "work".into(), ..Agent::default() }, vec![]);
        for l in lines {
            Reader { a: &mut a, out: &mut out }.feed(l.as_bytes());
        }
        (a, out.iter().map(|e| e.act).collect())
    }

    #[test]
    fn commands_are_sorted_by_what_they_are_for() {
        let r = repo();
        for (c, act) in [("npm test", "test"), ("cd src && npx vitest run 2>&1 | tail -5", "test"), ("cargo test", "test"), ("git add -A && git commit -m \"x\"", "commit"), ("cat src/a.js", "scout"), ("rg foo src 2>/dev/null", "scout"), ("sed -i '' s/a/b/ src/a.js", "build"), ("node server.js", "run")] {
            assert_eq!(read_command(c, Some(&r)).0, act, "{c}");
        }
        let here = Some(Place { repo: text(&r), path: "src/a.js".into() });
        assert_eq!(read_command("cat src/a.js", Some(&r)).1, here);
        assert_eq!(read_command(&format!("cat {}/src/a.js", r.display()), Some(Path::new("/"))).1, here);
        assert_eq!(expand("/c/Users/me/a.js", true), PathBuf::from("C:/Users/me/a.js"));
        assert_eq!(expand("/c/Users/me/a.js", false), PathBuf::from("/c/Users/me/a.js"));
    }
    #[test]
    fn a_result_is_only_claimed_when_the_log_shows_one() {
        for (bad, said, is) in [(false, "Tests  12 passed (12)", Some(true)), (false, "1 failed, 11 passed", Some(false)), (false, "ℹ pass 9\nℹ fail 0", Some(true)), (true, "boom", Some(false)), (false, "hello", None), (false, "0 failed, 3 passed", Some(true)), (true, "1 passed\nERROR: coverage below threshold", Some(false))] {
            assert_eq!(verdict(bad, said), is, "{said}");
        }
    }
    #[test]
    fn dates_and_titles() {
        assert_eq!(millis("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(millis("2026-12-22T21:08:21.899Z"), Some(1797973701899));
        assert_eq!(millis("2024-02-29T12:00:00Z"), Some(1709208000000));
        assert_eq!(millis("soon"), None);
        assert_eq!(clean("<ctx a=1>noise</ctx> fix  the\nlogin <b>now"), Some("fix the login now".into()));
        assert_eq!(clean("é".repeat(200).as_str()).unwrap().chars().count(), 90);
    }
    #[test]
    fn a_claude_session_is_read_as_a_quest() {
        let r = repo();
        let file = json!({"file_path": text(&r.join("src/a.js"))});
        let mut log = vec![
            json!({"type": "user", "timestamp": at(0), "cwd": text(&r), "message": {"content": "please fix the login"}}).to_string(),
            call(&r, 1, "1", "Read", file.clone()),
            back(&r, 2, "1", "secret file contents", false),
            call(&r, 3, "2", "Edit", file),
            back(&r, 4, "2", "ok", false),
            call(&r, 5, "3", "Bash", json!({"command": "npm test"})),
            back(&r, 6, "3", "2 failed", true),
            call(&r, 7, "4", "Bash", json!({"command": "npm test"})),
            back(&r, 8, "4", "5 passed", false),
            call(&r, 9, "5", "Bash", json!({"command": "git commit -am x"})),
            back(&r, 10, "5", "[main 1] x", false),
        ];
        let (a, acts) = read("claude", &log);
        let w = a.repos[&text(&r)];
        assert_eq!((w.scout, w.build, w.test, w.pass, w.fail, w.commit), (1, 1, 2, 1, 1, 1));
        assert_eq!(acts, ["scout", "build", "testing", "fail", "testing", "pass", "committing", "commit"]);
        assert_eq!((a.title.as_deref(), a.family.as_deref(), a.phase.as_str()), (Some("please fix the login"), Some("opus"), "work"));
        assert!(!serde_json::to_string(&a).unwrap().contains("secret"), "file contents are not kept");
        log.push(json!({"type": "assistant", "timestamp": at(11), "message": {"stop_reason": "end_turn", "content": [{"type": "text", "text": "done"}]}}).to_string());
        assert_eq!(read("claude", &log).0.phase, "report");
        log.push(call(&r, 12, "6", "AskUserQuestion", json!({})));
        assert_eq!(read("claude", &log).0.phase, "ask");
        log.push(back(&r, 13, "6", "yes", false));
        assert_eq!(read("claude", &log).0.phase, "work");
    }
    #[test]
    fn a_codex_session_is_read_in_both_log_styles() {
        let r = repo();
        let line = |kind: &str, s: i64, payload: Value| json!({"type": kind, "timestamp": at(s), "payload": payload}).to_string();
        let (a, _) = read("codex", &[
            line("session_meta", 0, json!({"cwd": text(&r), "source": {"subagent": {"thread_spawn": {"parent_thread_id": "p", "agent_path": "/root/helper"}}}})),
            line("turn_context", 1, json!({"model": "gpt-6.1-sol", "cwd": text(&r)})),
            line("response_item", 2, json!({"type": "function_call", "name": "exec_command", "call_id": "a", "arguments": json!({"cmd": "cat src/a.js"}).to_string()})),
            line("response_item", 3, json!({"type": "custom_tool_call", "name": "apply_patch", "input": "*** Begin Patch\n*** Update File: src/a.js\n"})),
            line("event_msg", 4, json!({"type": "item_completed", "item": {"type": "CommandExecution", "command": ["/bin/zsh", "-lc", "npm test"], "cwd": text(&r), "exit_code": 0, "aggregated_output": "4 passed"}})),
            line("event_msg", 5, json!({"type": "task_complete"})),
        ]);
        let w = a.repos[&text(&r)];
        assert_eq!((w.scout, w.build, w.pass), (1, 1, 1));
        assert_eq!((a.parent.as_deref(), a.family.as_deref(), a.phase.as_str()), (Some("p"), Some("codex"), "report"));
    }
    #[test]
    fn a_slow_codex_command_is_followed_to_its_end() {
        let r = repo();
        let item = |s: i64, payload: Value| json!({"type": "response_item", "timestamp": at(s), "payload": payload}).to_string();
        let poke = |s, id: &str| item(s, json!({"type": "function_call", "name": "write_stdin", "call_id": id, "arguments": "{\"session_id\":77}"}));
        let said = |s, id: &str, what: &str| item(s, json!({"type": "function_call_output", "call_id": id, "output": what}));
        let mut log = vec![
            json!({"type": "session_meta", "timestamp": at(0), "payload": {"cwd": text(&r)}}).to_string(),
            item(1, json!({"type": "function_call", "name": "exec_command", "call_id": "a", "arguments": "{\"cmd\":\"npm test\"}"})),
            said(2, "a", "Process running with session ID 77"),
            poke(3, "b"),
            said(4, "b", "Process running with session ID 77"),
        ];
        assert_eq!(read("codex", &log).0.open.len(), 1);
        log.extend([poke(5, "c"), said(6, "c", "Process exited with code 0\n3 passed")]);
        let a = read("codex", &log).0;
        let w = a.repos[&text(&r)];
        assert_eq!((w.pass, w.run, a.open.len()), (1, 0, 0));
    }

    fn scan(w: &mut Watcher) -> Vec<&'static str> {
        let mut out = vec![];
        for l in w.all() {
            w.read(&l, &mut out);
        }
        out.iter().map(|e| e.act).collect()
    }
    fn append(file: &Path, s: &str) {
        fs::OpenOptions::new().create(true).append(true).open(file).unwrap().write_all(s.as_bytes()).unwrap();
    }
    #[test]
    fn logs_are_followed_across_half_lines_restarts_moves_and_rewrites() {
        let (r, dir) = (repo(), temp());
        let (file, name) = (dir.join("p").join("s9.jsonl"), text(&r));
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let look = |s| call(&r, s, &s.to_string(), "Read", json!({"file_path": text(&r.join("src/a.js"))})) + "\n";
        append(&file, &look(1));
        let from = vec![("claude", dir.clone())];
        let mut w = Watcher::new(from.clone(), Book::default());
        assert_eq!(scan(&mut w), ["scout"]);
        let two = look(2);
        append(&file, &two[..40]);
        assert!(scan(&mut w).is_empty(), "half a line waits");
        append(&file, &two[40..]);
        assert_eq!(scan(&mut w), ["scout"]);
        append(&file, &(call(&r, 3, "t", "Bash", json!({"command": "npm test"})) + "\n"));
        scan(&mut w);
        // Restart in the middle of a test run, and the log moves to an archive.
        let saved = serde_json::to_string(&w.book).unwrap();
        fs::create_dir_all(dir.join("archive")).unwrap();
        let moved = dir.join("archive").join("s9.jsonl");
        fs::rename(&file, &moved).unwrap();
        append(&moved, &(back(&r, 4, "t", "3 passed", false) + "\n"));
        let mut w = Watcher::new(from.clone(), serde_json::from_str(&saved).unwrap());
        assert_eq!(scan(&mut w), ["pass"]);
        assert_eq!((w.book.agents["s9"].repos[&name].scout, w.book.agents["s9"].repos[&name].pass), (2, 1));
        fs::write(&moved, look(1)).unwrap();
        scan(&mut w);
        assert_eq!(w.book.agents["s9"].repos[&name].scout, 1, "a rewritten log starts over");
        fs::remove_file(&moved).unwrap();
        let mut w = Watcher::new(from, serde_json::from_str(&serde_json::to_string(&w.book).unwrap()).unwrap());
        scan(&mut w);
        assert_eq!(w.book.agents["s9"].repos[&name].scout, 1, "finished work outlives its log");
    }
}
