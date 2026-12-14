// Isfond (Studio): cut a photo out of its backdrop and keep the dust.
//
// The work lives in the transcription sidecar's one-shot `--cutout` mode (sidecar/cutout.py): ISNet gives the
// subject, a colour pass against the measured backdrop keeps the specks, the result is a transparent PNG.
// This module checks the request and hands it to the shared runner (`one_shot.rs`), which forwards the sidecar's
// JSON lines to the webview as `cutout-update` events (each carries the request id).
//
// Two kinds of request: a **preview** (small, written to a file in the app cache that Rust names itself, so the
// screen can redraw while the slider moves) and a **save** (full size, a NEW `.png` the screen chose next to the
// original; never the original, never an existing file). One job at a time (`CutoutState`).
// The model (`isnet-general-use.onnx`, 179 MB) is downloaded once by the sidecar into `<app data>/models`;
// the network's answer per photo is kept in `<app data>/cutout`, so a slider move only redoes the colour pass.

use crate::one_shot::{self, Contract};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;

pub(crate) struct CutoutState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}
one_shot::job_slot!(CutoutState);

const OLD_ENGINE: &str = "Aġġorna l-engine (Settings → Aġġornamenti) biex tuża l-Isfond.";
const CONTRACT: Contract = Contract {
    event: "cutout-update",
    name: "cutout",
    with_id: true,
    old_engine_flag: Some("--cutout"),
    stopped_text: OLD_ENGINE,
    stopped_after_end: false,
};

/// Photos the engine can read (ffmpeg decodes them). RAW files are converted in Album first.
const INPUT_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp"];
/// Longest side of a preview and of a save, in pixels.
const PREVIEW_MAX: u32 = 1600;
const KEEP_PREVIEWS_SECS: u64 = 24 * 3600;

fn ext_of(p: &str) -> String {
    Path::new(p).extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).unwrap_or_default()
}

/// Checks on a request; the sidecar checks again. `output` is the new file of a save.
fn check_save(path: &str, output: &str) -> Result<(), String> {
    check_input(path)?;
    if ext_of(output) != "png" {
        return Err("L-output irid ikun PNG.".into());
    }
    if Path::new(output) == Path::new(path) {
        return Err("Ma nistax nikteb fuq ir-ritratt oriġinali.".into());
    }
    if Path::new(output).exists() {
        return Err("Il-fajl tal-output diġà jeżisti.".into());
    }
    match Path::new(output).parent() {
        Some(p) if p.is_dir() => Ok(()),
        _ => Err("Il-folder tal-output ma nstabx.".into()),
    }
}

fn check_input(path: &str) -> Result<(), String> {
    if !Path::new(path).is_file() {
        return Err("Ir-ritratt ma nstabx.".into());
    }
    if !INPUT_EXT.contains(&ext_of(path).as_str()) {
        return Err("Dan it-tip ta’ ritratt mhuwiex appoġġat.".into());
    }
    Ok(())
}

/// The file a preview is written to: `<cache>/cutout-preview/<request id, letters and digits only>.png`.
fn preview_path(dir: &Path, request_id: &str) -> PathBuf {
    let id: String = request_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(40).collect();
    dir.join(format!("{}.png", if id.is_empty() { "preview".to_string() } else { id }))
}

/// Previews older than a day are removed (the folder holds only what this screen made).
fn prune_previews(dir: &Path, now: std::time::SystemTime) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| now.duration_since(t).ok())
                .map(|d| d.as_secs() > KEEP_PREVIEWS_SECS)
                .unwrap_or(false);
            if old && e.path().extension().map(|x| x == "png").unwrap_or(false) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

