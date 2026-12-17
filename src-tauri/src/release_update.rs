//! In-app updates from GitHub releases (Settings → Aġġornamenti). Works on any Mac or Windows PC: no clone, no toolchain.
//!
//! A tag `vX.Y.Z` makes `.github/workflows/release.yml` build and publish the assets: `ui.zip` (shared), for the Mac
//! `engine.zip`, `Banditur.app.zip` and `manifest.json`, for Windows `engine-windows-x86_64.zip`,
//! `Banditur-setup-windows-x86_64.exe` and `manifest-windows-x86_64.json` (version, notes, and per piece a fingerprint,
//! asset name, size and SHA-256; see `scripts/release-pack.mjs`). The manifest is chosen by `platform::platform_id()`. This module reads the manifest of the latest release, compares it
//! with `<components>/pieces.json` (the fingerprints of what is installed here; `build:local` writes it too),
//! and downloads only the pieces that differ:
//!   * engine and interface are extracted into `<components>/{engine,ui}/<n>/` and switched on through
//!     `installed.json`, like `scripts/lib/components.mjs` does; the interface reloads without a restart;
//!   * the app core is staged in `<components>/staged-app/` together with `pieces.next.json`; `update_restart`
//!     then starts a small detached shell script that waits for this process, swaps the bundle, writes the
//!     result and reopens the app. Until then the running app is untouched, so a failed download changes nothing.
//!     On Windows the core is the NSIS installer, staged as `staged-app/Banditur-setup.exe` (+ its size and
//!     checksum); the detached PowerShell helper waits for this process, runs it with `/S` (per-user, silent),
//!     writes the same result file and starts the app again.
//! Integrity is the SHA-256 in the manifest (it protects against a damaged download, not against someone who
//! can publish releases). See README → Build internals → In-app updates and DECISIONS.md (2026-12-01).
use crate::engine_delta;
use crate::models;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const REPO: &str = "Jacques-X/Banditur";
const LATEST_DOWNLOAD: &str = "https://github.com/Jacques-X/Banditur/releases/latest/download";
const BETA_DOWNLOAD: &str = "https://github.com/Jacques-X/Banditur/releases/download/beta";
const SUPPORTED_SCHEMA: u32 = 1;
/// The running app's version (Cargo.toml, kept equal to tauri.conf.json and package.json).
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

const OFFLINE: &str = "Ma stajtx nilħaq GitHub. Iċċekkja l-internet.";
const NO_RELEASE: &str = "Għad m'hemm ebda verżjoni ppubblikata fuq GitHub.";
const BAD_MANIFEST: &str = "L-informazzjoni tal-aġġornament ma nfehmitx. Erġa' pprova aktar tard.";
const NEWER_SCHEMA: &str = "Dan l-aġġornament jeħtieġ verżjoni aktar ġdida ta' Banditur. Installa l-aħħar app minn GitHub.";
const BUSY: &str = "Aġġornament ieħor diġà għaddej.";
const UP_TO_DATE: &str = "Diġà imġedded.";
const NOT_BUNDLE: &str = "L-app mhix qed taħdem minn Banditur.app, għalhekk ma tistax taġġorna ruħha hawn.";
const NOT_INSTALLED: &str = "L-app mhix qed taħdem minn verżjoni installata, għalhekk ma tistax taġġorna ruħha hawn.";
const NOTHING_STAGED: &str = "M'hemm ebda app ġdida lesta biex tinbidel. Agħfas Aġġorna mill-ġdid.";
const BAD_PIECE: &str = "Il-fajl imniżżel ma fihx dak li kien mistenni. Erġa' pprova.";
const UNZIP_FAILED: &str = "Ma stajtx niftaħ il-fajl imniżżel. Erġa' pprova.";

/// An engine file list above this is not believed (the real one is a few hundred KB).
const MAX_LIST_BYTES: u64 = 16 * 1024 * 1024;
/// A delta that would still fetch this share (in tenths) of the zip is not worth the many requests: take the zip.
const DELTA_WORTH_TENTHS: u64 = 7;

const STAGED: &str = "staged-app";
const PIECES: &str = "pieces.json";
const PIECES_NEXT: &str = "pieces.next.json";
const RESULT: &str = "update-result.json";
/// Windows: the staged installer and, beside it, `{ sha256, bytes }` of what was downloaded.
const INSTALLER: &str = "Banditur-setup.exe";
const INSTALLER_META: &str = "Banditur-setup.exe.json";

/// An install is running (one at a time).
static INSTALLING: AtomicBool = AtomicBool::new(false);

// ── Types ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct PieceInfo {
    fingerprint: String,
    asset: String,
    bytes: u64,
    sha256: String,
    /// The engine's file list (delta updates), when the release has one. Other pieces never carry it.
    files: Option<ListRef>,
}

