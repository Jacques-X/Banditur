//! Everything that differs between macOS and Windows, in one place: the platform id, "show in Finder /
//! Explorer", downloads (ureq, no curl), unzip (zip crate, no /usr/bin/unzip), `which`, spawning
//! without a console window, the data folder for big files, and the asset-protocol scope for folders
//! the user picked outside `$HOME`.
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

// ── Platform id ──────────────────────────────────────────────────────────────

/// `macos-aarch64`, `windows-x86_64`; anything else is a dev machine.
pub(crate) fn platform_id() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "macos-aarch64"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x86_64"
    } else if cfg!(target_os = "macos") {
        "macos-x86_64"
    } else if cfg!(target_os = "windows") {
        "windows-other"
    } else {
        "linux-x86_64"
    }
}

fn os_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

#[derive(serde::Serialize)]
pub(crate) struct PlatformInfo {
    id: &'static str,
    os: &'static str,
}

/// `{ id: "macos-aarch64" | "windows-x86_64" | ..., os: "macos" | "windows" | "linux" }`
#[tauri::command]
pub(crate) fn app_platform() -> PlatformInfo {
    PlatformInfo { id: platform_id(), os: os_name() }
}

// ── Reveal in Finder / Explorer ──────────────────────────────────────────────

/// Select `path` in Finder (macOS) or Explorer (Windows).
pub(crate) fn reveal(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("Il-fajl ma nstabx.".into());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
    }
}

// ── No console window ────────────────────────────────────────────────────────

/// `CREATE_NO_WINDOW`: a GUI app that spawns a console program would otherwise flash a console window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[allow(dead_code)] // for release_update.rs's helper on Windows
/// Make a std command start without a console window on Windows (no-op elsewhere).
pub(crate) fn no_window(cmd: &mut std::process::Command) -> &mut std::process::Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Same for a tokio command.
pub(crate) fn no_window_async(cmd: &mut tokio::process::Command) -> &mut tokio::process::Command {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

// ── Where big files live ─────────────────────────────────────────────────────

/// Models and tools are GBs: on Windows they go to `%LOCALAPPDATA%` (never Roaming). On macOS
/// this is the same folder as `app_data_dir()`.
pub(crate) fn heavy_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = if cfg!(windows) { app.path().app_local_data_dir() } else { app.path().app_data_dir() };
    dir.map_err(|e| e.to_string())
}

// ── which ────────────────────────────────────────────────────────────────────

/// Windows runs a bare name through PATHEXT; these are the ones that matter.
const WINDOWS_EXTS: [&str; 4] = ["exe", "cmd", "bat", "com"];

