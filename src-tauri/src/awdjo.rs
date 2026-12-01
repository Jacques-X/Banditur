// Awdjo: clean the speech in a video's sound with NVIDIA NemotronLabs RE-USE.
//
// The work lives in the transcription sidecar's one-shot `--awdjo` mode (sidecar/awdjo.py): it reads the
// sound with the bundled ffmpeg, enhances it on the GPU (MLX) and writes a NEW file next to the original.
// This module checks the job, writes the job file, spawns the sidecar, forwards its JSON lines to the
// webview as `awdjo-update` events (each carries the request id) and lets the UI cancel. The model files
// are `<app data>/models/nemotron-reuse/` (NVIDIA's `config.json`, `model.safetensors`, `LICENSE`),
// downloaded from the `models-v1` GitHub release by `models.rs` (Settings → Components, or the Awdjo screen).
//
// One Awdjo file at a time (`AwdjoState`). It never starts the Whisper worker.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};

pub(crate) struct AwdjoState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}

const OLD_ENGINE: &str = "Aġġorna l-engine (Settings → Components) biex tuża l-Awdjo.";
const NO_MODEL: &str = "Il-model tal-Awdjo mhux imniżżel (Settings → Components).";
/// Output containers the sidecar can write (sidecar/awdjo.py AUDIO_OUT).
const OUTPUT_EXT: [&str; 5] = ["mov", "mp4", "m4v", "mxf", "wav"];

fn emit_value(app: &AppHandle, event: &str, id: &str, mut val: serde_json::Value) {
    if let Some(obj) = val.as_object_mut() {
        obj.insert("id".to_string(), serde_json::Value::String(id.to_string()));
    }
    app.emit(event, val).ok();
}

/// Forward one stdout line. Returns true when it ended the job (done / error / cancelled).
fn emit_line(app: &AppHandle, id: &str, line: &str) -> bool {
    let line = line.trim();
    if line.is_empty() {
        return false;
    }
    match serde_json::from_str::<serde_json::Value>(line) {
        Ok(mut val) => {
            let kind = val["type"].as_str().unwrap_or("").to_string();
            // An engine without this mode treats the flag as a file name.
            if kind == "error"
                && val["message"]
                    .as_str()
                    .map(|m| m.contains("--awdjo"))
                    .unwrap_or(false)
            {
                val["message"] = serde_json::Value::String(OLD_ENGINE.to_string());
            }
            emit_value(app, "awdjo-update", id, val);
            kind == "done" || kind == "error" || kind == "cancelled"
        }
        Err(_) => {
            eprintln!("[awdjo stdout] {line}");
            false
        }
    }
}

fn job_dir() -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    std::env::temp_dir().join(format!("banditur-awdjo-{}-{nanos}", std::process::id()))
}

/// Write `job` to a temp file and run `transcribe --awdjo <job.json>`, forwarding its output. The child is
/// kept in `AwdjoState` (so it can be cancelled and blocks a second job); the sidecar treats a closed stdin
/// as "cancel", so the child stays held until it ends.
fn spawn_job(app: &AppHandle, job: serde_json::Value, request_id: String) -> Result<(), String> {
    let dir = job_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let job_path = dir.join("job.json");
    std::fs::write(&job_path, job.to_string()).map_err(|e| e.to_string())?;

    let cmd = crate::components::sidecar_command(app)?
        .args(["--awdjo".to_string(), job_path.to_string_lossy().into_owned()]);
    let (mut rx, child) = cmd.spawn().map_err(|e| e.to_string())?;
    app.state::<AwdjoState>().child.lock().unwrap().replace(child);

    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut buf = String::new();
        let mut finished = false;
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    buf.push_str(&String::from_utf8_lossy(&bytes));
                    while let Some(pos) = buf.find('\n') {
                        let line: String = buf.drain(..=pos).collect();
                        if emit_line(&app2, &request_id, &line) {
                            finished = true;
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    let line = String::from_utf8_lossy(&bytes).trim().to_string();
                    if !line.is_empty() {
                        eprintln!("[awdjo stderr] {line}");
                    }
                }
                CommandEvent::Error(e) => {
                    emit_value(
                        &app2,
                        "awdjo-update",
                        &request_id,
                        serde_json::json!({ "type": "error", "message": e }),
                    );
                    finished = true;
                }
                CommandEvent::Terminated(status) => {
                    if !buf.trim().is_empty() {
                        if emit_line(&app2, &request_id, &buf) {
                            finished = true;
                        }
                        buf.clear();
                    }
                    // The sidecar reports its own errors and exits 0; a non-zero code means it
                    // crashed (or is an older engine without this mode).
                    if status.code != Some(0) && !finished {
                        emit_value(
                            &app2,
                            "awdjo-update",
                            &request_id,
                            serde_json::json!({
                                "type": "error",
                                "message": format!("{OLD_ENGINE} (kodiċi {:?})", status.code),
                            }),
                        );
                    }
                    break;
                }
                _ => {}
            }
        }
        app2.state::<AwdjoState>().child.lock().unwrap().take();
        let _ = std::fs::remove_dir_all(&dir);
    });
    Ok(())
}

