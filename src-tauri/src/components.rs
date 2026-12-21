//! Where the transcription engine and the Maltese model live.
//!
//! They are not inside the app: the in-app update (`release_update.rs`) or `npm run build:local` puts the
//! engine into `<app data>/components/engine/<version>/` and records the version in
//! `components/installed.json` (written last, see scripts/lib/components.mjs). The Maltese model is
//! downloaded on demand into `<app data>/models/maltese-whisper/` (`models.rs`); `build:local` still
//! installs a copy into `components/model/<version>/`, which is used when nothing was downloaded.
//! On Windows everything sits under `%LOCALAPPDATA%\app.banditur.desktop\` (engine and CUDA libraries are
//! GBs, never Roaming) and the engine is started as `transcribe-bundle.exe` directly (no `externalBin`).
//! This module finds them for every sidecar launch (transcription, subtitle
//! rendering, waveform peaks) and falls back to the copy bundled in the app
//! (older builds) and to the project checkout (`tauri dev`).
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// Bumped by hand whenever a Rust command is added or changes shape, so a
/// separately installed interface can tell whether this core understands it.
pub(crate) const CORE_API: u32 = 20; // 2: process_video takes a request id; cancel_transcribe. 3: inspect_photos removed; process_images lost the review lists. 4: update_* commands. 5: fireworks commands. 6: awdjo commands. 7: make_matte; render_subtitles takes assBehind and matte. 8: yt_search. 9: scan_photos, photo_preview, cull_load, cull_save; process_images takes gamma and rejected. 10: album_overlay_get/set/clear; process_images takes warm and contrast. 11: update_* via GitHub releases (update_status, update_install, update_restart, update_clear_result), model_* commands, awdjo_model_* removed. 12: app_platform, allow_folder / allow_file, engine_capabilities; model_* only list this platform's models; archive_* and get_config removed. 13: read_lut removed, fireworks_thumbs lost its lut argument (the Murtali LUT is built into the engine). 14: yt_warm. 15: list_projects returns summaries (no `data`) and read_project fetches one record; pin_post_overlay, save_project_asset, read_project_asset, file_fingerprint. 15: list_projects returns summaries (no `data`) and read_project fetches one record; pin_post_overlay, save_project_asset, read_project_asset, file_fingerprint. 16: photo_cache_info, photo_cache_clear. 17: cutout_run, cancel_cutout; 18: footage_run, cancel_footage, footage_expand, footage_save (Ordna). 19: update_status and update_install take an optional channel (beta or stable). 20: process_images takes straighten, angle, crop and shadows (Album finishing)

const MISSING_ENGINE: &str =
    "It-transcription engine mhix installata. Ħaddem “npm run build:local” fil-folder tal-proġett.";

/// What `installed.json` says. Unknown or malformed entries read as "not installed".
#[derive(Debug, Default, PartialEq, Clone, serde::Serialize)]
pub(crate) struct Installed {
    pub(crate) engine: Option<u32>,
    pub(crate) model: Option<u32>,
    pub(crate) ui: Option<String>,
}

pub(crate) fn parse_installed(text: &str) -> Installed {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return Installed::default();
    };
    let version = |k: &str| {
        v.get(k)
            .and_then(|n| n.as_u64())
            .filter(|n| *n > 0 && *n <= u32::MAX as u64)
            .map(|n| n as u32)
    };
    Installed {
        engine: version("engine"),
        model: version("model"),
        ui: v.get("ui").and_then(|s| s.as_str()).map(str::to_owned),
    }
}

/// The engine executable at the root of the engine folder.
pub(crate) const ENGINE_EXE: &str = if cfg!(windows) { "transcribe-bundle.exe" } else { "transcribe-bundle" };

/// The file that holds the model weights: MLX safetensors on the Mac, CTranslate2's `model.bin` on Windows.
const MODEL_WEIGHTS: &str = if cfg!(windows) { "model.bin" } else { "weights.safetensors" };

/// `<base>/engine/<n>` when it holds the engine executable `exe`.
pub(crate) fn engine_dir_with(base: &Path, i: &Installed, exe: &str) -> Option<PathBuf> {
    let dir = base.join("engine").join(i.engine?.to_string());
    dir.join(exe).is_file().then_some(dir)
}