fn is_runnable(p: &Path) -> bool {
    let Ok(md) = std::fs::metadata(p) else { return false };
    if !md.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        md.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// First runnable `name` in the folders of `path_var`. `windows_exts` adds the suffixes Windows tries.
pub(crate) fn which_in(name: &str, path_var: &std::ffi::OsStr, windows_exts: bool) -> Option<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\']) {
        return None;
    }
    for dir in std::env::split_paths(path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let plain = dir.join(name);
        if is_runnable(&plain) {
            return Some(plain);
        }
        if windows_exts {
            for ext in WINDOWS_EXTS {
                let p = dir.join(format!("{name}.{ext}"));
                if is_runnable(&p) {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Where `name` is on the PATH (what `which` / `where` print), or None.
pub(crate) fn which(name: &str) -> Option<PathBuf> {
    which_in(name, &std::env::var_os("PATH")?, cfg!(windows))
}

// ── Download ─────────────────────────────────────────────────────────────────

const OFFLINE: &str = "Ma setax tniżżel il-fajl. Iċċekkja l-konnessjoni u erġa' pprova.";
const MAX_REDIRECTS: usize = 8;
const ATTEMPTS: usize = 3;

/// Where a redirect (`Location`) leads, resolved against the URL it came from. Only https is followed
/// (curl ran with `--proto-redir =https`).
pub(crate) fn resolve_redirect(base: &str, location: &str, allow_http: bool) -> Result<String, String> {
    let base = url::Url::parse(base).map_err(|e| e.to_string())?;
    let next = base.join(location).map_err(|e| e.to_string())?;
    match next.scheme() {
        "https" => Ok(next.into()),
        "http" if allow_http => Ok(next.into()),
        _ => Err("Redirect mhux sigur.".into()),
    }
}

enum Fail {
    /// Worth another attempt (network, 5xx, 429).
    Retry(String),
    Fatal(String),
}

fn user_agent() -> String {
    format!("Banditur/{} (+https://github.com/Jacques-X/Banditur)", env!("CARGO_PKG_VERSION"))
}

/// GET `url` with the redirects followed by hand (a redirect to plain http is refused), optionally for the bytes
/// `range` = (first, last inclusive) only. A 2xx answer is returned as it came.
fn open_get(url: &str, range: Option<(u64, u64)>, allow_http: bool) -> Result<ureq::Response, Fail> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .user_agent(&user_agent())
        .build();
    let mut current = url.to_string();
    let mut hops = 0;
    loop {
        let mut req = agent.get(&current);
        if let Some((first, last)) = range {
            req = req.set("Range", &format!("bytes={first}-{last}"));
        }
        match req.call() {
            Ok(r) if (300..400).contains(&r.status()) => {
                hops += 1;
                let location = r.header("Location").ok_or_else(|| Fail::Fatal(OFFLINE.into()))?;
                if hops > MAX_REDIRECTS {
                    return Err(Fail::Fatal(OFFLINE.into()));
                }
                current = resolve_redirect(&current, location, allow_http).map_err(Fail::Fatal)?;
            }
            Ok(r) => return Ok(r),
            Err(ureq::Error::Status(code, _)) if code >= 500 || code == 429 => {
                return Err(Fail::Retry(format!("HTTP {code}")));
            }
            Err(ureq::Error::Status(code, _)) => return Err(Fail::Fatal(format!("HTTP {code}"))),
            Err(e) => return Err(Fail::Retry(e.to_string())),
        }
    }
}

fn fetch_once(url: &str, dest: &Path, expected: u64, progress: &mut dyn FnMut(f64), allow_http: bool) -> Result<(), Fail> {
    let resp = open_get(url, None, allow_http)?;
    let mut file = std::fs::File::create(dest).map_err(|e| Fail::Fatal(e.to_string()))?;
    copy_with_progress(&mut resp.into_reader(), &mut file, expected, progress).map_err(Fail::Retry)?;
    file.flush().map_err(|e| Fail::Fatal(e.to_string()))
}

/// `Content-Range: bytes 10-19/100` → (10, 19).
pub(crate) fn parse_content_range(value: &str) -> Option<(u64, u64)> {
    let rest = value.trim().strip_prefix("bytes ")?;
    let (span, _total) = rest.split_once('/')?;
    let (a, b) = span.split_once('-')?;
    Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}

fn open_range_inner(url: &str, start: u64, len: u64, allow_http: bool) -> Result<Box<dyn Read + Send>, String> {
    if len == 0 || !url.starts_with("https://") && !(allow_http && url.starts_with("http://")) {
        return Err("Range mhux sigur.".into());
    }
    let last = start + len - 1;
    let resp = open_get(url, Some((start, last)), allow_http).map_err(|f| match f {
        Fail::Retry(e) | Fail::Fatal(e) => e,
    })?;
    // 200 means the server ignored the Range header and is sending the whole file: refuse, the caller falls back.
    if resp.status() != 206 || resp.header("Content-Range").and_then(parse_content_range) != Some((start, last)) {
        return Err("The server did not honour the byte range.".into());
    }
    Ok(Box::new(resp.into_reader().take(len)))
}

/// A reader over exactly the bytes `start .. start + len` of `url` (https, redirects followed, GitHub's included),
/// asked for with a `Range` header. Fails unless the server answers 206 for exactly that span, so a server that
/// ignores ranges can never feed the whole file to the caller. One attempt: the caller decides about retrying.
pub(crate) fn open_range(url: &str, start: u64, len: u64) -> Result<Box<dyn Read + Send>, String> {
    open_range_inner(url, start, len, false)
}

/// Copy `reader` to `writer` in chunks, reporting 0.0-1.0 against `expected` (nothing when it is 0).
pub(crate) fn copy_with_progress(
    reader: &mut dyn Read,
    writer: &mut dyn Write,
    expected: u64,
    progress: &mut dyn FnMut(f64),
) -> Result<u64, String> {
    let mut buf = vec![0u8; 256 * 1024];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        total += n as u64;
        if expected > 0 {
            progress((total as f64 / expected as f64).min(1.0));
        }
    }
    Ok(total)
}

fn download_inner(url: &str, dest: &Path, expected: u64, progress: &mut dyn FnMut(f64), allow_http: bool) -> Result<(), String> {
    if !url.starts_with("https://") && !(allow_http && url.starts_with("http://")) {
        return Err("Redirect mhux sigur.".into());
    }
    let _ = std::fs::remove_file(dest);
    let mut last = String::new();
    for attempt in 0..ATTEMPTS {
        match fetch_once(url, dest, expected, progress, allow_http) {
            Ok(()) => {
                progress(1.0);
                return Ok(());
            }
            Err(Fail::Fatal(e)) => {
                eprintln!("[download] {url}: {e}");
                let _ = std::fs::remove_file(dest);
                return Err(OFFLINE.to_string());
            }
            Err(Fail::Retry(e)) => {
                eprintln!("[download] {url} (attempt {}): {e}", attempt + 1);
                last = e;
                let _ = std::fs::remove_file(dest);
                if attempt + 1 < ATTEMPTS {
                    std::thread::sleep(Duration::from_millis(500));
                }
            }
        }
    }
    eprintln!("[download] giving up on {url}: {last}");
    Err(OFFLINE.to_string())
}

/// Download `url` (https only, redirects followed, GitHub's included) to `dest`. `progress` gets 0.0-1.0
/// while the file grows (only when `expected_bytes` > 0). The caller checks size and checksum afterwards
/// (`models::verify_file`) and owns `dest`; a failed download leaves no file behind. Blocking: call it from
/// `spawn_blocking`.
pub(crate) fn download(url: &str, dest: &Path, expected_bytes: u64, progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    download_inner(url, dest, expected_bytes, progress, false)
}

// ── Unzip ────────────────────────────────────────────────────────────────────

/// Unpack `zip_path` into `dest` (created; existing files are overwritten). Entries that would leave `dest`
/// are refused, symlink entries are skipped, and the executable bits are kept on unix.
pub(crate) fn unzip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(format!("Entry mhux sigur fil-zip: {}", entry.name()));
        };
        let out = dest.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        let mode = entry.unix_mode();
        if mode.is_some_and(|m| m & 0o170000 == 0o120000) {
            continue; // a symlink: nothing we ship needs one
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut f = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
        drop(f);
        #[cfg(unix)]
        if let Some(m) = mode {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(m & 0o777));
        }
    }
    Ok(())
}

