use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
static CANCELS: LazyLock<Mutex<HashMap<String, Arc<tokio::sync::Notify>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
struct DownloadRun(String);
impl Drop for DownloadRun {
    fn drop(&mut self) {
        CANCELS.lock().unwrap().remove(&self.0);
    }
}
#[tauri::command]
pub(crate) fn cancel_download(id: String) -> Result<(), String> {
    let jobs = CANCELS.lock().unwrap();
    let cancel = jobs.get(&id).ok_or("Id-download m’għadux għaddej.")?;
    cancel.notify_one();
    Ok(())
}
use tauri::{AppHandle, Emitter};

// ── Event payload ─────────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
pub(crate) struct YtUpdateEvent {
    pub(crate) job_id: String,
    #[serde(rename = "type")]
    pub(crate) kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) format: Option<String>,
}

// ── Tools: yt-dlp, ffmpeg and a JavaScript runtime ───────────────────────────
//
// YouTube changes every few weeks and an old yt-dlp stops working, so the app
// keeps its own copy of yt-dlp (its plain-Python file, nightly channel) in
// `<app data>/tools/` (`%LOCALAPPDATA%` on Windows) and downloads it again every day, instead of depending on whatever
// Homebrew or pip left on the computer. It is not run as a program: the standalone `yt-dlp.exe` unpacks itself into
// %TEMP% and Windows blocks that (ucrtbase.dll error), so the transcription engine (already Python) imports the file
// and runs it (`transcribe-bundle --ytdlp <file> <args>`, sidecar/ytdlp_run.py). ffmpeg comes from the transcription engine
// (imageio-ffmpeg), and Deno is downloaded next to yt-dlp when there is no
// JavaScript runtime. The system copies stay as fallbacks (on the Mac).

/// yt-dlp's plain-Python file (a zip the engine imports); the same file on both platforms.
const YTDLP_URL: &str = "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/yt-dlp";
/// File names of the app's own copies in the tools folder. The old standalone programs (`yt-dlp`, `yt-dlp.exe`)
/// are deleted when seen: nothing runs them any more.
const YTDLP_FILE: &str = "yt-dlp.pyz";
const YTDLP_LEGACY_FILES: [&str; 2] = ["yt-dlp", "yt-dlp.exe"];
const DENO_FILE: &str = if cfg!(windows) { "deno.exe" } else { "deno" };
/// How often the app's own yt-dlp checks for a new version.
const UPDATE_EVERY: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// Only one download prepares tools at a time.
static TOOLS_LOCK: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

fn deno_url() -> &'static str {
    if cfg!(windows) {
        "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip"
    } else if cfg!(target_arch = "aarch64") {
        "https://github.com/denoland/deno/releases/latest/download/deno-aarch64-apple-darwin.zip"
    } else {
        "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-apple-darwin.zip"
    }
}

fn tools_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = crate::platform::heavy_data_dir(app).ok()?.join("tools");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn emit_preparing(app: &AppHandle, id: &str, message: &str) {
    app.emit(
        "yt-update",
        YtUpdateEvent {
            job_id: id.to_string(),
            kind: "preparing".into(),
            value: None,
            path: None,
            title: None,
            message: Some(message.to_string()),
            format: None,
        },
    )
    .ok();
}

/// Download `url` to `dest` (`platform::download`), via a `.part` file so a broken download never
/// replaces a working tool.
async fn fetch(url: &str, dest: &Path) -> Result<(), String> {
    let part = dest.with_extension("part");
    let (u, p) = (url.to_string(), part.clone());
    let got = tauri::async_runtime::spawn_blocking(move || crate::platform::download(&u, &p, 0, &mut |_| {}))
        .await
        .map_err(|e| e.to_string())?;
    if let Err(e) = got {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, dest).map_err(|e| e.to_string())
}

fn make_executable(p: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755));
    }
}

/// Whether the last update check is older than `every` (or never happened).
fn check_due(stamp: &Path, every: std::time::Duration) -> bool {
    std::fs::metadata(stamp)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map_or(true, |age| age >= every)
}

/// Download yt-dlp's file again (`fetch` keeps the old one if this fails). Failures are ignored: the old copy still works.
async fn update_ytdlp(file: &Path, stamp: &Path) {
    let _ = tokio::time::timeout(std::time::Duration::from_secs(90), fetch(YTDLP_URL, file)).await;
    let _ = std::fs::write(stamp, b"");
}