/// `<base>/engine/<n>` when it holds this platform's engine executable.
pub(crate) fn engine_dir(base: &Path, i: &Installed) -> Option<PathBuf> {
    engine_dir_with(base, i, ENGINE_EXE)
}

/// `<base>/model/<n>` when it holds the model files.
pub(crate) fn model_dir(base: &Path, i: &Installed) -> Option<PathBuf> {
    let dir = base.join("model").join(i.model?.to_string());
    (dir.join("config.json").is_file() && dir.join(MODEL_WEIGHTS).is_file()).then_some(dir)
}

/// `<app data>/components` for `os` ("macos", "windows", anything else is XDG), from the environment values.
/// On Windows it is `%LOCALAPPDATA%\<identifier>\components`: the engine and its CUDA libraries are GBs, so never
/// Roaming. `home` is `$HOME` (`USERPROFILE` on Windows).
pub(crate) fn base_for_os(
    os: &str,
    identifier: &str,
    home: Option<PathBuf>,
    local_app_data: Option<PathBuf>,
    xdg_data_home: Option<PathBuf>,
) -> Option<PathBuf> {
    let data = match os {
        "windows" => local_app_data.or_else(|| home.map(|h| h.join("AppData").join("Local")))?,
        "macos" => home?.join("Library").join("Application Support"),
        _ => xdg_data_home.or_else(|| home.map(|h| h.join(".local").join("share")))?,
    };
    Some(data.join(identifier).join("components"))
}

/// `<app data>/components`, worked out from the app identifier alone so it is
/// available before the app exists (the interface is chosen while building it).
/// Matches Tauri's `app_data_dir()` (`app_local_data_dir()` on Windows).
pub(crate) fn components_base_for(identifier: &str) -> Option<PathBuf> {
    if let Ok(v) = std::env::var("BANDITUR_COMPONENTS_DIR") {
        if !v.is_empty() {
            return Some(PathBuf::from(v));
        }
    }
    let os = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    };
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let home = if cfg!(windows) { var("USERPROFILE").or_else(|| var("HOME")) } else { var("HOME") };
    base_for_os(os, identifier, home, var("LOCALAPPDATA"), var("XDG_DATA_HOME"))
}

fn components_base(app: &AppHandle) -> Option<PathBuf> {
    components_base_for(&app.config().identifier)
}

pub(crate) fn read_installed(base: &Path) -> Installed {
    std::fs::read_to_string(base.join("installed.json"))
        .map(|t| parse_installed(&t))
        .unwrap_or_default()
}