// ── Asset protocol scope ─────────────────────────────────────────────────────

/// The webview may load files from `$HOME/**` and the app's resources; a photo folder on `D:\` is outside.
/// A folder the user picked is allowed at run time.
pub(crate) fn check_folder(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !p.is_absolute() {
        return Err("Il-folder irid ikun path sħiħ.".into());
    }
    if !p.is_dir() {
        return Err("Il-folder ma nstabx.".into());
    }
    Ok(p)
}

/// Best effort for Rust callers: a failure here only means a preview may not load.
pub(crate) fn allow_dir(app: &AppHandle, path: &Path) {
    if path.is_absolute() && path.is_dir() {
        let _ = app.asset_protocol_scope().allow_directory(path, true);
    }
}

/// Same for one file (a video picked from anywhere).
pub(crate) fn allow_path(app: &AppHandle, path: &Path) {
    if path.is_absolute() && path.is_file() {
        let _ = app.asset_protocol_scope().allow_file(path);
    }
}

/// Let the webview load the files of a folder the user picked (and its subfolders) through the asset protocol.
#[tauri::command]
pub(crate) fn allow_folder(app: AppHandle, path: String) -> Result<(), String> {
    let p = check_folder(&path)?;
    app.asset_protocol_scope().allow_directory(&p, true).map_err(|e| e.to_string())
}