/// The yt-dlp found on the computer (PATH; on the Mac also Homebrew and pip), used only when the app
/// cannot get its own copy.
async fn find_system_ytdlp() -> Option<String> {
    if let Some(p) = crate::platform::which("yt-dlp") {
        return Some(p.to_string_lossy().into_owned());
    }
    if cfg!(windows) {
        return None;
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        "/opt/homebrew/bin/yt-dlp".to_string(),
        "/usr/local/bin/yt-dlp".to_string(),
        format!("{home}/.local/bin/yt-dlp"),
        "/usr/bin/yt-dlp".to_string(),
    ];
    if let Some(c) = candidates.iter().find(|c| Path::new(c.as_str()).exists()) {
        return Some(c.clone());
    }
    // pip --user and the python.org installer use versioned folders.
    for root in [
        PathBuf::from(&home).join("Library/Python"),
        PathBuf::from("/Library/Frameworks/Python.framework/Versions"),
    ] {
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        for entry in entries.flatten() {
            let candidate = entry.path().join("bin/yt-dlp");
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    None
}

struct YtDlp {
    /// The app's own copy: yt-dlp's Python file, run by the engine. Otherwise the system program.
    path: String,
    /// The app's own copy (always current, knows every option we pass).
    managed: bool,
}

/// The process that runs yt-dlp: the transcription engine in `--ytdlp` mode for the app's own copy, the system
/// program otherwise. Both print yt-dlp's own lines.
fn ytdlp_command(app: &AppHandle, ytdlp: &YtDlp) -> Result<tokio::process::Command, String> {
    if ytdlp.managed {
        let engine: std::process::Command = crate::components::sidecar_command(app)?
            .args(["--ytdlp".to_string(), ytdlp.path.clone()])
            .into();
        Ok(tokio::process::Command::from(engine))
    } else {
        Ok(tokio::process::Command::new(&ytdlp.path))
    }
}

/// The app's own yt-dlp, downloaded on first use and again once a day; the system one when the app cannot
/// have its own (no internet, or no engine installed to run it).
async fn get_ytdlp(app: &AppHandle, id: &str) -> Result<YtDlp, String> {
    let engine_ok = crate::components::sidecar_command(app).is_ok();
    if let (true, Some(dir)) = (engine_ok, tools_dir(app)) {
        for old in YTDLP_LEGACY_FILES {
            let _ = std::fs::remove_file(dir.join(old));
        }
        let file = dir.join(YTDLP_FILE);
        let stamp = dir.join("yt-dlp.checked");
        if !file.is_file() {
            emit_preparing(app, id, "Qed inniżżel yt-dlp (darba biss)…");
            match fetch(YTDLP_URL, &file).await {
                Ok(()) => {
                    let _ = std::fs::write(&stamp, b"");
                }
                Err(e) => eprintln!("[yt] yt-dlp download failed: {e}"),
            }
        } else if check_due(&stamp, UPDATE_EVERY) {
            emit_preparing(app, id, "Qed niċċekkja għal aġġornament ta' yt-dlp…");
            update_ytdlp(&file, &stamp).await;
        }
        if file.is_file() {
            return Ok(YtDlp { path: file.to_string_lossy().into_owned(), managed: true });
        }
    }
    match find_system_ytdlp().await {
        Some(path) => Ok(YtDlp { path, managed: false }),
        None => Err("Ma stajtx inniżżel yt-dlp. Iċċekkja l-internet u erġa' pprova.".into()),
    }
}

/// Whether `name` (a file in imageio-ffmpeg's `binaries` folder) is the ffmpeg itself: "ffmpeg-macos-aarch64-v9.0"
/// on the Mac, "ffmpeg-win-x86_64-v7.1.exe" on Windows (the folder also holds `__init__.py` and a README).
fn is_ffmpeg_name(name: &str, windows: bool) -> bool {
    if !name.starts_with("ffmpeg") {
        return false;
    }
    if windows {
        name.to_lowercase().ends_with(".exe")
    } else {
        !name.ends_with(".py") && !name.ends_with(".md")
    }
}

/// The ffmpeg inside a folder of imageio-ffmpeg binaries, named for `windows` or not.
fn ffmpeg_in_for(dir: &Path, windows: bool) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_ffmpeg_name(p.file_name().and_then(|n| n.to_str()).unwrap_or(""), windows))
        .collect();
    found.sort();
    found.pop()
}

