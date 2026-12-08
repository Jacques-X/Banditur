// Ritratti culling: one scan pass over a folder (fingerprints, sharpness, brightness, a thumbnail per photo),
// a large preview for the loupe, and the per-folder culling state. Rust only measures; the decisions
// (duplicates, blur, keep/reject) are taken in the webview (`views/ritratti/cull.js`), so they can be tuned
// and re-run instantly. Nothing is ever written into the photographer's folder: thumbnails go to the app
// cache folder, the culling state to the app data folder.

use crate::image_processor::{
    apply_orientation, dhash, dhash_v, exif_orientation, list_photos, load_bytes, median_luma, sharpness,
};
use crate::jpeg::{decode_image_scaled, encode_jpeg_moz};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

/// Longest side of a grid thumbnail, and of the loupe's preview.
const THUMB: u32 = 360;
const PREVIEW: u32 = 2048;

/// Small stable hash (FNV-1a) for cache file names; no extra crate needed.
pub(crate) fn fnv(s: &str) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

// Bump whenever the measurement algorithm or its serialized shape changes.
const MEASUREMENT_VERSION: u32 = 1;

fn fingerprint(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() { return None; }
    let mtime = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
    Some(format!("{}|{}|{mtime}", path.to_string_lossy(), meta.len()))
}

fn file_key(path: &Path) -> String {
    // Retain a deterministic fallback for thumbnail generation if metadata is unavailable.
    let fingerprint = fingerprint(path).unwrap_or_else(|| path.to_string_lossy().into_owned());
    format!("{:016x}", fnv(&fingerprint))
}

fn measurement_file(thumbs: &Path, fingerprint: &str) -> PathBuf {
    thumbs.join(format!("measure-v{MEASUREMENT_VERSION}-{:016x}.json", fnv(fingerprint)))
}

fn cached_measurement(path: &Path, thumbs: &Path, fingerprint: &str) -> Option<serde_json::Value> {
    let data: serde_json::Value = serde_json::from_slice(&std::fs::read(measurement_file(thumbs, fingerprint)).ok()?).ok()?;
    if data["version"].as_u64()? != u64::from(MEASUREMENT_VERSION) || data["fingerprint"].as_str()? != fingerprint { return None; }
    let item = data.get("item")?;
    if item["path"].as_str()? != path.to_string_lossy() || item["name"].as_str()? != path.file_name()?.to_string_lossy() { return None; }
    for key in ["hash", "hash_v"] {
        let hash = item[key].as_str()?;
        if hash.len() != 16 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) { return None; }
    }
    for key in ["sharp", "median", "w", "h", "taken", "size", "mtime"] { item[key].as_number()?; }
    let thumb = thumbs.join(format!("{}.jpg", file_key(path)));
    if item["thumb"].as_str()? != thumb.to_string_lossy() || !thumb.is_file() { return None; }
    crate::photo_cache::touch(&thumb); // recently used: the size limit removes it last
    Some(item.clone())
}

/// Seconds since 1970 (as if UTC) of an EXIF `YYYY:MM:DD HH:MM:SS` stamp; None when it is not one.
pub(crate) fn parse_exif_time(s: &str) -> Option<i64> {
    let n: Vec<i64> = s
        .split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .filter_map(|p| p.parse().ok())
        .collect();
    if n.len() < 6 {
        return None;
    }
    let (y, m, d, hh, mm, ss) = (n[0], n[1], n[2], n[3], n[4], n[5]);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 || y < 1970 {
        return None;
    }
    // days from civil (Howard Hinnant)
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + hh * 3600 + mm * 60 + ss)
}

fn exif_taken(bytes: &[u8]) -> Option<i64> {
    let exif = exif::Reader::new().read_from_container(&mut std::io::Cursor::new(bytes)).ok()?;
    let f = exif.get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)?;
    match &f.value {
        exif::Value::Ascii(v) => v.first().and_then(|b| parse_exif_time(&String::from_utf8_lossy(b))),
        _ => None,
    }
}