/// Walk up from the app binary (inside target/debug|release) looking for `rel` in a project checkout.
fn find_in_checkout(rel: &str) -> Option<PathBuf> {
    let mut dir = std::env::current_exe().ok()?;
    for _ in 0..8 {
        dir = dir.parent()?.to_path_buf();
        let p = dir.join(rel);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

#[derive(Debug, PartialEq, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    Installed,
    Bundled,
    Dev,
    Missing,
}

/// Where the engine would be launched from: the components folder first, then
/// the bundle inside the app (older builds), then the project's venv (`tauri dev`).
fn engine_source(app: &AppHandle) -> (Source, Option<PathBuf>) {
    if let Some(base) = components_base(app) {
        if let Some(dir) = engine_dir(&base, &read_installed(&base)) {
            return (Source::Installed, Some(dir));
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        if res.join("transcribe-bundle").join(ENGINE_EXE).is_file() {
            return (Source::Bundled, None);
        }
    }
    if find_in_checkout("sidecar/transcribe.py").is_some() {
        return (Source::Dev, None);
    }
    (Source::Missing, None)
}

/// The ffmpeg that ships with the engine (imageio-ffmpeg, libass-enabled), for
/// code outside the sidecar such as the YouTube download. Same search order as
/// the engine itself: components folder, app bundle, then a dev checkout.
pub(crate) fn engine_ffmpeg(app: &AppHandle) -> Option<PathBuf> {
    const BINARIES: &str = "_internal/imageio_ffmpeg/binaries";
    let mut dirs: Vec<PathBuf> = vec![];
    if let (Source::Installed, Some(dir)) = engine_source(app) {
        dirs.push(dir.join(BINARIES));
    }
    if let Ok(res) = app.path().resource_dir() {
        dirs.push(res.join("transcribe-bundle").join(BINARIES));
    }
    if let Some(p) = find_in_checkout("sidecar-dist/transcribe-bundle") {
        dirs.push(p.join(BINARIES));
    }
    if cfg!(windows) {
        if let Some(lib) = find_in_checkout("venv/Lib") {
            dirs.push(lib.join("site-packages/imageio_ffmpeg/binaries"));
        }
    } else if let Some(lib) = find_in_checkout("venv/lib") {
        for e in std::fs::read_dir(lib).into_iter().flatten().flatten() {
            dirs.push(e.path().join("site-packages/imageio_ffmpeg/binaries"));
        }
    }
    dirs.iter().find_map(|d| crate::ytmp3::ffmpeg_in(d))
}

/// A usable Maltese model that is not the downloaded one: the components folder (`build:local`), the
/// bundle (older builds), the project checkout (`tauri dev`).
fn model_fallback(app: &AppHandle) -> (Source, Option<PathBuf>) {
    if let Some(base) = components_base(app) {
        if let Some(dir) = model_dir(&base, &read_installed(&base)) {
            return (Source::Installed, Some(dir));
        }
    }
    if cfg!(windows) {
        return (Source::Missing, None); // the MLX copies below are Mac-only
    }
    if let Ok(res) = app.path().resource_dir() {
        let p = res.join("mlx-maltese-whisper-4bit");
        if p.exists() {
            return (Source::Bundled, Some(p));
        }
    }
    match find_in_checkout("mlx-maltese-whisper-4bit") {
        Some(p) => (Source::Dev, Some(p)),
        None => (Source::Missing, None),
    }
}

/// A model folder named by the environment: `BANDITUR_MODEL_PATH`, or `MLX_MODEL_PATH` (the older name).
fn model_env() -> Option<PathBuf> {
    ["BANDITUR_MODEL_PATH", "MLX_MODEL_PATH"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()))
        .map(PathBuf::from)
}

/// The transcription model folder: the environment, the downloaded model (`<models>/<id>`, when complete;
/// the MLX one on the Mac, the CTranslate2 one on Windows), then the fallbacks of `model_fallback`.
fn model_source(app: &AppHandle) -> (Source, Option<PathBuf>) {
    if let Some(v) = model_env() {
        return (Source::Dev, Some(v));
    }
    if let Some(dir) = crate::models::downloaded_dir(app, crate::models::transcription_model_id()) {
        return (Source::Installed, Some(dir));
    }
    model_fallback(app)
}

/// Another copy of the transcription model can be used although none was downloaded (Settings: "installat (kopja lokali)").
pub(crate) fn model_elsewhere(app: &AppHandle) -> bool {
    model_env().is_some() || model_fallback(app).1.is_some()
}

/// The sidecar to start: the installed engine's executable on Windows, the Tauri sidecar launcher on the Mac.
fn base_command(app: &AppHandle, source: Source, engine: Option<&Path>) -> Result<tauri_plugin_shell::process::Command, String> {
    use tauri_plugin_shell::ShellExt;
    if !cfg!(windows) {
        return app.shell().sidecar("transcribe").map_err(|e| e.to_string());
    }
    // Windows has no externalBin: the engine is an exe in its own folder.
    let shell = app.shell();
    if let Some(dir) = engine {
        return Ok(shell.command(dir.join(ENGINE_EXE)));
    }
    if source == Source::Bundled {
        let res = app.path().resource_dir().map_err(|e| e.to_string())?;
        return Ok(shell.command(res.join("transcribe-bundle").join(ENGINE_EXE)));
    }
    // `tauri dev`: the project's venv runs the script.
    match (find_in_checkout("venv/Scripts/python.exe"), find_in_checkout("sidecar/transcribe.py")) {
        (Some(py), Some(script)) => Ok(shell.command(py).args([script.to_string_lossy().into_owned()])),
        _ => Err(MISSING_ENGINE.into()),
    }
}

/// The transcription sidecar, pointed at the installed engine and model. Used by
/// every launch of it, so they all find the same copy.
pub(crate) fn sidecar_command(app: &AppHandle) -> Result<tauri_plugin_shell::process::Command, String> {
    let (source, engine) = engine_source(app);
    if source == Source::Missing {
        return Err(MISSING_ENGINE.into());
    }
    let mut cmd = base_command(app, source, engine.as_deref())?;
    if let Some(dir) = engine {
        // The launcher script (src-tauri/binaries/transcribe-*) runs this one when set.
        cmd = cmd.env("BANDITUR_ENGINE_DIR", dir.to_string_lossy().into_owned());
    }
    if let (_, Some(model)) = model_source(app) {
        let model = model.to_string_lossy().into_owned();
        if cfg!(target_os = "macos") {
            cmd = cmd.env("MLX_MODEL_PATH", model.clone()); // engines before the rename read this one
        }
        cmd = cmd.env("BANDITUR_MODEL_PATH", model);
    }
    Ok(cmd)
}

// ── Engine capabilities ─────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Asr {
    Mlx,
    Ct2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Device {
    Metal,
    Cuda,
    Cpu,
}

/// What the installed engine can do: `{"asr":"mlx"|"ct2","device":"metal"|"cuda"|"cpu","awdjo":bool,"matte":bool}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Capabilities {
    pub(crate) asr: Asr,
    pub(crate) device: Device,
    pub(crate) awdjo: bool,
    pub(crate) matte: bool,
}