/// The ffmpeg inside a folder of imageio-ffmpeg binaries of this platform.
pub(crate) fn ffmpeg_in(dir: &Path) -> Option<PathBuf> {
    ffmpeg_in_for(dir, cfg!(windows))
}

/// The ffmpeg that ships with the transcription engine, else a system one.
async fn find_ffmpeg(app: &AppHandle) -> Option<String> {
    if let Some(p) = crate::components::engine_ffmpeg(app) {
        return Some(p.to_string_lossy().into_owned());
    }
    if let Some(p) = crate::platform::which("ffmpeg") {
        return Some(p.to_string_lossy().into_owned());
    }
    if cfg!(windows) {
        return None;
    }
    ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"]
        .iter()
        .find(|c| Path::new(c).exists())
        .map(|c| c.to_string())
}

/// A JavaScript runtime for yt-dlp's YouTube challenge solver: a Deno already on
/// the computer, else the app's own Deno (downloaded once), else (Mac) a Homebrew Node.
/// yt-dlp only looks on the PATH, and an app started from the Dock has a very
/// short PATH, so the runtime is always passed explicitly.
async fn js_runtime(app: &AppHandle, id: &str) -> Option<(&'static str, String)> {
    let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    let known: Vec<String> = if cfg!(windows) {
        vec![PathBuf::from(&home).join(".deno").join("bin").join("deno.exe").to_string_lossy().into_owned()]
    } else {
        vec!["/opt/homebrew/bin/deno".to_string(), "/usr/local/bin/deno".to_string(), format!("{home}/.deno/bin/deno")]
    };
    for p in known {
        if Path::new(&p).is_file() {
            return Some(("deno", p));
        }
    }
    if let Some(dir) = tools_dir(app) {
        let deno = dir.join(DENO_FILE);
        if !deno.is_file() {
            emit_preparing(app, id, "Qed inniżżel Deno għal YouTube (darba biss)…");
            let zip = dir.join("deno.zip");
            match fetch(deno_url(), &zip).await {
                Ok(()) => {
                    let (z, d) = (zip.clone(), dir.clone());
                    let ok = tauri::async_runtime::spawn_blocking(move || crate::platform::unzip(&z, &d))
                        .await
                        .map(|r| r.is_ok())
                        .unwrap_or(false);
                    let _ = std::fs::remove_file(&zip);
                    if ok {
                        make_executable(&deno);
                    }
                }
                Err(e) => eprintln!("[yt] deno download failed: {e}"),
            }
        }
        if deno.is_file() {
            return Some(("deno", deno.to_string_lossy().into_owned()));
        }
    }
    if cfg!(windows) {
        return None;
    }
    ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
        .iter()
        .find(|p| Path::new(p).is_file())
        .map(|p| ("node", p.to_string()))
}

/// Options that depend on the yt-dlp version: the JS runtime and, for copies
/// installed without yt-dlp's challenge-solver scripts (plain pip), permission
/// to fetch them from GitHub. The app's own copy has both; an old system copy
/// may have neither, so ask it first.
async fn runtime_args(app: &AppHandle, id: &str, ytdlp: &YtDlp) -> Vec<String> {
    let (runtimes, remote) = if ytdlp.managed {
        (true, false)
    } else {
        let mut help_cmd = tokio::process::Command::new(&ytdlp.path);
        help_cmd.arg("--help");
        crate::platform::no_window_async(&mut help_cmd);
        match help_cmd.output().await {
            Ok(out) => {
                let help = String::from_utf8_lossy(&out.stdout);
                (help.contains("--js-runtimes"), help.contains("--remote-components"))
            }
            Err(_) => (false, false),
        }
    };
    let mut args = vec![];
    if runtimes {
        if let Some((name, path)) = js_runtime(app, id).await {
            args.extend(["--js-runtimes".to_string(), format!("{name}:{path}")]);
        }
    }
    if remote {
        args.extend(["--remote-components".to_string(), "ejs:github".to_string()]);
    }
    args
}

/// The error looks like "this yt-dlp is too old for today's YouTube".
fn looks_outdated(stderr: &str) -> bool {
    let l = stderr.to_lowercase();
    l.contains("http error 403")
        || l.contains("unable to extract")
        || l.contains("n challenge")
        || l.contains("nsig")
        || l.contains("signature")
        || l.contains("only images are available")
        || l.contains("requested format is not available")
}