fn cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("ritratti-thumbs");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Everything the culling grid needs to know about one photo.
fn scan_one(path: &Path, thumbs: &Path) -> Result<serde_json::Value, String> {
    let source = fingerprint(path);
    if let Some(key) = &source {
        if let Some(item) = cached_measurement(path, thumbs, key) { return Ok(item); }
    }
    let bytes = load_bytes(path)?;
    let orientation = exif_orientation(&bytes);
    let taken = exif_taken(&bytes);
    let (full_w, full_h) = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .unwrap_or((0, 0));
    let (w, h) = if (5..=8).contains(&orientation) { (full_h, full_w) } else { (full_w, full_h) };
    // Same shrunk decode as the run's own look pass (about 1000 px).
    let img = apply_orientation(orientation, decode_image_scaled(&bytes, 1000)?);
    let rgb = img.to_rgb8();
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);

    let thumb = thumbs.join(format!("{}.jpg", file_key(path)));
    if !thumb.is_file() {
        let small = if img.width().max(img.height()) > THUMB {
            img.resize(THUMB, THUMB, image::imageops::FilterType::Triangle).to_rgb8()
        } else {
            rgb.clone()
        };
        write_atomic(&thumb, &encode_jpeg_moz(&small, 80)?)?;
    }
    let item = serde_json::json!({
        "name": path.file_name().unwrap_or_default().to_string_lossy(),
        "path": path.to_string_lossy(),
        // 64-bit fingerprints as hex: JS numbers cannot hold a u64
        "hash": format!("{:016x}", dhash(&img)),
        "hash_v": format!("{:016x}", dhash_v(&img)),
        "sharp": sharpness(&img),
        "median": median_luma(&rgb),
        "w": w,
        "h": h,
        "taken": taken.unwrap_or(mtime),
        "size": meta.len(),
        "mtime": mtime,
        "thumb": thumb.to_string_lossy(),
    });
    // A changed source must never be associated with an earlier fingerprint.
    if let Some(key) = source.filter(|key| fingerprint(path).as_ref() == Some(key)) {
        let cached = serde_json::json!({ "version": MEASUREMENT_VERSION, "fingerprint": key, "item": item });
        if let Ok(bytes) = serde_json::to_vec(&cached) {
            let target = measurement_file(thumbs, &key);
            // Windows rename does not replace an existing corrupt cache entry.
            let _ = std::fs::remove_file(&target);
            let _ = write_atomic(&target, &bytes);
        }
    }
    Ok(item)
}

/// Measure every photo of a folder, in source order. Emits `photo-scan { id, i, total, item }` per photo
/// (`item.error` instead of the measurements when one could not be read) and `photo-scan-done { id, count, cancelled }`.
/// Shares the photo lane's guard, so it is stopped by `cancel_photo_job(id)` and never runs next to a run.
#[tauri::command]
pub(crate) async fn scan_photos(
    app: AppHandle,
    input_dir: String,
    source: Option<String>,
    job_id: Option<String>,
) -> Result<(), String> {
    let id = job_id.unwrap_or_else(|| "scan".into());
    // The grid loads the photos through the asset protocol; the folder may be outside $HOME (D:\ on Windows).
    crate::platform::allow_dir(&app, Path::new(&input_dir));
    let guard = crate::photo_jobs::begin(id.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        run_scan(&app, &input_dir, source.as_deref(), &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_scan(app: &AppHandle, input_dir: &str, source: Option<&str>, id: &str) -> Result<(), String> {
    let files = list_photos(Path::new(input_dir), source)?;
    let thumbs = cache_dir(app)?;
    let total = files.len();
    let workers = rayon::current_num_threads().clamp(1, 8);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let (tx, rx) = std::sync::mpsc::channel::<(usize, Option<Result<serde_json::Value, String>>)>();
    let mut pending: std::collections::HashMap<usize, Option<Result<serde_json::Value, String>>> =
        std::collections::HashMap::new();
    let mut count = 0usize;
    let mut cancelled = false;
    let mut protect: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();

    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let (files, next, thumbs) = (&files, &next, &thumbs);
            scope.spawn(move || loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if i >= files.len() {
                    break;
                }
                let res = if crate::photo_jobs::cancelled() { None } else { Some(scan_one(&files[i], thumbs)) };
                if tx.send((i, res)).is_err() {
                    break;
                }
            });
        }
        drop(tx);

        // Emit in source order, whichever worker finishes first.
        for (i, path) in files.iter().enumerate() {
            let res = loop {
                if let Some(r) = pending.remove(&i) {
                    break r;
                }
                match rx.recv() {
                    Ok((j, r)) => {
                        pending.insert(j, r);
                    }
                    Err(_) => break None,
                }
            };
            let Some(res) = res else {
                cancelled = true;
                break;
            };
            let item = match res {
                Ok(v) => v,
                Err(e) => serde_json::json!({
                    "name": path.file_name().unwrap_or_default().to_string_lossy(),
                    "path": path.to_string_lossy(),
                    "error": e,
                }),
            };
            if let Some(t) = item["thumb"].as_str() { protect.insert(PathBuf::from(t)); }
            count += 1;
            app.emit("photo-scan", serde_json::json!({ "id": id, "i": i, "total": total, "item": item })).ok();
        }
    });
    if crate::photo_jobs::cancelled() {
        cancelled = true;
    }
    app.emit("photo-scan-done", serde_json::json!({ "id": id, "count": count, "cancelled": cancelled })).ok();
    // Keep the rebuildable cache within its limit; the thumbnails of this folder stay.
    crate::photo_cache::prune(&thumbs, crate::photo_cache::LIMIT_BYTES, crate::photo_cache::Scope::All, &protect);
    Ok(())
}

