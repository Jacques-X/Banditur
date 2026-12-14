// Ordna: sort a pile of footage into Main, Secondary and B-roll timelines for DaVinci Resolve.
//
// The measuring lives in the transcription sidecar's one-shot `--footage` mode (sidecar/footage.py): `probe` reads
// each clip's length, start time and picture format, `sync` lines the secondary camera's sound up with the main
// camera's. The decisions and the FCPXML text are made in the interface (views/ordna/ordna.js); this module checks
// the job, hands it to the shared runner (`one_shot.rs`, event `footage-update`), lists the files in dropped folders
// and writes the finished timeline files. It never reads, moves or changes a clip.
//
// One Ordna job at a time (`FootageState`). It never starts the Whisper worker.

use crate::one_shot::{self, Contract};
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_shell::process::CommandChild;

pub(crate) struct FootageState {
    pub(crate) child: std::sync::Mutex<Option<CommandChild>>,
}
one_shot::job_slot!(FootageState);

const OLD_ENGINE: &str = "Aġġorna l-engine (Settings → Aġġornamenti) biex tuża Ordna.";
const CONTRACT: Contract = Contract {
    event: "footage-update",
    name: "footage",
    with_id: true,
    old_engine_flag: Some("--footage"),
    stopped_text: OLD_ENGINE,
    stopped_after_end: false,
};

/// Most files a dropped folder may list (a runaway folder tree should not freeze the screen).
const MAX_FILES: usize = 20_000;
const MAX_DEPTH: usize = 8;
/// The timeline files' extension.
const EXT: &str = "fcpxml";

/// Measure or sync. `job` = `{ op: "probe", paths }` or `{ op: "sync", main, clips, window }`; progress and the result
/// arrive as `footage-update` events carrying `request_id`; `done` carries `clips` (probe) or `results` (sync).
#[tauri::command]
pub(crate) async fn footage_run(
    app: AppHandle,
    state: tauri::State<'_, FootageState>,
    job: serde_json::Value,
    request_id: String,
) -> Result<(), String> {
    match job["op"].as_str() {
        Some("probe") => {
            if job["paths"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
                return Err("Ebda fajl biex jitkejjel.".into());
            }
        }
        Some("sync") => {
            if job["clips"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
                return Err("Ebda clips biex jissinkronizzaw.".into());
            }
        }
        _ => return Err("Job invalidu.".into()),
    }
    if one_shot::busy(&*state) {
        return Err("Diġà qed nipproċessa — stenna jew ikkanċella.".into());
    }
    one_shot::spawn::<FootageState>(&app, &CONTRACT, "--footage", one_shot::new_job_dir(&CONTRACT)?, job, request_id, true)
}

/// Ask a running job to stop.
#[tauri::command]
pub(crate) fn cancel_footage(state: tauri::State<'_, FootageState>) -> Result<(), String> {
    one_shot::cancel(&*state)
}

/// Every file in the given paths: a file stays, a folder is walked (hidden entries skipped, links not followed).
/// The interface keeps the videos; the list of video extensions lives there only.
#[tauri::command]
pub(crate) fn footage_expand(paths: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for p in paths {
        walk(Path::new(&p), 0, &mut out);
        if out.len() >= MAX_FILES {
            break;
        }
    }
    out
}

fn walk(path: &Path, depth: usize, out: &mut Vec<String>) {
    if out.len() >= MAX_FILES {
        return;
    }
    let Ok(meta) = std::fs::symlink_metadata(path) else { return };
    if meta.is_file() {
        out.push(path.to_string_lossy().into_owned());
    } else if meta.is_dir() && depth <= MAX_DEPTH {
        let Ok(rd) = std::fs::read_dir(path) else { return };
        let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        entries.sort();
        for e in entries {
            let hidden = e.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with('.')).unwrap_or(false);
            if !hidden {
                walk(&e, depth + 1, out);
            }
        }
    }
}

/// A name that is one plain file-name part: no separators, no dots at the start, not empty.
fn plain(name: &str) -> bool {
    let t = name.trim();
    !t.is_empty() && t == name && !t.starts_with('.') && !t.contains(['/', '\\', ':', '\0']) && t.chars().count() <= 100
}