/// Turn yt-dlp's raw error output into a short Maltese sentence that says what to do,
/// followed by the original last error line in brackets.
fn explain_ytdlp_error(stderr: &str) -> String {
    let raw = stderr
        .lines()
        .rev()
        .find(|l| l.contains("ERROR"))
        .or_else(|| stderr.trim().lines().last())
        .unwrap_or("yt-dlp falla.")
        .trim()
        .to_string();
    let l = stderr.to_lowercase();
    // Order matters: "unable to download video data: HTTP Error 403" is YouTube
    // refusing an old yt-dlp, not a network problem.
    let hint = if l.contains("sign in to confirm") || l.contains("not a bot") {
        "YouTube qed jitlob sign-in (verifika ta' bot). Erġa' pprova aktar tard jew minn internet ieħor."
    } else if l.contains("private video")
        || l.contains("video unavailable")
        || l.contains("members-only")
    {
        "Il-video mhux disponibbli (privat, mneħħi jew għall-membri biss)."
    } else if l.contains("javascript runtime") || l.contains("no js runtime") {
        "Ma nstabx JavaScript runtime (Deno). Iċċekkja l-internet u erġa' pprova, jew installa: brew install deno."
    } else if looks_outdated(stderr) {
        "YouTube biddel xi ħaġa u yt-dlp għadu ma jlaħħaqx. L-app taġġorna yt-dlp waħedha: erġa' pprova aktar tard."
    } else if l.contains("getaddrinfo")
        || l.contains("network is unreachable")
        || l.contains("timed out")
        || l.contains("unable to download")
    {
        "Ma setax jikkonnettja ma' YouTube. Iċċekkja l-internet."
    } else {
        return raw;
    };
    format!("{hint} [{raw}]")
}

// ── Download command ──────────────────────────────────────────────────────────

enum RunError {
    Cancelled,
    Failed(String),
}

fn emit(app: &AppHandle, id: &str, format: &str, kind: &str, value: Option<f64>) {
    app.emit(
        "yt-update",
        YtUpdateEvent {
            job_id: id.to_string(),
            kind: kind.into(),
            value,
            path: None,
            title: None,
            message: None,
            format: Some(format.to_string()),
        },
    )
    .ok();
}

/// One yt-dlp run, streaming progress. Ok((path, title)) on success.
async fn run_once(
    app: &AppHandle,
    ytdlp: &YtDlp,
    args: &[String],
    id: &str,
    format: &str,
    cancel: &tokio::sync::Notify,
) -> Result<(String, String), RunError> {
    use std::process::Stdio;
    use tokio::io::{AsyncBufReadExt, BufReader};

    let mut command = ytdlp_command(app, ytdlp).map_err(RunError::Failed)?;
    crate::platform::no_window_async(&mut command);
    let mut child = command
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| RunError::Failed(format!("Ma stajtx nibda yt-dlp: {e}")))?;

    let stdout = child.stdout.take().ok_or(RunError::Failed("stdout missing".into()))?;
    let stderr = child.stderr.take().ok_or(RunError::Failed("stderr missing".into()))?;

    // Drain stderr in a background task (captures error text for final reporting)
    let mut stderr_lines = BufReader::new(stderr).lines();
    let stderr_task = tauri::async_runtime::spawn(async move {
        let mut buf = String::new();
        while let Ok(Some(line)) = stderr_lines.next_line().await {
            if !line.trim().is_empty() {
                buf.push_str(&line);
                buf.push('\n');
            }
        }
        buf
    });

    let mut stdout_lines = BufReader::new(stdout).lines();
    let mut final_path = String::new();
    let mut title = String::new();
    let stem = |p: &str| {
        Path::new(p).file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string()
    };

    loop {
        let line = tokio::select! {
            line = stdout_lines.next_line() => match line { Ok(Some(line)) => line, _ => break },
            _ = cancel.notified() => { let _ = child.kill().await; return Err(RunError::Cancelled); }
        };
        let trimmed = line.trim();
        // `--print after_move:filepath` prints the finished file on its own line.
        if Path::new(trimmed).extension().and_then(|s| s.to_str()) == Some(format) {
            final_path = trimmed.to_string();
            if title.is_empty() {
                title = stem(trimmed);
            }
        }
        // Progress: "[download]  45.2% of 142MiB ..."
        if line.starts_with("[download]") {
            let pct = line
                .split_whitespace()
                .nth(1)
                .filter(|s| s.ends_with('%'))
                .and_then(|s| s.trim_end_matches('%').parse::<f64>().ok());
            if let Some(pct) = pct {
                emit(app, id, format, "progress", Some(pct));
            }
            if let Some(p) = line.split("Destination:").nth(1) {
                title = stem(p.trim());
            }
        }
        // Conversion: "[ExtractAudio] Destination: /path/title.mp3"
        if (line.contains("[ExtractAudio]") || line.contains("[Merger]")) && line.contains("Destination:") {
            emit(app, id, format, "converting", None);
            if let Some(p) = line.split("Destination:").nth(1) {
                final_path = p.trim().to_string();
                if title.is_empty() {
                    title = stem(&final_path);
                }
            }
        }
    }

    let status = child.wait().await.map_err(|e| RunError::Failed(e.to_string()))?;
    let stderr_output = stderr_task.await.unwrap_or_default();
    if status.success() {
        Ok((final_path, title))
    } else {
        Err(RunError::Failed(stderr_output))
    }
}

