//! Versioned local work and portable project files. No browser-storage quota.
use serde_json::Value;
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
const MAX_JSON: u64 = 16 * 1024 * 1024;
fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("projects");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}
/// A managed asset of a project (`<projects>/<id>/<name>`): a pinned overlay or a copied photo,
/// named after the first 16 hex digits of its SHA-256 so the name verifies the bytes.
fn asset_ok(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else { return false };
    let hash = stem.strip_prefix("overlay-").or_else(|| stem.strip_prefix("photo-"));
    let kind_ok = (stem.starts_with("overlay-") && ext == "png")
        || (stem.starts_with("photo-") && ext == "jpg");
    kind_ok && hash.is_some_and(|h| h.len() == 16 && h.chars().all(|c| c.is_ascii_hexdigit()))
}
const MAX_OVERLAY: usize = 40 * 1024 * 1024;
const MAX_PHOTO: usize = 64 * 1024 * 1024;
fn asset_limit(name: &str) -> usize {
    if name.starts_with("overlay-") { MAX_OVERLAY } else { MAX_PHOTO }
}
fn digest16(bytes: &[u8]) -> (String, String) {
    use sha2::{Digest, Sha256};
    let full = format!("{:x}", Sha256::digest(bytes));
    let short = full[..16].to_owned();
    (full, short)
}
fn asset_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("Identifikatur mhux validu.".into());
    }
    Ok(root(app)?.join(id))
}
/// Writes `bytes` into the project's asset folder unless that exact file is already there.
fn store_asset(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = dir.join(name);
    if dest.metadata().map(|m| m.len() == bytes.len() as u64).unwrap_or(false) {
        return Ok(());
    }
    atomic(&dest, bytes)
}
/// The names of the assets a post project points at (`data.overlayRef.file`, `data.photoAsset.file`).
fn referenced_assets(project: &Value) -> Vec<String> {
    ["overlayRef", "photoAsset"]
        .iter()
        .filter_map(|k| project["data"][k]["file"].as_str())
        .filter(|f| asset_ok(f))
        .map(str::to_owned)
        .collect()
}
/// Removes managed assets nothing refers to any more, but only ones older than a minute so a
/// pin written just before its project record is never taken away.
fn prune_assets(dir: &Path, keep: &[String]) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let old = e.metadata().and_then(|m| m.modified()).ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|d| d.as_secs() > 60);
        if asset_ok(&name) && !keep.contains(&name) && old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}
