//! Models downloaded on demand from a GitHub release (Settings → Komponenti, Traskrittura, Awdjo).
//!
//! `src-tauri/models.json` lists every model: its release tag, and each file with the asset name on
//! GitHub, the exact size and the SHA-256. A model lives in `<app data>/models/<id>/`. It counts as
//! installed when every file is there with the exact size. A download goes through
//! `<app data>/models/<id>.partial/` (curl, then size and checksum checks) and the folder is renamed
//! into place only when everything matched, so a half download never looks installed.
//!
//! `scripts/upload-models.sh` publishes the files and fills in sizes and checksums. A model whose
//! checksums are still empty is "not published yet" and refuses to download.
//!
//! The helpers `curl_download`, `sha256_file` and `verify_file` are shared with `release_update.rs`.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const CATALOGUE: &str = include_str!("../models.json");

pub(crate) const MALTESE: &str = "maltese-whisper";
pub(crate) const NEMOTRON: &str = "nemotron-reuse";

const OFFLINE: &str = "Ma setax tniżżel il-fajl. Iċċekkja l-konnessjoni u erġa' pprova.";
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
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ModelEntry {
    pub(crate) id: String,
    pub(crate) tag: String,
    pub(crate) label: String,
    pub(crate) files: Vec<ModelFile>,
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
        for f in &m.files {
            let sha_ok = f.sha256.is_empty() || (f.sha256.len() == 64 && f.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            if !safe_name(&f.name) || !safe_name(&f.asset) || !sha_ok {
                return Err(format!("models.json: bad file “{}” in “{}”", f.name, m.id));
            }
        }
    }
    Ok(cat)
}

pub(crate) fn catalogue() -> Result<Catalogue, String> {
    parse_catalogue(CATALOGUE)
}

fn entry(id: &str) -> Result<(Catalogue, ModelEntry), String> {
    let cat = catalogue()?;
    let m = cat.models.iter().find(|m| m.id == id).cloned().ok_or_else(|| format!("Model mhux magħruf: {id}"))?;
    Ok((cat, m))
}

/// `https://github.com/<repo>/releases/download/<tag>/<asset>`
pub(crate) fn asset_url(repo: &str, tag: &str, asset: &str) -> String {
    format!("https://github.com/{repo}/releases/download/{tag}/{asset}")
}

/// Every file has a size and a checksum (the upload script ran).
pub(crate) fn is_published(m: &ModelEntry) -> bool {
    m.files.iter().all(|f| f.bytes > 0 && !f.sha256.is_empty())
}

// ── Where models live ────────────────────────────────────────────────────────

fn models_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("models"))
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

/// Download `url` to `dest` with the system curl (always on macOS), following redirects over https only.
/// `progress` gets 0.0-1.0 while the file grows (only when `expected` > 0). The caller owns `dest`.
pub(crate) fn curl_download(url: &str, dest: &Path, expected: u64, progress: &mut dyn FnMut(f64)) -> Result<(), String> {
    let _ = std::fs::remove_file(dest);
    let mut child = Command::new("/usr/bin/curl")
        .args(["-fsSL", "--retry", "2", "--connect-timeout", "20", "--proto", "=https", "--proto-redir", "=https", "-o"])
        .arg(dest)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => {
                if expected > 0 {
                    let got = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
                    progress((got as f64 / expected as f64).min(1.0));
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    if !status.success() {
        let _ = std::fs::remove_file(dest);
        return Err(OFFLINE.to_string());
    }
    progress(1.0);
    Ok(())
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

    let sizes: Vec<u64> = m.files.iter().map(|f| f.bytes).collect();
    let result = (|| -> Result<(), String> {
        for (i, f) in m.files.iter().enumerate() {
            let url = asset_url(&cat.repo, &m.tag, &f.asset);
            let dest = partial.join(&f.name);
            let mut last = -1.0;
            curl_download(&url, &dest, f.bytes, &mut |frac| {
                let v = overall_percent(&sizes, i, frac).round();
                if v != last {
                    last = v;
                    emit_progress(app, id, v);
                }
            })?;
            verify_file(&dest, f.bytes, &f.sha256)?;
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
    /// The Maltese model is not downloaded but another copy is usable (local build, bundle, checkout).
    elsewhere: bool,
    /// The catalogue has sizes and checksums, so it can be downloaded.
    published: bool,
}

/// For Settings, Traskrittura and Awdjo: every model, whether it is downloaded and whether it can be.
#[tauri::command]
pub(crate) fn model_status(app: AppHandle) -> Result<Vec<ModelStatus>, String> {
    let cat = catalogue()?;
    let mut out = vec![];
    for m in &cat.models {
        let dir = model_dir(&app, &m.id)?;
        let installed = files_ready(&dir, m);
        out.push(ModelStatus {
            id: m.id.clone(),
            label: m.label.clone(),
            installed,
            bytes: if installed { installed_bytes(&dir, m) } else { 0 },
            dir: dir.to_string_lossy().into_owned(),
            elsewhere: m.id == MALTESE && !installed && crate::components::model_elsewhere(&app),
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
/// Maltese model can be removed while a transcription runs: the engine has already loaded it.
#[tauri::command]
pub(crate) fn model_remove(
    app: AppHandle,
    id: String,
    awdjo: tauri::State<'_, crate::awdjo::AwdjoState>,
) -> Result<(), String> {
    entry(&id)?;
    if id == NEMOTRON && awdjo.child.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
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
        ModelFile { name: name.into(), asset: format!("x.{name}"), bytes, sha256: String::new() }
    }

    #[test]
    fn the_shipped_catalogue_parses() {
        let cat = catalogue().unwrap();
        let ids: Vec<&str> = cat.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec![MALTESE, NEMOTRON]);
        assert_eq!(cat.repo, "Jacques-X/Banditur");
        let maltese = &cat.models[0];
        assert_eq!(maltese.files.last().unwrap().name, "weights.safetensors", "the big file comes last");
        assert!(is_published(maltese));
        for m in &cat.models {
            assert!(m.files.len() >= 2);
            let big = m.files.last().unwrap();
            assert!(big.name.ends_with(".safetensors"), "{}: weights last", m.id);
        }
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
        let ok = r#"{"repo":"a/b","models":[{"id":"m","tag":"t","label":"L","files":[{"name":"x","asset":"a"}]}]}"#;
        assert!(parse_catalogue(ok).is_ok());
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
        let m = ModelEntry { id: "m".into(), tag: "t".into(), label: "L".into(), files: vec![file("a.json", 2), file("w.bin", 10)] };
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
}
