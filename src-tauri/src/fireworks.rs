// Murtali (fireworks) analysis and export.
//
// The work lives in the transcription sidecar's one-shot modes (see
// sidecar/fireworks.py and sidecar/fireworks_render.py): it measures the
// sound of a video, cuts thumbnails, and renders the 16:9 / 9:16 exports with
// the same bundled ffmpeg. This module checks each request and hands it to
// the shared runner (`one_shot.rs`), which forwards the sidecar's JSON lines to the
// webview as `fireworks-update` events (each carries the request id) and lets the UI cancel.
//
// One analysis/export at a time (they share `FireworksState`); thumbnails are
// short and run unattached.

use crate::one_shot::{self, Contract};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;

pub(crate) struct FireworksState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}
one_shot::job_slot!(FireworksState);

const OLD_ENGINE: &str = "Aġġorna l-engine (Settings → Aġġornamenti) biex tuża l-Murtali.";
const CONTRACT: Contract = Contract {
    event: "fireworks-update",
    name: "fireworks",
    with_id: true,
    old_engine_flag: Some("--fireworks"),
    stopped_text: OLD_ENGINE,
    stopped_after_end: false,
};

/// Run `transcribe <flag> <job.json>` through the shared runner (`one_shot.rs`). With `attach` the child is
/// kept in `FireworksState`, so it can be cancelled and blocks a second job.
fn spawn_job(
    app: &AppHandle,
    flag: &str,
    job: serde_json::Value,
    request_id: String,
    attach: bool,
) -> Result<(), String> {
    one_shot::spawn::<FireworksState>(app, &CONTRACT, flag, one_shot::new_job_dir(&CONTRACT)?, job, request_id, attach)
}

fn check_source(path: &str) -> Result<(), String> {
    if !Path::new(path).is_file() {
        return Err("Il-video ma nstabx.".into());
    }
    Ok(())
}

/// Measure the sound of `path` (sidecar `--fireworks`). Progress and the final curves
/// arrive as `fireworks-update` events carrying `request_id`; the `done` event also
/// carries the file's `fingerprint` (`{ size, mtimeMs }`).
#[tauri::command]
pub(crate) async fn analyse_fireworks(
    app: AppHandle,
    state: tauri::State<'_, FireworksState>,
    path: String,
    request_id: String,
) -> Result<(), String> {
    check_source(&path)?;
    crate::platform::allow_path(&app, Path::new(&path));
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    spawn_job(&app, "--fireworks", serde_json::json!({ "path": path }), request_id, true)
}

/// Cut the speaker out of the frames under the given `ranges` (seconds) of `path` (sidecar `--matte`):
/// the captions that sit behind the speaker. Progress and the result (`dir`, `video`, `fps`, `frames`)
/// arrive as `fireworks-update` events carrying `request_id`; `cancel_fireworks` stops it.
#[tauri::command]
pub(crate) async fn make_matte(
    app: AppHandle,
    state: tauri::State<'_, FireworksState>,
    path: String,
    ranges: Vec<[f64; 2]>,
    request_id: String,
) -> Result<(), String> {
    check_source(&path)?;
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    let ranges: Vec<[f64; 2]> = ranges
        .into_iter()
        .filter(|r| r[0].is_finite() && r[1].is_finite() && r[0] >= 0.0 && r[1] > r[0])
        .take(500)
        .collect();
    if ranges.is_empty() {
        return Err("L-ebda subtitle biex jinqata'.".into());
    }
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let job = serde_json::json!({
        "path": path,
        "ranges": ranges,
        "cacheDir": base.join("matte").to_string_lossy(),
        "modelDir": base.join("models").to_string_lossy(),
    });
    spawn_job(&app, "--matte", job, request_id, true)
}

fn fingerprint_of(path: &str) -> Result<serde_json::Value, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(serde_json::json!({ "size": meta.len(), "mtimeMs": mtime_ms }))
}

/// Size and modification time of a file, to tell whether a saved analysis still fits it.
#[tauri::command]
pub(crate) fn fireworks_fingerprint(path: String) -> Result<serde_json::Value, String> {
    fingerprint_of(&path)
}

