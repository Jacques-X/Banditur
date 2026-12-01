// Ritratti album cover: the one fixed PNG overlay that goes over the photo. The cover itself (photo, look, text) is
// drawn and saved by the webview (canvas → `save_post_image`); Rust only keeps the overlay.
// Everything here reads and writes only inside `<app data>/album-cover/` (a fixed file name, nothing taken from the
// webview), and only a PNG is accepted: the one path that comes from outside is the file the user picked, and it is
// read (never written), checked for the PNG signature and a square size, and copied.

use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

/// The only file this module writes.
const OVERLAY_FILE: &str = "overlay.png";
/// A wrong file must not fill the disk or the IPC channel.
const MAX_OVERLAY_BYTES: u64 = 40 * 1024 * 1024;
const MIN_SIDE: u32 = 64;
const MAX_SIDE: u32 = 8192;

fn album_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("album-cover"))
        .map_err(|e| format!("Ma nstabx il-folder tad-data tal-app: {e}"))
}

/// `(width, height)` from a PNG header, or `None` when `bytes` is not a PNG.
fn png_dims(bytes: &[u8]) -> Option<(u32, u32)> {
    const SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    if bytes.len() < 24 || bytes[..8] != SIG || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    Some((w, h))
}

/// True when `path` is `dir` itself or lies inside it, without any `..` (no canonicalising: the file may not exist yet).
fn inside(dir: &Path, path: &Path) -> bool {
    path.starts_with(dir) && !path.components().any(|c| matches!(c, Component::ParentDir))
}

/// Check the PNG at `src` and copy it to `<dir>/overlay.png` (written next to it, then renamed). Returns the new path.
fn copy_overlay(src: &Path, dir: &Path) -> Result<PathBuf, String> {
    let meta = std::fs::metadata(src).map_err(|_| "Il-fajl ma nstabx.".to_string())?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_OVERLAY_BYTES {
        return Err("L-overlay irid ikun fajl PNG sa 40 MB.".into());
    }
    let bytes = std::fs::read(src).map_err(|e| e.to_string())?;
    let (w, h) = png_dims(&bytes).ok_or("L-overlay irid ikun PNG.")?;
    if w != h {
        return Err(format!("L-overlay irid ikun kwadru (1:1); dan huwa {w}×{h}."));
    }
    if !(MIN_SIDE..=MAX_SIDE).contains(&w) {
        return Err(format!("L-overlay irid ikun bejn {MIN_SIDE} u {MAX_SIDE} px."));
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = dir.join(OVERLAY_FILE);
    let tmp = dir.join(format!("{OVERLAY_FILE}.tmp"));
    if !inside(dir, &dest) || !inside(dir, &tmp) {
        return Err("Path invalidu.".into());
    }
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &dest).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(dest)
}

/// The overlay's path, or `None` when none is set.
#[tauri::command]
pub(crate) fn album_overlay_get(app: AppHandle) -> Result<Option<String>, String> {
    let dir = album_dir(&app)?;
    let file = dir.join(OVERLAY_FILE);
    Ok(if inside(&dir, &file) && file.is_file() { Some(file.to_string_lossy().into_owned()) } else { None })
}

/// Use the PNG at `src` (picked by the user) as the album cover overlay: checked, then copied into the app data
/// folder. Returns the path of the copy.
#[tauri::command]
pub(crate) fn album_overlay_set(app: AppHandle, src: String) -> Result<String, String> {
    let dest = copy_overlay(Path::new(&src), &album_dir(&app)?)?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Remove the overlay (nothing to do when there is none).
#[tauri::command]
pub(crate) fn album_overlay_clear(app: AppHandle) -> Result<(), String> {
    let dir = album_dir(&app)?;
    let file = dir.join(OVERLAY_FILE);
    if !inside(&dir, &file) {
        return Err("Path invalidu.".into());
    }
    match std::fs::remove_file(&file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_header(w: u32, h: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("banditur-album-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn only_a_square_png_is_accepted_and_it_is_copied_into_the_album_folder() {
        let root = temp("copy");
        let (dir, src) = (root.join("album-cover"), root.join("mine.png"));
        std::fs::write(&src, png_header(1080, 1080)).unwrap();
        let dest = copy_overlay(&src, &dir).unwrap();
        assert_eq!(dest, dir.join("overlay.png"));
        assert_eq!(std::fs::read(&dest).unwrap(), png_header(1080, 1080));
        assert!(!dir.join("overlay.png.tmp").exists());
        // a smaller square is fine (the webview scales it)
        std::fs::write(&src, png_header(512, 512)).unwrap();
        assert!(copy_overlay(&src, &dir).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_non_png_a_wrong_shape_and_a_missing_file_are_refused_and_leave_the_old_overlay_alone() {
        let root = temp("reject");
        let (dir, src) = (root.join("album-cover"), root.join("x.png"));
        std::fs::write(&src, png_header(1080, 1080)).unwrap();
        let kept = copy_overlay(&src, &dir).unwrap();
        // a JPEG with a .png name
        std::fs::write(&src, [0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).unwrap();
        assert!(copy_overlay(&src, &dir).unwrap_err().contains("PNG"));
        // text, empty, wrong shape, too small
        std::fs::write(&src, b"just some text that is long enough to have a header....").unwrap();
        assert!(copy_overlay(&src, &dir).is_err());
        std::fs::write(&src, b"").unwrap();
        assert!(copy_overlay(&src, &dir).is_err());
        std::fs::write(&src, png_header(1080, 1350)).unwrap();
        assert!(copy_overlay(&src, &dir).unwrap_err().contains("kwadru"));
        std::fs::write(&src, png_header(16, 16)).unwrap();
        assert!(copy_overlay(&src, &dir).is_err());
        assert!(copy_overlay(&root.join("nothing.png"), &dir).is_err());
        assert_eq!(std::fs::read(&kept).unwrap(), png_header(1080, 1080), "the old overlay is untouched");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn paths_outside_the_album_folder_are_not_inside() {
        let dir = Path::new("/data/app/album-cover");
        assert!(inside(dir, &dir.join("overlay.png")));
        assert!(inside(dir, dir));
        assert!(!inside(dir, Path::new("/data/app/other/overlay.png")));
        assert!(!inside(dir, Path::new("/data/app/album-cover/../secret.png")));
        assert!(!inside(dir, Path::new("/etc/passwd")));
        assert!(!inside(dir, Path::new("/data/app/album-cover-evil/overlay.png")));
    }

    #[test]
    fn png_headers_are_read() {
        assert_eq!(png_dims(&png_header(3, 5)), Some((3, 5)));
        assert_eq!(png_dims(b"nope"), None);
        assert_eq!(png_dims(&[0u8; 40]), None);
    }
}