// ── Jobs ─────────────────────────────────────────────────────────────────────

/// Which of these paths already exist (the webview picks the first free "(nadif)" name).
#[tauri::command]
pub(crate) fn awdjo_taken(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).exists()).collect()
}

/// Checks on an input/output pair; the sidecar checks again.
fn check_job_paths(path: &str, output: &str) -> Result<(), String> {
    if !Path::new(path).is_file() {
        return Err("Il-fajl ma nstabx.".into());
    }
    let ext = Path::new(output)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    if !OUTPUT_EXT.contains(&ext.as_str()) {
        return Err("Format tal-output mhux appoġġat.".into());
    }
    if Path::new(output) == Path::new(path) {
        return Err("Ma nistax nikteb fuq il-fajl oriġinali.".into());
    }
    if Path::new(output).exists() {
        return Err("Il-fajl tal-output diġà jeżisti.".into());
    }
    match Path::new(output).parent() {
        Some(p) if p.is_dir() => Ok(()),
        _ => Err("Il-folder tal-output ma nstabx.".into()),
    }
}

/// Clean the sound of `job.path` into the new file `job.output`. `job` = `{ path, output, strength }`
/// (strength 0-1, the wet/dry mix). Progress and the result arrive as `awdjo-update` events carrying
/// `request_id`; `done` carries `{ path, rate, channels, seconds }`.
#[tauri::command]
pub(crate) async fn awdjo_run(
    app: AppHandle,
    state: tauri::State<'_, AwdjoState>,
    job: serde_json::Value,
    request_id: String,
) -> Result<(), String> {
    let path = job["path"].as_str().unwrap_or("").to_string();
    let output = job["output"].as_str().unwrap_or("").to_string();
    check_job_paths(&path, &output)?;
    let strength = job["strength"].as_f64().unwrap_or(1.0).clamp(0.0, 1.0);
    let dir = crate::models::downloaded_dir(&app, crate::models::NEMOTRON).ok_or_else(|| NO_MODEL.to_string())?;
    if state.child.lock().unwrap().is_some() {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    let clean = serde_json::json!({
        "path": path,
        "output": output,
        "model_dir": dir.to_string_lossy(),
        "strength": strength,
    });
    spawn_job(&app, clean, request_id)
}

/// Ask a running job to stop (the sidecar kills ffmpeg and deletes the partial output).
#[tauri::command]
pub(crate) fn cancel_awdjo(state: tauri::State<'_, AwdjoState>) -> Result<(), String> {
    if let Some(child) = state.child.lock().unwrap().as_mut() {
        child.write(b"cancel\n").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Show a file in Finder.
#[tauri::command]
pub(crate) fn reveal_in_finder(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("Il-fajl ma nstabx.".into());
    }
    std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("banditur-awdjo-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn job_paths_are_checked() {
        let dir = scratch("paths");
        let src = dir.join("a.mov");
        std::fs::write(&src, b"x").unwrap();
        let src_s = src.to_string_lossy().into_owned();
        let ok = dir.join("a (nadif).mov").to_string_lossy().into_owned();
        assert!(check_job_paths(&src_s, &ok).is_ok());
        assert!(check_job_paths(&src_s, &src_s).is_err()); // never the original
        assert!(check_job_paths("/nowhere/x.mov", &ok).is_err());
        assert!(check_job_paths(&src_s, &dir.join("a (nadif).avi").to_string_lossy()).is_err());
        assert!(check_job_paths(&src_s, "/nowhere/folder/a.mov").is_err());
        std::fs::write(dir.join("a (nadif).mov"), b"y").unwrap();
        assert!(check_job_paths(&src_s, &ok).is_err()); // never an existing file
    }

    #[test]
    fn taken_names_are_reported() {
        let dir = scratch("taken");
        let a = dir.join("a.mov");
        std::fs::write(&a, b"x").unwrap();
        let got = awdjo_taken(vec![a.to_string_lossy().into_owned(), dir.join("b.mov").to_string_lossy().into_owned()]);
        assert_eq!(got, vec![true, false]);
    }
}