static PREVIEWS_MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// A 2048 px, correctly oriented JPEG of one photo for the loupe (a RAW file's embedded preview, or a JPG/PNG
/// normalised in size and orientation), made on demand and cached. Returns its path.
#[tauri::command]
pub(crate) async fn photo_preview(app: AppHandle, path: String) -> Result<String, String> {
    let dir = cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let src = PathBuf::from(&path);
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        let known = crate::raw_converter::raw_extensions().contains(&ext.as_str())
            || ["jpg", "jpeg", "png", "tiff", "tif", "bmp", "webp"].contains(&ext.as_str());
        if !known || !src.is_file() {
            return Err("Dan mhuwiex ritratt li nista' niftaħ.".to_string());
        }
        let out = dir.join(format!("{}-{PREVIEW}.jpg", file_key(&src)));
        if out.is_file() {
            crate::photo_cache::touch(&out);
            return Ok(out.to_string_lossy().into_owned());
        }
        let bytes = load_bytes(&src)?;
        let mut img = apply_orientation(exif_orientation(&bytes), decode_image_scaled(&bytes, PREVIEW)?);
        if img.width().max(img.height()) > PREVIEW {
            img = img.resize(PREVIEW, PREVIEW, image::imageops::FilterType::Triangle);
        }
        write_atomic(&out, &encode_jpeg_moz(&img.to_rgb8(), 85)?)?;
        // Every 16th new preview: keep the cache within its limit, touching only previews (the grid's thumbnails are on screen).
        if PREVIEWS_MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 16 == 15 {
            crate::photo_cache::prune(&dir, crate::photo_cache::LIMIT_BYTES, crate::photo_cache::Scope::PreviewsOnly, &std::collections::HashSet::new());
        }
        Ok(out.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Size of the rebuildable photo cache (thumbnails, loupe previews, measurements) and its limit.
#[tauri::command]
pub(crate) async fn photo_cache_info(app: AppHandle) -> Result<crate::photo_cache::CacheInfo, String> {
    let dir = cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::photo_cache::info(&dir)).await.map_err(|e| e.to_string())
}

/// Delete the photo cache; the next scan or loupe makes what it needs again. Refused while a scan or run is going,
/// because the grid on screen is showing those thumbnails. Returns the bytes freed.
#[tauri::command]
pub(crate) async fn photo_cache_clear(app: AppHandle) -> Result<u64, String> {
    let dir = cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lane = crate::photo_jobs::begin("cache-clear".into())?;
        Ok(crate::photo_cache::clear(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn cull_file(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?.join("ritratti-cull");
    Ok(base.join(format!("{:016x}.json", fnv(dir.trim_end_matches(['/', '\\'])))))
}

/// The saved culling choices of a folder (JSON text), or an empty string when there are none.
#[tauri::command]
pub(crate) fn cull_load(app: AppHandle, dir: String) -> Result<String, String> {
    crate::platform::allow_dir(&app, Path::new(&dir));
    match std::fs::read_to_string(cull_file(&app, &dir)?) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Save the culling choices of a folder. App data only, never the photographer's folder.
#[tauri::command]
pub(crate) fn cull_save(app: AppHandle, dir: String, json: String) -> Result<(), String> {
    if json.len() > 16 * 1024 * 1024 || serde_json::from_str::<serde_json::Value>(&json).is_err() {
        return Err("Għażliet tal-ritratti invalidi.".into());
    }
    let file = cull_file(&app, &dir)?;
    std::fs::create_dir_all(file.parent().ok_or("Kartella invalida.")?).map_err(|e| e.to_string())?;
    write_atomic(&file, json.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exif_times_parse_and_order() {
        let a = parse_exif_time("2024:05:01 10:00:00").unwrap();
        let b = parse_exif_time("2024:05:01 10:00:02").unwrap();
        assert_eq!(b - a, 2);
        assert_eq!(parse_exif_time("1970:01:01 00:00:00"), Some(0));
        assert_eq!(parse_exif_time("2000:03:01 00:00:00").unwrap() - parse_exif_time("2000:02:28 00:00:00").unwrap(), 2 * 86_400);
        assert_eq!(parse_exif_time("garbage"), None);
        assert_eq!(parse_exif_time("2024:13:01 10:00:00"), None);
    }

    #[test]
    fn cache_names_are_stable_and_differ_by_input() {
        assert_eq!(fnv("a"), fnv("a"));
        assert_ne!(fnv("a"), fnv("b"));
    }

    #[test]
    fn a_scan_reads_a_synthetic_photo_and_writes_one_thumbnail() {
        let dir = std::env::temp_dir().join(format!("banditur-scan-{}", std::process::id()));
        let (src, cache) = (dir.join("in"), dir.join("cache"));
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&cache).unwrap();
        let img = image::RgbImage::from_fn(900, 600, |x, y| image::Rgb([(x % 200) as u8, (y % 180) as u8, 90]));
        let photo = src.join("a.jpg");
        std::fs::write(&photo, encode_jpeg_moz(&img, 90).unwrap()).unwrap();
        let v = scan_one(&photo, &cache).unwrap();
        assert_eq!(v["w"], 900);
        assert_eq!(v["h"], 600);
        assert_eq!(v["hash"].as_str().unwrap().len(), 16);
        assert_eq!(v["hash_v"].as_str().unwrap().len(), 16);
        assert!(std::path::Path::new(v["thumb"].as_str().unwrap()).is_file());
        // A warm scan is identical; corrupted metadata and missing thumbnails are repaired.
        let key = fingerprint(&photo).unwrap();
        let measurements = measurement_file(&cache, &key);
        assert!(measurements.is_file());
        assert_eq!(scan_one(&photo, &cache).unwrap(), v);
        let mut stored: serde_json::Value = serde_json::from_slice(&std::fs::read(&measurements).unwrap()).unwrap();
        stored["item"]["sharp"] = serde_json::json!(123456);
        std::fs::write(&measurements, serde_json::to_vec(&stored).unwrap()).unwrap();
        assert_eq!(scan_one(&photo, &cache).unwrap()["sharp"], 123456); // used cache
        stored["version"] = serde_json::json!(MEASUREMENT_VERSION + 1);
        std::fs::write(&measurements, serde_json::to_vec(&stored).unwrap()).unwrap();
        assert_eq!(scan_one(&photo, &cache).unwrap(), v); // version mismatch remeasures
        std::fs::write(&measurements, b"invalid").unwrap();
        assert_eq!(scan_one(&photo, &cache).unwrap(), v);
        std::fs::remove_file(v["thumb"].as_str().unwrap()).unwrap();
        assert_eq!(scan_one(&photo, &cache).unwrap(), v);
        assert!(Path::new(v["thumb"].as_str().unwrap()).is_file());
        let img2 = image::RgbImage::from_pixel(120, 80, image::Rgb([250, 10, 30]));
        std::fs::write(&photo, encode_jpeg_moz(&img2, 90).unwrap()).unwrap();
        let changed = scan_one(&photo, &cache).unwrap();
        assert_eq!(changed["w"], 120);
        assert_eq!(changed["h"], 80);
        assert_ne!(fingerprint(&photo).unwrap(), key);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
