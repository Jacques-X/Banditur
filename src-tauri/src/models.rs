//! Models downloaded on demand from a GitHub release (Settings → Komponenti, Traskrittura, Awdjo).
//!
//! `src-tauri/models.json` lists every model: its release tag, and each file with the asset name on
//! GitHub, the exact size and the SHA-256. A model lives in `<app data>/models/<id>/`. It counts as
//! installed when every file is there with the exact size. A download goes through
//! `<app data>/models/<id>.partial/` (`platform::download`, then size and checksum checks) and the folder is renamed
//! into place only when everything matched, so a half download never looks installed.
//!
//! `scripts/upload-models.sh` publishes the files and fills in sizes and checksums. A model whose
//! checksums are still empty (or a file of size 0) is "not published yet": it is listed as unavailable and
//! refuses to download.
//!
//! Each model names the platforms it is for (`"platforms"`, e.g. `macos-aarch64`, `windows-x86_64`); every
//! command only sees this platform's models. On Windows the models live under `%LOCALAPPDATA%`.
//!
//! A file bigger than GitHub's 2 GiB asset limit is published in `"parts"` (`<asset>.001`, `.002`, …; each with
//! asset, bytes and sha256, in order). The file's own `bytes` / `sha256` are those of the joined whole: the parts
//! are downloaded in turn, checked, appended to the file and deleted, then the whole is checked.
//!
//! The helpers `curl_download` (now `platform::download`), `sha256_file` and `verify_file` are shared with `release_update.rs`.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

const CATALOGUE: &str = include_str!("../models.json");

pub(crate) const MALTESE: &str = "maltese-whisper";
pub(crate) const NEMOTRON: &str = "nemotron-reuse";
pub(crate) const MALTESE_CT2: &str = "maltese-whisper-ct2";
pub(crate) const NEMOTRON_ONNX: &str = "nemotron-reuse-onnx";

/// The ids of the transcription model and the Awdjo model on `platform` (the Mac keeps the MLX ones).
pub(crate) fn model_ids_for(platform: &str) -> (&'static str, &'static str) {
    if platform.starts_with("windows") {
        (MALTESE_CT2, NEMOTRON_ONNX)
    } else {
        (MALTESE, NEMOTRON)
    }
}

/// The transcription model of this platform.
pub(crate) fn transcription_model_id() -> &'static str {
    model_ids_for(crate::platform::platform_id()).0
}

/// The Awdjo model of this platform.
pub(crate) fn awdjo_model_id() -> &'static str {
    model_ids_for(crate::platform::platform_id()).1
}

const NOT_PUBLISHED: &str =
    "Dan il-model għadu mhux ippubblikat fuq GitHub (is-sums tal-fajls għadhom vojta). Ara RELEASE.md, “upload-models.sh”.";
const BAD_FILE: &str = "Il-fajl imniżżel mhuwiex dak mistenni (id-daqs jew il-checksum ma jaqblux). Erġa' pprova.";