/// The engine file list asset: `engine-files.json` (see `engine_delta.rs`).
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct ListRef {
    asset: String,
    bytes: u64,
    sha256: String,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct Pieces {
    ui: PieceInfo,
    core: PieceInfo,
    engine: PieceInfo,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Manifest {
    schema: u32,
    version: String,
    tag: String,
    core_api: u32,
    notes: String,
    pieces: Pieces,
    /// The release the assets actually live on: a beta manifest's tag is `vX.Y.Z-beta.N` but its assets are on
    /// the rolling `beta` pre-release. Set by `fetch_manifest`; empty means the tag itself.
    #[serde(skip)]
    download_tag: String,
}

impl Manifest {
    /// Asset URL for this manifest: the rolling release's assets when fetched on the beta channel, the tag's
    /// otherwise.
    pub(crate) fn asset_url(&self, asset: &str) -> String {
        models::asset_url(REPO, if self.download_tag.is_empty() { &self.tag } else { &self.download_tag }, asset)
    }
}

/// `pieces.json`: the version and the fingerprints of what is installed on this Mac. Empty = unknown.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Recorded {
    version: String,
    ui: String,
    core: String,
    engine: String,
}

/// Which pieces an update would download.
#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize)]
pub(crate) struct Changed {
    ui: bool,
    core: bool,
    engine: bool,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    /// The app runs from a .app bundle (Mac) or an installed location (Windows), so it can replace itself (false in `tauri dev`).
    configured: bool,
    current: String,
    latest: Option<String>,
    notes: String,
    available: bool,
    pieces: Changed,
    /// Download size of the pieces to fetch.
    bytes: u64,
    /// A new app is staged and waits for a restart.
    pending: bool,
    /// An install is running now.
    busy: bool,
    fetch_error: Option<String>,
    last_result: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Outcome {
    /// The app core changed: `update_restart` must follow.
    restart: bool,
    /// The interface changed: reload it (when no restart follows).
    ui: bool,
}

// ── Pure helpers (tested below) ───────────────────────────────────────────────

/// "2.4.0" (optionally "v2.4.0" or "2.4.0-rc1") → (2, 4, 0). Exactly three numbers.
pub(crate) fn parse_version(s: &str) -> Option<(u32, u32, u32)> {
    let core = s.trim().trim_start_matches('v');
    let core = core.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let a = parts.next()?.parse().ok()?;
    let b = parts.next()?.parse().ok()?;
    let c = parts.next()?.parse().ok()?;
    parts.next().is_none().then_some((a, b, c))
}

/// Like `parse_version` but keeping the pre-release suffix: "2.8.0" → ((2, 8, 0), ""),
/// "2.8.0-beta.1" → ((2, 8, 0), "beta.1"). Unparseable → None.
pub(crate) fn parse_version_full(s: &str) -> Option<((u32, u32, u32), String)> {
    let core = s.trim().trim_start_matches('v');
    let (numbers, suffix) = match core.find(['-', '+']) {
        Some(i) => (&core[..i], &core[i + 1..]),
        None => (core, ""),
    };
    let mut it = numbers.split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next()?.parse().ok()?;
    let c = it.next()?.parse().ok()?;
    it.next().is_none().then_some(((a, b, c), suffix.to_string()))
}

/// Two texts compared naturally: runs of digits compare as numbers ("beta.10" after "beta.9"),
/// the other characters as themselves.
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let (x, y): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let (mut i, mut j) = (0, 0);
    loop {
        if i >= x.len() && j >= y.len() { return std::cmp::Ordering::Equal; }
        if i >= x.len() { return std::cmp::Ordering::Less; }
        if j >= y.len() { return std::cmp::Ordering::Greater; }
        if x[i].is_ascii_digit() && y[j].is_ascii_digit() {
            let mut na = 0u64;
            while i < x.len() && x[i].is_ascii_digit() { na = na.saturating_mul(10) + u64::from(x[i] as u32 - u32::from('0')); i += 1; }
            let mut nb = 0u64;
            while j < y.len() && y[j].is_ascii_digit() { nb = nb.saturating_mul(10) + u64::from(y[j] as u32 - u32::from('0')); j += 1; }
            match na.cmp(&nb) {
                std::cmp::Ordering::Equal => {}
                other => return other,
            }
        } else {
            match x[i].cmp(&y[j]) {
                std::cmp::Ordering::Equal => { i += 1; j += 1; }
                other => return other,
            }
        }
    }
}

/// The order of two parsed versions: the numbers first; then no suffix beats the same numbers with
/// one, and two suffixes compare naturally.
fn version_cmp(a: ((u32, u32, u32), String), b: ((u32, u32, u32), String)) -> std::cmp::Ordering {
    match a.0.cmp(&b.0) {
        std::cmp::Ordering::Equal => match (a.1.is_empty(), b.1.is_empty()) {
            (true, true) => std::cmp::Ordering::Equal,
            (true, false) => std::cmp::Ordering::Greater,
            (false, true) => std::cmp::Ordering::Less,
            (false, false) => natural_cmp(&a.1, &b.1),
        },
        other => other,
    }
}

/// `latest` is a real, higher version than `current` (suffix-aware: 2.8.0 beats 2.8.0-beta.1,
/// 2.8.0-beta.2 beats 2.8.0-beta.1, and 2.8.1-beta.1 beats 2.8.0). A version that does not parse
/// is never newer.
pub(crate) fn version_newer(latest: &str, current: &str) -> bool {
    match (parse_version_full(latest), parse_version_full(current)) {
        (Some(l), Some(c)) => version_cmp(l, c) == std::cmp::Ordering::Greater,
        (Some(_), None) => true,
        _ => false,
    }
}

/// The version this Mac has: the running app, or what `pieces.json` recorded when that is newer.
pub(crate) fn effective_current(app: &str, recorded: &str) -> String {
    if version_newer(recorded, app) {
        recorded.to_string()
    } else {
        app.to_string()
    }
}

/// The release version `pieces.json` recorded for the installed interface ("" when unknown).
pub(crate) fn recorded_version(base: &Path) -> String {
    read_recorded(&base.join(PIECES)).version
}

/// An interface installed under `<components>/ui/` was put there by a release older than the running app (an app
/// downloaded by hand over an older install, or a reinstall): the app's own embedded interface is the newer one, so the
/// installed one must not shadow it. Unknown (no record) counts as older.
pub(crate) fn installed_ui_is_older_than_app(app: &str, recorded: &str) -> bool {
    version_newer(app, recorded)
}

/// Keep only digits and dots (the version goes to a shell script as an argument).
pub(crate) fn sanitize_version(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect()
}

fn valid_piece(p: &PieceInfo) -> bool {
    models::safe_name(&p.asset)
        && p.bytes > 0
        && p.sha256.len() == 64
        && p.sha256.chars().all(|c| c.is_ascii_hexdigit())
        && !p.fingerprint.is_empty()
}

/// The engine's file list reference, when it is well formed (a bad one means "no delta", never a bad manifest).
pub(crate) fn list_ref(p: &PieceInfo) -> Option<&ListRef> {
    p.files
        .as_ref()
        .filter(|f| models::safe_name(&f.asset) && f.bytes > 0 && f.bytes <= MAX_LIST_BYTES && f.sha256.len() == 64 && f.sha256.chars().all(|c| c.is_ascii_hexdigit()))
}

pub(crate) fn parse_manifest(text: &str) -> Result<Manifest, String> {
    let m: Manifest = serde_json::from_str(text).map_err(|_| BAD_MANIFEST.to_string())?;
    if m.schema > SUPPORTED_SCHEMA {
        return Err(NEWER_SCHEMA.to_string());
    }
    if m.schema == 0
        || parse_version(&m.version).is_none()
        || !models::safe_name(&m.tag)
        || ![&m.pieces.ui, &m.pieces.core, &m.pieces.engine].into_iter().all(valid_piece)
    {
        return Err(BAD_MANIFEST.to_string());
    }
    Ok(m)
}

pub(crate) fn parse_recorded(text: &str) -> Recorded {
    serde_json::from_str(text).unwrap_or_default()
}

/// Pieces whose manifest fingerprint differs from the recorded one (never recorded = different). The engine
/// is also needed when none is installed.
pub(crate) fn changed_pieces(m: &Manifest, rec: &Recorded, engine_installed: bool) -> Changed {
    Changed {
        ui: m.pieces.ui.fingerprint != rec.ui,
        core: m.pieces.core.fingerprint != rec.core,
        engine: m.pieces.engine.fingerprint != rec.engine || !engine_installed,
    }
}

/// What to fetch from the release `m`, or None when nothing is due. A newer release brings every piece that
/// differs. The same release still brings the engine when it is missing (an app installed by hand from the Releases page
/// has no engine yet) or is not this release's (an older one left in the components folder: the app's new commands
/// would not exist in it), and only that.
pub(crate) fn wanted_pieces(m: &Manifest, rec: &Recorded, current: &str, engine_installed: bool) -> Option<Changed> {
    if version_newer(&m.version, current) {
        return Some(changed_pieces(m, rec, engine_installed));
    }
    let same = parse_version(&m.version).is_some() && parse_version(&m.version) == parse_version(current);
    let engine_due = !engine_installed || m.pieces.engine.fingerprint != rec.engine;
    (same && engine_due).then_some(Changed { ui: false, core: false, engine: true })
}

pub(crate) fn download_bytes(m: &Manifest, c: &Changed) -> u64 {
    (if c.ui { m.pieces.ui.bytes } else { 0 })
        + (if c.core { m.pieces.core.bytes } else { 0 })
        + (if c.engine { m.pieces.engine.bytes } else { 0 })
}

/// The next folder number: above every numbered folder and above the recorded one.
pub(crate) fn next_slot(names: &[String], recorded: Option<u64>) -> u64 {
    names.iter().filter_map(|n| n.parse::<u64>().ok()).chain(recorded).max().unwrap_or(0) + 1
}

/// Folder names to delete: everything but the current and the previous version (also stray `.partial`).
pub(crate) fn prune_names(names: &[String], current: &str, previous: Option<&str>) -> Vec<String> {
    names
        .iter()
        .filter(|n| n.as_str() != current && Some(n.as_str()) != previous)
        .cloned()
        .collect()
}

/// A new app is waiting: staged and recorded, and newer than what runs.
pub(crate) fn is_pending(next: &Recorded, staged_ok: bool, current: &str) -> bool {
    staged_ok && version_newer(&next.version, current)
}

/// `/Applications/Banditur.app/Contents/MacOS/banditur` → `/Applications/Banditur.app`.
pub(crate) fn bundle_from_exe(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|p| p.extension().and_then(|e| e.to_str()) == Some("app"))
        .map(|p| p.to_path_buf())
}

/// The manifest for `platform` (a platform id) on a channel: "beta" reads the rolling pre-release,
/// any other value the latest release (the Mac's name is the one Macs on 2.4.x read).
pub(crate) fn manifest_url(platform: &str, channel: &str) -> String {
    let name = if platform == "windows-x86_64" { "manifest-windows-x86_64.json" } else { "manifest.json" };
    let base = if channel == "beta" { BETA_DOWNLOAD } else { LATEST_DOWNLOAD };
    format!("{base}/{name}")
}

/// Can this exe replace itself? Mac: it runs from a `.app`. Windows: it is not a build of a development checkout
/// (`...\target\debug\...` or `...\target\release\...`; the NSIS install is under `%LOCALAPPDATA%`).
pub(crate) fn installed_location(exe: &Path, windows: bool) -> bool {
    if !windows {
        return bundle_from_exe(exe).is_some();
    }
    let text = exe.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let parts: Vec<&str> = text.split('/').filter(|p| !p.is_empty()).collect();
    let dev = parts.windows(2).any(|w| w[0] == "target" && (w[1] == "debug" || w[1] == "release"));
    !dev && text.ends_with(".exe")
}

/// What is written beside the staged installer.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct StagedMeta {
    sha256: String,
    bytes: u64,
}

/// The staged installer is usable: its record is well formed and the file has the recorded size (`file_len`; None = no
/// file). The checksum itself is verified again right before the helper starts.
pub(crate) fn staged_meta_ok(meta_text: &str, file_len: Option<u64>) -> bool {
    let Ok(m) = serde_json::from_str::<StagedMeta>(meta_text) else { return false };
    m.bytes > 0 && m.sha256.len() == 64 && m.sha256.chars().all(|c| c.is_ascii_hexdigit()) && file_len == Some(m.bytes)
}

/// `'text'` for PowerShell: single quotes inside are doubled, so nothing in `s` can end the string.
pub(crate) fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Where Windows PowerShell lives (`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`), else the bare name.
pub(crate) fn powershell_path(system_root: Option<&std::ffi::OsStr>) -> PathBuf {
    match system_root {
        Some(root) if !root.is_empty() => {
            Path::new(root).join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe")
        }
        _ => PathBuf::from("powershell.exe"),
    }
}

// ── Files ─────────────────────────────────────────────────────────────────────

fn base_of(app: &AppHandle) -> Result<PathBuf, String> {
    crate::components::components_base_for(&app.config().identifier)
        .ok_or_else(|| "Ma nstabx il-folder tal-komponenti.".to_string())
}

fn read_recorded(path: &Path) -> Recorded {
    std::fs::read_to_string(path).map(|t| parse_recorded(&t)).unwrap_or_default()
}

/// Write JSON beside the target, then rename (never half-written).
fn write_json_atomic(path: &Path, value: &serde_json::Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, format!("{text}\n")).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn write_recorded(path: &Path, rec: &Recorded) -> Result<(), String> {
    write_json_atomic(path, &serde_json::to_value(rec).map_err(|e| e.to_string())?)
}

/// A staged app is there. Mac: `staged-app/Banditur.app/Contents/MacOS`. Windows: the installer with its record.
fn staged_ok(base: &Path) -> bool {
    if cfg!(windows) {
        staged_installer_ok(base)
    } else {
        base.join(STAGED).join("Banditur.app").join("Contents").join("MacOS").is_dir()
    }
}

/// Windows: `staged-app/Banditur-setup.exe` exists and has the size and checksum recorded when it was downloaded.
fn staged_installer_ok(base: &Path) -> bool {
    let dir = base.join(STAGED);
    let meta = std::fs::read_to_string(dir.join(INSTALLER_META)).unwrap_or_default();
    staged_meta_ok(&meta, std::fs::metadata(dir.join(INSTALLER)).ok().filter(|m| m.is_file()).map(|m| m.len()))
}

fn read_last_result(base: &Path) -> Option<serde_json::Value> {
    serde_json::from_str(&std::fs::read_to_string(base.join(RESULT)).ok()?).ok()
}