/// Download media from a YouTube URL as MP4 or MP3 into output_dir.
/// Emits `yt-update` events: {type:"preparing", message} while tools are fetched
/// or updated, {type:"progress", value:0-100}, {type:"converting"},
/// {type:"done", path, title}, {type:"error", message}.
#[tauri::command]
pub(crate) async fn yt_download(
    app: AppHandle,
    url: String,
    output_dir: String,
    format: String,
    job_id: Option<String>,
) -> Result<(), String> {
    let format = format.to_lowercase();
    if !matches!(format.as_str(), "mp3" | "mp4") {
        return Err("Format mhux magħruf. Agħżel MP4 jew MP3.".into());
    }

    // P1-7 / SEC-1: this command spawns yt-dlp directly (outside the Tauri shell
    // allowlist), so validate the webview-supplied inputs before use.
    // URL must be a plain http(s) YouTube link; output_dir must be an existing dir.
    //
    // IMPORTANT: this must be a real host comparison, not a substring check.
    // `url_l.contains("youtube.com")` would also match
    // "https://youtube.com.attacker.example/x" or
    // "https://attacker.example/?x=youtube.com", letting an attacker point
    // yt-dlp at an arbitrary site. Parse the URL and compare the actual host.
    const ALLOWED_YT_HOSTS: [&str; 3] = ["youtube.com", "youtu.be", "music.youtube.com"];
    let parsed = url::Url::parse(url.trim())
        .map_err(|_| "URL invalida. Daħħal link ta' YouTube (https://…).".to_string())?;
    let scheme_ok = matches!(parsed.scheme(), "http" | "https");
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    let yt_ok = ALLOWED_YT_HOSTS
        .iter()
        .any(|h| host == *h || host.ends_with(format!(".{h}").as_str()));
    if !scheme_ok || !yt_ok {
        return Err("URL invalida. Daħħal link ta' YouTube (https://…).".into());
    }
    if !Path::new(&output_dir).is_dir() {
        return Err("Il-folder tal-output ma jeżistix.".into());
    }

    let id = job_id.unwrap_or_else(|| format!("yt-{}", std::process::id()));
    // Registered before the tools are prepared: a cancel pressed meanwhile is
    // remembered by the Notify and stops the download as soon as it starts.
    let cancel = Arc::new(tokio::sync::Notify::new());
    CANCELS.lock().unwrap().insert(id.clone(), cancel.clone());
    let _guard = DownloadRun(id.clone());

    let (ytdlp, mut args) = {
        let _tools = TOOLS_LOCK.lock().await;
        let ytdlp = get_ytdlp(&app, &id).await?;
        let mut args: Vec<String> = vec![
            "--newline".into(),
            "--no-warnings".into(),
            "--print".into(),
            "after_move:filepath".into(),
            "-o".into(),
            Path::new(&output_dir).join("%(title)s.%(ext)s").to_string_lossy().into_owned(),
        ];
        if format == "mp3" {
            args.extend(["-x", "--audio-format", "mp3", "--audio-quality", "192K"].map(String::from));
        } else {
            args.extend(
                [
                    "-f",
                    "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
                    "--merge-output-format",
                    "mp4",
                    "--remux-video",
                    "mp4",
                ]
                .map(String::from),
            );
        }
        if let Some(ff) = find_ffmpeg(&app).await {
            args.extend(["--ffmpeg-location".to_string(), ff]);
        }
        args.extend(runtime_args(&app, &id, &ytdlp).await);
        (ytdlp, args)
    };
    // M8: Prepend `--` so a URL beginning with `-` is not parsed as an option
    // by yt-dlp (argument injection guard).
    args.push("--".into());
    args.push(url.clone());

    let mut result = run_once(&app, &ytdlp, &args, &id, &format, &cancel).await;
    // YouTube broke this version: update the app's copy now (not tomorrow) and try once more.
    if let Err(RunError::Failed(err)) = &result {
        if ytdlp.managed && looks_outdated(err) {
            if let Some(dir) = tools_dir(&app) {
                emit_preparing(&app, &id, "Qed naġġorna yt-dlp u nerġa' nipprova…");
                let _tools = TOOLS_LOCK.lock().await;
                update_ytdlp(Path::new(&ytdlp.path), &dir.join("yt-dlp.checked")).await;
                result = run_once(&app, &ytdlp, &args, &id, &format, &cancel).await;
            }
        }
    }

    match result {
        Ok((mut final_path, title)) => {
            if final_path.is_empty() && !title.is_empty() {
                final_path = Path::new(&output_dir).join(format!("{title}.{format}")).to_string_lossy().into_owned();
            }
            app.emit(
                "yt-update",
                YtUpdateEvent {
                    job_id: id.clone(),
                    kind: "done".into(),
                    value: None,
                    path: Some(final_path),
                    title: Some(title),
                    message: None,
                    format: Some(format),
                },
            )
            .ok();
            Ok(())
        }
        Err(RunError::Cancelled) => Err("Id-download ġie kkanċellat. Il-files lesti nżammu.".into()),
        Err(RunError::Failed(err)) if err.trim().is_empty() => {
            Err("yt-dlp falla. Ikkuntrolla li l-URL hija korretta.".into())
        }
        Err(RunError::Failed(err)) => Err(explain_ytdlp_error(&err)),
    }
}