// ── The catalogue ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ModelFile {
    pub(crate) name: String,
    pub(crate) asset: String,
    /// Exact size; 0 while the model is unpublished (then any non-empty file counts as present).
    #[serde(default)]
    pub(crate) bytes: u64,
    /// Lower-case hex SHA-256; empty while the model is unpublished.
    #[serde(default)]
    pub(crate) sha256: String,
    /// Pieces of a file too big for one release asset, in order. Empty for an ordinary file.
    #[serde(default)]
    pub(crate) parts: Vec<FilePart>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct FilePart {
    pub(crate) asset: String,
    #[serde(default)]
    pub(crate) bytes: u64,
    #[serde(default)]
    pub(crate) sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ModelEntry {
    pub(crate) id: String,
    pub(crate) tag: String,
    pub(crate) label: String,
    /// Platform ids the model is for (`macos-aarch64`, `windows-x86_64`). Empty means every platform.
    #[serde(default)]
    pub(crate) platforms: Vec<String>,
    pub(crate) files: Vec<ModelFile>,
}

impl ModelEntry {
    pub(crate) fn is_for(&self, platform: &str) -> bool {
        self.platforms.is_empty() || self.platforms.iter().any(|p| p == platform)
    }
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Catalogue {
    pub(crate) repo: String,
    pub(crate) models: Vec<ModelEntry>,
}

/// A name that is safe to put in a path or a URL: letters, digits, `.`, `-`, `_` (not starting with `.`).
pub(crate) fn safe_name(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// Empty (unpublished) or 64 hex digits.
fn sha_shape_ok(s: &str) -> bool {
    s.is_empty() || (s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Parts have safe, distinct asset names and well-formed checksums; once published the part sizes add up to the
/// file's size.
fn validate_parts(f: &ModelFile) -> Result<(), String> {
    if f.parts.is_empty() {
        return Ok(());
    }
    for (i, p) in f.parts.iter().enumerate() {
        if !safe_name(&p.asset) || !sha_shape_ok(&p.sha256) {
            return Err(format!("bad part “{}”", p.asset));
        }
        if p.asset == f.asset || f.parts[..i].iter().any(|q| q.asset == p.asset) {
            return Err(format!("part “{}” is listed twice", p.asset));
        }
    }
    if f.bytes > 0 && f.parts.iter().all(|p| p.bytes > 0) && f.parts.iter().map(|p| p.bytes).sum::<u64>() != f.bytes {
        return Err("the parts do not add up to the file size".into());
    }
    Ok(())
}

pub(crate) fn parse_catalogue(text: &str) -> Result<Catalogue, String> {
    let cat: Catalogue = serde_json::from_str(text).map_err(|e| format!("models.json: {e}"))?;
    let repo_ok = cat.repo.split('/').count() == 2 && cat.repo.split('/').all(safe_name);
    if !repo_ok {
        return Err("models.json: repo must be owner/name".into());
    }
    let mut seen: Vec<&str> = vec![];
    for m in &cat.models {
        if !safe_name(&m.id) || !safe_name(&m.tag) || m.files.is_empty() {
            return Err(format!("models.json: bad model “{}”", m.id));
        }
        if seen.contains(&m.id.as_str()) {
            return Err(format!("models.json: model “{}” is listed twice", m.id));
        }
        seen.push(&m.id);
        if !m.platforms.iter().all(|p| safe_name(p)) {
            return Err(format!("models.json: bad platforms in “{}”", m.id));
        }
        for f in &m.files {
            if !safe_name(&f.name) || !safe_name(&f.asset) || !sha_shape_ok(&f.sha256) {
                return Err(format!("models.json: bad file “{}” in “{}”", f.name, m.id));
            }
            validate_parts(f).map_err(|e| format!("models.json: file “{}” in “{}”: {e}", f.name, m.id))?;
        }
    }
    Ok(cat)
}

pub(crate) fn catalogue() -> Result<Catalogue, String> {
    parse_catalogue(CATALOGUE)
}

/// The models of `platform`, in catalogue order.
pub(crate) fn models_for<'a>(cat: &'a Catalogue, platform: &str) -> Vec<&'a ModelEntry> {
    cat.models.iter().filter(|m| m.is_for(platform)).collect()
}

/// One model of this platform (a model of another platform is "unknown").
fn entry(id: &str) -> Result<(Catalogue, ModelEntry), String> {
    let cat = catalogue()?;
    let m = models_for(&cat, crate::platform::platform_id())
        .into_iter()
        .find(|m| m.id == id)
        .cloned()
        .ok_or_else(|| format!("Model mhux magħruf: {id}"))?;
    Ok((cat, m))
}

/// `https://github.com/<repo>/releases/download/<tag>/<asset>`
pub(crate) fn asset_url(repo: &str, tag: &str, asset: &str) -> String {
    format!("https://github.com/{repo}/releases/download/{tag}/{asset}")
}

/// Every file has a size and a checksum (the upload script ran), and so has every part of a split file.
/// A 0 / "" file is "not published yet".
pub(crate) fn is_published(m: &ModelEntry) -> bool {
    m.files.iter().all(|f| {
        f.bytes > 0 && !f.sha256.is_empty() && f.parts.iter().all(|p| p.bytes > 0 && !p.sha256.is_empty())
    })
}

// ── Where models live ────────────────────────────────────────────────────────

fn models_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::platform::heavy_data_dir(app)?.join("models"))
}

pub(crate) fn model_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !safe_name(id) {
        return Err(format!("Model mhux magħruf: {id}"));
    }
    Ok(models_root(app)?.join(id))
}