/// An engine that does not know `--capabilities` (every engine before the Windows port): the Mac engine did
/// everything, so the Mac gets everything; Windows had no engine, so it gets nothing.
pub(crate) fn default_capabilities(os_is_mac: bool) -> Capabilities {
    if os_is_mac {
        Capabilities { asr: Asr::Mlx, device: Device::Metal, awdjo: true, matte: true }
    } else {
        Capabilities { asr: Asr::Ct2, device: Device::Cpu, awdjo: false, matte: false }
    }
}

/// The capabilities line in the engine's output: the first line that is a complete, valid object. Anything
/// else (an old engine's error line, log noise, a half answer) is None.
pub(crate) fn parse_capabilities(output: &str) -> Option<Capabilities> {
    output.lines().find_map(|l| serde_json::from_str::<Capabilities>(l.trim()).ok())
}

/// The last answer, per engine version (the engine is only asked once per install).
static CAPS_CACHE: std::sync::Mutex<Option<(String, Capabilities, String)>> = std::sync::Mutex::new(None);

/// Which engine this is, for the cache: its version when installed, else where it comes from.
fn caps_key(app: &AppHandle) -> String {
    let (source, _) = engine_source(app);
    let version = components_base(app).map(|b| read_installed(&b).engine).unwrap_or(None);
    format!("{source:?}:{}", version.map(|v| v.to_string()).unwrap_or_default())
}

/// The engine's own words on why it cannot use onnxruntime (`onnx_error` in the capabilities line), '' when it can.
fn parse_detail(output: &str) -> String {
    output
        .lines()
        .find_map(|l| serde_json::from_str::<serde_json::Value>(l.trim()).ok())
        .and_then(|v| v["onnx_error"].as_str().map(|s| s.chars().take(300).collect()))
        .unwrap_or_default()
}

/// Asks the engine, giving a cold start (a large folder the antivirus is still scanning, the CUDA libraries) up to
/// 90 s: the first answer decides what the screens offer.
async fn ask_engine(app: &AppHandle) -> Option<(Capabilities, String)> {
    let cmd = sidecar_command(app).ok()?.args(["--capabilities"]);
    let out = tokio::time::timeout(std::time::Duration::from_secs(90), cmd.output()).await.ok()?.ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    parse_capabilities(&text).map(|c| (c, parse_detail(&text)))
}

/// What the engine can do, for the interface to hide or disable a tool: `{ asr, device, awdjo, matte, detail }`
/// (`asr` "mlx" | "ct2", `device` "metal" | "cuda" | "cpu"; `detail` is the engine's reason when onnxruntime cannot
/// be used, else ''). Asks `<engine> --capabilities` once per engine version. When no engine is installed the answer
/// is this platform's default. When an installed engine does not answer (too slow, crashed, an engine too old for
/// the flag) the command **fails** and nothing is cached, which the interface reads as "unknown": it offers every
/// tool, each of which then says what is wrong, and asks again next time. (It used to answer "nothing works" and
/// remember it, so one slow first start switched Isfond, Awdjo and the behind-speaker captions off on Windows.)
#[tauri::command]
pub(crate) async fn engine_capabilities(app: AppHandle) -> Result<serde_json::Value, String> {
    let key = caps_key(&app);
    if let Some((k, c, d)) = CAPS_CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        if *k == key {
            return Ok(caps_json(*c, d));
        }
    }
    let default = default_capabilities(cfg!(target_os = "macos"));
    let source = engine_source(&app).0;
    if source == Source::Missing {
        return Ok(caps_json(default, "")); // not cached: installing the engine changes the key
    }
    let (caps, detail) = ask_engine(&app).await.ok_or_else(|| "L-engine ma weriebx (--capabilities).".to_string())?;
    *CAPS_CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some((key, caps, detail.clone()));
    Ok(caps_json(caps, &detail))
}