// ── Song search ───────────────────────────────────────────────────────────────

/// One search hit, as the interface shows it.
#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct YtSearchResult {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) channel: String,
    /// 0 when YouTube gives no length (a live stream).
    pub(crate) duration_s: u32,
    pub(crate) thumbnail: String,
    pub(crate) url: String,
}

/// yt-dlp's `--flat-playlist -J` output → results. Entries without an id are skipped.
fn parse_search(json: &str) -> Result<Vec<YtSearchResult>, String> {
    let root: serde_json::Value =
        serde_json::from_str(json).map_err(|_| "Ma fhimtx it-tweġiba ta' yt-dlp.".to_string())?;
    let entries = root.get("entries").and_then(|e| e.as_array()).cloned().unwrap_or_default();
    let text = |v: &serde_json::Value, k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let mut out = Vec::new();
    for e in &entries {
        let id = text(e, "id");
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            continue;
        }
        let channel = [text(e, "channel"), text(e, "uploader")]
            .into_iter()
            .find(|c| !c.is_empty())
            .unwrap_or_default();
        let thumbnail = e
            .get("thumbnails")
            .and_then(|t| t.as_array())
            .and_then(|t| t.last())
            .map(|t| text(t, "url"))
            .filter(|u| u.starts_with("https://"))
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"));
        let listed = text(e, "url");
        let url = if listed.starts_with("https://www.youtube.com/") || listed.starts_with("https://youtu.be/") {
            listed
        } else {
            format!("https://www.youtube.com/watch?v={id}")
        };
        let duration_s = e.get("duration").and_then(|d| d.as_f64()).map(|d| d.max(0.0).round() as u32).unwrap_or(0);
        out.push(YtSearchResult { title: text(e, "title"), id, channel, duration_s, thumbnail, url });
    }
    Ok(out)
}

/// yt-dlp for a search: the app's own file as it is, without waiting for a daily update (that runs in the
/// background after the search, `update_in_background`). Only when there is no file yet (first use, or no
/// engine) does it go through `get_ytdlp`, which downloads or looks for a system copy.
async fn get_ytdlp_for_search(app: &AppHandle, id: &str) -> Result<YtDlp, String> {
    if crate::components::sidecar_command(app).is_ok() {
        if let Some(dir) = tools_dir(app) {
            let file = dir.join(YTDLP_FILE);
            if file.is_file() {
                return Ok(YtDlp { path: file.to_string_lossy().into_owned(), managed: true });
            }
        }
    }
    let _tools = TOOLS_LOCK.lock().await;
    get_ytdlp(app, id).await
}