/// Every file is there; with a known size, the exact size (a truncated file is not a model).
pub(crate) fn files_ready(dir: &Path, m: &ModelEntry) -> bool {
    m.files.iter().all(|f| match std::fs::metadata(dir.join(&f.name)) {
        Ok(md) if md.is_file() => {
            if f.bytes > 0 {
                md.len() == f.bytes
            } else {
                md.len() > 0
            }
        }
        _ => false,
    })
}

/// The folder of a downloaded model, only when it is complete.
pub(crate) fn downloaded_dir(app: &AppHandle, id: &str) -> Option<PathBuf> {
    let (_, m) = entry(id).ok()?;
    let dir = model_dir(app, id).ok()?;
    files_ready(&dir, &m).then_some(dir)
}

/// Total size of the model's files on disk.
fn installed_bytes(dir: &Path, m: &ModelEntry) -> u64 {
    m.files.iter().map(|f| std::fs::metadata(dir.join(&f.name)).map(|x| x.len()).unwrap_or(0)).sum()
}

// ── Download helpers (shared with release_update.rs) ─────────────────────────

/// SHA-256 of a file as lower-case hex, read in chunks.
pub(crate) fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

/// The file has the exact size (when `bytes` > 0) and checksum (when `sha256` is not empty).
pub(crate) fn verify_file(path: &Path, bytes: u64, sha256: &str) -> Result<(), String> {
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if bytes > 0 && len != bytes {
        return Err(BAD_FILE.to_string());
    }
    if !sha256.is_empty() && !sha256_file(path)?.eq_ignore_ascii_case(sha256) {
        return Err(BAD_FILE.to_string());
    }
    Ok(())
}

/// Download `url` to `dest` (https only, redirects followed). `progress` gets 0.0-1.0 while the file grows
/// (only when `expected` > 0). The caller owns `dest`. Kept under its old name for `release_update.rs`.
pub(crate) fn curl_download(url: &str, dest: &Path, expected: u64, progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    crate::platform::download(url, dest, expected, progress)
}

/// Overall progress 0-100 across files: finished bytes plus the current file's fraction. A file of unknown
/// size weighs 1 MB.
pub(crate) fn overall_percent(sizes: &[u64], done_files: usize, current_fraction: f64) -> f64 {
    let w = |b: &u64| if *b > 0 { *b as f64 } else { 1_000_000.0 };
    let total: f64 = sizes.iter().map(w).sum();
    if total <= 0.0 {
        return 0.0;
    }
    let done: f64 = sizes.iter().take(done_files).map(w).sum();
    let cur = sizes.get(done_files).map(w).unwrap_or(0.0) * current_fraction.clamp(0.0, 1.0);
    ((done + cur) / total * 100.0).clamp(0.0, 100.0)
}

/// The weights of each unit of work in a model's download: a whole file, or each part of a split file.
pub(crate) fn download_sizes(m: &ModelEntry) -> Vec<u64> {
    m.files
        .iter()
        .flat_map(|f| if f.parts.is_empty() { vec![f.bytes] } else { f.parts.iter().map(|p| p.bytes).collect() })
        .collect()
}