/// One JPEG per time (seconds) in `path`, cached under the app cache directory. Emits
/// `done { files }` (a path per time, null when a frame could not be cut).
#[tauri::command]
pub(crate) async fn fireworks_thumbs(
    app: AppHandle,
    path: String,
    times: Vec<f64>,
    request_id: String,
) -> Result<(), String> {
    check_source(&path)?;
    if times.is_empty() || times.len() > 500 {
        return Err("Lista ta' kwadri mhux valida.".into());
    }
    let fp = fingerprint_of(&path)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut hasher);
    fp.to_string().hash(&mut hasher);
    for t in &times {
        t.to_bits().hash(&mut hasher);
    }
    // The pictures carry the built-in LUT (sidecar/murtali.cube): a new LUT gives new pictures.
    include_str!("../../sidecar/murtali.cube").hash(&mut hasher);
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("fireworks-thumbs")
        .join(format!("{:016x}", hasher.finish()));
    let files: Vec<PathBuf> = (0..times.len()).map(|i| dir.join(format!("{i}.jpg"))).collect();
    if files.iter().all(|f| f.is_file()) {
        let list: Vec<String> = files.iter().map(|f| f.to_string_lossy().into_owned()).collect();
        one_shot::emit(&app, &CONTRACT, &request_id, serde_json::json!({ "type": "done", "files": list }));
        return Ok(());
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    spawn_job(
        &app,
        "--fireworks-thumbs",
        serde_json::json!({ "path": path, "times": times, "dir": dir.to_string_lossy() }),
        request_id,
        false,
    )
}

/// Export the items of a Murtali project. `job` = `{ kind: "full" | "reel", output, size?,
/// items: [{ path, start, end, crop? }] }`; checked here because it writes wherever the
/// webview asks.
#[tauri::command]
pub(crate) async fn render_fireworks(
    app: AppHandle,
    state: tauri::State<'_, FireworksState>,
    job: serde_json::Value,
    request_id: String,
) -> Result<(), String> {
    let kind = job["kind"].as_str().unwrap_or("");
    if kind != "full" && kind != "reel" {
        return Err("Tip tal-esportazzjoni invalidu.".into());
    }
    let output = job["output"].as_str().unwrap_or("").to_string();
    if !output.to_lowercase().ends_with(".mp4") {
        return Err("Il-fajl tal-output irid jispiċċa b'.mp4".into());
    }
    let items = job["items"].as_array().ok_or("L-ebda murtal biex tiġi esportata.")?;
    if items.is_empty() || items.len() > 2000 {
        return Err("L-ebda murtal biex tiġi esportata.".into());
    }
    let mut clean = Vec::with_capacity(items.len());
    for it in items {
        let p = it["path"].as_str().unwrap_or("");
        let (start, end) = (it["start"].as_f64(), it["end"].as_f64());
        match (start, end) {
            (Some(s), Some(e)) if s >= 0.0 && e > s => {}
            _ => return Err("Murtal b'ħin mhux validu.".into()),
        }
        check_source(p)?;
        if Path::new(&output) == Path::new(p) {
            return Err("Ma nistax nikteb fuq il-video oriġinali.".into());
        }
        clean.push(serde_json::json!({
            "path": p,
            "start": it["start"],
            "end": it["end"],
            "crop": it["crop"],
        }));
    }
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    let size = if job["size"].as_str() == Some("1080p") { "1080p" } else { "auto" };
    let clean_job = serde_json::json!({
        "kind": kind,
        "output": output,
        "size": size,
        "items": clean,
    });
    spawn_job(&app, "--fireworks-render", clean_job, request_id, true)
}

/// Ask a running analysis / export to stop (the sidecar kills ffmpeg and deletes a partial output).
#[tauri::command]
pub(crate) fn cancel_fireworks(state: tauri::State<'_, FireworksState>) -> Result<(), String> {
    one_shot::cancel(&*state)
}