/// The daily update of the app's yt-dlp when it is due, done without anyone waiting for it.
fn update_in_background(app: &AppHandle) {
    let Some(dir) = tools_dir(app) else { return };
    let (file, stamp) = (dir.join(YTDLP_FILE), dir.join("yt-dlp.checked"));
    if !file.is_file() || !check_due(&stamp, UPDATE_EVERY) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let _tools = TOOLS_LOCK.lock().await;
        if check_due(&stamp, UPDATE_EVERY) {
            update_ytdlp(&file, &stamp).await;
        }
    });
}

/// Get the search ready before the first search: yt-dlp downloaded, unpacked and loaded once (so the
/// next run starts from cached bytecode and a warm disk cache), the daily update done. Silent: the interface
/// shows nothing for it, and every failure is ignored (the search itself reports real problems).
#[tauri::command]
pub(crate) async fn yt_warm(app: AppHandle) {
    let id = "yt-search";
    let ytdlp = {
        let _tools = TOOLS_LOCK.lock().await;
        match get_ytdlp(&app, id).await {
            Ok(y) => y,
            Err(_) => return,
        }
    };
    if let Ok(mut cmd) = ytdlp_command(&app, &ytdlp) {
        cmd.arg("--version").kill_on_drop(true);
        crate::platform::no_window_async(&mut cmd);
        let _ = tokio::time::timeout(std::time::Duration::from_secs(60), cmd.output()).await;
    }
}