/// Let the webview load one file the user picked (a video outside `$HOME`).
#[tauri::command]
pub(crate) fn allow_file(app: AppHandle, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() || !p.is_file() {
        return Err("Il-fajl ma nstabx.".into());
    }
    app.asset_protocol_scope().allow_file(&p).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn scratch(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("banditur-platform-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn platform_ids_are_the_known_ones() {
        assert!(["macos-aarch64", "windows-x86_64", "macos-x86_64", "windows-other", "linux-x86_64"].contains(&platform_id()));
        let info = app_platform();
        assert_eq!(info.id, platform_id());
        assert!(["macos", "windows", "linux"].contains(&info.os));
        assert_eq!(serde_json::to_value(&info).unwrap()["os"], info.os);
    }

    #[test]
    fn which_finds_runnable_files_on_a_path() {
        let a = scratch("which-a");
        let b = scratch("which-b");
        let tool = b.join("mytool");
        std::fs::write(&tool, "x").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o644)).unwrap();
            let path = std::env::join_paths([&a, &b]).unwrap();
            assert_eq!(which_in("mytool", &path, false), None, "not executable");
            std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = std::env::join_paths([&a, &b]).unwrap();
        assert_eq!(which_in("mytool", &path, false), Some(tool));
        assert_eq!(which_in("missing", &path, false), None);
        assert_eq!(which_in("", &path, false), None);
        assert_eq!(which_in("../mytool", &path, false), None, "a name, not a path");
        std::fs::write(a.join("other.exe"), "x").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(a.join("other.exe"), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(which_in("other", &path, true), Some(a.join("other.exe")), "PATHEXT style");
        assert_eq!(which_in("other", &path, false), None);
    }

    #[test]
    fn redirects_stay_on_https() {
        let r = resolve_redirect("https://github.com/a/b/releases/download/t/x", "https://objects.githubusercontent.com/y?z=1", false);
        assert_eq!(r.unwrap(), "https://objects.githubusercontent.com/y?z=1");
        assert_eq!(resolve_redirect("https://a.example/x/y", "/z", false).unwrap(), "https://a.example/z");
        assert_eq!(resolve_redirect("https://a.example/x/y", "z", false).unwrap(), "https://a.example/x/z");
        assert!(resolve_redirect("https://a.example/x", "http://evil.example/x", false).is_err());
        assert!(resolve_redirect("https://a.example/x", "ftp://evil.example/x", false).is_err());
        assert!(resolve_redirect("http://127.0.0.1:1/x", "/y", true).is_ok());
    }

    #[test]
    fn plain_http_is_refused_by_download() {
        let dir = scratch("http");
        let mut calls = 0;
        let r = download("http://example.com/x", &dir.join("x"), 0, &mut |_| calls += 1);
        assert!(r.is_err());
        assert!(!dir.join("x").exists());
        assert_eq!(calls, 0);
    }

    #[test]
    fn progress_follows_the_bytes() {
        let data = vec![7u8; 600_000];
        let mut out: Vec<u8> = vec![];
        let mut seen: Vec<f64> = vec![];
        let n = copy_with_progress(&mut &data[..], &mut out, 600_000, &mut |f| seen.push(f)).unwrap();
        assert_eq!(n, 600_000);
        assert_eq!(out.len(), 600_000);
        assert!(seen.windows(2).all(|w| w[0] <= w[1]));
        assert_eq!(*seen.last().unwrap(), 1.0);
        let mut none = 0;
        copy_with_progress(&mut &data[..], &mut Vec::new(), 0, &mut |_| none += 1).unwrap();
        assert_eq!(none, 0, "unknown size: no progress");
        let mut over = vec![];
        copy_with_progress(&mut &data[..], &mut Vec::new(), 10, &mut |f| over.push(f)).unwrap();
        assert!(over.iter().all(|f| *f <= 1.0));
    }

    /// One-shot local server: answers each connection with the next canned response.
    fn serve(responses: Vec<Vec<u8>>) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let h = std::thread::spawn(move || {
            for resp in responses {
                let (mut s, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf);
                let _ = s.write_all(&resp);
            }
        });
        (format!("http://{addr}"), h)
    }

    fn ok(body: &[u8]) -> Vec<u8> {
        let mut r = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
        r.extend_from_slice(body);
        r
    }

    #[test]
    fn download_follows_a_redirect_and_reports_progress() {
        let dir = scratch("dl");
        let body = vec![5u8; 300_000];
        let redirect = b"HTTP/1.1 302 Found\r\nLocation: /real\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
        let (base, h) = serve(vec![redirect, ok(&body)]);
        let mut seen = vec![];
        let dest = dir.join("f.bin");
        download_inner(&format!("{base}/start"), &dest, 300_000, &mut |f| seen.push(f), true).unwrap();
        h.join().unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), body);
        assert_eq!(*seen.last().unwrap(), 1.0);
    }

    fn partial(body: &[u8], first: u64, total: u64) -> Vec<u8> {
        let last = first + body.len() as u64 - 1;
        let mut r = format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {first}-{last}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        r.extend_from_slice(body);
        r
    }

    #[test]
    fn a_byte_range_is_read_through_a_redirect() {
        let redirect = b"HTTP/1.1 302 Found\r\nLocation: /real\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
        let (base, h) = serve(vec![redirect, partial(b"cdef", 2, 10)]);
        let mut out = vec![];
        open_range_inner(&format!("{base}/a"), 2, 4, true).unwrap().read_to_end(&mut out).unwrap();
        h.join().unwrap();
        assert_eq!(out, b"cdef");
    }

    #[test]
    fn a_server_that_ignores_the_range_is_refused() {
        let (base, h) = serve(vec![ok(b"0123456789")]);
        assert!(open_range_inner(&format!("{base}/a"), 2, 4, true).is_err(), "a 200 would be the whole file");
        h.join().unwrap();
        let (base, h) = serve(vec![partial(b"cdef", 3, 10)]);
        assert!(open_range_inner(&format!("{base}/a"), 2, 4, true).is_err(), "another span than asked for");
        h.join().unwrap();
        assert!(open_range("http://example.com/x", 0, 4).is_err(), "https only");
        assert!(open_range("https://example.com/x", 0, 0).is_err());
    }

    #[test]
    fn content_range_is_parsed() {
        assert_eq!(parse_content_range("bytes 10-19/100"), Some((10, 19)));
        assert_eq!(parse_content_range("bytes 0-0/*"), Some((0, 0)));
        assert_eq!(parse_content_range("bytes */100"), None);
        assert_eq!(parse_content_range("items 1-2/3"), None);
    }

    #[test]
    fn a_404_fails_without_retrying_and_leaves_nothing() {
        let dir = scratch("dl404");
        let nf = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
        let (base, h) = serve(vec![nf]); // a second attempt would hang on accept(): the test would not finish
        let dest = dir.join("f.bin");
        let e = download_inner(&format!("{base}/x"), &dest, 0, &mut |_| {}, true).unwrap_err();
        h.join().unwrap();
        assert!(e.starts_with("Ma setax"));
        assert!(!dest.exists());
    }

    fn make_zip(path: &Path, entries: &[(&str, &[u8], u32)]) {
        let f = std::fs::File::create(path).unwrap();
        let mut w = zip::ZipWriter::new(f);
        for (name, data, mode) in entries {
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored)
                .unix_permissions(*mode);
            w.start_file(*name, opts).unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn unzip_extracts_and_keeps_exec_bits() {
        let dir = scratch("unzip");
        let z = dir.join("a.zip");
        make_zip(&z, &[("deno", b"bin", 0o755), ("sub/readme.txt", b"hi", 0o644)]);
        let out = dir.join("out");
        unzip(&z, &out).unwrap();
        assert_eq!(std::fs::read(out.join("deno")).unwrap(), b"bin");
        assert_eq!(std::fs::read(out.join("sub/readme.txt")).unwrap(), b"hi");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(out.join("deno")).unwrap().permissions().mode() & 0o777, 0o755);
            assert_eq!(std::fs::metadata(out.join("sub/readme.txt")).unwrap().permissions().mode() & 0o111, 0);
        }
        unzip(&z, &out).unwrap(); // again: overwrites
    }

    #[test]
    fn unzip_refuses_entries_that_escape() {
        let dir = scratch("unzip-evil");
        let z = dir.join("evil.zip");
        make_zip(&z, &[("../evil.txt", b"x", 0o644)]);
        let out = dir.join("out");
        assert!(unzip(&z, &out).is_err());
        assert!(!dir.join("evil.txt").exists());
        assert!(unzip(&dir.join("missing.zip"), &out).is_err());
    }

    #[test]
    fn folders_to_allow_are_checked() {
        let dir = scratch("allow");
        assert_eq!(check_folder(&dir.to_string_lossy()).unwrap(), dir);
        assert!(check_folder("relative/path").is_err());
        assert!(check_folder("").is_err());
        let file = dir.join("f");
        std::fs::write(&file, "x").unwrap();
        assert!(check_folder(&file.to_string_lossy()).is_err(), "a file is not a folder");
        assert!(check_folder(&dir.join("nope").to_string_lossy()).is_err());
    }
}
