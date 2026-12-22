//! A tiny web server for this machine only: the page, and one stream of changes. Read-only.
use crate::world::Hub;
use std::borrow::Cow;
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::mpsc::RecvTimeoutError;
use std::thread;
use std::time::{Duration, Instant};

macro_rules! files {
    ($($name:literal $kind:literal),* $(,)?) => {
        /// The page, built into the program.
        pub const FILES: &[(&str, &str, &[u8])] = &[$(($name, $kind, include_bytes!(concat!("../web/", $name)))),*];
    };
}
files! {
    "index.html" "text/html; charset=utf-8", "style.css" "text/css; charset=utf-8", "icon.svg" "image/svg+xml",
    "app.js" "text/javascript; charset=utf-8", "buildings.js" "text/javascript; charset=utf-8", "classes.js" "text/javascript; charset=utf-8",
    "people.js" "text/javascript; charset=utf-8", "plan.js" "text/javascript; charset=utf-8", "scene.js" "text/javascript; charset=utf-8",
    "sim.js" "text/javascript; charset=utf-8", "terrain.js" "text/javascript; charset=utf-8", "voxel.js" "text/javascript; charset=utf-8",
    "departure-mono.woff2" "font/woff2", "departure-mono.LICENSE.txt" "text/plain; charset=utf-8",
}
/// While developing, read the page from disk so a reload shows an edit.
fn body(name: &str, built_in: &'static [u8]) -> Cow<'static, [u8]> {
    if cfg!(debug_assertions)
        && let Ok(b) = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("web").join(name))
    {
        return b.into();
    }
    built_in.into()
}

/// Plenty for a few open pages, and a limit on what a misbehaving program can tie up.
const GUESTS: usize = 64;
const PATIENCE: Duration = Duration::from_secs(5);

pub fn serve(hub: Arc<Hub>, port: u16) -> io::Result<u16> {
    let listener = (0..20).find_map(|i| TcpListener::bind(("127.0.0.1", port.checked_add(i)?)).ok()).ok_or_else(|| io::Error::other(format!("no free port from {port}")))?;
    let port = listener.local_addr()?.port();
    thread::spawn(move || {
        let guests = Arc::new(AtomicUsize::new(0));
        for stream in listener.incoming().flatten() {
            if guests.load(Relaxed) >= GUESTS {
                continue; // dropping it hangs up
            }
            guests.fetch_add(1, Relaxed);
            let (hub, count) = (hub.clone(), guests.clone());
            let started = thread::Builder::new().stack_size(256 * 1024).spawn(move || {
                let _ = answer(stream, &hub);
                count.fetch_sub(1, Relaxed);
            });
            if started.is_err() {
                guests.fetch_sub(1, Relaxed);
            }
        }
    });
    Ok(port)
}

/// The request up to its blank line. The whole of it has to arrive in time, not just the next byte.
fn request(from: &mut TcpStream) -> io::Result<String> {
    let (until, mut got, mut buf) = (Instant::now() + PATIENCE, vec![], [0; 2048]);
    while !got.windows(4).any(|w| w == b"\r\n\r\n") {
        let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or(io::ErrorKind::TimedOut)?;
        from.set_read_timeout(Some(left))?;
        let n = from.read(&mut buf)?;
        if n == 0 || got.len() > 16 * 1024 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        got.extend_from_slice(&buf[..n]);
    }
    Ok(String::from_utf8_lossy(&got).into_owned())
}