/// Search YouTube for a song (no API key: yt-dlp's `ytsearchN:`). The query is user text, so it is
/// cleaned of control characters and passed as one element of an argument array, never through a shell.
/// A search needs no JavaScript runtime (a flat search is one request), so no Deno is looked up or downloaded.
#[tauri::command]
pub(crate) async fn yt_search(app: AppHandle, query: String, limit: Option<u8>) -> Result<Vec<YtSearchResult>, String> {
    let q: String = query.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    if q.is_empty() {
        return Err("Ikteb isem ta' kanzunetta biex tfittex.".into());
    }
    if q.chars().count() > 200 {
        return Err("It-test tal-ħarsa huwa twil wisq.".into());
    }
    let limit = limit.unwrap_or(5).clamp(1, 10);
    let id = "yt-search";
    let ytdlp = get_ytdlp_for_search(&app, id).await?;
    let args = vec![
        "--flat-playlist".to_string(),
        "-J".to_string(),
        "--no-warnings".to_string(),
        format!("ytsearch{limit}:{q}"),
    ];
    let mut search = ytdlp_command(&app, &ytdlp)?;
    search.args(&args).kill_on_drop(true);
    crate::platform::no_window_async(&mut search);
    let run = search.output();
    let out = tokio::time::timeout(std::time::Duration::from_secs(45), run)
        .await
        .map_err(|_| "Il-fittxija damet wisq. Iċċekkja l-internet u erġa' pprova.".to_string())?
        .map_err(|e| format!("Ma stajtx nibda yt-dlp: {e}"))?;
    if ytdlp.managed {
        update_in_background(&app);
    }
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(if err.trim().is_empty() { "yt-dlp falla.".to_string() } else { explain_ytdlp_error(&err) });
    }
    parse_search(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_403_is_an_outdated_ytdlp_not_a_network_problem() {
        let e = "ERROR: unable to download video data: HTTP Error 403: Forbidden";
        assert!(looks_outdated(e));
        assert!(explain_ytdlp_error(e).starts_with("YouTube biddel"));
    }

    #[test]
    fn errors_get_the_right_hint() {
        assert!(explain_ytdlp_error("ERROR: [youtube] x: Private video").starts_with("Il-video mhux"));
        assert!(explain_ytdlp_error("ERROR: Sign in to confirm you're not a bot").starts_with("YouTube qed jitlob"));
        assert!(explain_ytdlp_error("ERROR: [Errno 8] getaddrinfo failed").starts_with("Ma setax"));
        assert!(explain_ytdlp_error("WARNING: n challenge solving failed\nERROR: Requested format is not available")
            .starts_with("YouTube biddel"));
        assert_eq!(explain_ytdlp_error("ERROR: something new"), "ERROR: something new");
    }

    #[test]
    fn finds_the_imageio_ffmpeg_binary() {
        let d = std::env::temp_dir().join(format!("banditur-ff-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for f in ["__init__.py", "README.md"] {
            std::fs::write(d.join(f), "").unwrap();
        }
        assert_eq!(ffmpeg_in(&d), None);
        std::fs::write(d.join("ffmpeg-macos-aarch64-v9.0"), "").unwrap();
        assert_eq!(ffmpeg_in_for(&d, false), Some(d.join("ffmpeg-macos-aarch64-v9.0")));
        assert_eq!(ffmpeg_in_for(&d, true), None, "no .exe here");
        std::fs::write(d.join("ffmpeg-win-x86_64-v7.1.exe"), "").unwrap();
        assert_eq!(ffmpeg_in_for(&d, true), Some(d.join("ffmpeg-win-x86_64-v7.1.exe")));
        assert!(ffmpeg_in(&d).is_some());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn ffmpeg_names_per_platform() {
        assert!(is_ffmpeg_name("ffmpeg-macos-aarch64-v9.0", false));
        assert!(!is_ffmpeg_name("ffmpeg_helper.py", false));
        assert!(!is_ffmpeg_name("ffmpeg.md", false));
        assert!(!is_ffmpeg_name("__init__.py", false));
        assert!(is_ffmpeg_name("ffmpeg-win-x86_64-v7.1.exe", true));
        assert!(is_ffmpeg_name("ffmpeg.EXE", true));
        assert!(!is_ffmpeg_name("ffmpeg-win-x86_64-v7.1", true));
        assert!(!is_ffmpeg_name("README.md", true));
        assert!(!is_ffmpeg_name("ffprobe.exe", true));
    }

    #[test]
    fn tool_urls_and_names() {
        assert!(YTDLP_URL.starts_with("https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/yt-dlp"));
        assert!(deno_url().starts_with("https://github.com/denoland/deno/releases/latest/download/deno-"));
        assert!(deno_url().ends_with(if cfg!(windows) { "deno-x86_64-pc-windows-msvc.zip" } else { ".zip" }));
        assert!(YTDLP_URL.ends_with("/yt-dlp"), "the plain-Python file, not yt-dlp.exe or yt-dlp_macos");
        assert!(!YTDLP_FILE.ends_with(".exe") && !YTDLP_LEGACY_FILES.contains(&YTDLP_FILE));
        assert_eq!(DENO_FILE.ends_with(".exe"), cfg!(windows));
    }

    #[test]
    fn update_check_is_due_without_a_stamp() {
        let p = std::env::temp_dir().join(format!("banditur-stamp-{}", std::process::id()));
        let _ = std::fs::remove_file(&p);
        assert!(check_due(&p, UPDATE_EVERY));
        std::fs::write(&p, "").unwrap();
        assert!(!check_due(&p, UPDATE_EVERY));
        assert!(check_due(&p, std::time::Duration::ZERO));
    }

    #[test]
    fn search_json_maps_to_results() {
        let json = r#"{"_type":"playlist","entries":[
            {"id":"abc123XYZ_-","title":"Kanzunetta","channel":"Il-Kanal","duration":212.0,
             "thumbnails":[{"url":"https://i.ytimg.com/a.jpg"},{"url":"https://i.ytimg.com/b.jpg"}],
             "url":"https://www.youtube.com/watch?v=abc123XYZ_-"},
            {"id":"live00000aa","title":"Live","uploader":"Xi Ħadd","duration":null},
            {"title":"no id"},
            {"id":"bad id!","title":"unsafe id"}
        ]}"#;
        let r = parse_search(json).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].id, "abc123XYZ_-");
        assert_eq!(r[0].channel, "Il-Kanal");
        assert_eq!(r[0].duration_s, 212);
        assert_eq!(r[0].thumbnail, "https://i.ytimg.com/b.jpg");
        assert_eq!(r[0].url, "https://www.youtube.com/watch?v=abc123XYZ_-");
        assert_eq!(r[1].channel, "Xi Ħadd");
        assert_eq!(r[1].duration_s, 0);
        assert_eq!(r[1].thumbnail, "https://i.ytimg.com/vi/live00000aa/mqdefault.jpg");
        assert_eq!(r[1].url, "https://www.youtube.com/watch?v=live00000aa");
    }

    #[test]
    fn search_json_without_entries_is_empty_and_garbage_is_an_error() {
        assert!(parse_search(r#"{"entries":[]}"#).unwrap().is_empty());
        assert!(parse_search("{}").unwrap().is_empty());
        assert!(parse_search("not json").is_err());
    }
}