/// Write the timeline files into `dir` as `<base> - <label>.fcpxml`. `files` = `[{ label, text }]`. Nothing is overwritten:
/// when any of the names is taken the whole set is written as `<base> 2`, `<base> 3`, … Returns the paths written.
#[tauri::command]
pub(crate) fn footage_save(dir: String, base: String, files: Vec<serde_json::Value>) -> Result<Vec<String>, String> {
    let dir = PathBuf::from(dir);
    if !dir.is_dir() {
        return Err("Il-folder tal-output ma nstabx.".into());
    }
    if !plain(&base) {
        return Err("Isem invalidu.".into());
    }
    let mut parts: Vec<(String, String)> = Vec::new();
    for f in &files {
        let label = f["label"].as_str().unwrap_or("");
        let text = f["text"].as_str().unwrap_or("");
        if !plain(label) || text.is_empty() {
            return Err("Fajl invalidu.".into());
        }
        parts.push((label.to_string(), text.to_string()));
    }
    if parts.is_empty() {
        return Err("Ebda timeline biex tinkiteb.".into());
    }
    let name = |b: &str, label: &str| dir.join(format!("{b} - {label}.{EXT}"));
    let mut chosen = None;
    for n in 1..=200 {
        let b = if n == 1 { base.clone() } else { format!("{base} {n}") };
        if parts.iter().all(|(l, _)| !name(&b, l).exists()) {
            chosen = Some(b);
            break;
        }
    }
    let b = chosen.ok_or_else(|| "Wisq fajls bl-istess isem: neħħi xi wħud.".to_string())?;
    let mut written = Vec::new();
    for (label, text) in &parts {
        let path = name(&b, label);
        // create_new: never replace a file that appeared meanwhile
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| format!("Ma stajtx nikteb il-fajl: {e}"))?;
        std::io::Write::write_all(&mut f, text.as_bytes()).map_err(|e| format!("Ma stajtx nikteb il-fajl: {e}"))?;
        written.push(path.to_string_lossy().into_owned());
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("banditur-footage-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn folders_are_walked_and_hidden_entries_skipped() {
        let dir = scratch("walk");
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::create_dir_all(dir.join(".hid")).unwrap();
        std::fs::write(dir.join("a/one.mp4"), b"x").unwrap();
        std::fs::write(dir.join("a/b/two.mov"), b"x").unwrap();
        std::fs::write(dir.join(".hid/three.mp4"), b"x").unwrap();
        std::fs::write(dir.join(".DS_Store"), b"x").unwrap();
        let single = dir.join("a/one.mp4").to_string_lossy().into_owned();
        let got = footage_expand(vec![dir.to_string_lossy().into_owned(), single.clone()]);
        let names: Vec<String> = got.iter().map(|p| Path::new(p).file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["two.mov", "one.mp4", "one.mp4"]); // sorted by path: a/b before a/one.mp4
        assert!(footage_expand(vec!["/nowhere/at/all".into()]).is_empty());
    }

    #[test]
    fn timelines_are_written_without_replacing_anything() {
        let dir = scratch("save");
        let d = dir.to_string_lossy().into_owned();
        let files = vec![serde_json::json!({"label": "Main", "text": "<a/>"}), serde_json::json!({"label": "B-roll", "text": "<b/>"})];
        let first = footage_save(d.clone(), "Ordna".into(), files.clone()).unwrap();
        assert_eq!(first.len(), 2);
        assert!(first[0].ends_with("Ordna - Main.fcpxml"));
        let second = footage_save(d.clone(), "Ordna".into(), files.clone()).unwrap();
        assert!(second[0].ends_with("Ordna 2 - Main.fcpxml"));
        assert_eq!(std::fs::read_to_string(&first[0]).unwrap(), "<a/>");
        assert!(footage_save(d.clone(), "../x".into(), files.clone()).is_err());
        assert!(footage_save(d.clone(), "Ordna".into(), vec![serde_json::json!({"label": "a/b", "text": "x"})]).is_err());
        assert!(footage_save("/nowhere/at/all".into(), "Ordna".into(), files).is_err());
    }
}
