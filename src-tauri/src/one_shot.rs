// The one-shot media job runner shared by Murtali (`fireworks.rs`), Awdjo (`awdjo.rs`) and the subtitle
// export (`subtitle_render.rs`).
//
// Each tool runs `transcribe <flag> <job.json>` in the engine, reads its JSON lines and forwards them to the
// webview as one event name; the sidecar treats a closed stdin as "cancel" and a `cancel` line as the same,
// so the child stays held until it ends. What differs per tool is the `Contract` (event, whether every event
// carries the request id, the old-engine message); what a tool keeps in its own module is the request: what it
// checks, the job it writes, whether it is allowed to start (one at a time per tool) and its `cancel_*` command.
//
// A job's temp folder (`job.json` and anything the tool put there) is removed when the engine ends, or when it
// could not even be started.

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};

/// A tool's one running job: the engine child, kept so it can be cancelled and so a second job is refused.
pub(crate) trait JobSlot: Send + Sync + 'static {
    fn child(&self) -> &Mutex<Option<CommandChild>>;
}

/// Implements `JobSlot` for a state struct that holds `child: Mutex<Option<CommandChild>>`.
macro_rules! job_slot {
    ($state:ty) => {
        impl $crate::one_shot::JobSlot for $state {
            fn child(&self) -> &std::sync::Mutex<Option<tauri_plugin_shell::process::CommandChild>> {
                &self.child
            }
        }
    };
}
pub(crate) use job_slot;

/// What one tool promises its webview.
pub(crate) struct Contract {
    /// The event every line is forwarded as (`awdjo-update`, `fireworks-update`, `render-update`).
    pub event: &'static str,
    /// Log prefix and temp-folder name (`awdjo` → `[awdjo stderr] …`, `banditur-awdjo-<pid>-<nanos>`).
    pub name: &'static str,
    /// Every event carries the request id (Murtali, Awdjo); the subtitle export has one job at a time and none.
    pub with_id: bool,
    /// An engine too old for this mode treats the flag as a file name and its error names the flag: that error
    /// becomes `stopped_text`.
    pub old_engine_flag: Option<&'static str>,
    /// Shown, followed by ` (kodiċi <code>)`, when the engine ends with a non-zero code.
    pub stopped_text: &'static str,
    /// Report a non-zero code even after the engine has already sent `done`, `error` or `cancelled`
    /// (the subtitle export always has).
    pub stopped_after_end: bool,
}