/// Append the downloaded `parts` (in order) to `<dest>.partial`, deleting each part after it is appended (so the
/// disk never holds the file twice), then check the whole (`bytes`, `sha256`) and rename it to `dest`. Streamed:
/// nothing is loaded whole. On any failure the `.partial` file is removed.
pub(crate) fn join_parts(parts: &[PathBuf], dest: &Path, bytes: u64, sha256: &str) -> Result<(), String> {
    let mut name = dest.file_name().ok_or("bad destination")?.to_os_string();
    name.push(".partial");
    let partial = dest.with_file_name(name);
    let result = (|| -> Result<(), String> {
        let mut out = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        for p in parts {
            {
                let mut part = std::fs::File::open(p).map_err(|e| e.to_string())?;
                std::io::copy(&mut part, &mut out).map_err(|e| e.to_string())?;
            }
            std::fs::remove_file(p).map_err(|e| e.to_string())?;
        }
        std::io::Write::flush(&mut out).map_err(|e| e.to_string())?;
        drop(out);
        verify_file(&partial, bytes, sha256)?;
        std::fs::rename(&partial, dest).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result
}

// ── Downloading a model ──────────────────────────────────────────────────────

/// Ids being downloaded now (one download per model at a time).
static ACTIVE: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct ActiveGuard(String);

impl ActiveGuard {
    fn take(id: &str) -> Option<ActiveGuard> {
        let mut v = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        if v.iter().any(|x| x == id) {
            return None;
        }
        v.push(id.to_string());
        Some(ActiveGuard(id.to_string()))
    }
}

impl Drop for ActiveGuard {
    fn drop(&mut self) {
        let mut v = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        v.retain(|x| x != &self.0);
    }
}

fn emit_progress(app: &AppHandle, id: &str, value: f64) {
    app.emit("model-download", serde_json::json!({ "id": id, "type": "progress", "value": value })).ok();
}

fn download_blocking(app: &AppHandle, id: &str) -> Result<(), String> {
    let (cat, m) = entry(id)?;
    if !is_published(&m) {
        return Err(NOT_PUBLISHED.to_string());
    }
    let dir = model_dir(app, id)?;
    if files_ready(&dir, &m) {
        return Ok(());
    }
    let _guard = ActiveGuard::take(id).ok_or_else(|| "Il-model diġà qed jinżel.".to_string())?;
    let partial = models_root(app)?.join(format!("{id}.partial"));
    let _ = std::fs::remove_dir_all(&partial);
    std::fs::create_dir_all(&partial).map_err(|e| e.to_string())?;

    let sizes = download_sizes(&m);
    let result = (|| -> Result<(), String> {
        let mut unit = 0usize; // index into `sizes`: a whole file or one part
        for f in m.files.iter() {
            let dest = partial.join(&f.name);
            if f.parts.is_empty() {
                let url = asset_url(&cat.repo, &m.tag, &f.asset);
                let mut last = -1.0;
                crate::platform::download(&url, &dest, f.bytes, &mut |frac| {
                    let v = overall_percent(&sizes, unit, frac).round();
                    if v != last {
                        last = v;
                        emit_progress(app, id, v);
                    }
                })?;
                verify_file(&dest, f.bytes, &f.sha256)?;
                unit += 1;
            } else {
                let mut paths = vec![];
                for (n, p) in f.parts.iter().enumerate() {
                    let url = asset_url(&cat.repo, &m.tag, &p.asset);
                    let tmp = partial.join(format!("{}.part{:03}", f.name, n + 1));
                    paths.push(tmp.clone());
                    let mut last = -1.0;
                    crate::platform::download(&url, &tmp, p.bytes, &mut |frac| {
                        let v = overall_percent(&sizes, unit, frac).round();
                        if v != last {
                            last = v;
                            emit_progress(app, id, v);
                        }
                    })?;
                    verify_file(&tmp, p.bytes, &p.sha256)?;
                    unit += 1;
                }
                join_parts(&paths, &dest, f.bytes, &f.sha256)?;
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_dir_all(&partial);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::rename(&partial, &dir).map_err(|e| e.to_string())?;
    Ok(())
}

// ── Commands ─────────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelStatus {
    id: String,
    label: String,
    installed: bool,
    bytes: u64,
    dir: String,
    /// The transcription model is not downloaded but another copy is usable (local build, bundle, checkout).
    elsewhere: bool,
    /// The catalogue has sizes and checksums, so it can be downloaded.
    published: bool,
}

/// For Settings, Traskrittura and Awdjo: every model, whether it is downloaded and whether it can be.
#[tauri::command]
pub(crate) fn model_status(app: AppHandle) -> Result<Vec<ModelStatus>, String> {
    let cat = catalogue()?;
    let mut out = vec![];
    for m in models_for(&cat, crate::platform::platform_id()) {
        let dir = model_dir(&app, &m.id)?;
        let installed = files_ready(&dir, m);
        out.push(ModelStatus {
            id: m.id.clone(),
            label: m.label.clone(),
            installed,
            bytes: if installed { installed_bytes(&dir, m) } else { 0 },
            dir: dir.to_string_lossy().into_owned(),
            elsewhere: m.id == transcription_model_id() && !installed && crate::components::model_elsewhere(&app),
            published: is_published(m),
        });
    }
    Ok(out)
}

/// Download one model. Emits `model-download` `{ id, type: "progress" | "done" | "error", value | message }`
/// and also returns the result.
#[tauri::command]
pub(crate) async fn model_download(app: AppHandle, id: String) -> Result<(), String> {
    let app2 = app.clone();
    let id2 = id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || download_blocking(&app2, &id2))
        .await
        .map_err(|e| e.to_string())?;
    match &result {
        Ok(()) => {
            app.emit("model-download", serde_json::json!({ "id": id, "type": "done" })).ok();
        }
        Err(e) => {
            app.emit("model-download", serde_json::json!({ "id": id, "type": "error", "message": e })).ok();
        }
    }
    result
}

/// Delete a downloaded model (it can be downloaded again). Awdjo's model is kept while Awdjo runs. The
/// transcription model can be removed while a transcription runs: the engine has already loaded it.
#[tauri::command]
pub(crate) fn model_remove(
    app: AppHandle,
    id: String,
    awdjo: tauri::State<'_, crate::awdjo::AwdjoState>,
) -> Result<(), String> {
    entry(&id)?;
    if id == awdjo_model_id() && awdjo.child.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
        return Err("L-Awdjo qed jaħdem — stenna jew ikkanċella.".into());
    }
    if ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|x| x == &id) {
        return Err("Il-model qed jinżel.".into());
    }
    let dir = model_dir(&app, &id)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("banditur-models-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn file(name: &str, bytes: u64) -> ModelFile {
        ModelFile { name: name.into(), asset: format!("x.{name}"), bytes, sha256: String::new(), parts: vec![] }
    }

    #[test]
    fn the_shipped_catalogue_parses() {
        let cat = catalogue().unwrap();
        let ids: Vec<&str> = cat.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec![MALTESE, NEMOTRON, MALTESE_CT2, NEMOTRON_ONNX]);
        assert_eq!(cat.repo, "Jacques-X/Banditur");
        let maltese = &cat.models[0];
        assert_eq!(maltese.files.last().unwrap().name, "weights.safetensors", "the big file comes last");
        assert!(is_published(maltese));
        for m in &cat.models {
            assert!(!m.platforms.is_empty(), "{}: every model names its platforms", m.id);
            assert!(m.files.len() >= 2);
        }
        for m in &cat.models[..2] {
            assert_eq!(m.platforms, vec!["macos-aarch64"]);
            assert_eq!(m.tag, "models-v1");
            assert!(m.files.last().unwrap().name.ends_with(".safetensors"), "{}: weights last", m.id);
        }
        for m in &cat.models[2..] {
            assert_eq!(m.platforms, vec!["windows-x86_64"]);
            assert_eq!(m.tag, "models-v2");
        }
        let ct2 = &cat.models[2];
        assert_eq!(ct2.label, "Maltese model");
        let names: Vec<&str> = ct2.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["config.json", "vocabulary.json", "tokenizer.json", "README.md", "model.bin"], "big file last");
        let onnx = &cat.models[3];
        let names: Vec<&str> = onnx.files.iter().map(|f| f.name.as_str()).collect();
        for n in ["LICENSE", "config.json", "model.onnx"] {
            assert!(names.contains(&n), "{n}");
        }
    }

    #[test]
    fn each_platform_sees_only_its_models() {
        let cat = catalogue().unwrap();
        let ids = |p: &str| models_for(&cat, p).iter().map(|m| m.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids("macos-aarch64"), vec![MALTESE, NEMOTRON]);
        assert_eq!(ids("windows-x86_64"), vec![MALTESE_CT2, NEMOTRON_ONNX]);
        assert!(ids("linux-x86_64").is_empty());
        // The lookup of the running platform never returns another platform's model.
        let here = crate::platform::platform_id();
        for m in models_for(&cat, here) {
            assert!(entry(&m.id).is_ok());
        }
        let other = if here.starts_with("windows") { MALTESE } else { MALTESE_CT2 };
        assert!(entry(other).is_err());
        // An entry without platforms is for everyone.
        let m = ModelEntry { id: "m".into(), tag: "t".into(), label: "L".into(), platforms: vec![], files: vec![file("a", 1)] };
        assert!(m.is_for("anything"));
    }

    #[test]
    fn the_lookup_ids_follow_the_platform() {
        assert_eq!(model_ids_for("macos-aarch64"), (MALTESE, NEMOTRON));
        assert_eq!(model_ids_for("windows-x86_64"), (MALTESE_CT2, NEMOTRON_ONNX));
        assert_eq!(model_ids_for("linux-x86_64"), (MALTESE, NEMOTRON));
    }

    #[test]
    fn zero_placeholders_mean_not_published_and_never_crash() {
        let cat = catalogue().unwrap();
        // Every model in the catalogue is uploaded (models-v1 for the Mac, models-v2 for Windows).
        for id in [MALTESE, NEMOTRON, MALTESE_CT2, NEMOTRON_ONNX] {
            let m = cat.models.iter().find(|m| m.id == id).unwrap();
            assert!(is_published(m), "{id} has real sizes and checksums");
        }
        // A model whose files are all placeholders: not published; nothing on disk is not ready, and
        // asking for the size of nothing is 0.
        let mut m = cat.models.iter().find(|m| m.id == MALTESE_CT2).unwrap().clone();
        for f in &mut m.files {
            f.bytes = 0;
            f.sha256 = String::new();
        }
        assert!(!is_published(&m));
        let dir = scratch("placeholder-all");
        assert!(!files_ready(&dir, &m));
        assert_eq!(installed_bytes(&dir, &m), 0);
        // One placeholder file among real ones is enough to make the model unavailable.
        let mut m = cat.models[0].clone();
        m.files[0].bytes = 0;
        assert!(!is_published(&m));
        m.files[0].bytes = 1;
        m.files[0].sha256 = String::new();
        assert!(!is_published(&m));
    }

    #[test]
    fn a_bad_catalogue_is_refused() {
        assert!(parse_catalogue("{oops").is_err());
        let bad_repo = r#"{"repo":"nope","models":[]}"#;
        assert!(parse_catalogue(bad_repo).is_err());
        let traversal = r#"{"repo":"a/b","models":[{"id":"m","tag":"t","label":"L","files":[{"name":"../x","asset":"a"}]}]}"#;
        assert!(parse_catalogue(traversal).is_err());
        let bad_sha = r#"{"repo":"a/b","models":[{"id":"m","tag":"t","label":"L","files":[{"name":"x","asset":"a","sha256":"zz"}]}]}"#;
        assert!(parse_catalogue(bad_sha).is_err());
        let twice = r#"{"repo":"a/b","models":[
            {"id":"m","tag":"t","label":"L","files":[{"name":"x","asset":"a"}]},
            {"id":"m","tag":"t","label":"L","files":[{"name":"x","asset":"a"}]}]}"#;
        assert!(parse_catalogue(twice).is_err());
        let ok = r#"{"repo":"a/b","models":[{"id":"m","tag":"t","label":"L","platforms":["windows-x86_64"],"files":[{"name":"x","asset":"a"}]}]}"#;
        assert!(parse_catalogue(ok).is_ok());
        let bad_platform = r#"{"repo":"a/b","models":[{"id":"m","tag":"t","label":"L","platforms":["a b"],"files":[{"name":"x","asset":"a"}]}]}"#;
        assert!(parse_catalogue(bad_platform).is_err());
    }

    #[test]
    fn urls_point_at_the_release() {
        assert_eq!(
            asset_url("Jacques-X/Banditur", "models-v1", "maltese-whisper.config.json"),
            "https://github.com/Jacques-X/Banditur/releases/download/models-v1/maltese-whisper.config.json"
        );
    }

    #[test]
    fn unsafe_names_are_refused() {
        assert!(safe_name("model.safetensors"));
        assert!(safe_name("models-v1"));
        for bad in ["", ".hidden", "a/b", "a b", "..", "x;y", "é"] {
            assert!(!safe_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_model_is_ready_only_with_every_file_at_its_exact_size() {
        let dir = scratch("ready");
        let m = ModelEntry { id: "m".into(), tag: "t".into(), label: "L".into(), platforms: vec![], files: vec![file("a.json", 2), file("w.bin", 10)] };
        assert!(!files_ready(&dir, &m));
        std::fs::write(dir.join("a.json"), "{}").unwrap();
        assert!(!files_ready(&dir, &m), "weights missing");
        std::fs::write(dir.join("w.bin"), vec![0u8; 9]).unwrap();
        assert!(!files_ready(&dir, &m), "a truncated file");
        std::fs::write(dir.join("w.bin"), vec![0u8; 10]).unwrap();
        assert!(files_ready(&dir, &m));
        assert_eq!(installed_bytes(&dir, &m), 12);
        // Unknown size (unpublished): present and not empty is enough.
        let loose = ModelEntry { files: vec![file("a.json", 0)], ..m.clone() };
        assert!(files_ready(&dir, &loose));
        std::fs::write(dir.join("a.json"), "").unwrap();
        assert!(!files_ready(&dir, &loose));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn checksums_are_checked_on_a_real_file() {
        let dir = scratch("sha");
        let p = dir.join("f.txt");
        std::fs::write(&p, "abc").unwrap();
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(sha256_file(&p).unwrap(), abc);
        assert!(verify_file(&p, 3, abc).is_ok());
        assert!(verify_file(&p, 0, "").is_ok(), "nothing to compare");
        assert!(verify_file(&p, 4, abc).is_err(), "wrong size");
        assert!(verify_file(&p, 3, &"0".repeat(64)).is_err(), "wrong checksum");
        assert!(verify_file(&p, 3, &abc.to_uppercase()).is_ok(), "hex case does not matter");
        assert!(verify_file(&dir.join("missing"), 0, "").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn progress_runs_across_files() {
        assert_eq!(overall_percent(&[10, 90], 0, 0.0), 0.0);
        assert_eq!(overall_percent(&[10, 90], 1, 0.0), 10.0);
        assert!((overall_percent(&[10, 90], 1, 0.5) - 55.0).abs() < 1e-9);
        assert_eq!(overall_percent(&[10, 90], 2, 0.0), 100.0);
        assert_eq!(overall_percent(&[], 0, 0.5), 0.0);
        assert!(overall_percent(&[0, 0], 1, 0.5) > 0.0, "unknown sizes still move");
    }

    #[test]
    fn unpublished_models_are_not_downloadable() {
        let cat = catalogue().unwrap();
        let nemotron = cat.models.iter().find(|m| m.id == NEMOTRON).unwrap();
        // Until scripts/upload-models.sh has run, the Awdjo model has no checksums.
        assert_eq!(is_published(nemotron), nemotron.files.iter().all(|f| f.bytes > 0 && !f.sha256.is_empty()));
        let mut m = nemotron.clone();
        m.files[0].bytes = 0;
        assert!(!is_published(&m));
    }

    #[test]
    fn one_download_per_model() {
        let a = ActiveGuard::take("test-model-x").unwrap();
        assert!(ActiveGuard::take("test-model-x").is_none());
        assert!(ActiveGuard::take("test-model-y").is_some());
        drop(a);
        assert!(ActiveGuard::take("test-model-x").is_some());
    }

    fn split_json(parts: &str, bytes: u64) -> String {
        format!(
            r#"{{"repo":"a/b","models":[{{"id":"m","tag":"t","label":"L","files":[{{"name":"w.bin","asset":"m.w.bin","bytes":{bytes},"sha256":"","parts":{parts}}}]}}]}}"#
        )
    }

    #[test]
    fn split_files_parse_and_validate() {
        let h = "a".repeat(64);
        let ok = split_json(&format!(r#"[{{"asset":"m.w.bin.001","bytes":6,"sha256":"{h}"}},{{"asset":"m.w.bin.002","bytes":4,"sha256":"{h}"}}]"#), 10);
        let cat = parse_catalogue(&ok).unwrap();
        assert_eq!(cat.models[0].files[0].parts.len(), 2);
        assert_eq!(download_sizes(&cat.models[0]), vec![6, 4]);
        // Placeholders (0 bytes) and a missing parts key are fine.
        assert!(parse_catalogue(&split_json(r#"[{"asset":"m.w.bin.001"}]"#, 0)).is_ok());
        // Sum mismatch.
        assert!(parse_catalogue(&split_json(&format!(r#"[{{"asset":"m.w.bin.001","bytes":6,"sha256":"{h}"}},{{"asset":"m.w.bin.002","bytes":3,"sha256":"{h}"}}]"#), 10)).is_err());
        // Bad names, bad sha, duplicates.
        assert!(parse_catalogue(&split_json(r#"[{"asset":"../x"}]"#, 0)).is_err());
        assert!(parse_catalogue(&split_json(r#"[{"asset":"a b"}]"#, 0)).is_err());
        assert!(parse_catalogue(&split_json(r#"[{"asset":"p.001","sha256":"zz"}]"#, 0)).is_err());
        assert!(parse_catalogue(&split_json(r#"[{"asset":"p.001"},{"asset":"p.001"}]"#, 0)).is_err());
        assert!(parse_catalogue(&split_json(r#"[{"asset":"m.w.bin"}]"#, 0)).is_err(), "a part cannot reuse the file's asset");
    }

    #[test]
    fn a_split_file_is_published_only_with_all_parts() {
        let h = "b".repeat(64);
        let part = |b: u64, s: &str| FilePart { asset: "p".into(), bytes: b, sha256: s.into() };
        let mut f = file("w.bin", 10);
        f.sha256 = h.clone();
        f.parts = vec![part(6, &h), part(4, &h)];
        let mut m = ModelEntry { id: "m".into(), tag: "t".into(), label: "L".into(), platforms: vec![], files: vec![f] };
        assert!(is_published(&m));
        m.files[0].parts[1].sha256 = String::new();
        assert!(!is_published(&m));
        m.files[0].parts[1] = part(0, &h);
        assert!(!is_published(&m));
        m.files[0].parts.clear();
        assert!(is_published(&m), "no parts: the file's own numbers decide");
    }

    #[test]
    fn parts_are_joined_checked_and_removed() {
        let dir = scratch("join");
        let (a, b, c) = (dir.join("w.part001"), dir.join("w.part002"), dir.join("w.part003"));
        std::fs::write(&a, "hello ").unwrap();
        std::fs::write(&b, "wor").unwrap();
        std::fs::write(&c, "ld").unwrap();
        let dest = dir.join("w.bin");
        // sha256("hello world")
        let sha = "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9";
        join_parts(&[a.clone(), b.clone(), c.clone()], &dest, 11, sha).unwrap();
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "hello world");
        assert!(!a.exists() && !b.exists() && !c.exists(), "parts are deleted");
        assert!(!dir.join("w.bin.partial").exists());

        // A wrong checksum or size leaves nothing in place.
        let dest2 = dir.join("v.bin");
        std::fs::write(&a, "hello ").unwrap();
        std::fs::write(&b, "world").unwrap();
        assert!(join_parts(&[a.clone(), b.clone()], &dest2, 11, &"0".repeat(64)).is_err());
        assert!(!dest2.exists() && !dir.join("v.bin.partial").exists());
        std::fs::write(&a, "hello ").unwrap();
        std::fs::write(&b, "world").unwrap();
        assert!(join_parts(&[a.clone(), b.clone()], &dest2, 12, sha).is_err(), "wrong size");
        assert!(!dest2.exists());
        // A missing part fails too.
        assert!(join_parts(&[dir.join("nope")], &dest2, 0, "").is_err());
        assert!(!dest2.exists() && !dir.join("v.bin.partial").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn progress_is_smooth_across_parts_and_files() {
        let mut m = ModelEntry { id: "m".into(), tag: "t".into(), label: "L".into(), platforms: vec![], files: vec![file("a", 10), file("w.bin", 90)] };
        m.files[1].parts = vec![
            FilePart { asset: "p1".into(), bytes: 60, sha256: String::new() },
            FilePart { asset: "p2".into(), bytes: 30, sha256: String::new() },
        ];
        let sizes = download_sizes(&m);
        assert_eq!(sizes, vec![10, 60, 30]);
        assert!((overall_percent(&sizes, 1, 0.5) - 40.0).abs() < 1e-9);
        assert!((overall_percent(&sizes, 2, 0.0) - 70.0).abs() < 1e-9);
        assert_eq!(overall_percent(&sizes, 3, 0.0), 100.0);
    }
}