fn caps_json(c: Capabilities, detail: &str) -> serde_json::Value {
    let mut v = serde_json::to_value(c).unwrap_or_default();
    v["detail"] = serde_json::Value::String(detail.to_string());
    v
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    dir: Option<String>,
    installed: Installed,
    engine: Source,
    model: Source,
    core_api: u32,
    /// The installed interface being served ("5"), or None for the one inside the app.
    ui: Option<String>,
    ui_bad: Vec<String>,
}

/// For Settings: what is installed and where each piece is used from.
#[tauri::command]
pub(crate) fn components_status(app: AppHandle, ui: tauri::State<'_, crate::ui_loader::UiLoader>) -> Status {
    let base = components_base(&app);
    Status {
        installed: base.as_deref().map(read_installed).unwrap_or_default(),
        dir: base.map(|b| b.to_string_lossy().into_owned()),
        engine: engine_source(&app).0,
        model: model_source(&app).0,
        core_api: CORE_API,
        ui: ui.active.read().ok().and_then(|a| a.clone()),
        ui_bad: crate::ui_loader::read_state(&ui.base).bad,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("banditur-components-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn installed_json_is_read_leniently() {
        assert_eq!(
            parse_installed(r#"{"ui":"1.4.2","engine":3,"model":1}"#),
            Installed { engine: Some(3), model: Some(1), ui: Some("1.4.2".into()) }
        );
        assert_eq!(parse_installed("{oops"), Installed::default());
        assert_eq!(parse_installed(""), Installed::default());
        let odd = parse_installed(r#"{"engine":"3","model":0,"ui":7}"#);
        assert_eq!(odd, Installed::default());
        assert_eq!(parse_installed(r#"{"engine":-2}"#).engine, None);
        assert_eq!(parse_installed(r#"{"engine":99999999999}"#).engine, None);
    }

    #[test]
    fn the_engine_is_only_used_when_its_executable_is_there() {
        let base = scratch("engine");
        let i = Installed { engine: Some(3), ..Default::default() };
        assert_eq!(engine_dir(&base, &i), None);
        std::fs::create_dir_all(base.join("engine/3")).unwrap();
        assert_eq!(engine_dir(&base, &i), None, "folder without the executable");
        std::fs::write(base.join("engine/3").join(ENGINE_EXE), "x").unwrap();
        assert_eq!(engine_dir(&base, &i), Some(base.join("engine/3")));
        assert_eq!(engine_dir(&base, &Installed::default()), None, "no version recorded");
        assert_eq!(engine_dir(&base, &Installed { engine: Some(4), ..Default::default() }), None, "recorded version missing on disk");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_model_needs_both_files() {
        let base = scratch("model");
        let i = Installed { model: Some(1), ..Default::default() };
        std::fs::create_dir_all(base.join("model/1")).unwrap();
        std::fs::write(base.join("model/1/config.json"), "{}").unwrap();
        assert_eq!(model_dir(&base, &i), None);
        std::fs::write(base.join("model/1").join(MODEL_WEIGHTS), "w").unwrap();
        assert_eq!(model_dir(&base, &i), Some(base.join("model/1")));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_engine_exe_is_named_per_platform() {
        let base = scratch("exe-name");
        let i = Installed { engine: Some(1), ..Default::default() };
        std::fs::create_dir_all(base.join("engine/1")).unwrap();
        std::fs::write(base.join("engine/1/transcribe-bundle"), "x").unwrap();
        assert_eq!(engine_dir_with(&base, &i, "transcribe-bundle.exe"), None, "mac file is not the Windows engine");
        assert!(engine_dir_with(&base, &i, "transcribe-bundle").is_some());
        std::fs::write(base.join("engine/1/transcribe-bundle.exe"), "x").unwrap();
        assert!(engine_dir_with(&base, &i, "transcribe-bundle.exe").is_some());
        assert_eq!(ENGINE_EXE, if cfg!(windows) { "transcribe-bundle.exe" } else { "transcribe-bundle" });
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_components_folder_per_os() {
        let id = "app.banditur.desktop";
        let p = |s: &str| Some(PathBuf::from(s));
        assert_eq!(
            base_for_os("macos", id, p("/Users/j"), None, None),
            p("/Users/j/Library/Application Support/app.banditur.desktop/components")
        );
        assert_eq!(
            base_for_os("windows", id, p("C:\\Users\\j"), p("C:\\Users\\j\\AppData\\Local"), None),
            Some(PathBuf::from("C:\\Users\\j\\AppData\\Local").join(id).join("components"))
        );
        assert_eq!(
            base_for_os("windows", id, p("/h"), None, None),
            Some(PathBuf::from("/h").join("AppData").join("Local").join(id).join("components")),
            "LOCALAPPDATA missing: the default place"
        );
        assert_eq!(base_for_os("windows", id, None, None, None), None);
        assert_eq!(base_for_os("linux", id, p("/home/j"), None, p("/x")), p("/x/app.banditur.desktop/components"));
        assert_eq!(base_for_os("linux", id, p("/home/j"), None, None), p("/home/j/.local/share/app.banditur.desktop/components"));
        assert_eq!(base_for_os("macos", id, None, None, None), None);
    }

    #[test]
    fn capabilities_are_parsed_from_the_engine_line() {
        let mac = Capabilities { asr: Asr::Mlx, device: Device::Metal, awdjo: true, matte: true };
        let win = Capabilities { asr: Asr::Ct2, device: Device::Cuda, awdjo: false, matte: true };
        assert_eq!(parse_capabilities(r#"{"asr":"mlx","device":"metal","awdjo":true,"matte":true}"#), Some(mac));
        assert_eq!(parse_capabilities("  {\"asr\":\"ct2\",\"device\":\"cuda\",\"awdjo\":false,\"matte\":true}\r\n"), Some(win));
        // log noise before the line, extra keys after
        assert_eq!(
            parse_capabilities("loading…\n{\"asr\":\"ct2\",\"device\":\"cuda\",\"awdjo\":false,\"matte\":true,\"future\":1}\n"),
            Some(win)
        );
        // the reason onnxruntime is unusable rides along on the same line, and never breaks the answer
        let bad = "{\"asr\":\"ct2\",\"device\":\"cpu\",\"awdjo\":false,\"matte\":false,\"onnx_error\":\"ImportError: DLL load failed\"}";
        assert_eq!(parse_detail(bad), "ImportError: DLL load failed");
        assert!(parse_capabilities(bad).is_some());
        assert_eq!(parse_detail("{\"asr\":\"ct2\"}"), "");
        assert_eq!(parse_detail("not json"), "");
        assert_eq!(caps_json(win, "x")["detail"], "x");
        assert_eq!(caps_json(win, "")["matte"], true);
        // an engine that does not know the flag, or garbage
        assert_eq!(parse_capabilities(r#"{"type":"error","message":"file not found: --capabilities"}"#), None);
        assert_eq!(parse_capabilities(""), None);
        assert_eq!(parse_capabilities("not json"), None);
        assert_eq!(parse_capabilities(r#"{"asr":"onnx","device":"cuda","awdjo":true,"matte":true}"#), None, "unknown backend");
        assert_eq!(parse_capabilities(r#"{"asr":"ct2","device":"cuda","awdjo":"yes","matte":true}"#), None);
        assert_eq!(parse_capabilities(r#"{"asr":"ct2","device":"cuda","awdjo":true}"#), None, "missing flag");
        assert_eq!(serde_json::to_string(&win).unwrap(), r#"{"asr":"ct2","device":"cuda","awdjo":false,"matte":true}"#);
    }

    #[test]
    fn an_old_engine_gets_the_platform_default() {
        assert_eq!(
            default_capabilities(true),
            Capabilities { asr: Asr::Mlx, device: Device::Metal, awdjo: true, matte: true }
        );
        let w = default_capabilities(false);
        assert!(!w.awdjo && !w.matte);
    }
}