/// A new, empty temp folder for one job.
pub(crate) fn new_job_dir(c: &Contract) -> Result<PathBuf, String> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let dir = std::env::temp_dir().join(format!("banditur-{}-{}-{nanos}", c.name, std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Is this tool's job running?
pub(crate) fn busy<S: JobSlot>(state: &S) -> bool {
    state.child().lock().unwrap_or_else(|e| e.into_inner()).is_some()
}

/// Ask the running job to stop (the sidecar kills ffmpeg and deletes a partial output).
pub(crate) fn cancel<S: JobSlot>(state: &S) -> Result<(), String> {
    if let Some(child) = state.child().lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        child.write(b"cancel\n").map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn emit(app: &AppHandle, c: &Contract, id: &str, mut val: serde_json::Value) {
    if c.with_id {
        if let Some(obj) = val.as_object_mut() {
            obj.insert("id".to_string(), serde_json::Value::String(id.to_string()));
        }
    }
    app.emit(c.event, val).ok();
}

/// Forward one stdout line. Returns true when it ended the job (done / error / cancelled).
fn emit_line(app: &AppHandle, c: &Contract, id: &str, line: &str) -> bool {
    let line = line.trim();
    if line.is_empty() {
        return false;
    }
    match serde_json::from_str::<serde_json::Value>(line) {
        Ok(mut val) => {
            let kind = val["type"].as_str().unwrap_or("").to_string();
            if kind == "error" {
                if let Some(flag) = c.old_engine_flag {
                    if val["message"].as_str().map(|m| m.contains(flag)).unwrap_or(false) {
                        val["message"] = serde_json::Value::String(c.stopped_text.to_string());
                    }
                }
            }
            emit(app, c, id, val);
            kind == "done" || kind == "error" || kind == "cancelled"
        }
        Err(_) => {
            eprintln!("[{} stdout] {line}", c.name);
            false
        }
    }
}

/// Write `job` to `<dir>/job.json` (`dir` from `new_job_dir`, which may hold more files for the job) and run
/// `transcribe <flag> <job.json>`, forwarding its output. With `attach` the child is kept in `S` (so it can be
/// cancelled and blocks a second job); without it, it is only kept alive until it ends.
pub(crate) fn spawn<S: JobSlot>(
    app: &AppHandle,
    c: &'static Contract,
    flag: &str,
    dir: PathBuf,
    job: serde_json::Value,
    request_id: String,
    attach: bool,
) -> Result<(), String> {
    let started = (|| {
        let job_path = dir.join("job.json");
        std::fs::write(&job_path, job.to_string()).map_err(|e| e.to_string())?;
        let cmd = crate::components::sidecar_command(app)?
            .args([flag.to_string(), job_path.to_string_lossy().into_owned()]);
        cmd.spawn().map_err(|e| e.to_string())
    })();
    let (mut rx, child) = match started {
        Ok(started) => started,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
    };
    let mut held = Some(child);
    if attach {
        if let Some(child) = held.take() {
            app.state::<S>().child().lock().unwrap_or_else(|e| e.into_inner()).replace(child);
        }
    }

    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let _held = held; // an unattached child stays alive until the task ends
        let mut buf = String::new();
        let mut finished = false;
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    buf.push_str(&String::from_utf8_lossy(&bytes));
                    while let Some(pos) = buf.find('\n') {
                        let line: String = buf.drain(..=pos).collect();
                        if emit_line(&app2, c, &request_id, &line) {
                            finished = true;
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    let line = String::from_utf8_lossy(&bytes).trim().to_string();
                    if !line.is_empty() {
                        eprintln!("[{} stderr] {line}", c.name);
                    }
                }
                CommandEvent::Error(e) => {
                    emit(&app2, c, &request_id, serde_json::json!({ "type": "error", "message": e }));
                    finished = true;
                }
                CommandEvent::Terminated(status) => {
                    if !buf.trim().is_empty() {
                        if emit_line(&app2, c, &request_id, &buf) {
                            finished = true;
                        }
                        buf.clear();
                    }
                    // The sidecar reports its own errors and exits 0; a non-zero code means it
                    // crashed (or is an older engine without this mode).
                    if status.code != Some(0) && (!finished || c.stopped_after_end) {
                        emit(
                            &app2,
                            c,
                            &request_id,
                            serde_json::json!({
                                "type": "error",
                                "message": format!("{} (kodiċi {:?})", c.stopped_text, status.code),
                            }),
                        );
                    }
                    break;
                }
                _ => {}
            }
        }
        if attach {
            app2.state::<S>().child().lock().unwrap_or_else(|e| e.into_inner()).take();
        }
        let _ = std::fs::remove_dir_all(&dir);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const C: Contract = Contract {
        event: "x-update",
        name: "unit",
        with_id: true,
        old_engine_flag: None,
        stopped_text: "stopped",
        stopped_after_end: false,
    };

    #[test]
    fn each_job_gets_its_own_empty_folder() {
        let a = new_job_dir(&C).unwrap();
        let b = new_job_dir(&C).unwrap();
        assert_ne!(a, b);
        assert!(a.is_dir() && std::fs::read_dir(&a).unwrap().next().is_none());
        assert!(a.file_name().unwrap().to_string_lossy().starts_with("banditur-unit-"));
        let _ = std::fs::remove_dir_all(a);
        let _ = std::fs::remove_dir_all(b);
    }
}