fn answer(mut out: TcpStream, hub: &Hub) -> io::Result<()> {
    out.set_nodelay(true)?;
    out.set_write_timeout(Some(Duration::from_secs(20)))?;
    let request = request(&mut out)?;
    let mut lines = request.lines();
    let first = lines.next().unwrap_or("");
    let (mut host, mut site) = (String::new(), String::new());
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            match k.to_ascii_lowercase().as_str() {
                "host" => host = v.trim().into(),
                "sec-fetch-site" => site = v.trim().into(),
                _ => {}
            }
        }
    }
    let mut words = first.split(' ');
    let (method, path) = (words.next().unwrap_or(""), words.next().unwrap_or(""));
    // Only this machine, and only pages we served: a web page elsewhere cannot read your repos.
    let name = host.rsplit_once(':').map_or(&*host, |(h, port)| if port.bytes().all(|b| b.is_ascii_digit()) { h } else { &host });
    if method != "GET" || !["localhost", "127.0.0.1", "[::1]"].contains(&name) {
        return reply(&mut out, "403 Forbidden", "text/plain", b"");
    }
    let path = path.split('?').next().unwrap_or("");
    if path == "/api/stream" {
        return if site.is_empty() || site == "same-origin" { stream(out, hub) } else { reply(&mut out, "403 Forbidden", "text/plain", b"") };
    }
    let want = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
    match FILES.iter().find(|f| f.0 == want) {
        Some((name, kind, bytes)) => reply(&mut out, "200 OK", kind, &body(name, bytes)),
        None => reply(&mut out, "404 Not Found", "text/plain", b""),
    }
}
fn reply(out: &mut TcpStream, status: &str, kind: &str, body: &[u8]) -> io::Result<()> {
    write!(out, "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\ncache-control: no-cache\r\nx-content-type-options: nosniff\r\ncontent-security-policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'\r\nconnection: close\r\n\r\n", body.len())?;
    out.write_all(body)?;
    out.flush()
}
fn stream(mut out: TcpStream, hub: &Hub) -> io::Result<()> {
    out.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-store\r\nx-content-type-options: nosniff\r\nconnection: close\r\n\r\n")?;
    let (catch_up, news) = hub.join();
    for m in catch_up {
        write!(out, "data: {m}\n\n")?;
    }
    loop {
        match news.recv_timeout(Duration::from_secs(15)) {
            Ok(m) => write!(out, "data: {m}\n\n")?,
            Err(RecvTimeoutError::Timeout) => out.write_all(b": \n\n")?, // notices a viewer who left
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(port: u16, request: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_millis(400))).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let (mut got, mut buf) = (vec![], [0; 4096]);
        while let Ok(n) = s.read(&mut buf) {
            if n == 0 {
                break;
            }
            got.extend_from_slice(&buf[..n]);
        }
        String::from_utf8_lossy(&got).into()
    }
    fn get(port: u16, path: &str, extra: &str) -> String {
        ask(port, &format!("GET {path} HTTP/1.1\r\nhost: localhost:{port}\r\n{extra}\r\n"))
    }

    #[test]
    fn answers_this_machine_only() {
        let port = serve(Arc::new(Hub::default()), 4890).unwrap();
        assert!(get(port, "/", "").starts_with("HTTP/1.1 200") && get(port, "/", "").contains("citybase"));
        assert!(get(port, "/api/stream", "").contains("\"k\":\"agents\""));
        assert!(get(port, "/api/stream", "sec-fetch-site: cross-site\r\n").starts_with("HTTP/1.1 403"));
        assert!(ask(port, "GET / HTTP/1.1\r\nhost: evil.example\r\n\r\n").starts_with("HTTP/1.1 403"));
        assert!(ask(port, "GET / HTTP/1.1\r\n\r\n").starts_with("HTTP/1.1 403"));
        assert!(ask(port, &format!("POST / HTTP/1.1\r\nhost: localhost:{port}\r\n\r\n")).starts_with("HTTP/1.1 403"));
        for path in ["/../Cargo.toml", "/%2e%2e/Cargo.toml", "/..%2fCargo.toml", "/nope.js", "/%", "//etc/passwd"] {
            assert!(get(port, path, "").starts_with("HTTP/1.1 404"), "{path}");
        }
        ask(port, "\r\n");
        // More guests than there is room for, all of them saying nothing.
        let crowd: Vec<_> = (0..GUESTS + 20).map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
        thread::sleep(Duration::from_millis(100));
        drop(crowd);
        thread::sleep(Duration::from_millis(200));
        assert!(get(port, "/", "").starts_with("HTTP/1.1 200"), "still up after nonsense");
    }
    #[test]
    fn every_page_file_is_built_in() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("web");
        for f in std::fs::read_dir(dir).unwrap() {
            let name = f.unwrap().file_name().into_string().unwrap();
            assert!(name.starts_with('.') || FILES.iter().any(|f| f.0 == name), "{name} is missing from FILES");
        }
    }
}