/// What Home, the palette and the "recent" lists need from a project without its `data`:
/// every top-level field but `data`, and a small `summary` (counts, owner profile, source path).
fn summarize(project: &Value) -> Value {
    let mut out = project.clone();
    let data = out.as_object_mut().and_then(|o| o.remove("data")).unwrap_or(Value::Null);
    let mut summary = serde_json::Map::new();
    if let Some(p) = data["profileId"].as_str() {
        summary.insert("profileId".into(), p.into());
    }
    match project["kind"].as_str() {
        Some("subtitles") => {
            summary.insert("cues".into(), data["cues"].as_array().map_or(0, Vec::len).into());
        }
        Some("fireworks") => {
            summary.insert("items".into(), data["items"].as_array().map_or(0, Vec::len).into());
            if let Some(p) = data["sources"][0]["path"].as_str() {
                summary.insert("sourcePath".into(), p.into());
            }
        }
        _ => {}
    }
    out["summary"] = Value::Object(summary);
    out
}
fn meta_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.meta.json"))
}
fn validate(project: &Value) -> Result<String, String> {
    let id = project["id"]
        .as_str()
        .ok_or("Il-proġett jeħtieġ identifikatur.")?;
    if !valid_id(id)
        || project["version"] != 1
        || !["subtitles", "post", "event", "fireworks"].contains(&project["kind"].as_str().unwrap_or(""))
    {
        return Err("Format tal-proġett mhux validu.".into());
    }
    let data = &project["data"];
    if project["kind"] == "subtitles" {
        let cues = data["cues"].as_array().ok_or("Subtitles mhux validi.")?;
        if cues.len() > 100000
            || cues.iter().any(|c| {
                c["start"].as_f64().is_none()
                    || c["end"].as_f64().is_none()
                    || c["words"].as_array().is_none_or(|words| {
                        words.iter().any(|w| {
                            w["text"].as_str().is_none()
                                || w["start"].as_f64().is_none()
                                || w["end"].as_f64().is_none()
                        })
                    })
            })
        {
            return Err("Subtitles mhux validi.".into());
        }
    }
    if project["kind"] == "fireworks" {
        let items = data["items"].as_array().ok_or("Murtali mhux validi.")?;
        if items.len() > 5000
            || items.iter().any(|i| {
                let (s, e) = (i["start"].as_f64(), i["end"].as_f64());
                s.is_none() || e.is_none() || s >= e
            })
        {
            return Err("Murtali mhux validi.".into());
        }
    }
    if project["kind"] == "post" && !data["template"].is_object() {
        return Err("Template tal-proġett mhux valida.".into());
    }
    Ok(id.to_owned())
}
pub(crate) fn atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    std::fs::rename(tmp, path).map_err(|e| e.to_string())
}
#[tauri::command]
pub(crate) fn save_project(app: AppHandle, project: Value) -> Result<(), String> {
    let id = validate(&project)?;
    let bytes = serde_json::to_vec(&project).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_JSON {
        return Err("Il-proġett huwa kbir wisq.".into());
    }
    let dir = root(&app)?;
    atomic(&dir.join(format!("{id}.json")), &bytes)?;
    // The summary file is only a cache of the record: a failed write is rebuilt by the next list.
    if let Ok(meta) = serde_json::to_vec(&summarize(&project)) {
        let _ = atomic(&meta_path(&dir, &id), &meta);
    }
    if project["kind"] == "post" {
        prune_assets(&dir.join(&id), &referenced_assets(&project));
    }
    Ok(())
}
/// Summaries of every saved project (no `data`), newest first. Each project has a small
/// `<id>.meta.json` next to its record; a project without one, or older than its record, is read
/// whole once and its summary written, so the next start reads only the small files.
#[tauri::command]
pub(crate) fn list_projects(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = root(&app)?;
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let Some(id) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json"))
            .filter(|id| valid_id(id))
            .map(str::to_owned)
        else {
            continue;
        };
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() > MAX_JSON {
            continue;
        }
        let cached = std::fs::metadata(meta_path(&dir, &id))
            .ok()
            .filter(|m| m.modified().ok() >= meta.modified().ok())
            .and_then(|_| std::fs::read_to_string(meta_path(&dir, &id)).ok())
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .filter(|v| v["id"] == id.as_str() && v["summary"].is_object());
        if let Some(v) = cached {
            out.push(v);
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(p) = serde_json::from_str::<Value>(&text) {
                if validate(&p).is_ok() {
                    let summary = summarize(&p);
                    if let Ok(bytes) = serde_json::to_vec(&summary) {
                        let _ = atomic(&meta_path(&dir, &id), &bytes);
                    }
                    out.push(summary);
                }
            }
        }
    }
    out.sort_by_key(|p| std::cmp::Reverse(p["savedAt"].as_u64().unwrap_or(0)));
    Ok(out)
}
/// One complete record, fetched when a project is opened.
#[tauri::command]
pub(crate) fn read_project(app: AppHandle, id: String) -> Result<Value, String> {
    if !valid_id(&id) {
        return Err("Identifikatur mhux validu.".into());
    }
    let path = root(&app)?.join(format!("{id}.json"));
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_JSON {
        return Err("Il-proġett huwa kbir wisq.".into());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let project: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    validate(&project)?;
    Ok(project)
}
/// Pins the overlay a draft is made with: copies the template's current `overlay.png` into the
/// project's folder as `overlay-<sha16>.png` and returns `{ file, sha256 }`. Later edits of the
/// template then cannot change the draft.
#[tauri::command]
pub(crate) fn pin_post_overlay(app: AppHandle, project_id: String, template_id: String) -> Result<Value, String> {
    let bytes = crate::post_templates::read_overlay(&app, &template_id)?;
    if bytes.len() > MAX_OVERLAY {
        return Err("L-overlay huwa kbir wisq.".into());
    }
    let (sha256, short) = digest16(&bytes);
    let file = format!("overlay-{short}.png");
    store_asset(&asset_dir(&app, &project_id)?, &file, &bytes)?;
    Ok(serde_json::json!({ "file": file, "sha256": sha256 }))
}
/// Keeps an image of a draft as a managed file: the raw body is a JPEG (`kind` header `photo`: a
/// photo that has no file on disk) or a PNG (`overlay`: an overlay revision). Header `project`
/// names the draft. Stored as `<kind>-<sha16>.<ext>`; `{ file, sha256 }` comes back.
#[tauri::command]
pub(crate) fn save_project_asset(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Value, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("save_project_asset: expected raw image data".into());
    };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let id = header("project").ok_or("save_project_asset: missing project")?;
    let (prefix, ext, magic, limit): (&str, &str, &[u8], usize) = match header("kind").as_deref() {
        Some("photo") => ("photo", "jpg", &[0xFF, 0xD8, 0xFF], MAX_PHOTO),
        Some("overlay") => ("overlay", "png", &[0x89, b'P', b'N', b'G'], MAX_OVERLAY),
        _ => return Err("save_project_asset: unknown kind".into()),
    };
    if data.len() < 8 || data.len() > limit || !data.starts_with(magic) {
        return Err("save_project_asset: wrong image type or too large".into());
    }
    let (sha256, short) = digest16(data);
    let file = format!("{prefix}-{short}.{ext}");
    store_asset(&asset_dir(&app, &id)?, &file, data)?;
    Ok(serde_json::json!({ "file": file, "sha256": sha256 }))
}
/// A managed asset as a `data:` URL (never taints the canvas), checked against its name's hash.
#[tauri::command]
pub(crate) fn read_project_asset(app: AppHandle, id: String, file: String) -> Result<String, String> {
    if !asset_ok(&file) {
        return Err("Isem tal-fajl mhux validu.".into());
    }
    let bytes = std::fs::read(asset_dir(&app, &id)?.join(&file))
        .map_err(|e| format!("Ma nstabx il-fajl tal-proġett: {e}"))?;
    let expect = file.rsplit_once('.').map(|(s, _)| s.rsplit('-').next().unwrap_or("")).unwrap_or("");
    if digest16(&bytes).1 != expect {
        return Err("Il-fajl tal-proġett inbidel jew għandu ħsara.".into());
    }
    let mime = if file.ends_with(".png") { "image/png" } else { "image/jpeg" };
    Ok(format!("data:{mime};base64,{}", crate::post_templates::base64(&bytes)))
}
/// Size and modification time of a file a draft refers to, to tell later whether it is the same file.
#[tauri::command]
pub(crate) fn file_fingerprint(path: String) -> Result<Value, String> {
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    Ok(serde_json::json!({ "size": meta.len(), "mtimeMs": mtime_ms }))
}
#[tauri::command]
pub(crate) fn delete_project(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Identifikatur mhux validu.".into());
    }
    let dir = root(&app)?;
    let path = dir.join(format!("{id}.json"));
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_file(meta_path(&dir, &id));
    // Its managed assets and any media a portable import copied in.
    let own = dir.join(&id);
    if own.is_dir() {
        let _ = std::fs::remove_dir_all(own);
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn export_project(
    app: AppHandle,
    mut project: Value,
    path: String,
    include_media: bool,
) -> Result<(), String> {
    validate(&project)?;
    if !path.ends_with(".banditur") {
        return Err("Uża l-estensjoni .banditur.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(path);
        let tmp = target.with_extension("banditur.tmp");
        let result = (|| {
            let file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
            let mut zip = zip::ZipWriter::new(file);
            let opt = zip::write::SimpleFileOptions::default();
            for (key, entry) in [("mediaPath", "media.bin"), ("logoPath", "logo.bin")] {
                let source = project[key].as_str().unwrap_or("").to_owned();
                project[format!("{key}Included")] = Value::Bool(false);
                if include_media && !source.is_empty() {
                    let ext = Path::new(&source)
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if !["mp4", "mov", "mp3", "wav", "jpg", "jpeg", "png", "webp"]
                        .contains(&ext.as_str())
                    {
                        return Err("Format tal-file mhux appoġġjat.".into());
                    }
                    let mut media = std::fs::File::open(&source)
                        .map_err(|e| format!("Ma nstabx il-file: {e}"))?;
                    if media.metadata().map_err(|e| e.to_string())?.len() > 2 * 1024 * 1024 * 1024 {
                        return Err(
                            "Il-file huwa akbar minn 2 GB. Esporta mingħajr media.".into()
                        );
                    }
                    zip.start_file(entry, opt).map_err(|e| e.to_string())?;
                    std::io::copy(&mut media, &mut zip).map_err(|e| e.to_string())?;
                    project[format!("{key}Included")] = Value::Bool(true);
                }
            }
            // Pinned overlay and copied photo of a Posts draft. The overlay is part of how the draft
            // looks, so it always travels; the photo is media and travels only with it.
            project["assetsIncluded"] = Value::Array(vec![]);
            if project["kind"] == "post" {
                let dir = asset_dir(&app, project["id"].as_str().unwrap_or(""))?;
                let mut names = Vec::new();
                for name in referenced_assets(&project) {
                    if name.starts_with("photo-") && !include_media {
                        continue;
                    }
                    let bytes = std::fs::read(dir.join(&name))
                        .map_err(|e| format!("Ma nstabx fajl tal-proġett ({name}): {e}"))?;
                    zip.start_file(format!("assets/{name}"), opt).map_err(|e| e.to_string())?;
                    zip.write_all(&bytes).map_err(|e| e.to_string())?;
                    names.push(Value::String(name));
                }
                project["assetsIncluded"] = Value::Array(names);
            }
            zip.start_file("project.json", opt)
                .map_err(|e| e.to_string())?;
            zip.write_all(&serde_json::to_vec(&project).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            zip.finish().map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
            Ok(())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(tmp);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn import_project(app: AppHandle, path: String) -> Result<Value, String> {
    if !path.ends_with(".banditur") {
        return Err("Agħżel proġett .banditur.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let mut text = String::new();
        zip.by_name("project.json")
            .map_err(|e| e.to_string())?
            .take(MAX_JSON + 1)
            .read_to_string(&mut text)
            .map_err(|e| e.to_string())?;
        if text.len() as u64 > MAX_JSON {
            return Err("Il-proġett huwa kbir wisq.".into());
        }
        let mut project: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        validate(&project)?;
        // Imports always get a new identity; never overwrite a local work session.
        let id = format!(
            "import-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        project["id"] = Value::String(id.clone());
        let dir = root(&app)?.join(&id);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let result = (|| {
            for (key, entry) in [("mediaPath", "media.bin"), ("logoPath", "logo.bin")] {
                if project[format!("{key}Included")].as_bool() == Some(true) {
                    let file = zip.by_name(entry).map_err(|e| e.to_string())?;
                    if file.size() > 2 * 1024 * 1024 * 1024 {
                        return Err("File kbir wisq.".into());
                    }
                    let original = project[key].as_str().unwrap_or("");
                    let ext = Path::new(original)
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("bin");
                    let safe_ext = if ["mp4", "mov", "mp3", "wav", "jpg", "jpeg", "png", "webp"]
                        .contains(&ext.to_lowercase().as_str())
                    {
                        ext
                    } else {
                        "bin"
                    };
                    let dest = dir.join(format!("{key}.{safe_ext}"));
                    let mut output = std::fs::File::create(&dest).map_err(|e| e.to_string())?;
                    std::io::copy(&mut file.take(2 * 1024 * 1024 * 1024 + 1), &mut output)
                        .map_err(|e| e.to_string())?;
                    project[key] = Value::String(dest.to_string_lossy().into_owned());
                }
            }
            // Managed assets: only the names this project refers to, size-capped and checked
            // against the hash in their name before they are written.
            let wanted = referenced_assets(&project);
            let included: Vec<String> = project["assetsIncluded"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
                .unwrap_or_default();
            for name in included.iter().filter(|n| wanted.contains(n)) {
                let entry = zip.by_name(&format!("assets/{name}")).map_err(|e| e.to_string())?;
                let limit = asset_limit(name);
                let mut bytes = Vec::new();
                entry.take(limit as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                let expect = name.rsplit_once('.').and_then(|(s, _)| s.rsplit('-').next()).unwrap_or("");
                if bytes.len() > limit || digest16(&bytes).1 != expect {
                    return Err("Fajl tal-proġett mhux validu.".into());
                }
                store_asset(&dir, name, &bytes)?;
            }
            project["assetsIncluded"] = Value::Array(included.iter().filter(|n| wanted.contains(n)).cloned().map(Value::String).collect());
            save_project(app, project.clone())?;
            Ok(project)
        })();
        if result.is_err() {
            let _ = std::fs::remove_dir_all(dir);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) fn read_work_text(path: String) -> Result<String, String> {
    let ext = Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !["srt", "csv", "btemplate"].contains(&ext.as_str()) {
        return Err("Format mhux appoġġjat.".into());
    }
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > MAX_JSON {
        return Err("Il-file huwa kbir wisq.".into());
    }
    let mut text = String::new();
    file.take(MAX_JSON)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    Ok(text)
}
#[tauri::command]
pub(crate) fn list_media_files(app: AppHandle, path: String) -> Result<Vec<String>, String> {
    crate::platform::allow_dir(&app, Path::new(&path));
    let mut media: Vec<&str> = vec!["jpg", "jpeg", "png", "webp", "mp4", "mov"];
    media.extend_from_slice(crate::raw_converter::raw_extensions());
    Ok(crate::files_with_ext(Path::new(&path), &media)?
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
pub(crate) fn save_work_text(path: String, content: String) -> Result<(), String> {
    if !path.ends_with(".btemplate") || content.len() as u64 > MAX_JSON {
        return Err("Uża pack .btemplate sa 16 MB.".into());
    }
    let value: Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if value["format"] != "banditur-templates" || value["version"] != 1 {
        return Err("Format mhux validu.".into());
    }
    atomic(Path::new(&path), content.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_rejects_paths_as_ids_and_invalid_payloads() {
        assert!(
            validate(&serde_json::json!({"id":"../outside","version":1,"kind":"event"})).is_err()
        );
        assert!(validate(&serde_json::json!({"id":"valid","version":2,"kind":"event"})).is_err());
        assert!(validate(&serde_json::json!({"id":"valid","version":1,"kind":"subtitles","data":{"cues":[{"start":0,"end":1,"words":[{}]}]}})).is_err());
        assert!(
            validate(&serde_json::json!({"id":"valid","version":1,"kind":"post","data":{}}))
                .is_err()
        );
    }
    #[test]
    fn fireworks_project_needs_items_with_ordered_times() {
        let ok = |items: Value| {
            validate(&serde_json::json!({"id":"fw","version":1,"kind":"fireworks","data":{"items":items}}))
        };
        assert!(ok(serde_json::json!([{"start":1.0,"end":4.5}])).is_ok());
        assert!(ok(serde_json::json!([])).is_ok());
        assert!(ok(serde_json::json!([{"start":4.0,"end":4.0}])).is_err());
        assert!(ok(serde_json::json!([{"start":"a","end":4.0}])).is_err());
        assert!(ok(serde_json::json!({})).is_err());
        assert!(
            validate(&serde_json::json!({"id":"fw","version":1,"kind":"fireworks","data":{}}))
                .is_err()
        );
    }
    #[test]
    fn asset_names_are_hash_named_and_plain() {
        assert!(asset_ok("overlay-0123456789abcdef.png"));
        assert!(asset_ok("photo-0123456789ABCDEF.jpg"));
        for bad in ["overlay-0123456789abcdef.jpg", "photo-0123456789abcdef.png", "../photo-0123456789abcdef.jpg",
                    "overlay-short.png", "media.bin", "overlay-0123456789abcdeg.png", "overlay-0123456789abcdef"] {
            assert!(!asset_ok(bad), "{bad}");
        }
        let (full, short) = digest16(b"abc");
        assert_eq!(&full[..16], short);
        assert_eq!(short, "ba7816bf8f01cfea");
    }
    #[test]
    fn summary_drops_data_and_keeps_counts() {
        let sub = summarize(&serde_json::json!({"id":"a","version":1,"kind":"subtitles","name":"n","mediaPath":"/x.mp4","savedAt":5,
            "data":{"cues":[{},{}],"profileId":"p1"}}));
        assert!(sub.get("data").is_none());
        assert_eq!(sub["summary"]["cues"], 2);
        assert_eq!(sub["summary"]["profileId"], "p1");
        assert_eq!(sub["mediaPath"], "/x.mp4");
        let fw = summarize(&serde_json::json!({"id":"f","version":1,"kind":"fireworks","data":{"items":[{}],"sources":[{"path":"/v.mp4"}]}}));
        assert_eq!(fw["summary"]["items"], 1);
        assert_eq!(fw["summary"]["sourcePath"], "/v.mp4");
        let post = summarize(&serde_json::json!({"id":"p","version":1,"kind":"post","data":{"template":{},"photo":"data:big"}}));
        assert!(post["summary"].as_object().unwrap().is_empty());
    }
    #[test]
    fn referenced_assets_come_from_the_draft_only() {
        let p = serde_json::json!({"data":{"overlayRef":{"file":"overlay-0123456789abcdef.png"},"photoAsset":{"file":"../evil.jpg"}}});
        assert_eq!(referenced_assets(&p), vec!["overlay-0123456789abcdef.png".to_owned()]);
    }
    #[test]
    fn stored_asset_is_written_once_and_pruned_when_unreferenced() {
        let dir = std::env::temp_dir().join(format!("banditur-assets-test-{}", std::process::id()));
        store_asset(&dir, "photo-0123456789abcdef.jpg", b"abc").unwrap();
        store_asset(&dir, "photo-0123456789abcdef.jpg", b"abc").unwrap();
        // Fresh files survive a prune even when unreferenced.
        prune_assets(&dir, &[]);
        assert!(dir.join("photo-0123456789abcdef.jpg").exists());
        let _ = std::fs::remove_dir_all(dir);
    }
    #[test]
    fn atomic_project_write_replaces_complete_json() {
        let dir =
            std::env::temp_dir().join(format!("banditur-project-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("work.json");
        atomic(&path, b"{\"revision\":1}").unwrap();
        atomic(&path, b"{\"revision\":2}").unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap()["revision"],
            2
        );
        assert!(!path.with_extension("tmp").exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