/// Cut `job.path` out. `job` = `{ path, dust (0-1), output? }`: with `output` it is a save (full size, that new
/// file); without it a preview (long side 1600 px, a file Rust names in the app cache). Progress and the result
/// arrive as `cutout-update` events carrying `request_id`; `done` carries `{ path, width, height, dust }`
/// (`dust` false: no backdrop was found, or the amount was 0, so only the subject is there).
#[tauri::command]
pub(crate) async fn cutout_run(
    app: AppHandle,
    state: tauri::State<'_, CutoutState>,
    job: serde_json::Value,
    request_id: String,
) -> Result<(), String> {
    let path = job["path"].as_str().unwrap_or("").to_string();
    let dust = job["dust"].as_f64().unwrap_or(0.6).clamp(0.0, 1.0);
    let (output, max_side) = match job["output"].as_str().filter(|o| !o.is_empty()) {
        Some(o) => {
            check_save(&path, o)?;
            (o.to_string(), 0)
        }
        None => {
            check_input(&path)?;
            let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("cutout-preview");
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            prune_previews(&dir, std::time::SystemTime::now());
            (preview_path(&dir, &request_id).to_string_lossy().into_owned(), PREVIEW_MAX)
        }
    };
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let clean = serde_json::json!({
        "path": path,
        "output": output,
        "dust": dust,
        "maxSide": max_side,
        "cacheDir": base.join("cutout").to_string_lossy(),
        "modelDir": base.join("models").to_string_lossy(),
    });
    one_shot::spawn::<CutoutState>(&app, &CONTRACT, "--cutout", one_shot::new_job_dir(&CONTRACT)?, clean, request_id, true)
}

/// Ask a running job to stop (the sidecar deletes the partial file).
#[tauri::command]
pub(crate) fn cancel_cutout(state: tauri::State<'_, CutoutState>) -> Result<(), String> {
    one_shot::cancel(&*state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("banditur-cutout-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn save_paths_are_checked() {
        let dir = scratch("save");
        let src = dir.join("a.jpg");
        std::fs::write(&src, b"x").unwrap();
        let src_s = src.to_string_lossy().into_owned();
        let ok = dir.join("a (bla isfond).png").to_string_lossy().into_owned();
        assert!(check_save(&src_s, &ok).is_ok());
        assert!(check_save(&src_s, &dir.join("a.jpg").to_string_lossy()).is_err()); // not a PNG, and the original
        assert!(check_save(&src_s, &dir.join("b.jpg").to_string_lossy()).is_err()); // PNG only
        assert!(check_save("/nowhere/a.jpg", &ok).is_err());
        assert!(check_save(&src_s, "/nowhere/folder/a.png").is_err());
        std::fs::write(dir.join("a (bla isfond).png"), b"y").unwrap();
        assert!(check_save(&src_s, &ok).is_err()); // never an existing file
        let png = dir.join("p.PNG");
        std::fs::write(&png, b"x").unwrap();
        assert!(check_save(&png.to_string_lossy(), &dir.join("p2.png").to_string_lossy()).is_ok()); // PNG in, PNG out
        assert!(check_save(&png.to_string_lossy(), &png.to_string_lossy()).is_err());
    }

    #[test]
    fn only_photos_are_accepted() {
        let dir = scratch("kinds");
        for (name, ok) in [("a.JPG", true), ("a.webp", true), ("a.tiff", true), ("a.mp4", false), ("a.cr3", false), ("a", false)] {
            let p = dir.join(name);
            std::fs::write(&p, b"x").unwrap();
            assert_eq!(check_input(&p.to_string_lossy()).is_ok(), ok, "{name}");
        }
    }

    #[test]
    fn a_preview_name_is_safe() {
        let d = Path::new("/c");
        assert_eq!(preview_path(d, "ab-12_cd"), Path::new("/c/ab12cd.png"));
        assert_eq!(preview_path(d, "../../etc"), Path::new("/c/etc.png"));
        assert_eq!(preview_path(d, "---"), Path::new("/c/preview.png"));
    }

    #[test]
    fn old_previews_are_pruned() {
        let dir = scratch("prune");
        std::fs::write(dir.join("a.png"), b"x").unwrap();
        std::fs::write(dir.join("keep.txt"), b"x").unwrap();
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(3 * 24 * 3600);
        prune_previews(&dir, later);
        assert!(!dir.join("a.png").exists());
        assert!(dir.join("keep.txt").exists());
        std::fs::write(dir.join("b.png"), b"x").unwrap();
        prune_previews(&dir, std::time::SystemTime::now());
        assert!(dir.join("b.png").exists());
    }
}
