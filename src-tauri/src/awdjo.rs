// Awdjo: clean the speech in a video's sound with NVIDIA NemotronLabs RE-USE.
//
// The work lives in the transcription sidecar's one-shot `--awdjo` mode (sidecar/awdjo.py): it reads the
// sound with the bundled ffmpeg, enhances it on the GPU (MLX) and writes a NEW file next to the original.
// This module checks the job and hands it to the shared runner (`one_shot.rs`), which forwards the sidecar's
// JSON lines to the webview as `awdjo-update` events (each carries the request id) and lets the UI cancel. The model files
// are `<models>/nemotron-reuse/` (`nemotron-reuse-onnx/` on Windows; NVIDIA's `config.json`, `model.safetensors` / `model.onnx`, `LICENSE`),
// downloaded from the `models-v1` GitHub release by `models.rs` (Settings → Komponenti, or the Awdjo screen).
//
// One Awdjo file at a time (`AwdjoState`). It never starts the Whisper worker.

use crate::one_shot::{self, Contract};
use std::path::Path;
use tauri::AppHandle;
use tauri_plugin_shell::process::CommandChild;

pub(crate) struct AwdjoState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}
one_shot::job_slot!(AwdjoState);

const OLD_ENGINE: &str = "Aġġorna l-engine (Settings → Aġġornamenti) biex tuża l-Awdjo.";
const NO_MODEL: &str = "Il-model tal-Awdjo mhux imniżżel (Settings → Komponenti).";
const CONTRACT: Contract = Contract {
    event: "awdjo-update",
    name: "awdjo",
    with_id: true,
    old_engine_flag: Some("--awdjo"),
    stopped_text: OLD_ENGINE,
    stopped_after_end: false,
};

/// Output containers the sidecar can write: the keys of `sidecar/awdjo-formats.json` (the sidecar's `AUDIO_OUT`
/// and the interface's `soundFormat()` read the same file).
fn output_extensions() -> &'static [String] {
    static EXT: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    EXT.get_or_init(|| {
        serde_json::from_str::<serde_json::Value>(include_str!("../../sidecar/awdjo-formats.json"))
            .ok()
            .and_then(|v| v["outputs"].as_object().map(|o| o.keys().cloned().collect()))
            .unwrap_or_default()
    })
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
    if !output_extensions().contains(&ext) {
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
    let dir = crate::models::downloaded_dir(&app, crate::models::awdjo_model_id()).ok_or_else(|| NO_MODEL.to_string())?;
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    let clean = serde_json::json!({
        "path": path,
        "output": output,
        "model_dir": dir.to_string_lossy(),
        "strength": strength,
    });
    one_shot::spawn::<AwdjoState>(&app, &CONTRACT, "--awdjo", one_shot::new_job_dir(&CONTRACT)?, clean, request_id, true)
}

/// Ask a running job to stop (the sidecar kills ffmpeg and deletes the partial output).
#[tauri::command]
pub(crate) fn cancel_awdjo(state: tauri::State<'_, AwdjoState>) -> Result<(), String> {
    one_shot::cancel(&*state)
}

/// Show a file in Finder (macOS) or Explorer (Windows).
#[tauri::command]
pub(crate) fn reveal_in_finder(path: String) -> Result<(), String> {
    crate::platform::reveal(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
    fn output_containers_come_from_the_shared_file() {
        let mut got: Vec<&str> = output_extensions().iter().map(|e| e.as_str()).collect();
        got.sort();
        assert_eq!(got, ["m4v", "mov", "mp4", "mxf", "wav"]);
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
