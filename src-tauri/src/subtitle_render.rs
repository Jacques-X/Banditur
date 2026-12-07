// Subtitle video export (Traskrittura → Esporta).
//
// The renderer lives in the transcription sidecar (`transcribe --render
// <job.json>`, see sidecar/subtitle_render.py) so it uses the same bundled,
// libass-enabled ffmpeg as transcription. This module checks the request and writes the
// subtitle files, then hands the job to the shared runner (`one_shot.rs`), which
// forwards the sidecar's JSON lines to the webview as `render-update` events
// and lets the UI cancel a running export.

use crate::one_shot::{self, Contract};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;

pub(crate) struct RenderState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}
one_shot::job_slot!(RenderState);

/// The export has one job at a time and its events carry no request id.
const CONTRACT: Contract = Contract {
    event: "render-update",
    name: "render",
    with_id: false,
    old_engine_flag: None,
    stopped_text: "L-esportazzjoni waqfet",
    stopped_after_end: true,
};

/// The subtitle fonts bundled with the app (public/fonts → Resources/fonts).
fn bundled_fonts_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(res) = app.path().resource_dir() {
        let p = res.join("fonts");
        if p.is_dir() {
            return Some(p);
        }
    }
    // Dev: walk up from target/debug to the project root.
    let mut dir = std::env::current_exe().ok()?;
    for _ in 0..6 {
        dir = dir.parent()?.to_path_buf();
        let p = dir.join("public").join("fonts");
        if p.is_dir() {
            return Some(p);
        }
    }
    None
}

/// Burn `ass` into `video_path` (mode "burn" → .mp4) or render it alone on a
/// transparent background (mode "alpha" → ProRes 4444 .mov).
#[tauri::command]
pub(crate) async fn render_subtitles(
    app: AppHandle,
    state: tauri::State<'_, RenderState>,
    video_path: String,
    ass: String,
    output_path: String,
    mode: String,
    fonts: Vec<String>,
    logo: Option<serde_json::Value>,
    end_card_seconds: Option<f64>,
    ass_behind: Option<String>,
    matte: Option<String>,
) -> Result<(), String> {

    let ext = match mode.as_str() {
        "burn" => "mp4",
        "alpha" => "mov",
        _ => return Err("Mod tal-esportazzjoni invalidu.".into()),
    };
    // This command writes wherever the webview asks, so keep it to the one
    // file type the mode produces, and never over the source video.
    if !output_path.to_lowercase().ends_with(&format!(".{ext}")) {
        return Err(format!("Il-fajl tal-output irid jispiċċa b'.{ext}"));
    }
    if !Path::new(&video_path).is_file() {
        return Err("Il-video ma nstabx.".into());
    }
    if Path::new(&output_path) == Path::new(&video_path) {
        return Err("Ma nistax nikteb fuq il-video oriġinali.".into());
    }
    if one_shot::busy(&*state) {
        return Err("Diġà qed nesporta — stenna jew ikkanċella.".into());
    }

    let dir = one_shot::new_job_dir(&CONTRACT)?;
    // A job folder that never reaches the runner (which removes it) is removed here.
    let prepared = (|| -> Result<serde_json::Value, String> {
        let ass_path = dir.join("subs.ass");
        std::fs::write(&ass_path, ass).map_err(|e| e.to_string())?;
        // Optional corner logo: only an existing image file is passed through.
        let logo = logo.filter(|l| {
            l.get("path")
                .and_then(|p| p.as_str())
                .map(|p| {
                    let lower = p.to_lowercase();
                    Path::new(p).is_file()
                        && [".png", ".jpg", ".jpeg", ".webp"].iter().any(|e| lower.ends_with(e))
                })
                .unwrap_or(false)
        });
        // Captions behind the speaker: the second subtitle file plus the matte video made by `make_matte`
        // (only a `matte.mp4` under the app's own matte folder is accepted).
        let mut behind_path: Option<String> = None;
        let mut matte_path: Option<String> = None;
        if let (Some(text), Some(m)) = (ass_behind, matte) {
            let allowed = app
                .path()
                .app_data_dir()
                .map_err(|e| e.to_string())?
                .join("matte");
            let mp = Path::new(&m);
            let named = mp.file_name().map(|n| n == "matte.mp4").unwrap_or(false);
            if mp.is_file() && named && mp.starts_with(&allowed) {
                let p = dir.join("subs_behind.ass");
                std::fs::write(&p, text).map_err(|e| e.to_string())?;
                behind_path = Some(p.to_string_lossy().into_owned());
                matte_path = Some(m);
            }
        }
        Ok(serde_json::json!({
            "video": video_path,
            "ass": ass_path.to_string_lossy(),
            "assBehind": behind_path,
            "matte": matte_path,
            "output": output_path,
            "mode": mode,
            "fonts": fonts,
            "fontsDir": bundled_fonts_dir(&app).map(|p| p.to_string_lossy().into_owned()),
            "logo": logo,
            // seconds of plain black added after the video for the end card (0 = none)
            "endCardSeconds": end_card_seconds.unwrap_or(0.0).clamp(0.0, 8.0),
        }))
    })();
    let job = match prepared {
        Ok(job) => job,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
    };
    one_shot::spawn::<RenderState>(&app, &CONTRACT, "--render", dir, job, String::new(), true)
}

/// Ask a running export to stop (the sidecar kills ffmpeg and deletes the
/// partial output).
#[tauri::command]
pub(crate) fn cancel_render(state: tauri::State<'_, RenderState>) -> Result<(), String> {
    one_shot::cancel(&*state)
}

/// Waveform peaks for the timeline, for sessions opened without re-transcribing.
/// Returns `{ "rate": 50, "peaks": [0-255, ...] }`.
#[tauri::command]
pub(crate) async fn audio_peaks(app: AppHandle, media_path: String) -> Result<serde_json::Value, String> {
    if !Path::new(&media_path).is_file() {
        return Err("Il-fajl ma nstabx.".into());
    }
    let output = crate::components::sidecar_command(&app)?
        .args(["--peaks".to_string(), media_path])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines().rev() {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(line.trim()) else { continue };
        match val["type"].as_str() {
            Some("peaks") => return Ok(serde_json::json!({ "rate": val["rate"], "peaks": val["peaks"] })),
            Some("error") => return Err(val["message"].as_str().unwrap_or("peaks failed").to_string()),
            _ => {}
        }
    }
    Err("Ma stajtx naqra l-audio.".into())
}

/// Read a shared subtitle look (.bstyle, small JSON) chosen by the user.
#[tauri::command]
pub(crate) fn load_style_file(path: String) -> Result<String, String> {
    if !path.to_lowercase().ends_with(".bstyle") {
        return Err("Il-fajl irid ikun .bstyle".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 512 * 1024 {
        return Err("Il-fajl huwa kbir wisq.".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}