fn dir_names(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(str::to_owned))
        .collect()
}

/// `installed.json` as an object (anything else reads as empty), so other keys and their types are kept.
fn read_installed_value(base: &Path) -> serde_json::Map<String, serde_json::Value> {
    std::fs::read_to_string(base.join("installed.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn value_as_text(v: Option<&serde_json::Value>) -> Option<String> {
    match v? {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Unpack a zip: on the Mac with ditto (keeps permissions and the symlinks of a .app), elsewhere with
/// `platform::unzip`. `dest` is emptied first.
fn extract(zip: &Path, dest: &Path) -> Result<(), String> {
    let _ = std::fs::remove_dir_all(dest);
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    let ok = Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(zip)
        .arg(dest)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    #[cfg(not(target_os = "macos"))]
    let ok = crate::platform::unzip(zip, dest).is_ok();
    if !ok {
        let _ = std::fs::remove_dir_all(dest);
        return Err(UNZIP_FAILED.to_string());
    }
    Ok(())
}

/// Compare actual trees without following links. Errors or unsupported file types
/// mean "different", so they can never cause a damaged engine to be reused.
fn equivalent_trees(a: &Path, b: &Path) -> bool {
    fn compare(a: &Path, b: &Path) -> std::io::Result<bool> {
        let (ma, mb) = (std::fs::symlink_metadata(a)?, std::fs::symlink_metadata(b)?);
        let (ta, tb) = (ma.file_type(), mb.file_type());
        if ta.is_symlink() || tb.is_symlink() {
            return Ok(ta.is_symlink() && tb.is_symlink() && std::fs::read_link(a)? == std::fs::read_link(b)?);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if ma.permissions().mode() & 0o777 != mb.permissions().mode() & 0o777 { return Ok(false); }
        }
        if ta.is_file() && tb.is_file() {
            if ma.len() != mb.len() { return Ok(false); }
            return Ok(match (models::sha256_file(a), models::sha256_file(b)) {
                (Ok(left), Ok(right)) => left == right,
                _ => false,
            });
        }
        if !ta.is_dir() || !tb.is_dir() { return Ok(false); }
        let names = |p: &Path| -> std::io::Result<Vec<std::ffi::OsString>> {
            let mut entries = std::fs::read_dir(p)?.map(|e| e.map(|e| e.file_name())).collect::<std::io::Result<Vec<_>>>()?;
            entries.sort();
            Ok(entries)
        };
        let (left, right) = (names(a)?, names(b)?);
        if left != right { return Ok(false); }
        for name in left { if !compare(&a.join(&name), &b.join(&name))? { return Ok(false); } }
        Ok(true)
    }
    compare(a, b).unwrap_or(false)
}

/// Install an engine or interface zip as `<base>/<kind>/<n>/` and switch `installed.json` to it (last).
/// Older versions are pruned except the previous one, as in scripts/lib/components.mjs.
fn install_piece_dir(base: &Path, kind: &str, zip: &Path, ui_core_api: Option<u32>) -> Result<(), String> {
    install_with(base, kind, ui_core_api, &|partial| extract(zip, partial))
}

/// `install_piece_dir` with the way the folder is made left to `build(partial)`: unpacking a zip, or (engine) the delta.
/// `partial` does not exist when `build` is called; on an error it is removed and nothing else changes.
fn install_with(base: &Path, kind: &str, ui_core_api: Option<u32>, build: &dyn Fn(&Path) -> Result<(), String>) -> Result<(), String> {
    let parent = base.join(kind);
    std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let mut installed = read_installed_value(base);
    let previous = value_as_text(installed.get(kind));
    let n = next_slot(&dir_names(&parent), previous.as_deref().and_then(|p| p.parse().ok()));
    let target = parent.join(n.to_string());
    let partial = parent.join(format!("{n}.partial"));

    let _ = std::fs::remove_dir_all(&partial);
    if let Err(e) = build(&partial) {
        let _ = std::fs::remove_dir_all(&partial);
        return Err(e);
    }
    let marker = if kind == "engine" { crate::components::ENGINE_EXE } else { "index.html" };
    if !partial.join(marker).is_file() {
        let _ = std::fs::remove_dir_all(&partial);
        return Err(BAD_PIECE.to_string());
    }
    if kind == "engine" {
        if let Some(slot) = previous.as_deref().and_then(|v| v.parse::<u64>().ok()).filter(|n| *n > 0) {
            let active = parent.join(slot.to_string());
            if active.join(marker).is_file() && equivalent_trees(&partial, &active) {
                std::fs::remove_dir_all(&partial).map_err(|e| e.to_string())?;
                return Ok(()); // installed pointer and previous rollback slot stay untouched
            }
        }
    }
    if let Some(core_api) = ui_core_api {
        let meta = serde_json::json!({ "version": n.to_string(), "needsCoreApi": core_api });
        std::fs::write(partial.join("ui.json"), format!("{meta}\n")).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;

    // The engine's number is a JSON number, the interface's a string (what the Rust and Node readers expect).
    let value = if kind == "engine" { serde_json::json!(n) } else { serde_json::json!(n.to_string()) };
    installed.insert(kind.to_string(), value);
    write_json_atomic(&base.join("installed.json"), &serde_json::Value::Object(installed))?;

    let current = n.to_string();
    for name in prune_names(&dir_names(&parent), &current, previous.as_deref()) {
        let _ = std::fs::remove_dir_all(parent.join(name));
    }
    Ok(())
}

/// Unpack the app zip into `staged-app/`, replacing an older stage.
fn stage_app(base: &Path, zip: &Path) -> Result<(), String> {
    let partial = base.join(format!("{STAGED}.partial"));
    extract(zip, &partial)?;
    if !partial.join("Banditur.app").join("Contents").join("MacOS").is_dir() {
        let _ = std::fs::remove_dir_all(&partial);
        return Err(BAD_PIECE.to_string());
    }
    let staged = base.join(STAGED);
    let _ = std::fs::remove_dir_all(&staged);
    std::fs::rename(&partial, &staged).map_err(|e| e.to_string())
}

/// Windows: move the downloaded installer into `staged-app/` as `Banditur-setup.exe`, with its record, replacing an
/// older stage. `part` is already verified (size and checksum) against `info`.
fn stage_installer(base: &Path, part: &Path, info: &PieceInfo) -> Result<(), String> {
    use std::io::Read as _;
    let mut head = [0u8; 2];
    let is_exe = std::fs::File::open(part).and_then(|mut f| f.read_exact(&mut head)).is_ok() && &head == b"MZ";
    if !is_exe {
        return Err(BAD_PIECE.to_string());
    }
    let partial = base.join(format!("{STAGED}.partial"));
    let _ = std::fs::remove_dir_all(&partial);
    std::fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let staged = (|| -> Result<(), String> {
        std::fs::rename(part, partial.join(INSTALLER)).map_err(|e| e.to_string())?;
        let meta = serde_json::to_string(&StagedMeta { sha256: info.sha256.to_ascii_lowercase(), bytes: info.bytes })
            .map_err(|e| e.to_string())?;
        std::fs::write(partial.join(INSTALLER_META), format!("{meta}\n")).map_err(|e| e.to_string())?;
        let dest = base.join(STAGED);
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::rename(&partial, &dest).map_err(|e| e.to_string())
    })();
    if staged.is_err() {
        let _ = std::fs::remove_dir_all(&partial);
    }
    staged
}

// ── The manifest ──────────────────────────────────────────────────────────────

fn fetch_manifest(channel: &str) -> Result<Manifest, String> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(30)).build();
    let resp = match agent.get(&manifest_url(crate::platform::platform_id(), channel)).set("User-Agent", "Banditur").call() {
        Ok(r) => r,
        Err(ureq::Error::Status(404, _)) => return Err(NO_RELEASE.to_string()),
        Err(ureq::Error::Status(code, _)) => return Err(format!("GitHub wieġeb {code}.")),
        Err(_) => return Err(OFFLINE.to_string()),
    };
    let mut body = String::new();
    resp.into_reader().take(1 << 20).read_to_string(&mut body).map_err(|_| OFFLINE.to_string())?;
    let mut m = parse_manifest(&body)?;
    // Beta assets live on the rolling `beta` pre-release, not on the version tag's own release.
    m.download_tag = if channel == "beta" { "beta".to_string() } else { m.tag.clone() };
    Ok(m)
}

// ── Status ────────────────────────────────────────────────────────────────────

fn status_blocking(base: &Path, configured: bool, channel: &str) -> Status {
    let mut s = Status {
        configured,
        current: APP_VERSION.to_string(),
        busy: INSTALLING.load(Ordering::SeqCst),
        last_result: read_last_result(base),
        ..Default::default()
    };
    if !configured {
        return s;
    }
    let rec = read_recorded(&base.join(PIECES));
    let next = read_recorded(&base.join(PIECES_NEXT));
    s.current = effective_current(APP_VERSION, &rec.version);
    s.pending = is_pending(&next, staged_ok(base), APP_VERSION);
    match fetch_manifest(channel) {
        Ok(m) => {
            s.latest = Some(m.version.clone());
            s.notes = m.notes.clone();
            // With a new app staged, what is left to do is the restart: compare with the recorded next state.
            let have = if s.pending { &next } else { &rec };
            let installed = crate::components::read_installed(base);
            let engine_there = crate::components::engine_dir(base, &installed).is_some();
            if !s.pending {
                if let Some(ch) = wanted_pieces(&m, have, &s.current, engine_there) {
                    s.available = true;
                    s.pieces = ch;
                    s.bytes = download_bytes(&m, &ch);
                    if ch.engine && engine_there {
                        if let Some(delta) = delta_estimate(&m, base) {
                            s.bytes = s.bytes - m.pieces.engine.bytes + delta;
                        }
                    }
                }
            }
        }
        Err(e) => s.fetch_error = Some(e),
    }
    s
}

#[tauri::command]
pub(crate) async fn update_status(app: AppHandle, channel: Option<String>) -> Result<Status, String> {
    let base = base_of(&app)?;
    let configured = std::env::current_exe().map(|e| installed_location(&e, cfg!(windows))).unwrap_or(false);
    let channel = channel.unwrap_or_else(|| "stable".to_string());
    tauri::async_runtime::spawn_blocking(move || status_blocking(&base, configured, channel.as_str()))
        .await
        .map_err(|e| e.to_string())
}

// ── Install ───────────────────────────────────────────────────────────────────

struct InstallGuard;

impl InstallGuard {
    fn take() -> Result<InstallGuard, String> {
        if INSTALLING.swap(true, Ordering::SeqCst) {
            Err(BUSY.to_string())
        } else {
            Ok(InstallGuard)
        }
    }
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

fn emit_progress(app: &AppHandle, piece: &str, pct: f64) {
    app.emit("update://progress", serde_json::json!({ "piece": piece, "pct": pct })).ok();
}

/// Download one asset into `downloads/` and check its size and checksum.
fn fetch_piece(app: &AppHandle, m: &Manifest, piece: &str, info: &PieceInfo, downloads: &Path) -> Result<PathBuf, String> {
    let url = m.asset_url(&info.asset);
    let part = downloads.join(format!("{}.part", info.asset));
    let mut last = -1.0;
    emit_progress(app, piece, 0.0);
    models::curl_download(&url, &part, info.bytes, &mut |frac| {
        let pct = (frac * 100.0).round();
        if pct != last {
            last = pct;
            emit_progress(app, piece, pct);
        }
    })?;
    models::verify_file(&part, info.bytes, &info.sha256)?;
    Ok(part)
}

// ── Delta engine ──────────────────────────────────────────────────────────────

/// The new engine's file list and what this PC lacks of it. `Err` = take the whole zip instead (no list, no installed
/// engine, a list that does not check out, or a delta that would still fetch most of the zip).
fn prepare_delta(m: &Manifest, base: &Path) -> Result<(engine_delta::List, engine_delta::Plan, PathBuf), String> {
    let info = list_ref(&m.pieces.engine).ok_or("this release has no engine file list")?;
    let installed = crate::components::read_installed(base);
    let old = crate::components::engine_dir(base, &installed).ok_or("no installed engine to start from")?;
    let part = base.join("engine-files.part");
    let result = (|| -> Result<(engine_delta::List, engine_delta::Plan), String> {
        models::curl_download(&m.asset_url(&info.asset), &part, info.bytes, &mut |_| {})?;
        models::verify_file(&part, info.bytes, &info.sha256)?;
        let list = engine_delta::parse_list(&std::fs::read_to_string(&part).map_err(|e| e.to_string())?)?;
        let plan = engine_delta::plan(&list, &old);
        Ok((list, plan))
    })();
    let _ = std::fs::remove_file(&part);
    let (list, plan) = result?;
    if engine_delta::fetch_bytes(&list, &plan).saturating_mul(10) >= m.pieces.engine.bytes.saturating_mul(DELTA_WORTH_TENTHS) {
        return Err("the delta would be about as big as the whole engine".into());
    }
    Ok((list, plan, old))
}

/// What the engine part of the update would download: the delta's size when there is one, else None.
/// Remembered per (release, installed engine) so Settings can ask every few hours without hashing again.
fn delta_estimate(m: &Manifest, base: &Path) -> Option<u64> {
    static CACHE: std::sync::Mutex<Option<(String, PathBuf, Option<u64>)>> = std::sync::Mutex::new(None);
    let installed = crate::components::read_installed(base);
    let old = crate::components::engine_dir(base, &installed)?;
    let key = (m.tag.clone(), old);
    if let Some((tag, dir, v)) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        if *tag == key.0 && *dir == key.1 {
            return *v;
        }
    }
    let v = prepare_delta(m, base).ok().map(|(list, plan, _)| engine_delta::fetch_bytes(&list, &plan));
    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some((key.0, key.1, v));
    v
}

/// Install the engine by the delta: the installed files that still match, plus the changed ones read out of the
/// release's `engine.zip` by byte range. Any `Err` leaves nothing behind and the caller downloads the whole zip.
fn install_engine_delta(app: &AppHandle, base: &Path, m: &Manifest) -> Result<(), String> {
    let (list, plan, old) = prepare_delta(m, base)?;
    let total = engine_delta::fetch_bytes(&list, &plan).max(1);
    let url = m.asset_url(&m.pieces.engine.asset);
    emit_progress(app, "engine", 0.0);
    let last = std::cell::Cell::new(-1.0);
    let result = install_with(base, "engine", None, &|partial| {
        engine_delta::build(
            &list,
            &plan,
            &old,
            partial,
            &|start, len| crate::platform::open_range(&url, start, len),
            &mut |done| {
                let pct = (done as f64 / total as f64 * 100.0).round();
                if pct != last.get() {
                    last.set(pct);
                    emit_progress(app, "engine", pct);
                }
            },
        )
    });
    if result.is_ok() {
        emit_progress(app, "engine", 100.0);
    }
    result
}

fn install_blocking(app: &AppHandle, base: &Path, channel: &str) -> Result<Outcome, String> {
    let _guard = InstallGuard::take()?;
    let rec = read_recorded(&base.join(PIECES));
    let next = read_recorded(&base.join(PIECES_NEXT));
    if is_pending(&next, staged_ok(base), APP_VERSION) {
        return Ok(Outcome { restart: true, ui: false });
    }
    let m = fetch_manifest(channel)?;
    let installed = crate::components::read_installed(base);
    let engine_there = crate::components::engine_dir(base, &installed).is_some();
    let current = effective_current(APP_VERSION, &rec.version);
    let ch = wanted_pieces(&m, &rec, &current, engine_there).ok_or_else(|| UP_TO_DATE.to_string())?;
    let engine_only = !version_newer(&m.version, &current);

    let downloads = base.join("downloads");
    let _ = std::fs::remove_dir_all(&downloads);
    std::fs::create_dir_all(&downloads).map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), String> {
        if ch.engine {
            // Only the changed files when the release lists them; any trouble at all and it is the whole zip, as before.
            let delta = install_engine_delta(app, base, &m);
            if let Err(e) = &delta {
                eprintln!("[update] delta engine not used: {e}");
            }
            if delta.is_err() {
                let zip = fetch_piece(app, &m, "engine", &m.pieces.engine, &downloads)?;
                install_piece_dir(base, "engine", &zip, None)?;
                let _ = std::fs::remove_file(zip);
            }
        }
        if ch.ui {
            let zip = fetch_piece(app, &m, "ui", &m.pieces.ui, &downloads)?;
            install_piece_dir(base, "ui", &zip, Some(m.core_api))?;
            let _ = std::fs::remove_file(zip);
        }
        if ch.core {
            let file = fetch_piece(app, &m, "core", &m.pieces.core, &downloads)?;
            if cfg!(windows) {
                stage_installer(base, &file, &m.pieces.core)?;
            } else {
                stage_app(base, &file)?;
            }
            let _ = std::fs::remove_file(file);
        }
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&downloads);
    result?;

    let new_rec = if engine_only {
        // Same release, engine added: the rest stays as it was recorded (or unknown).
        Recorded { version: m.version.clone(), engine: m.pieces.engine.fingerprint.clone(), ..rec.clone() }
    } else {
        Recorded {
            version: m.version.clone(),
            ui: m.pieces.ui.fingerprint.clone(),
            core: m.pieces.core.fingerprint.clone(),
            engine: m.pieces.engine.fingerprint.clone(),
        }
    };
    if ch.core {
        // Recorded for real only when the helper has swapped the app in.
        write_recorded(&base.join(PIECES_NEXT), &new_rec)?;
    } else {
        write_recorded(&base.join(PIECES), &new_rec)?;
        let _ = std::fs::remove_file(base.join(PIECES_NEXT));
        let _ = std::fs::remove_dir_all(base.join(STAGED));
    }
    Ok(Outcome { restart: ch.core, ui: ch.ui })
}

/// Download and install the pieces that changed. Progress arrives as `update://progress` `{ piece, pct }`.
/// → `{ restart, ui }`: when `restart`, the new app is staged and `update_restart` must follow.
#[tauri::command]
pub(crate) async fn update_install(app: AppHandle, channel: Option<String>) -> Result<Outcome, String> {
    let base = base_of(&app)?;
    let channel = channel.unwrap_or_else(|| "stable".to_string());
    tauri::async_runtime::spawn_blocking(move || install_blocking(&app, &base, channel.as_str()))
        .await
        .map_err(|e| e.to_string())?
}

// ── Restart ───────────────────────────────────────────────────────────────────

/// Written to `<components>/update-helper.sh` and run detached. Static text: every path and value arrives as
/// an argument (pid, new app, app, components folder, version), never inside the script.
/// `BANDITUR_OPEN` replaces `open` in the tests only.
const HELPER: &str = r#"#!/bin/sh
pid="$1"; new="$2"; app="$3"; base="$4"; version="$5"
opener="${BANDITUR_OPEN:-/usr/bin/open}"
log="$base/update.log"
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
say() { printf '%s %s\n' "$(now)" "$1" >> "$log"; }
result() {
  tmp="$base/update-result.json.tmp"
  if [ "$1" = ok ]; then
    printf '{"ok":true,"version":"%s","at":"%s"}\n' "$version" "$(now)" > "$tmp"
  else
    printf '{"ok":false,"error":"%s","at":"%s"}\n' "$2" "$(now)" > "$tmp"
  fi
  mv -f "$tmp" "$base/update-result.json"
}
say "helper started for $version"
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 120 ]; do sleep 0.5; i=$((i+1)); done
if kill -0 "$pid" 2>/dev/null; then
  say "the app did not quit in time; nothing was changed"
  result err "Banditur ma ngħalaqx fil-ħin. L-app ma nbidlitx."
  "$opener" "$app"
  exit 0
fi
rm -rf "$app.old"
if mv "$app" "$app.old" 2>>"$log"; then
  if mv "$new" "$app" 2>>"$log"; then
    /usr/bin/xattr -dr com.apple.quarantine "$app" 2>/dev/null
    mv -f "$base/pieces.next.json" "$base/pieces.json" 2>>"$log"
    rm -rf "$app.old" "$base/staged-app"
    say "updated to $version"
    result ok
  else
    say "could not move the new app into place; putting the old one back"
    rm -rf "$app"
    mv "$app.old" "$app" 2>>"$log"
    result err "Ma stajtx inpoġġi l-app il-ġdida. L-app l-qadima ġiet restawrata."
  fi
else
  say "could not move the old app away"
  result err "Ma stajtx inneħħi l-app il-qadima (permessi?). Ma nbidel xejn."
fi
"$opener" "$app"
"#;

fn spawn_helper(base: &Path, staged: &Path, target: &Path, pid: u32, version: &str) -> Result<(), String> {
    let script = base.join("update-helper.sh");
    std::fs::write(&script, HELPER).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("/bin/sh");
    cmd.arg(&script)
        .arg(pid.to_string())
        .arg(staged)
        .arg(target)
        .arg(base)
        .arg(version)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0); // its own group: it outlives this app
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Windows helper, written to `<components>/update-helper.ps1` and run detached and hidden. Static text apart from the
/// Maltese messages (`ps_quote`d); the pid, installer, checksum, components folder, exe and version arrive as
/// **arguments** (positional, in that order), never inside the script. Result file, log and pieces.next.json →
/// pieces.json work as in `HELPER`.
const HELPER_PS1: &str = r#"param(
  [int]$ProcId,
  [string]$Installer,
  [string]$Sha256,
  [string]$Base,
  [string]$Exe,
  [string]$Version
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$ErrTimeout = @@ERR_TIMEOUT@@
$ErrBadFile = @@ERR_BAD_FILE@@
$ErrInstallerPre = @@ERR_INSTALLER_PRE@@
$ErrInstallerPost = @@ERR_INSTALLER_POST@@
$ErrGeneric = @@ERR_GENERIC@@
$log = Join-Path $Base 'update.log'
function Now { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Say([string]$m) { try { Add-Content -LiteralPath $log -Value ((Now) + ' ' + $m) -Encoding UTF8 } catch { } }
function Result([bool]$ok, [string]$err) {
  $o = [ordered]@{ ok = $ok }
  if ($ok) { $o['version'] = $Version } else { $o['error'] = $err }
  $o['at'] = Now
  $tmp = Join-Path $Base 'update-result.json.tmp'
  [System.IO.File]::WriteAllText($tmp, (($o | ConvertTo-Json -Compress) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmp -Destination (Join-Path $Base 'update-result.json') -Force
}
function Reopen { try { Start-Process -FilePath $Exe } catch { Say ('could not reopen the app: ' + $_) } }
Say ('helper started for ' + $Version)
try {
  $i = 0
  while ((Get-Process -Id $ProcId -ErrorAction SilentlyContinue) -and $i -lt 120) { Start-Sleep -Milliseconds 500; $i++ }
  if (Get-Process -Id $ProcId -ErrorAction SilentlyContinue) {
    Say 'the app did not quit in time; nothing was changed'
    Result $false $ErrTimeout
    Reopen
    exit 0
  }
  if ((Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash -ne $Sha256) {
    Say 'the staged installer does not match its checksum; nothing was changed'
    Result $false $ErrBadFile
    Reopen
    exit 0
  }
  Say 'running the installer'
  $proc = Start-Process -FilePath $Installer -ArgumentList '/S' -Wait -PassThru
  if ($proc.ExitCode -ne 0) {
    Say ('the installer failed with exit code ' + $proc.ExitCode)
    Result $false ($ErrInstallerPre + $proc.ExitCode + $ErrInstallerPost)
    Reopen
    exit 0
  }
  Move-Item -LiteralPath (Join-Path $Base 'pieces.next.json') -Destination (Join-Path $Base 'pieces.json') -Force
  Remove-Item -LiteralPath (Join-Path $Base 'staged-app') -Recurse -Force -ErrorAction SilentlyContinue
  Say ('updated to ' + $Version)
  Result $true ''
} catch {
  Say ('error: ' + $_)
  try { Result $false $ErrGeneric } catch { }
}
Reopen
"#;

const HELPER_ERR_TIMEOUT: &str = "Banditur ma ngħalaqx fil-ħin. L-app ma nbidlitx.";
const HELPER_ERR_INSTALLER_PRE: &str = "L-installer ma lestiex (kodiċi ";
const HELPER_ERR_INSTALLER_POST: &str = "). Erġa' pprova aktar tard.";
const HELPER_ERR_GENERIC: &str = "L-aġġornament falla. Ara update.log fil-folder tal-komponenti.";

/// The PowerShell helper's text with its messages filled in.
pub(crate) fn helper_ps1() -> String {
    HELPER_PS1
        .replace("@@ERR_TIMEOUT@@", &ps_quote(HELPER_ERR_TIMEOUT))
        .replace("@@ERR_BAD_FILE@@", &ps_quote(BAD_PIECE))
        .replace("@@ERR_INSTALLER_PRE@@", &ps_quote(HELPER_ERR_INSTALLER_PRE))
        .replace("@@ERR_INSTALLER_POST@@", &ps_quote(HELPER_ERR_INSTALLER_POST))
        .replace("@@ERR_GENERIC@@", &ps_quote(HELPER_ERR_GENERIC))
}

/// The file's bytes: UTF-8 with a BOM, because Windows PowerShell 5.1 reads a script without one as ANSI (the Maltese
/// letters would break).
pub(crate) fn helper_ps1_bytes() -> Vec<u8> {
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(helper_ps1().as_bytes());
    bytes
}

/// Windows: start the PowerShell helper detached and without a window. Every value is a separate argument.
fn spawn_helper_windows(base: &Path, installer: &Path, sha256: &str, exe: &Path, pid: u32, version: &str) -> Result<(), String> {
    let script = base.join("update-helper.ps1");
    std::fs::write(&script, helper_ps1_bytes()).map_err(|e| e.to_string())?;
    let version = if version.is_empty() { "0" } else { version }; // an empty argument can get lost on the way
    let mut cmd = Command::new(powershell_path(std::env::var_os("SystemRoot").as_deref()));
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File"])
        .arg(&script)
        .arg(pid.to_string())
        .arg(installer)
        .arg(sha256)
        .arg(base)
        .arg(exe)
        .arg(version)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window, and its own process group so it outlives this app. (DETACHED_PROCESS would make
        // PowerShell open a console of its own, and CREATE_NO_WINDOW is ignored together with it.)
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Swap in the staged app: start the helper, then quit. The helper reopens the app.
#[tauri::command]
pub(crate) async fn update_restart(app: AppHandle) -> Result<(), String> {
    let base = base_of(&app)?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if cfg!(windows) {
            if !installed_location(&exe, true) {
                return Err(NOT_INSTALLED.to_string());
            }
            if !staged_installer_ok(&base) {
                return Err(NOTHING_STAGED.to_string());
            }
            let installer = base.join(STAGED).join(INSTALLER);
            let meta: StagedMeta = std::fs::read_to_string(base.join(STAGED).join(INSTALLER_META))
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_default();
            // The whole file is checked once more right before the helper takes over.
            models::verify_file(&installer, meta.bytes, &meta.sha256).map_err(|_| BAD_PIECE.to_string())?;
            let next = read_recorded(&base.join(PIECES_NEXT));
            let version = sanitize_version(&next.version);
            let _ = std::fs::remove_file(base.join(RESULT));
            spawn_helper_windows(&base, &installer, &meta.sha256, &exe, std::process::id(), &version)?;
        } else {
            let target = bundle_from_exe(&exe).ok_or_else(|| NOT_BUNDLE.to_string())?;
            if !staged_ok(&base) {
                return Err(NOTHING_STAGED.to_string());
            }
            let staged = base.join(STAGED).join("Banditur.app");
            let next = read_recorded(&base.join(PIECES_NEXT));
            let version = sanitize_version(&next.version);
            let _ = std::fs::remove_file(base.join(RESULT));
            spawn_helper(&base, &staged, &target, std::process::id(), &version)?;
        }
        // Let the answer reach the interface, then quit so the helper can go on.
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600));
            app.exit(0);
        });
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The interface has shown the last result; forget it.
#[tauri::command]
pub(crate) async fn update_clear_result(app: AppHandle) -> Result<(), String> {
    let base = base_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _ = std::fs::remove_file(base.join(RESULT));
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("banditur-release-update-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn sha(c: char) -> String {
        c.to_string().repeat(64)
    }

    fn manifest_json(version: &str) -> String {
        format!(
            r#"{{"schema":1,"version":"{version}","tag":"v{version}","coreApi":11,"notes":"Ritratti: cull",
            "pieces":{{
              "ui":{{"fingerprint":"fu","asset":"ui.zip","bytes":100,"sha256":"{a}"}},
              "core":{{"fingerprint":"fc","asset":"Banditur.app.zip","bytes":2000,"sha256":"{b}"}},
              "engine":{{"fingerprint":"fe","asset":"engine.zip","bytes":30000,"sha256":"{c}"}}}}}}"#,
            a = sha('a'),
            b = sha('b'),
            c = sha('c')
        )
    }

    #[test]
    fn an_installed_interface_older_than_the_app_does_not_shadow_the_embedded_one() {
        assert!(installed_ui_is_older_than_app("2.7.1", "2.6.0"));
        assert!(installed_ui_is_older_than_app("2.7.1", ""), "no record: the app's own interface");
        assert!(!installed_ui_is_older_than_app("2.7.1", "2.7.1"));
        assert!(!installed_ui_is_older_than_app("2.7.1", "2.7.2"), "an interface-only update newer than the app core");
    }

    #[test]
    fn versions_compare_by_number_not_by_text() {
        assert_eq!(parse_version("2.4.0"), Some((2, 4, 0)));
        assert_eq!(parse_version("v2.10.1"), Some((2, 10, 1)));
        assert_eq!(parse_version("2.4.0-rc1"), Some((2, 4, 0)));
        assert_eq!(parse_version("2.4"), None);
        assert_eq!(parse_version("2.4.0.1"), None);
        assert_eq!(parse_version("x.y.z"), None);
        assert!(version_newer("2.10.0", "2.9.9"), "10 is more than 9");
        assert!(version_newer("2.4.1", "2.4.0"));
        assert!(!version_newer("2.4.0", "2.4.0"));
        assert!(!version_newer("2.3.9", "2.4.0"));
        assert!(!version_newer("junk", "2.4.0"));
        assert!(version_newer("2.4.0", "junk"));
        assert_eq!(effective_current("2.4.0", ""), "2.4.0");
        assert_eq!(effective_current("2.4.0", "2.4.1"), "2.4.1");
        assert_eq!(effective_current("2.4.1", "2.4.0"), "2.4.1");
    }

    #[test]
    fn versions_order_keeps_the_prerelease_suffix() {
        assert!(version_newer("2.8.0", "2.8.0-beta.1"), "no suffix beats the same numbers with one");
        assert!(!version_newer("2.8.0-beta.1", "2.8.0"));
        assert!(version_newer("2.8.1-beta.1", "2.8.0"), "a higher number wins over a suffix");
        assert!(version_newer("2.8.0-beta.2", "2.8.0-beta.1"), "a later suffix, by natural digit compare");
        assert!(!version_newer("2.8.0-beta.1", "2.8.0-beta.2"));
        assert!(!version_newer("2.8.0", "2.8.0"), "equal versions are not newer");
        assert!(!version_newer("2.8.0-beta.1", "2.8.0-beta.1"), "equal suffixes");
        assert_eq!(parse_version_full("2.8.0-beta.1"), Some(((2, 8, 0), "beta.1".to_string())));
        assert_eq!(parse_version_full("2.8.0"), Some(((2, 8, 0), "".to_string())));
        assert_eq!(parse_version_full("junk"), None);
    }

    #[test]
    fn the_version_given_to_the_helper_is_digits_and_dots() {
        assert_eq!(sanitize_version("2.4.0"), "2.4.0");
        assert_eq!(sanitize_version("2.4.0\"; rm -rf /"), "2.4.0");
        assert_eq!(sanitize_version("$(x)"), "");
    }

    #[test]
    fn a_good_manifest_parses() {
        let m = parse_manifest(&manifest_json("2.4.1")).unwrap();
        assert_eq!(m.version, "2.4.1");
        assert_eq!(m.tag, "v2.4.1");
        assert_eq!(m.core_api, 11);
        assert_eq!(m.notes, "Ritratti: cull");
        assert_eq!(m.pieces.engine.bytes, 30000);
    }

    #[test]
    fn a_bad_manifest_is_refused() {
        assert_eq!(parse_manifest("{oops").unwrap_err(), BAD_MANIFEST);
        assert_eq!(parse_manifest("{}").unwrap_err(), BAD_MANIFEST);
        let newer = manifest_json("2.4.1").replace("\"schema\":1", "\"schema\":2");
        assert_eq!(parse_manifest(&newer).unwrap_err(), NEWER_SCHEMA);
        let bad_sha = manifest_json("2.4.1").replace(&sha('a'), "nothex");
        assert!(parse_manifest(&bad_sha).is_err());
        let bad_asset = manifest_json("2.4.1").replace("ui.zip", "../ui.zip");
        assert!(parse_manifest(&bad_asset).is_err());
        let bad_tag = manifest_json("2.4.1").replace("\"tag\":\"v2.4.1\"", "\"tag\":\"a/b\"");
        assert!(parse_manifest(&bad_tag).is_err());
        let bad_version = manifest_json("2.4.1").replace("\"version\":\"2.4.1\"", "\"version\":\"two\"");
        assert!(parse_manifest(&bad_version).is_err());
    }

    #[test]
    fn only_pieces_with_another_fingerprint_are_downloaded() {
        let m = parse_manifest(&manifest_json("2.4.1")).unwrap();
        let same = Recorded { version: "2.4.0".into(), ui: "fu".into(), core: "fc".into(), engine: "fe".into() };
        assert_eq!(changed_pieces(&m, &same, true), Changed { ui: false, core: false, engine: false });
        let ui_only = Recorded { ui: "old".into(), ..same.clone() };
        let c = changed_pieces(&m, &ui_only, true);
        assert_eq!(c, Changed { ui: true, core: false, engine: false });
        assert_eq!(download_bytes(&m, &c), 100);
        assert_eq!(changed_pieces(&m, &same, false), Changed { ui: false, core: false, engine: true }, "engine not installed");
        let all = changed_pieces(&m, &Recorded::default(), true);
        assert_eq!(all, Changed { ui: true, core: true, engine: true }, "nothing recorded");
        assert_eq!(download_bytes(&m, &all), 32100);
    }

    #[test]
    fn the_same_release_only_brings_a_missing_engine() {
        let m = parse_manifest(&manifest_json("2.4.0")).unwrap();
        let none = Recorded::default();
        let engine_rec = Recorded { engine: m.pieces.engine.fingerprint.clone(), ..Default::default() };
        assert_eq!(wanted_pieces(&m, &engine_rec, "2.4.0", true), None, "same version, this release's engine there: nothing");
        assert_eq!(
            wanted_pieces(&m, &none, "2.4.0", true),
            Some(Changed { ui: false, core: false, engine: true }),
            "an engine from another release (or unrecorded): the engine only"
        );
        assert_eq!(
            wanted_pieces(&m, &none, "2.4.0", false),
            Some(Changed { ui: false, core: false, engine: true }),
            "installed by hand: the engine only"
        );
        assert_eq!(wanted_pieces(&m, &none, "2.4.1", false), None, "an older release brings nothing");
        assert_eq!(wanted_pieces(&m, &none, "2.3.4", true), Some(Changed { ui: true, core: true, engine: true }));
    }

    #[test]
    fn the_record_is_read_leniently() {
        assert_eq!(parse_recorded(""), Recorded::default());
        assert_eq!(parse_recorded("{oops"), Recorded::default());
        let r = parse_recorded(r#"{"version":"2.4.0","ui":"a","core":"b","engine":"c","extra":1}"#);
        assert_eq!(r, Recorded { version: "2.4.0".into(), ui: "a".into(), core: "b".into(), engine: "c".into() });
        assert_eq!(parse_recorded(r#"{"version":"2.4.0"}"#).ui, "");
    }

    #[test]
    fn equivalent_engine_update_keeps_pointer_and_rollback() {
        use std::io::Write;
        let base = scratch("same-install");
        let zip_path = base.join("engine.zip");
        let make_zip = |payload: &[u8]| {
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
            let options = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
            writer.start_file(crate::components::ENGINE_EXE, options).unwrap();
            writer.write_all(payload).unwrap();
            writer.finish().unwrap();
        };
        make_zip(b"old");
        install_piece_dir(&base, "engine", &zip_path, None).unwrap();
        make_zip(b"new");
        install_piece_dir(&base, "engine", &zip_path, None).unwrap();
        assert_eq!(parse_installed_for_test(&base).0, Some(2));
        install_piece_dir(&base, "engine", &zip_path, None).unwrap();
        assert_eq!(parse_installed_for_test(&base).0, Some(2));
        assert!(base.join("engine/1").exists(), "rollback retained");
        assert!(!base.join("engine/3").exists());
        assert!(!base.join("engine/3.partial").exists());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn a_manifest_may_point_at_an_engine_file_list() {
        let plain = parse_manifest(&manifest_json("2.7.1")).unwrap();
        assert!(list_ref(&plain.pieces.engine).is_none(), "an older release has none");
        let with = manifest_json("2.7.1").replace(
            r#""asset":"engine.zip","bytes":30000,"sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc""#,
            &format!(r#""asset":"engine.zip","bytes":30000,"sha256":"{c}","files":{{"asset":"engine-files.json","bytes":900,"sha256":"{d}"}}"#, c = sha('c'), d = sha('d')),
        );
        let m = parse_manifest(&with).unwrap();
        assert_eq!(list_ref(&m.pieces.engine).unwrap().asset, "engine-files.json");
        // A damaged pointer means "no delta", not a refused manifest.
        let bad = parse_manifest(&with.replace("engine-files.json", "../x.json")).unwrap();
        assert!(list_ref(&bad.pieces.engine).is_none());
        assert!(list_ref(&parse_manifest(&with.replace(&sha('d'), "zz")).unwrap().pieces.engine).is_none());
    }

    #[test]
    fn a_delta_engine_install_keeps_the_rollback_and_a_failed_one_changes_nothing() {
        let base = scratch("delta-install");
        let exe = crate::components::ENGINE_EXE;
        let make = |n: &str, payload: &[u8]| {
            let d = base.join("engine").join(n);
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join(exe), payload).unwrap();
        };
        make("1", b"old");
        std::fs::write(base.join("installed.json"), r#"{"engine":1}"#).unwrap();
        // The build step fails: no new folder, no partial, the pointer still says 1.
        let e = install_with(&base, "engine", None, &|p| {
            std::fs::create_dir_all(p).unwrap();
            Err("offline".into())
        });
        assert_eq!(e.unwrap_err(), "offline");
        assert!(!base.join("engine/2").exists() && !base.join("engine/2.partial").exists());
        assert_eq!(parse_installed_for_test(&base).0, Some(1));
        // It works: 2 becomes current and 1 stays as the rollback.
        install_with(&base, "engine", None, &|p| {
            std::fs::create_dir_all(p).unwrap();
            std::fs::write(p.join(exe), b"new").unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(parse_installed_for_test(&base).0, Some(2));
        assert_eq!(std::fs::read(base.join("engine/1").join(exe)).unwrap(), b"old");
        assert_eq!(std::fs::read(base.join("engine/2").join(exe)).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn engine_tree_equality_checks_contents_directories_and_links() {
        let a = scratch("tree-a");
        let b = scratch("tree-b");
        for root in [&a, &b] {
            std::fs::create_dir(root.join("empty")).unwrap();
            std::fs::write(root.join("engine"), b"same").unwrap();
        }
        assert!(equivalent_trees(&a, &b));
        std::fs::write(b.join("engine"), b"else").unwrap();
        assert!(!equivalent_trees(&a, &b));
        std::fs::write(b.join("engine"), b"same").unwrap();
        std::fs::remove_dir(b.join("empty")).unwrap();
        assert!(!equivalent_trees(&a, &b));
        #[cfg(unix)] {
            use std::os::unix::fs::{symlink, PermissionsExt};
            std::fs::create_dir(b.join("empty")).unwrap();
            std::fs::set_permissions(b.join("engine"), std::fs::Permissions::from_mode(0o700)).unwrap();
            std::fs::set_permissions(a.join("engine"), std::fs::Permissions::from_mode(0o600)).unwrap();
            assert!(!equivalent_trees(&a, &b));
            std::fs::set_permissions(b.join("engine"), std::fs::Permissions::from_mode(0o600)).unwrap();
            symlink("engine", a.join("link")).unwrap();
            symlink("empty", b.join("link")).unwrap();
            assert!(!equivalent_trees(&a, &b));
        }
        let _ = std::fs::remove_dir_all(a);
        let _ = std::fs::remove_dir_all(b);
    }

    #[test]
    fn folder_numbers_and_pruning_follow_the_components_rules() {
        let names: Vec<String> = ["1", "2", "3", "4.partial", "notes"].iter().map(|s| s.to_string()).collect();
        assert_eq!(next_slot(&names, Some(3)), 4);
        assert_eq!(next_slot(&names, Some(9)), 10);
        assert_eq!(next_slot(&[], None), 1);
        assert_eq!(
            prune_names(&names, "4", Some("3")),
            vec!["1".to_string(), "2".to_string(), "4.partial".to_string(), "notes".to_string()]
        );
        assert_eq!(prune_names(&names, "3", None), vec!["1".to_string(), "2".to_string(), "4.partial".to_string(), "notes".to_string()]);
    }

    #[test]
    fn a_staged_app_is_pending_only_when_newer_and_there() {
        let next = Recorded { version: "2.4.1".into(), ..Default::default() };
        assert!(is_pending(&next, true, "2.4.0"));
        assert!(!is_pending(&next, false, "2.4.0"), "nothing staged");
        assert!(!is_pending(&next, true, "2.4.1"), "already running it");
        assert!(!is_pending(&Recorded::default(), true, "2.4.0"));
    }

    #[test]
    fn the_app_bundle_is_found_from_the_executable() {
        assert_eq!(
            bundle_from_exe(Path::new("/Applications/Banditur.app/Contents/MacOS/banditur")),
            Some(PathBuf::from("/Applications/Banditur.app"))
        );
        assert_eq!(bundle_from_exe(Path::new("/Users/x/Banditur/src-tauri/target/debug/banditur")), None);
    }

    #[test]
    fn the_status_is_camel_case_for_the_interface() {
        let v = serde_json::to_value(Status::default()).unwrap();
        assert_eq!(v["configured"], false);
        for key in ["current", "latest", "notes", "available", "pieces", "bytes", "pending", "busy", "fetchError", "lastResult"] {
            assert!(v.get(key).is_some(), "{key}");
        }
        assert_eq!(v["pieces"]["core"], false);
        let o = serde_json::to_value(Outcome { restart: true, ui: false }).unwrap();
        assert_eq!(o["restart"], true);
    }

    #[test]
    fn nothing_happens_when_the_app_cannot_replace_itself() {
        let base = scratch("unconfigured");
        let s = status_blocking(&base, false, "stable");
        assert!(!s.configured && !s.available && s.latest.is_none());
        assert_eq!(s.current, APP_VERSION);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn installed_json_keeps_other_keys_and_types() {
        let base = scratch("installed");
        std::fs::write(base.join("installed.json"), r#"{"ui":"2","engine":3,"model":1,"other":true}"#).unwrap();
        let mut m = read_installed_value(&base);
        m.insert("engine".into(), serde_json::json!(4));
        write_json_atomic(&base.join("installed.json"), &serde_json::Value::Object(m)).unwrap();
        let got: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(base.join("installed.json")).unwrap()).unwrap();
        assert_eq!(got["engine"], 4);
        assert_eq!(got["ui"], "2");
        assert_eq!(got["model"], 1);
        assert_eq!(got["other"], true);
        assert!(!base.join("installed.json.tmp").exists());
        assert_eq!(parse_installed_for_test(&base), (Some(4), Some("2".to_string())));
        let _ = std::fs::remove_dir_all(&base);
    }

    fn parse_installed_for_test(base: &Path) -> (Option<u32>, Option<String>) {
        let i = crate::components::read_installed(base);
        (i.engine, i.ui)
    }

    #[test]
    #[cfg(unix)] // runs the Mac helper (update-helper.sh) through /bin/sh
    fn the_helper_swaps_the_app_and_reports() {
        let base = scratch("helper-ok");
        let apps = scratch("helper-ok-apps");
        let (app, new) = (apps.join("Banditur.app"), base.join("staged-app").join("Banditur.app"));
        std::fs::create_dir_all(app.join("Contents")).unwrap();
        std::fs::write(app.join("Contents").join("v"), "old").unwrap();
        std::fs::create_dir_all(new.join("Contents")).unwrap();
        std::fs::write(new.join("Contents").join("v"), "new").unwrap();
        std::fs::write(base.join(PIECES_NEXT), r#"{"version":"2.4.1"}"#).unwrap();
        let script = base.join("update-helper.sh");
        std::fs::write(&script, HELPER).unwrap();
        // A pid that is not running: the helper does not wait.
        let status = Command::new("/bin/sh")
            .arg(&script)
            .arg("999999")
            .arg(&new)
            .arg(&app)
            .arg(&base)
            .arg("2.4.1")
            .env("BANDITUR_OPEN", "/usr/bin/true")
            .status()
            .unwrap();
        assert!(status.success());
        assert_eq!(std::fs::read_to_string(app.join("Contents").join("v")).unwrap(), "new");
        assert!(!apps.join("Banditur.app.old").exists());
        assert!(!base.join(STAGED).exists());
        assert!(!base.join(PIECES_NEXT).exists());
        assert_eq!(read_recorded(&base.join(PIECES)).version, "2.4.1");
        let result = read_last_result(&base).unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(result["version"], "2.4.1");
        let _ = std::fs::remove_dir_all(&base);
        let _ = std::fs::remove_dir_all(&apps);
    }

    #[test]
    #[cfg(unix)] // runs the Mac helper (update-helper.sh) through /bin/sh
    fn the_helper_puts_the_old_app_back_when_the_new_one_is_missing() {
        let base = scratch("helper-bad");
        let apps = scratch("helper-bad-apps");
        let app = apps.join("Banditur.app");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("v"), "old").unwrap();
        let script = base.join("update-helper.sh");
        std::fs::write(&script, HELPER).unwrap();
        let status = Command::new("/bin/sh")
            .arg(&script)
            .arg("999999")
            .arg(base.join("staged-app").join("Banditur.app")) // does not exist
            .arg(&app)
            .arg(&base)
            .arg("2.4.1")
            .env("BANDITUR_OPEN", "/usr/bin/true")
            .status()
            .unwrap();
        assert!(status.success());
        assert_eq!(std::fs::read_to_string(app.join("v")).unwrap(), "old", "the old app is back");
        assert!(!apps.join("Banditur.app.old").exists());
        let result = read_last_result(&base).unwrap();
        assert_eq!(result["ok"], false);
        assert!(result["error"].as_str().unwrap().len() > 5);
        let _ = std::fs::remove_dir_all(&base);
        let _ = std::fs::remove_dir_all(&apps);
    }

    #[test]
    fn the_helper_text_has_no_placeholders() {
        // Paths and values are arguments: nothing is formatted into the script.
        assert!(!HELPER.contains("{}") && !HELPER.contains("{0}"));
        assert!(HELPER.starts_with("#!/bin/sh"));
    }

    // ── Windows ──

    #[test]
    fn each_platform_reads_its_own_manifest() {
        assert_eq!(
            manifest_url("macos-aarch64", "stable"),
            "https://github.com/Jacques-X/Banditur/releases/latest/download/manifest.json",
            "the URL Macs on 2.4.x use"
        );
        assert_eq!(
            manifest_url("windows-x86_64", "stable"),
            "https://github.com/Jacques-X/Banditur/releases/latest/download/manifest-windows-x86_64.json"
        );
        assert_eq!(
            manifest_url("linux-x86_64", "stable"),
            manifest_url("macos-aarch64", "stable"),
            "a dev machine reads the Mac's"
        );
    }

    #[test]
    fn the_beta_channel_reads_the_rolling_beta_release() {
        assert!(manifest_url("macos-aarch64", "beta").contains("/releases/download/beta/"));
        assert!(manifest_url("macos-aarch64", "stable").contains("/releases/latest/download/"));
        assert!(manifest_url("windows-x86_64", "beta").contains("/releases/download/beta/"));
        assert_eq!(
            manifest_url("macos-aarch64", "beta"),
            "https://github.com/Jacques-X/Banditur/releases/download/beta/manifest.json"
        );
        assert_eq!(manifest_url("windows-x86_64", "beta").rsplit_once('/').unwrap().1, "manifest-windows-x86_64.json");
    }

    #[test]
    fn a_beta_manifests_assets_download_from_the_rolling_beta_release() {
        let mut m = parse_manifest(&manifest_json("3.0.0-beta.1")).unwrap();
        assert_eq!(m.tag, "v3.0.0-beta.1");
        // Parsed manifests have no download_tag: their assets are on their own tag.
        assert_eq!(
            m.asset_url("ui.zip"),
            "https://github.com/Jacques-X/Banditur/releases/download/v3.0.0-beta.1/ui.zip",
            "the stable path is unchanged"
        );
        // Fetched on the beta channel, fetch_manifest sets download_tag to the rolling release.
        m.download_tag = "beta".to_string();
        assert_eq!(
            m.asset_url("ui.zip"),
            "https://github.com/Jacques-X/Banditur/releases/download/beta/ui.zip",
            "beta assets live on the rolling release, not the version tag"
        );
        assert_eq!(
            m.asset_url("engine.zip"),
            "https://github.com/Jacques-X/Banditur/releases/download/beta/engine.zip"
        );
    }

    #[test]
    fn a_windows_manifest_parses_with_its_own_asset_names() {
        let text = manifest_json("2.5.0")
            .replace("Banditur.app.zip", "Banditur-setup-windows-x86_64.exe")
            .replace("engine.zip", "engine-windows-x86_64.zip");
        let m = parse_manifest(&text).unwrap();
        assert_eq!(m.pieces.core.asset, "Banditur-setup-windows-x86_64.exe");
        assert_eq!(m.pieces.engine.asset, "engine-windows-x86_64.zip");
        assert_eq!(m.pieces.ui.asset, "ui.zip");
        assert_eq!(
            m.asset_url(&m.pieces.core.asset),
            "https://github.com/Jacques-X/Banditur/releases/download/v2.5.0/Banditur-setup-windows-x86_64.exe"
        );
    }

    #[test]
    fn the_app_can_update_itself_only_from_an_installed_location() {
        // Mac
        assert!(installed_location(Path::new("/Applications/Banditur.app/Contents/MacOS/banditur"), false));
        assert!(!installed_location(Path::new("/Users/x/Banditur/src-tauri/target/debug/banditur"), false));
        // Windows
        assert!(installed_location(Path::new(r"C:\Users\Jacques\AppData\Local\Banditur\banditur.exe"), true));
        assert!(installed_location(Path::new(r"C:\Users\Jacques\AppData\Local\Programs\Banditur\Banditur.exe"), true));
        assert!(installed_location(Path::new(r"D:\Target Files\Banditur\banditur.exe"), true), "a folder merely called target files");
        assert!(!installed_location(Path::new(r"C:\dev\Banditur\src-tauri\target\debug\banditur.exe"), true));
        assert!(!installed_location(Path::new(r"C:\dev\Banditur\src-tauri\TARGET\Release\banditur.exe"), true));
        assert!(!installed_location(Path::new("C:/dev/Banditur/src-tauri/target/release/banditur.exe"), true));
        assert!(!installed_location(Path::new(r"C:\Banditur\banditur"), true), "not an exe");
    }

    #[test]
    fn a_staged_installer_needs_its_record_and_the_recorded_size() {
        let meta = format!(r#"{{"sha256":"{}","bytes":5}}"#, sha('a'));
        assert!(staged_meta_ok(&meta, Some(5)));
        assert!(!staged_meta_ok(&meta, Some(4)), "truncated");
        assert!(!staged_meta_ok(&meta, None), "no file");
        assert!(!staged_meta_ok("", Some(5)));
        assert!(!staged_meta_ok("{oops", Some(5)));
        assert!(!staged_meta_ok(r#"{"sha256":"abc","bytes":5}"#, Some(5)), "not a SHA-256");
        assert!(!staged_meta_ok(&format!(r#"{{"sha256":"{}","bytes":0}}"#, sha('a')), Some(0)));
    }

    #[test]
    fn the_installer_is_staged_with_its_record_and_is_then_pending() {
        let base = scratch("stage-installer");
        let part = base.join("downloads").join("Banditur-setup-windows-x86_64.exe.part");
        std::fs::create_dir_all(part.parent().unwrap()).unwrap();
        std::fs::write(&part, b"MZ-installer").unwrap();
        let info = PieceInfo { asset: "Banditur-setup-windows-x86_64.exe".into(), bytes: 12, sha256: sha('A'), fingerprint: "fc".into(), ..Default::default() };
        assert!(!staged_installer_ok(&base));
        stage_installer(&base, &part, &info).unwrap();
        assert!(staged_installer_ok(&base));
        assert_eq!(std::fs::read(base.join(STAGED).join(INSTALLER)).unwrap(), b"MZ-installer");
        let meta: StagedMeta = serde_json::from_str(&std::fs::read_to_string(base.join(STAGED).join(INSTALLER_META)).unwrap()).unwrap();
        assert_eq!(meta, StagedMeta { sha256: sha('a'), bytes: 12 });
        assert!(!base.join(format!("{STAGED}.partial")).exists());
        let next = Recorded { version: "2.5.0".into(), ..Default::default() };
        assert!(is_pending(&next, staged_installer_ok(&base), "2.4.1"));
        assert!(!is_pending(&next, staged_installer_ok(&base), "2.5.0"));
        // A damaged stage is not pending.
        std::fs::write(base.join(STAGED).join(INSTALLER), b"MZ-short").unwrap();
        assert!(!is_pending(&next, staged_installer_ok(&base), "2.4.1"));
        // Something that is not a Windows program is refused.
        std::fs::write(&part, b"<html>404").unwrap();
        assert_eq!(stage_installer(&base, &part, &info).unwrap_err(), BAD_PIECE);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_engine_marker_is_the_platforms_executable() {
        assert_eq!(crate::components::ENGINE_EXE, if cfg!(windows) { "transcribe-bundle.exe" } else { "transcribe-bundle" });
    }

    #[test]
    fn powershell_text_is_quoted_so_it_cannot_end_the_string() {
        assert_eq!(ps_quote("abc"), "'abc'");
        assert_eq!(ps_quote("L-app l'antika"), "'L-app l''antika'");
        assert_eq!(ps_quote("'; Remove-Item C:\\ ; '"), "'''; Remove-Item C:\\ ; '''");
        assert_eq!(ps_quote(""), "''");
    }

    #[test]
    fn the_powershell_helper_is_static_text_with_arguments() {
        let text = helper_ps1();
        assert!(!text.contains("@@"), "every placeholder is filled");
        // Arguments in the order spawn_helper_windows passes them.
        let params = text.find("param(").unwrap();
        let order = ["$ProcId", "$Installer", "$Sha256", "$Base", "$Exe", "$Version"].map(|n| text[params..].find(n).unwrap());
        assert!(order.windows(2).all(|w| w[0] < w[1]), "{order:?}");
        // What the helper does.
        assert!(text.contains("'/S'"), "silent NSIS install");
        assert!(text.contains("-Algorithm SHA256"));
        assert!(text.contains("pieces.next.json") && text.contains("'pieces.json'") && text.contains("'staged-app'"));
        assert!(text.contains("update-result.json") && text.contains("update.log"));
        assert!(text.contains("-lt 120"), "waits 60 s (120 x 500 ms)");
        assert!(text.contains("Start-Process -FilePath $Exe"), "reopens the app");
        // The timeout message is the Mac helper's.
        assert!(text.contains(&ps_quote("Banditur ma ngħalaqx fil-ħin. L-app ma nbidlitx.")));
        assert!(HELPER.contains("Banditur ma ngħalaqx fil-ħin. L-app ma nbidlitx."));
        // An apostrophe in a message is doubled.
        assert!(HELPER_ERR_INSTALLER_POST.contains('\'') && text.contains("Erġa'' pprova"));
        // No path or value of this machine is part of the script.
        assert!(!text.contains("AppData") && !text.contains("C:\\"));
        // Same result shape as the Mac's: ok, version | error, at.
        assert!(text.contains("$o = [ordered]@{ ok = $ok }"));
        assert!(text.find("$o['version']").unwrap() < text.find("$o['at']").unwrap());
    }

    #[test]
    fn the_helper_file_has_a_bom_so_windows_powershell_reads_the_maltese_letters() {
        let bytes = helper_ps1_bytes();
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        assert!(String::from_utf8(bytes[3..].to_vec()).unwrap().contains('ħ'));
    }

    #[test]
    fn powershell_is_found_by_its_full_path() {
        assert_eq!(
            powershell_path(Some(std::ffi::OsStr::new("/win"))),
            PathBuf::from("/win").join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe")
        );
        assert_eq!(powershell_path(None), PathBuf::from("powershell.exe"));
        assert_eq!(powershell_path(Some(std::ffi::OsStr::new(""))), PathBuf::from("powershell.exe"));
    }
}
