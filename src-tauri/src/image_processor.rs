use crate::jpeg::{decode_image_scaled, encode_jpeg_moz};
use crate::watermark_packs::packs_root;
use crate::wm_pack;
use crate::{files_with_ext, log, DoneEvent, ProgressEvent};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

#[tauri::command]
pub(crate) async fn process_images(
    app: AppHandle,
    input_dir: String,
    output_dir: String,
    watermark_id: String,
    quality: u8,
    max_dim: u32,
    watermark: bool,
    skip_duplicates: bool,
    job_id: Option<String>,
    include_files: Option<Vec<String>>,
    min_sharpness: Option<f64>,
    source: Option<String>,
    auto_bright: Option<bool>,
    gamma: Option<std::collections::HashMap<String, f32>>,
    rejected: Option<Vec<String>>,
    warm: Option<std::collections::HashMap<String, f32>>,
    contrast: Option<std::collections::HashMap<String, f32>>,
    straighten: Option<bool>,
    angle: Option<std::collections::HashMap<String, f32>>,
    crop: Option<std::collections::HashMap<String, [f32; 4]>>,
    shadows: Option<std::collections::HashMap<String, f32>>,
) -> Result<(), String> {
    let guard = crate::photo_jobs::begin(job_id.unwrap_or("photo".into()))?;
    let tune = Tune {
        straighten: straighten.unwrap_or(false),
        angle: clean_angle(angle.unwrap_or_default()),
        crop: clean_crop(crop.unwrap_or_default()),
        shadows: clean_percent(shadows.unwrap_or_default()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        run_processing(
            app,
            input_dir,
            output_dir,
            watermark_id,
            quality,
            max_dim,
            watermark,
            skip_duplicates,
            include_files,
            min_sharpness,
            source,
            auto_bright.unwrap_or(false),
            clean_gamma(gamma.unwrap_or_default()),
            rejected.unwrap_or_default(),
            clean_percent(warm.unwrap_or_default()),
            clean_percent(contrast.unwrap_or_default()),
            tune,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

const SUPPORTED: &[&str] = &["jpg", "jpeg", "png", "tiff", "tif", "bmp", "webp"];

fn run_processing(
    app: AppHandle,
    input_dir: String,
    output_dir: String,
    watermark_id: String,
    quality: u8,
    max_dim: u32,
    watermark: bool,
    skip_duplicates: bool,
    include_files: Option<Vec<String>>,
    min_sharpness: Option<f64>,
    source: Option<String>,
    bright: bool,
    gamma: std::collections::HashMap<String, f32>,
    rejected: Vec<String>,
    warm: std::collections::HashMap<String, f32>,
    contrast: std::collections::HashMap<String, f32>,
    tune: Tune,
) -> Result<(), String> {
    use image::{ImageReader, RgbaImage};
    use tauri::Emitter;

    let t0 = std::time::Instant::now();

    let input_path = PathBuf::from(&input_dir);
    let output_path = PathBuf::from(&output_dir);

    std::fs::create_dir_all(&output_path).map_err(|e| e.to_string())?;

    let stop = |msg: &str| {
        log(&app, "error", msg);
        app.emit(
            "done",
            DoneEvent {
                processed: 0,
                failed: 0,
                duplicates: 0,
                blurry: 0,
                output_dir: output_dir.clone(),
                elapsed_ms: 0,
            },
        )
        .ok();
    };

    // `watermark_id` is "<pack-id>/<watermark-id>" from an installed pack
    // (see wm_pack.rs); ids are validated there, so no path traversal.
    let (wm_dir, wm_name) = if watermark {
        match packs_root(&app).and_then(|root| wm_pack::resolve_watermark(&root, &watermark_id)) {
            Ok(v) => v,
            Err(e) => {
                stop(&format!("{e} — waqfet."));
                return Ok(());
            }
        }
    } else {
        (PathBuf::new(), String::new())
    };

    let load_wm = |orientation: &str| -> Option<RgbaImage> {
        let p = wm_dir.join(format!("{orientation}.png"));
        ImageReader::open(&p)
            .ok()?
            .decode()
            .ok()
            .map(|i| i.into_rgba8())
    };
    let wm_portrett = if watermark { load_wm("portrait") } else { None };
    let wm_pajsagg = if watermark {
        load_wm("landscape")
    } else {
        None
    };

    if watermark {
        if wm_portrett.is_none() {
            log(
                &app,
                "warn",
                &format!("Il-watermark portrait ma nstabx għal '{wm_name}'"),
            );
        }
        if wm_pajsagg.is_none() {
            log(
                &app,
                "warn",
                &format!("Il-watermark landscape ma nstabx għal '{wm_name}'"),
            );
        }
        if wm_portrett.is_none() && wm_pajsagg.is_none() {
            stop("L-ebda marka ma nstabet — waqfet.");
            return Ok(());
        }
    }

    let mut files = list_photos(&input_path, source.as_deref())?;
    if let Some(selected) = include_files {
        let selected: std::collections::HashSet<String> = selected.into_iter().collect();
        files.retain(|p| selected.contains(p.to_string_lossy().as_ref()));
    }

    if files.is_empty() {
        log(&app, "warn", "L-ebda immaġni supportata ma nstabet.");
        app.emit(
            "done",
            DoneEvent {
                processed: 0,
                failed: 0,
                duplicates: 0,
                blurry: 0,
                output_dir,
                elapsed_ms: 0,
            },
        )
        .ok();
        return Ok(());
    }

    let total = files.len();
    log(&app, "info", &format!("Instab/u {total} immaġni.\n"));
    // Photos the user rejected in the culling grid never reach this run; say so in the log.
    for name in &rejected {
        log(&app, "warn", &format!("  ⤼ {name} — imwarrab, imqabbeż"));
    }

    use rayon::prelude::*;
    use std::collections::{HashMap, HashSet};
    use std::sync::Arc;

    let wm_cache_p: MarkCache = std::sync::RwLock::new(HashMap::new());
    let wm_cache_l: MarkCache = std::sync::RwLock::new(HashMap::new());

    let mut processed = 0;
    let mut failed = 0;
    let mut reused = 0;
    let mut duplicates: u32 = 0;
    let mut blurry: u32 = 0;

    // ── 1) Look: a cheap fingerprint (and sharpness) of every photo, from a heavily shrunk decode.
    // Decisions are made here, before any photo is decoded in full, so a skipped photo costs almost nothing.
    let live_dupes = skip_duplicates;
    let live_blur = min_sharpness;
    let looks: Vec<Option<Result<Look, String>>> = if live_dupes || live_blur.is_some() {
        log(&app, "info", "Qed janalizza r-ritratti…");
        files
            .par_iter()
            .map(|p| (!crate::photo_jobs::cancelled()).then(|| look(p, live_blur.is_some())))
            .collect()
    } else {
        files.iter().map(|_| None).collect()
    };

    // Folder-wide: a photo is compared with every photo kept so far, not only the one before it.
    let mut kept: Vec<(u64, String)> = Vec::new();
    let mut acts: Vec<Act> = Vec::with_capacity(total);
    let mut reserved: HashSet<PathBuf> = HashSet::new();
    let mut manifest = load_manifest(&output_path);
    let cfg = settings_key(watermark, &wm_name, &wm_dir, quality, max_dim, bright);
    let mut manifest_dirty = false;
    for (path, look) in files.iter().zip(looks) {
        let look = match look {
            Some(Err(e)) => {
                acts.push(Act::Fail(e));
                continue;
            }
            Some(Ok(l)) => Some(l),
            None => None,
        };
        if let (Some(limit), Some(l)) = (live_blur, &look) {
            // An out-of-focus photo is also never the reference for the duplicate check.
            if l.sharp < limit {
                acts.push(Act::Blurry(l.sharp));
                continue;
            }
        }
        if let (true, Some(l)) = (live_dupes, &look) {
            if let Some((distance, of)) = nearest_kept(&kept, l.hash) {
                if distance <= DUP_MAX_DISTANCE {
                    acts.push(Act::Duplicate(distance, of.to_string()));
                    continue;
                }
            }
            kept.push((l.hash, path.file_name().unwrap_or_default().to_string_lossy().into_owned()));
        }
        // Already made with these settings (and this photo's own brightness)? Then reuse it instead of encoding again.
        let file_cfg = photo_cfg(&cfg, &gamma, &warm, &contrast, &tune, path);
        if let Some(out) = reusable(&manifest, path, &output_path, &file_cfg) {
            reserved.insert(out.clone());
            acts.push(Act::Reuse(out));
            continue;
        }
        match output_path_for(path, &output_path).and_then(|o| reserve_path(o, &mut reserved)) {
            Ok(out) => acts.push(Act::Encode(out)),
            Err(e) => acts.push(Act::Fail(e)),
        }
    }

    // ── 2) Make: decode (only as large as needed), resize, watermark, encode — one photo per worker thread,
    // handed out in source order with no batch boundaries, so every core stays busy. Results are reported
    // in source order, so the log, the progress bar and the output names still follow the sorted source order.
    let workers = rayon::current_num_threads().clamp(1, 8);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let (tx, rx) = std::sync::mpsc::channel::<(usize, Res)>();
    let mut pending: HashMap<usize, Res> = HashMap::new();
    let mut done_so_far = 0usize;

    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let (acts, files, next, gamma) = (&acts, &files, &next, &gamma);
            let (warm, contrast, tune) = (&warm, &contrast, &tune);
            let (wm_p, wm_l, cache_p, cache_l) = (&wm_portrett, &wm_pajsagg, &wm_cache_p, &wm_cache_l);
            scope.spawn(move || loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if i >= acts.len() {
                    break;
                }
                let Act::Encode(out) = &acts[i] else { continue };
                let res = if crate::photo_jobs::cancelled() {
                    Res::Cancelled
                } else {
                    Res::Done(
                        decode_for_output(&files[i], max_dim)
                            .and_then(|img| finish_one(img, out, wm_p, wm_l, cache_p, cache_l, quality, max_dim, bright, gamma_for(gamma, &files[i]), percent_for(warm, &files[i]), percent_for(contrast, &files[i]), tune.for_path(&files[i]))),
                    )
                };
                if tx.send((i, res)).is_err() {
                    break;
                }
            });
        }
        drop(tx);

        for (i, path) in files.iter().enumerate() {
            if crate::photo_jobs::cancelled() {
                break;
            }
            let res = match &acts[i] {
                Act::Fail(e) => Res::Fail(e.clone()),
                Act::Duplicate(d, of) => Res::Duplicate(*d, of.clone()),
                Act::Blurry(s) => Res::Blurry(*s),
                Act::Reuse(out) => Res::Reused(out.clone()),
                Act::Encode(_) => loop {
                    if let Some(r) = pending.remove(&i) {
                        break r;
                    }
                    match rx.recv() {
                        Ok((j, r)) => {
                            pending.insert(j, r);
                        }
                        Err(_) => break Res::Cancelled,
                    }
                },
            };
            if matches!(res, Res::Cancelled) {
                break;
            }
            let succeeded = !matches!(&res, Res::Done(Err(_)) | Res::Fail(_));
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            log(&app, "file", &name);
            match res {
                Res::Done(Ok(is_portrait)) => {
                    let tip = if is_portrait { "portrait" } else { "landscape" };
                    processed += 1;
                    log(&app, "ok", &format!("  → {name} ({tip})"));
                    if let Act::Encode(out) = &acts[i] {
                        if let Some(entry) = manifest_entry(path, out, &photo_cfg(&cfg, &gamma, &warm, &contrast, &tune, path)) {
                            manifest.insert(name.to_string(), entry);
                            manifest_dirty = true;
                        }
                    }
                }
                Res::Reused(out) => {
                    processed += 1;
                    reused += 1;
                    log(&app, "ok", &format!("  ↺ {name} — diġà lest ({})", out.file_name().unwrap_or_default().to_string_lossy()));
                }
                Res::Duplicate(distance, of) => {
                    duplicates += 1;
                    let why = format!("jixbah lil {of} (differenza {distance}/64), imqabbeż");
                    log(&app, "warn", &format!("  ⤼ {name} — {why}"));
                }
                Res::Blurry(score) => {
                    blurry += 1;
                    let why = format!("mċajpra (nitidezza {score:.0}), imqabbeż");
                    log(&app, "warn", &format!("  ⤼ {name} — {why}"));
                }
                Res::Done(Err(e)) | Res::Fail(e) => {
                    log(&app, "error", &format!("  Żball: {e}"));
                    failed += 1;
                }
                Res::Cancelled => {}
            }
            crate::photo_jobs::file(&app, path, succeeded);
            done_so_far += 1;
            app.emit(
                "progress",
                ProgressEvent {
                    fraction: done_so_far as f64 / total as f64,
                },
            )
            .ok();
        }
    });
    if manifest_dirty {
        save_manifest(&output_path, &manifest);
    }

    let elapsed_ms = t0.elapsed().as_millis() as u64;

    log(&app, "info", &format!("\n{}", "─".repeat(46)));
    log(&app, "info", &format!("  Ipproċessati: {processed}"));
    if reused > 0 {
        log(&app, "info", &format!("  Diġà lesti (ma erġgħux saru): {reused}"));
    }
    if failed > 0 {
        log(&app, "warn", &format!("  Imqabbla:    {failed}"));
    }
    if duplicates > 0 {
        log(&app, "warn", &format!("  Duplikati mqabbżin: {duplicates}"));
    }
    if blurry > 0 {
        log(&app, "warn", &format!("  Mċajpra mqabbżin: {blurry}"));
    }
    log(&app, "ok", &format!("\n  Imħażżen f': {output_dir}"));
    log(
        &app,
        "info",
        &format!(
            "  Ħin:       {elapsed_ms}ms ({:.1} fajl/s)",
            total as f64 / (elapsed_ms as f64 / 1000.0).max(0.001)
        ),
    );

    app.emit(
        "done",
        DoneEvent {
            processed,
            failed,
            duplicates,
            blurry,
            output_dir,
            elapsed_ms,
        },
    )
    .ok();

    Ok(())
}

/// What happens to one photo, decided up front.
enum Act {
    Fail(String),
    Duplicate(u32, String),
    Blurry(f64),
    Reuse(PathBuf),
    Encode(PathBuf),
}
enum Res {
    Fail(String),
    Duplicate(u32, String),
    Blurry(f64),
    Reused(PathBuf),
    Done(Result<bool, String>),
    Cancelled,
}

/// A photo's cheap fingerprint and sharpness.
struct Look {
    hash: u64,
    sharp: f64,
    portrait: bool,
}

/// The photos of a folder: images, or RAW files (their embedded preview) when `source` is "raw".
pub(crate) fn list_photos(dir: &Path, source: Option<&str>) -> Result<Vec<PathBuf>, String> {
    match source {
        Some("raw") => files_with_ext(dir, crate::raw_converter::raw_extensions()),
        _ => files_with_ext(dir, SUPPORTED),
    }
}

fn is_raw(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| crate::raw_converter::raw_extensions().contains(&e.to_lowercase().as_str()))
}

/// The bytes of a photo: the file itself, or a RAW file's embedded JPEG preview.
pub(crate) fn load_bytes(path: &Path) -> Result<Vec<u8>, String> {
    if is_raw(path) {
        crate::raw_converter::extract_arw_jpeg_bytes(path)
    } else {
        std::fs::read(path).map_err(|e| e.to_string())
    }
}

/// Fingerprint (and optionally sharpness) from a shrunk decode: about 1000 px for sharpness, ~256 px for the fingerprint alone.
fn look(path: &Path, with_sharpness: bool) -> Result<Look, String> {
    let bytes = load_bytes(path)?;
    let img = apply_orientation(
        exif_orientation(&bytes),
        decode_image_scaled(&bytes, if with_sharpness { 1000 } else { 256 })?,
    );
    Ok(Look {
        portrait: img.height() > img.width(),
        hash: dhash(&img),
        sharp: if with_sharpness { sharpness(&img) } else { f64::NAN },
    })
}

/// Decode for export: no larger than the output needs (full size when max_dim is 0), with EXIF rotation applied.
fn decode_for_output(path: &Path, max_dim: u32) -> Result<image::DynamicImage, String> {
    let bytes = load_bytes(path)?;
    Ok(apply_orientation(exif_orientation(&bytes), decode_image_scaled(&bytes, max_dim)?))
}

// ── Already-made outputs ─────────────────────────────────────────────────────
// A small file in the output folder remembers what was made from which source and with which settings,
// so running the same folder again only does the new or changed photos.

const MANIFEST: &str = ".banditur-ritratti.json";

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
struct Made {
    size: u64,
    mtime: i64,
    cfg: String,
    out: String,
    out_size: u64,
}

fn load_manifest(dir: &Path) -> std::collections::HashMap<String, Made> {
    std::fs::read(dir.join(MANIFEST))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_manifest(dir: &Path, m: &std::collections::HashMap<String, Made>) {
    if let Ok(b) = serde_json::to_vec(m) {
        let _ = std::fs::write(dir.join(MANIFEST), b);
    }
}

fn mtime_secs(path: &Path) -> Option<(u64, i64)> {
    let m = std::fs::metadata(path).ok()?;
    let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    Some((m.len(), t))
}

/// Everything about the settings (and the watermark files) that changes what an output looks like.
fn settings_key(watermark: bool, wm_name: &str, wm_dir: &Path, quality: u8, max_dim: u32, bright: bool) -> String {
    let sig = |n: &str| mtime_secs(&wm_dir.join(n)).map(|(s, t)| format!("{s}:{t}")).unwrap_or_default();
    if watermark {
        format!("wm|{wm_name}|{}|{}|q{quality}|d{max_dim}|b{}", sig("portrait.png"), sig("landscape.png"), if bright { 2 } else { 0 })
    } else {
        format!("plain|q{quality}|d{max_dim}|b{}", if bright { 2 } else { 0 })
    }
}

/// The earlier output for this source, if the source and settings are unchanged and the file is still there.
fn reusable(
    manifest: &std::collections::HashMap<String, Made>,
    source: &Path,
    out_dir: &Path,
    cfg: &str,
) -> Option<PathBuf> {
    let entry = manifest.get(source.file_name()?.to_str()?)?;
    let (size, mtime) = mtime_secs(source)?;
    let out = out_dir.join(&entry.out);
    let out_size = std::fs::metadata(&out).ok()?.len();
    (entry.size == size && entry.mtime == mtime && entry.cfg == cfg && entry.out_size == out_size).then_some(out)
}

fn manifest_entry(source: &Path, out: &Path, cfg: &str) -> Option<Made> {
    let (size, mtime) = mtime_secs(source)?;
    Some(Made {
        size,
        mtime,
        cfg: cfg.to_string(),
        out: out.file_name()?.to_string_lossy().into_owned(),
        out_size: std::fs::metadata(out).ok()?.len(),
    })
}

/// Where a source photo's JPEG goes (everything that is not already .jpg/.jpeg becomes .jpg).
fn output_path_for(path: &Path, output_dir: &Path) -> Result<PathBuf, String> {
    // BUG-11: path.file_name() can be None (e.g. path ending in "..") — guard it
    // instead of panicking the whole batch over one bad path.
    let file_name = path
        .file_name()
        .ok_or_else(|| "Isem tal-fajl invalidu.".to_string())?;
    let out_path = output_dir.join(file_name);
    Ok(
        match path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase()
            .as_str()
        {
            "jpg" | "jpeg" => out_path,
            _ => out_path.with_extension("jpg"),
        },
    )
}

/// Like `next_available_path`, but also avoids names already handed out in this run whose files
/// are not written yet (photos of a batch are written in parallel).
fn reserve_path(
    path: PathBuf,
    reserved: &mut std::collections::HashSet<PathBuf>,
) -> Result<PathBuf, String> {
    let mut candidate = next_available_path(path.clone())?;
    let mut copy = 2;
    while reserved.contains(&candidate) {
        let parent = path
            .parent()
            .ok_or_else(|| "Kartella tal-output invalida.".to_string())?;
        let stem = path
            .file_stem()
            .ok_or_else(|| "Isem tal-fajl invalidu.".to_string())?
            .to_string_lossy();
        let extension = path.extension().unwrap_or_default();
        candidate = next_available_path(
            parent
                .join(format!("{stem} ({copy})"))
                .with_extension(extension),
        )?;
        copy += 1;
    }
    reserved.insert(candidate.clone());
    Ok(candidate)
}

/// A watermark scaled to one output size, with the rows that hold any visible pixel (most marks are a small
/// logo, so most rows are fully transparent and can be skipped when blending).
struct ScaledMark {
    img: image::RgbaImage,
    /// First row, and one past the last row, with a pixel whose alpha is above 0. Empty (`first >= last`) when there is none.
    rows: (u32, u32),
}

impl ScaledMark {
    fn new(img: image::RgbaImage) -> Self {
        let rows = visible_rows(&img);
        Self { img, rows }
    }
}

type MarkCache = std::sync::RwLock<
    std::collections::HashMap<(u32, u32), std::sync::Arc<ScaledMark>>,
>;

fn visible_rows(img: &image::RgbaImage) -> (u32, u32) {
    let stride = img.width() as usize * 4;
    if stride == 0 {
        return (0, 0);
    }
    let mut first: Option<u32> = None;
    let mut end = 0u32;
    for (y, row) in img.as_raw().chunks_exact(stride).enumerate() {
        if row.chunks_exact(4).any(|p| p[3] > 0) {
            if first.is_none() {
                first = Some(y as u32);
            }
            end = y as u32 + 1;
        }
    }
    match first {
        Some(f) => (f, end),
        None => (0, 0),
    }
}

/// Lay the mark over the photo: alpha 0 leaves the photo alone, alpha 255 replaces it, anything between mixes
/// `(src*a + dst*(255-a)) / 255` per channel (rounded). Only the rows that can change are visited.
fn blend_rows(dst: &mut image::RgbImage, mark: &ScaledMark) {
    let (dst_w, dst_h) = (dst.width() as usize, dst.height());
    let (first, end) = mark.rows;
    let end = end.min(dst_h).min(mark.img.height());
    if first >= end {
        return;
    }
    let w = dst_w.min(mark.img.width() as usize);
    let src_stride = mark.img.width() as usize * 4;
    let dst_stride = dst_w * 3;
    let src = mark.img.as_raw();
    let dst_raw: &mut [u8] = &mut *dst;
    for y in first as usize..end as usize {
        let s = &src[y * src_stride..y * src_stride + w * 4];
        let d = &mut dst_raw[y * dst_stride..y * dst_stride + w * 3];
        for (sp, dp) in s.chunks_exact(4).zip(d.chunks_exact_mut(3)) {
            let a = sp[3] as u32;
            if a == 0 {
                continue;
            }
            if a == 255 {
                dp.copy_from_slice(&sp[..3]);
                continue;
            }
            for c in 0..3 {
                dp[c] = ((sp[c] as u32 * a + dp[c] as u32 * (255 - a) + 127) / 255) as u8;
            }
        }
    }
}

/// Resize, watermark, JPEG-encode and write one prepared photo. Returns `true` for a portrait.
fn finish_one(
    img: image::DynamicImage,
    out_path: &Path,
    wm_portrett: &Option<image::RgbaImage>,
    wm_pajsagg: &Option<image::RgbaImage>,
    wm_cache_p: &MarkCache,
    wm_cache_l: &MarkCache,
    quality: u8,
    max_dim: u32,
    bright: bool,
    manual_gamma: Option<f32>,
    warm: f32,
    contrast: f32,
    tune: PhotoTune,
) -> Result<bool, String> {
    use image::imageops;
    use std::sync::Arc;

    // Geometry first (straighten, then the manual crop), so the resize and the look see the final picture.
    let img = apply_geometry(img, &tune);
    let img = if max_dim > 0 && (img.width() > max_dim || img.height() > max_dim) {
        let (w, h) = (img.width(), img.height());
        let scale = max_dim as f64 / w.max(h) as f64;
        let new_w = (w as f64 * scale).round() as u32;
        let new_h = (h as f64 * scale).round() as u32;
        img.resize_exact(new_w, new_h, imageops::FilterType::Triangle)
    } else {
        img
    };

    let is_portrait = img.height() > img.width();
    let wm = if is_portrait { wm_portrett } else { wm_pajsagg };
    let cache = if is_portrait { wm_cache_p } else { wm_cache_l };

    // RGB all the way: a JPEG has no alpha, so there is nothing to carry.
    let mut base = img.into_rgb8();
    // Before the watermark, so the logo is not lifted with the picture.
    // A gamma chosen by hand in the culling grid replaces auto-brightness for this photo.
    // Warmth and contrast ride on top of it: one look (three curves) with the photo's own k, else the automatic one
    // when auto-brightness is on and the photo is dark, else 1.
    if warm != 0.0 || contrast != 0.0 || tune.shadows != 0.0 {
        let k = manual_gamma
            .or_else(|| if bright { bright_gamma(median_luma(&base)) } else { None })
            .unwrap_or(1.0);
        apply_tone(&mut base, k, warm, contrast, tune.shadows);
    } else {
        match manual_gamma {
            Some(g) => apply_gamma(&mut base, g),
            None if bright => auto_brighten(&mut base),
            None => {}
        }
    }

    if let Some(watermark) = wm {
        let key = (base.width(), base.height());
        let cached = cache.read().unwrap().get(&key).cloned();
        let wm_scaled = match cached {
            Some(c) => c,
            None => {
                let scaled = Arc::new(ScaledMark::new(imageops::resize(
                    watermark,
                    key.0,
                    key.1,
                    imageops::FilterType::Triangle,
                )));
                cache.write().unwrap().insert(key, Arc::clone(&scaled));
                scaled
            }
        };
        blend_rows(&mut base, &wm_scaled);
    }

    let compressed = encode_jpeg_moz(&base, quality)?;
    std::fs::write(out_path, compressed).map_err(|e| e.to_string())?;

    Ok(is_portrait)
}

/// Two photos whose 64-bit fingerprints differ in at most this many bits count as the same shot.
/// Starting value (was 5, raised 2026-11-30 with the culling grid; the grid also checks a second hash). Tune on real folders.
const DUP_MAX_DISTANCE: u32 = 10;

/// Median brightness (0–255) of an image, from every 4th pixel in each direction (plenty for a median).
pub(crate) fn median_luma(img: &image::RgbImage) -> u8 {
    let mut hist = [0u32; 256];
    let mut n = 0u32;
    for y in (0..img.height()).step_by(4) {
        for x in (0..img.width()).step_by(4) {
            let p = img.get_pixel(x, y);
            let l = (p[0] as u32 * 54 + p[1] as u32 * 183 + p[2] as u32 * 19) >> 8;
            hist[l.min(255) as usize] += 1;
            n += 1;
        }
    }
    let mut seen = 0;
    for (v, c) in hist.iter().enumerate() {
        seen += c;
        if seen * 2 >= n.max(1) {
            return v as u8;
        }
    }
    128
}

/// Below this median brightness a photo counts as dark; the lift fades in from here and is full at `BRIGHT_FULL`.
const BRIGHT_BELOW: f32 = 90.0;
const BRIGHT_FULL: f32 = 60.0;
/// The median brightness a lifted photo is aimed at (neutral, not bright — a night shot should still look like night).
const BRIGHT_TARGET: f32 = 112.0;

/// Most a dark photo is lifted automatically, in stops (EV). A night scene stays a night scene.
const BRIGHT_MAX_EV: f32 = 2.5;

/// sRGB ↔ linear light (the standard transfer function, as browsers use for `linearRGB` filters).
fn srgb_to_lin(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}
fn lin_to_srgb(l: f32) -> f32 {
    if l <= 0.003_130_8 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 }
}

/// The brightness value `k` of a photo (kept under the old name "gamma" in settings and the webview): `k = 2^-EV`,
/// so 1 = unchanged, below 1 brighter, above 1 darker. Auto: the exposure that brings the median toward
/// `BRIGHT_TARGET`, faded in between `BRIGHT_BELOW` and `BRIGHT_FULL`, capped at `BRIGHT_MAX_EV`. None when not dark.
fn bright_gamma(median: u8) -> Option<f32> {
    let m = median as f32;
    if m >= BRIGHT_BELOW {
        return None;
    }
    let gain = srgb_to_lin(BRIGHT_TARGET / 255.0) / srgb_to_lin(m.max(8.0) / 255.0);
    let full = gain.log2().clamp(0.0, BRIGHT_MAX_EV);
    let ramp = ((BRIGHT_BELOW - m) / (BRIGHT_BELOW - BRIGHT_FULL)).clamp(0.0, 1.0);
    Some((-full * ramp).exp2())
}

/// "Auto-brightness": lift a dark photo toward neutral with an exposure change (see `exposure_table`).
/// Photos that are not dark are left byte-for-byte alone.
fn auto_brighten(img: &mut image::RgbImage) {
    let Some(g) = bright_gamma(median_luma(img)) else { return };
    apply_gamma(img, g);
}

/// Points of every look curve, on sRGB values 0..1. The culling grid's preview is an SVG `feComponentTransfer`
/// `table` per channel with exactly these points, in sRGB (cull.js `lookTables`), and the album cover canvas builds its
/// pixel LUTs from the same points, so what is seen is what is written.
pub(crate) const EXPOSURE_POINTS: usize = 65;
/// Warmth moves the red and blue exposure by this many stops at the slider's end (R up, B down).
const WARM_EV: f32 = 0.25;
/// Contrast exponent at the slider's end: p = 2^(1.2 · c).
const CONTRAST_EXP: f32 = 1.2;

/// One channel: exposure by `gain` in linear light with a soft shoulder (extended Reinhard, white point = gain): shadows
/// and mid-tones are multiplied like a camera exposure (blacks stay black, colours keep their saturation, nothing turns
/// grey) and the brightest tones roll off into white instead of clipping. Sampled on sRGB values (sRGB → linear →
/// curve → sRGB), so preview and export interpolate the very same table. gain 1 is the identity.
fn exposure_channel(gain: f32) -> [f32; EXPOSURE_POINTS] {
    let mut t = [0f32; EXPOSURE_POINTS];
    for (i, y) in t.iter_mut().enumerate() {
        let v = gain * srgb_to_lin(i as f32 / (EXPOSURE_POINTS - 1) as f32);
        *y = lin_to_srgb((v * (1.0 + v / (gain * gain)) / (1.0 + v)).clamp(0.0, 1.0)).clamp(0.0, 1.0);
    }
    t[0] = 0.0;
    t[EXPOSURE_POINTS - 1] = 1.0; // exact ends: black stays black, white stays white
    t
}

/// Contrast on a sRGB value: x^p / (x^p + (1-x)^p), p = 2^(1.2 c), c in -1..1. c = 0 is the identity; 0, 0.5 and 1 stay put.
fn contrast_curve(x: f32, c: f32) -> f32 {
    let p = (CONTRAST_EXP * c).exp2();
    let (a, b) = (x.powf(p), (1.0 - x).powf(p));
    if a + b > 0.0 { a / (a + b) } else { x }
}

/// Shadows lift at the slider's end: y + s · 0.25 · (1 − y)³ on the sRGB value, s = shadows / 100. Strongest in the
/// darkest tones and gone at white. Starting value, untuned.
const SHADOW_LIFT: f32 = 0.25;

/// The look of a photo as three tables (R, G, B) of `EXPOSURE_POINTS` points on sRGB values: brightness `k` (see
/// `bright_gamma`), warmth and contrast as slider values -100..100. Exposure per channel with gain = 1/k, red times
/// 2^(+0.25 w) and blue times 2^(-0.25 w) (w = warmth/100; each channel's white point is its own gain, so white stays
/// white and warmth shows in the shadows and mid-tones), then contrast on the sRGB value.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn look_tables(k: f32, warm: f32, contrast: f32) -> [[f32; EXPOSURE_POINTS]; 3] {
    look_tables_tone(k, warm, contrast, 0.0)
}

/// `look_tables` plus the shadows slider (-100..100): the shadows lift runs after the exposure and warmth and before
/// the contrast. At shadows 0 the tables are exactly `look_tables`.
pub(crate) fn look_tables_tone(k: f32, warm: f32, contrast: f32, shadows: f32) -> [[f32; EXPOSURE_POINTS]; 3] {
    let gain = 1.0 / k.max(1e-3);
    let w = (warm / 100.0).clamp(-1.0, 1.0);
    let c = (contrast / 100.0).clamp(-1.0, 1.0);
    let s = (shadows / 100.0).clamp(-1.0, 1.0);
    let gains = [gain * (WARM_EV * w).exp2(), gain, gain * (-WARM_EV * w).exp2()];
    let mut out = [[0f32; EXPOSURE_POINTS]; 3];
    for (ch, g) in gains.iter().enumerate() {
        let mut t = exposure_channel(*g);
        if s != 0.0 {
            // The ends stay exact (black and white), as with the exposure.
            for y in t.iter_mut().take(EXPOSURE_POINTS - 1).skip(1) {
                *y = (*y + s * SHADOW_LIFT * (1.0 - *y).powi(3)).clamp(0.0, 1.0);
            }
        }
        if c != 0.0 {
            for y in t.iter_mut() {
                *y = contrast_curve(*y, c).clamp(0.0, 1.0);
            }
            t[0] = 0.0;
            t[EXPOSURE_POINTS - 1] = 1.0;
        }
        out[ch] = t;
    }
    out
}

/// The brightness curve alone (the G table with no warmth and no contrast).
#[cfg(test)]
fn exposure_table(k: f32) -> [f32; EXPOSURE_POINTS] {
    look_tables(k, 0.0, 0.0)[1]
}

/// One table → a 256-entry byte LUT, piecewise linear between the points (like the SVG filter).
fn lut_from_table(t: &[f32; EXPOSURE_POINTS]) -> [u8; 256] {
    let n = (EXPOSURE_POINTS - 1) as f32;
    let mut lut = [0u8; 256];
    for (i, v) in lut.iter_mut().enumerate() {
        let x = i as f32 / 255.0 * n;
        let j = (x.floor() as usize).min(EXPOSURE_POINTS - 2);
        let y = t[j] + (t[j + 1] - t[j]) * (x - j as f32);
        *v = (255.0 * y).round().clamp(0.0, 255.0) as u8;
    }
    lut
}

/// Apply a look (brightness value `k`, warmth and contrast) to R, G and B, one 256-entry LUT per channel.
/// Nothing changes at k = 1, warmth 0 and contrast 0.
fn apply_look(img: &mut image::RgbImage, k: f32, warm: f32, contrast: f32) {
    apply_tone(img, k, warm, contrast, 0.0);
}

/// `apply_look` with the shadows slider as well. Nothing changes at k = 1 and warmth, contrast and shadows 0.
fn apply_tone(img: &mut image::RgbImage, k: f32, warm: f32, contrast: f32, shadows: f32) {
    if (k - 1.0).abs() < 1e-4 && warm == 0.0 && contrast == 0.0 && shadows == 0.0 {
        return;
    }
    let t = look_tables_tone(k, warm, contrast, shadows);
    let luts = [lut_from_table(&t[0]), lut_from_table(&t[1]), lut_from_table(&t[2])];
    for p in img.pixels_mut() {
        p[0] = luts[0][p[0] as usize];
        p[1] = luts[1][p[1] as usize];
        p[2] = luts[2][p[2] as usize];
    }
}

/// Apply brightness value `k` (see `bright_gamma`) to R, G and B: `apply_look` with no warmth and no contrast.
fn apply_gamma(img: &mut image::RgbImage, k: f32) {
    apply_look(img, k, 0.0, 0.0);
}

/// Manual values from the webview: finite, and within what the slider can make (±3 EV: 0.125–8).
fn clean_gamma(m: std::collections::HashMap<String, f32>) -> std::collections::HashMap<String, f32> {
    m.into_iter().filter(|(_, g)| g.is_finite()).map(|(k, g)| (k, g.clamp(0.125, 8.0))).collect()
}

/// Warmth / contrast values from the webview: finite, whole numbers within -100..100; zero means "none" and is dropped.
fn clean_percent(m: std::collections::HashMap<String, f32>) -> std::collections::HashMap<String, f32> {
    m.into_iter()
        .filter(|(_, v)| v.is_finite())
        .map(|(k, v)| (k, v.clamp(-100.0, 100.0).round()))
        .filter(|(_, v)| *v != 0.0)
        .collect()
}

/// A photo's own warmth or contrast by file name (0 when it has none).
fn percent_for(m: &std::collections::HashMap<String, f32>, path: &Path) -> f32 {
    path.file_name().and_then(|n| n.to_str()).and_then(|n| m.get(n)).copied().unwrap_or(0.0)
}

/// A photo's own gamma, by file name.
fn gamma_for(m: &std::collections::HashMap<String, f32>, path: &Path) -> Option<f32> {
    m.get(path.file_name()?.to_str()?).copied()
}

/// The "already made" key of one photo: the run's settings plus its manual gamma, so moving one slider re-makes only that photo.
fn cfg_with_gamma(cfg: &str, g: Option<f32>) -> String {
    match g {
        Some(g) => format!("{cfg}|e{g:.3}"), // "e": exposure curve (was "g", the old gamma curve)
        None => cfg.to_string(),
    }
}

/// `cfg_with_gamma` plus the photo's warmth and contrast (`|w10`, `|c-5`, only when not zero), so moving one of those
/// sliders re-makes only that photo.
fn cfg_with_look(cfg: &str, g: Option<f32>, warm: f32, contrast: f32) -> String {
    let mut key = cfg_with_gamma(cfg, g);
    if warm != 0.0 {
        key.push_str(&format!("|w{warm:.0}"));
    }
    if contrast != 0.0 {
        key.push_str(&format!("|c{contrast:.0}"));
    }
    key
}

/// The run's straighten, crop and shadows settings, by file name (from the webview; cleaned in `run_processing`'s command).
#[derive(Default, Clone)]
pub(crate) struct Tune {
    pub straighten: bool,
    pub angle: std::collections::HashMap<String, f32>,
    pub crop: std::collections::HashMap<String, [f32; 4]>,
    pub shadows: std::collections::HashMap<String, f32>,
}

/// One photo's straighten, crop and shadows.
#[derive(Default, Clone, Copy)]
pub(crate) struct PhotoTune {
    pub straighten: bool,
    /// A manual angle (degrees, counter-clockwise) replaces the estimated one.
    pub angle: Option<f32>,
    /// Crop insets as fractions of the rotated picture: [left, top, right, bottom].
    pub crop: Option<[f32; 4]>,
    pub shadows: f32,
}

impl Tune {
    pub(crate) fn for_path(&self, path: &Path) -> PhotoTune {
        let name = path.file_name().and_then(|n| n.to_str());
        PhotoTune {
            straighten: self.straighten,
            angle: name.and_then(|n| self.angle.get(n)).copied(),
            crop: name.and_then(|n| self.crop.get(n)).copied(),
            shadows: name.and_then(|n| self.shadows.get(n)).copied().unwrap_or(0.0),
        }
    }
}

/// Manual angles from the webview: finite, within ±10°, hundredths; zero means "none" and is dropped.
fn clean_angle(m: std::collections::HashMap<String, f32>) -> std::collections::HashMap<String, f32> {
    m.into_iter()
        .filter(|(_, v)| v.is_finite())
        .map(|(k, v)| (k, (v.clamp(-10.0, 10.0) * 100.0).round() / 100.0))
        .filter(|(_, v)| *v != 0.0)
        .collect()
}

/// Crop insets from the webview: finite, each 0..0.4 (at most 0.8 of a side goes); a photo with no crop is dropped.
fn clean_crop(m: std::collections::HashMap<String, [f32; 4]>) -> std::collections::HashMap<String, [f32; 4]> {
    m.into_iter()
        .filter_map(|(k, c)| {
            if c.iter().any(|v| !v.is_finite()) {
                return None;
            }
            let c = c.map(|v| v.clamp(0.0, 0.4));
            if c.iter().all(|v| *v == 0.0) {
                return None;
            }
            Some((k, c))
        })
        .collect()
}

/// The "already made" key of one photo: the look key plus its straighten, crop and shadows (see `cfg_with_tune`).
fn photo_cfg(
    cfg: &str,
    gamma: &std::collections::HashMap<String, f32>,
    warm: &std::collections::HashMap<String, f32>,
    contrast: &std::collections::HashMap<String, f32>,
    tune: &Tune,
    path: &Path,
) -> String {
    let look = cfg_with_look(cfg, gamma_for(gamma, path), percent_for(warm, path), percent_for(contrast, path));
    cfg_with_tune(&look, &tune.for_path(path))
}

/// `cfg_with_look` plus one photo's geometry and shadows, only when set: `|a-2.00` (manual angle), `|x0.100,0.000,…`
/// (crop), `|s10` (shadows), `|st` (straightened by the estimate; the estimate itself comes from the source file, which
/// the manifest already fingerprints).
fn cfg_with_tune(cfg: &str, t: &PhotoTune) -> String {
    let mut key = cfg.to_string();
    if let Some(a) = t.angle {
        key.push_str(&format!("|a{a:.2}"));
    }
    if let Some([l, tp, r, b]) = t.crop {
        key.push_str(&format!("|x{l:.3},{tp:.3},{r:.3},{b:.3}"));
    }
    if t.shadows != 0.0 {
        key.push_str(&format!("|s{:.0}", t.shadows));
    }
    if t.straighten && t.angle.is_none() {
        key.push_str("|st");
    }
    key
}

/// The largest t in (0, 1] such that a (t·(w−1)) × (t·(h−1)) rectangle centred in the picture still lies inside the
/// picture after it is rotated back by `deg` (the picture is rotated with `rotate_rgb`; this checks the four corners,
/// which is enough because the rectangle maps to a convex shape). Bisection.
fn inscribed_scale(w: f64, h: f64, deg: f64) -> f64 {
    let (s, c) = deg.to_radians().sin_cos();
    let (ew, eh) = ((w - 1.0) / 2.0, (h - 1.0) / 2.0);
    let inside = |t: f64| {
        let (hw, hh) = (ew * t, eh * t);
        [(hw, hh), (-hw, hh), (hw, -hh), (-hw, -hh)].iter().all(|&(qx, qy)| {
            let px = qx * c - qy * s; // the source offset of this corner (the inverse of `rotate_rgb`)
            let py = qx * s + qy * c;
            px.abs() <= ew + 1e-9 && py.abs() <= eh + 1e-9
        })
    };
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..40 {
        let mid = (lo + hi) / 2.0;
        if inside(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo.max(1e-3)
}

/// Rotate a picture about its centre, same size, counter-clockwise by `degrees` as seen on screen (positive turns it
/// left). Bilinear; the corners the picture no longer covers stay black (`straighten_geometry` crops them away).
pub(crate) fn rotate_rgb(img: &image::RgbImage, degrees: f32) -> image::RgbImage {
    let (w, h) = (img.width(), img.height());
    let mut out = image::RgbImage::new(w, h);
    if w == 0 || h == 0 {
        return out;
    }
    let (s, c) = (degrees as f64).to_radians().sin_cos();
    let (cx, cy) = ((w as f64 - 1.0) / 2.0, (h as f64 - 1.0) / 2.0);
    for (x, y, px) in out.enumerate_pixels_mut() {
        let (qx, qy) = (x as f64 - cx, y as f64 - cy);
        let sx = cx + qx * c - qy * s;
        let sy = cy + qx * s + qy * c;
        if sx < 0.0 || sy < 0.0 || sx > (w - 1) as f64 || sy > (h - 1) as f64 {
            continue;
        }
        let (x0, y0) = (sx.floor() as u32, sy.floor() as u32);
        let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
        let (fx, fy) = (sx - x0 as f64, sy - y0 as f64);
        for ch in 0..3 {
            let v = |xx: u32, yy: u32| img.get_pixel(xx, yy)[ch] as f64;
            let top = v(x0, y0) * (1.0 - fx) + v(x1, y0) * fx;
            let bot = v(x0, y1) * (1.0 - fx) + v(x1, y1) * fx;
            px[ch] = (top * (1.0 - fy) + bot * fy).round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

/// Straighten by `degrees` and crop to the largest same-aspect rectangle that has no black corner left.
pub(crate) fn straighten_geometry(img: &image::RgbImage, degrees: f32) -> image::RgbImage {
    let rotated = rotate_rgb(img, degrees);
    let (w, h) = (img.width(), img.height());
    if w < 2 || h < 2 {
        return rotated;
    }
    // 0.999: a hair inside the limit, so no sample of the crop reaches past the picture's edge.
    let t = inscribed_scale(w as f64, h as f64, degrees as f64) * 0.999;
    let cw = ((t * (w - 1) as f64).floor() as u32 + 1).min(w);
    let ch = ((t * (h - 1) as f64).floor() as u32 + 1).min(h);
    let (x0, y0) = ((w - cw) / 2, (h - ch) / 2);
    image::imageops::crop_imm(&rotated, x0, y0, cw, ch).to_image()
}

/// The manual crop: insets as fractions of the width and height, [left, top, right, bottom].
pub(crate) fn crop_fraction(img: &image::RgbImage, c: [f32; 4]) -> image::RgbImage {
    let (w, h) = (img.width() as f32, img.height() as f32);
    let x0 = (c[0] * w).round() as u32;
    let y0 = (c[1] * h).round() as u32;
    let x1 = img.width().saturating_sub((c[2] * w).round() as u32);
    let y1 = img.height().saturating_sub((c[3] * h).round() as u32);
    if x1 <= x0 || y1 <= y0 {
        return img.clone();
    }
    image::imageops::crop_imm(img, x0, y0, x1 - x0, y1 - y0).to_image()
}

/// The estimated tilt of a picture, in degrees counter-clockwise: the angle that straightens it (so a horizon that
/// leans up to the right, turned counter-clockwise by 2°, gives 2.0 and a picture rotated back by it is level).
///
/// Shrink to 480 px, then for each angle from -5° to +5° in 0.25° steps turn the picture and measure the row profile
/// of its vertical gradient (the variance of the per-row sums, a 6 % border left out). Level horizons and verticals
/// make that profile peaky. Returns 0 unless the best angle beats level by 5 %. One step past 5° is measured too: a
/// score still rising there is a slope (a hillside, a street), not a tilt, and the photo is left as it is. Starting
/// values, untuned. Turns only the rows it measures; same numbers as `rotate_rgb` followed by the luma of each pixel.
pub(crate) fn straighten_angle(img: &image::RgbImage) -> f32 {
    const STEP: f32 = 0.25;
    const STEPS: i32 = 20; // 5°
    let small = image::DynamicImage::ImageRgb8(img.clone()).thumbnail(480, 480).to_rgb8();
    let (w, h) = (small.width() as usize, small.height() as usize);
    if h < 16 || w < 16 {
        return 0.0;
    }
    let raw = small.as_raw().as_slice();
    let (cx, cy) = ((w as f64 - 1.0) / 2.0, (h as f64 - 1.0) / 2.0);
    let score = |deg: f32| -> f64 {
        // Only the inscribed rectangle counts: the black corners of the turned picture would add edges of their own.
        let t = inscribed_scale(w as f64, h as f64, deg as f64);
        let (cw, ch) = ((t * (w - 1) as f64).floor() as usize + 1, (t * (h - 1) as f64).floor() as usize + 1);
        let (x0, y0) = ((w - cw) / 2, (h - ch) / 2);
        let (bx, by) = (cw * 6 / 100, ch * 6 / 100);
        let (xs, ys) = (x0 + bx, y0 + by);
        let (xe, ye) = (x0 + cw - bx, y0 + ch - by);
        let (s, c) = (deg as f64).to_radians().sin_cos();
        let luma_row = |y: usize, out: &mut Vec<f64>| {
            out.clear();
            let qy = y as f64 - cy;
            for x in xs..xe {
                let qx = x as f64 - cx;
                let (sx, sy) = (cx + qx * c - qy * s, cy + qx * s + qy * c);
                if sx < 0.0 || sy < 0.0 || sx > (w - 1) as f64 || sy > (h - 1) as f64 {
                    out.push(0.0);
                    continue;
                }
                let (ix, iy) = (sx as usize, sy as usize);
                let (jx, jy) = ((ix + 1).min(w - 1), (iy + 1).min(h - 1));
                let (fx, fy) = (sx - ix as f64, sy - iy as f64);
                let at = |x: usize, y: usize| &raw[(y * w + x) * 3..][..3];
                let (a, b, d, e) = (at(ix, iy), at(jx, iy), at(ix, jy), at(jx, jy));
                let mix = |k: usize| {
                    let top = a[k] as f64 * (1.0 - fx) + b[k] as f64 * fx;
                    let bot = d[k] as f64 * (1.0 - fx) + e[k] as f64 * fx;
                    (top * (1.0 - fy) + bot * fy + 0.5) as u8 as f64
                };
                out.push(0.299 * mix(0) + 0.587 * mix(1) + 0.114 * mix(2));
            }
        };
        let (mut prev, mut next) = (Vec::with_capacity(w), Vec::with_capacity(w));
        luma_row(ys, &mut prev);
        let mut rows = Vec::with_capacity(h);
        for y in ys + 1..ye {
            luma_row(y, &mut next);
            rows.push(prev.iter().zip(&next).map(|(p, n)| (n - p).abs()).sum::<f64>());
            std::mem::swap(&mut prev, &mut next);
        }
        if rows.is_empty() {
            return 0.0;
        }
        let n = rows.len() as f64;
        let mean = rows.iter().sum::<f64>() / n;
        rows.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / n
    };
    let level = score(0.0);
    let (mut best, mut best_score) = (0i32, level);
    for i in (-STEPS - 1..=STEPS + 1).filter(|i| *i != 0) {
        let s = score(i as f32 * STEP);
        if s > best_score {
            best = i;
            best_score = s;
        }
    }
    if best.abs() > STEPS || best_score < level * 1.05 {
        0.0
    } else {
        best as f32 * STEP
    }
}

/// Geometry of one decoded photo, before the resize and the look: the angle (manual, else estimated when straightening
/// is on), then the straighten crop, then the manual crop. A photo with none of it is returned as it was.
pub(crate) fn apply_geometry(img: image::DynamicImage, tune: &PhotoTune) -> image::DynamicImage {
    let angle = tune
        .angle
        .or_else(|| if tune.straighten { Some(straighten_angle(&img.thumbnail(480, 480).to_rgb8())) } else { None })
        .unwrap_or(0.0);
    if angle == 0.0 && tune.crop.is_none() {
        return img;
    }
    let mut rgb = if angle != 0.0 { straighten_geometry(&img.into_rgb8(), angle) } else { img.into_rgb8() };
    if let Some(c) = tune.crop {
        rgb = crop_fraction(&rgb, c);
    }
    image::DynamicImage::ImageRgb8(rgb)
}

/// The closest photo among those already kept: (distance, its file name). Folder-wide, not just the previous one.
fn nearest_kept(kept: &[(u64, String)], hash: u64) -> Option<(u32, &str)> {
    kept.iter()
        .map(|(h, name)| ((h ^ hash).count_ones(), name.as_str()))
        .min_by_key(|(d, _)| *d)
}

/// How sharp a photo is, on a scale that does not depend on its resolution: shrink to at most 1000 px, soften
/// slightly (so grain does not count as detail), take the Laplacian, and average the variance of the sharpest
/// eighth of an 8×8 grid. Judging the best tiles rather than the whole frame means a portrait with a soft
/// background still scores well; a shot that missed focus or shook is soft everywhere and scores low.
pub(crate) fn sharpness(img: &image::DynamicImage) -> f64 {
    use image::imageops::{blur, FilterType};
    let (w, h) = (img.width(), img.height());
    let img = if w.max(h) > 1000 { img.resize(1000, 1000, FilterType::Triangle) } else { img.clone() };
    let g = blur(&img.to_luma8(), 1.0);
    let (w, h) = (g.width() as usize, g.height() as usize);
    if w < 16 || h < 16 {
        return 0.0;
    }
    const N: usize = 8;
    let mut sum = [0f64; N * N];
    let mut sq = [0f64; N * N];
    let mut cnt = [0f64; N * N];
    let px = |x: usize, y: usize| g.get_pixel(x as u32, y as u32)[0] as f64;
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let l = 4.0 * px(x, y) - px(x - 1, y) - px(x + 1, y) - px(x, y - 1) - px(x, y + 1);
            let t = (y * N / h) * N + (x * N / w);
            sum[t] += l;
            sq[t] += l * l;
            cnt[t] += 1.0;
        }
    }
    let mut vars: Vec<f64> = (0..N * N).filter(|&t| cnt[t] > 0.0).map(|t| sq[t] / cnt[t] - (sum[t] / cnt[t]).powi(2)).collect();
    vars.sort_by(|a, b| b.total_cmp(a));
    let top = &vars[..vars.len().min(N)];
    top.iter().sum::<f64>() / top.len().max(1) as f64
}

/// 64-bit "difference hash": shrink to 9×8 grey and record whether each pixel is brighter than
/// the one to its right. Robust to resizing, compression and small exposure changes.
pub(crate) fn dhash(img: &image::DynamicImage) -> u64 {
    use image::imageops::FilterType;
    let small = img.resize_exact(9, 8, FilterType::Triangle).to_luma8();
    let mut bits = 0u64;
    for y in 0..8u32 {
        for x in 0..8u32 {
            bits <<= 1;
            if small.get_pixel(x, y)[0] > small.get_pixel(x + 1, y)[0] {
                bits |= 1;
            }
        }
    }
    bits
}

/// Same idea as `dhash`, down instead of right (9 rows × 8 columns): a second, independent fingerprint, so two
/// different photos rarely match on both.
pub(crate) fn dhash_v(img: &image::DynamicImage) -> u64 {
    use image::imageops::FilterType;
    let small = img.resize_exact(8, 9, FilterType::Triangle).to_luma8();
    let mut bits = 0u64;
    for y in 0..8u32 {
        for x in 0..8u32 {
            bits <<= 1;
            if small.get_pixel(x, y)[0] > small.get_pixel(x, y + 1)[0] {
                bits |= 1;
            }
        }
    }
    bits
}

/// Never replace an earlier output file when two source files normalize to the
/// same JPEG name (for example, `photo.png` and `photo.jpg`).
fn next_available_path(path: PathBuf) -> Result<PathBuf, String> {
    if !path.exists() {
        return Ok(path);
    }

    let parent = path
        .parent()
        .ok_or_else(|| "Kartella tal-output invalida.".to_string())?;
    let stem = path
        .file_stem()
        .ok_or_else(|| "Isem tal-fajl invalidu.".to_string())?
        .to_string_lossy();
    let extension = path.extension().unwrap_or_default();

    for copy in 2.. {
        let candidate = parent
            .join(format!("{stem} ({copy})"))
            .with_extension(extension);
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    unreachable!("unbounded copy-number loop always returns when the disk is finite")
}

pub(crate) fn exif_orientation(bytes: &[u8]) -> u32 {
    let Ok(exif) = exif::Reader::new().read_from_container(&mut std::io::Cursor::new(bytes)) else {
        return 1;
    };
    exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .unwrap_or(1)
}

pub(crate) fn apply_orientation(orientation: u32, img: image::DynamicImage) -> image::DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

#[cfg(test)]
mod dedupe_tests {
    use super::*;

    fn gradient(flip: bool) -> image::DynamicImage {
        let img = image::RgbImage::from_fn(64, 48, |x, _| {
            let v = if flip {
                255 - (x * 4) as u8
            } else {
                (x * 4) as u8
            };
            image::Rgb([v, v, v])
        });
        image::DynamicImage::ImageRgb8(img)
    }

    #[test]
    fn same_picture_has_the_same_fingerprint() {
        assert_eq!(dhash(&gradient(false)), dhash(&gradient(false)));
    }

    #[test]
    fn duplicates_are_found_folder_wide_not_just_next_to_each_other() {
        let a = dhash(&gradient(false));
        let b = dhash(&gradient(true));
        // photo 1 = a, photo 2 = b (different), photo 3 = a again: it matches photo 1, not photo 2
        let kept = vec![(a, "1.jpg".to_string()), (b, "2.jpg".to_string())];
        assert_eq!(nearest_kept(&kept, a), Some((0, "1.jpg")));
        assert!(nearest_kept(&[], a).is_none());
    }

    fn texture(blurred: f32) -> image::DynamicImage {
        let mut seed = 12345u32;
        let img = image::RgbImage::from_fn(1200, 800, |x, y| {
            // coarse blocks of pseudo-random grey: edges everywhere, like a busy scene
            seed = (x / 6 * 7919 + y / 6 * 104729).wrapping_mul(2654435761) ^ 0x9e3779b9;
            let v = (seed >> 24) as u8;
            image::Rgb([v, v, v])
        });
        let img = image::DynamicImage::ImageRgb8(img);
        if blurred > 0.0 { image::DynamicImage::ImageRgb8(image::imageops::blur(&img.to_rgb8(), blurred)) } else { img }
    }

    #[test]
    fn blurred_picture_scores_far_below_a_sharp_one() {
        let sharp = sharpness(&texture(0.0));
        let soft = sharpness(&texture(5.0));
        let flat = sharpness(&image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(800, 600, image::Rgb([90, 90, 90]))));
        assert!(sharp > soft * 10.0, "sharp {sharp}, soft {soft}");
        assert!(flat < 1.0, "flat {flat}");
        // resolution does not change the verdict much: same scene at half size stays well above the soft one
        let half = sharpness(&texture(0.0).resize(600, 400, image::imageops::FilterType::Triangle));
        assert!(half > soft * 3.0, "half {half}, soft {soft}");
    }

    fn scene(w: u32, h: u32) -> image::RgbImage {
        // soft shapes, like a real picture: big blobs rather than per-pixel noise
        image::RgbImage::from_fn(w, h, |x, y| {
            let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
            let v = 128.0 + 90.0 * (fx * 9.0).sin() * (fy * 5.0).cos() + 30.0 * (fx * 40.0 + fy * 25.0).sin();
            image::Rgb([v as u8, (v * 0.8) as u8, (255.0 - v) as u8])
        })
    }

    #[test]
    fn fingerprint_from_a_shrunk_decode_matches_the_full_decode() {
        let bytes = crate::jpeg::encode_jpeg_moz(&scene(2400, 1600), 90).unwrap();
        let full = crate::jpeg::decode_image_scaled(&bytes, 0).unwrap();
        let small = crate::jpeg::decode_image_scaled(&bytes, 256).unwrap();
        assert!(small.width() < full.width());
        let d = (dhash(&full) ^ dhash(&small)).count_ones();
        assert!(d <= 2, "distance {d}");
        // and the blur score is steady between a ~1000 px decode and the full one
        let a = sharpness(&full);
        let b = sharpness(&crate::jpeg::decode_image_scaled(&bytes, 1000).unwrap());
        assert!((a - b).abs() <= a.max(b) * 0.35, "full {a} vs scaled {b}");
    }

    #[test]
    fn earlier_outputs_are_reused_only_when_nothing_changed() {
        let dir = std::env::temp_dir().join(format!("banditur-manifest-{}", std::process::id()));
        let (src, out_dir) = (dir.join("in"), dir.join("out"));
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&out_dir).unwrap();
        let photo = src.join("a.jpg");
        std::fs::write(&photo, b"original bytes").unwrap();
        let out = out_dir.join("a.jpg");
        std::fs::write(&out, b"made").unwrap();
        let mut m = std::collections::HashMap::new();
        m.insert("a.jpg".to_string(), manifest_entry(&photo, &out, "plain|q85|d2048").unwrap());
        assert_eq!(reusable(&m, &photo, &out_dir, "plain|q85|d2048"), Some(out.clone()));
        assert_eq!(reusable(&m, &photo, &out_dir, "plain|q90|d2048"), None); // settings changed
        std::fs::write(&photo, b"edited, different length").unwrap();
        assert_eq!(reusable(&m, &photo, &out_dir, "plain|q85|d2048"), None); // source changed
        std::fs::write(&photo, b"original bytes").unwrap();
        std::fs::write(&out, b"hand-edited output").unwrap();
        assert_eq!(reusable(&m, &photo, &out_dir, "plain|q85|d2048"), None); // output changed
        std::fs::remove_file(&out).unwrap();
        assert_eq!(reusable(&m, &photo, &out_dir, "plain|q85|d2048"), None); // output gone
        save_manifest(&out_dir, &m);
        assert_eq!(load_manifest(&out_dir).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn raw_or_image_listing_follows_the_chosen_source() {
        let dir = std::env::temp_dir().join(format!("banditur-list-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for n in ["a.ARW", "a.JPG", "b.jpg", "c.cr3", "d.txt"] {
            std::fs::write(dir.join(n), b"x").unwrap();
        }
        let names = |v: Vec<PathBuf>| v.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>();
        assert_eq!(names(list_photos(&dir, Some("raw")).unwrap()), vec!["a.ARW", "c.cr3"]);
        assert_eq!(names(list_photos(&dir, Some("jpg")).unwrap()), vec!["a.JPG", "b.jpg"]);
        assert_eq!(names(list_photos(&dir, None).unwrap()), vec!["a.JPG", "b.jpg"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn dark_photos_are_lifted_toward_neutral_and_normal_ones_are_not_touched() {
        let flat = |v: u8| image::RgbImage::from_pixel(64, 64, image::Rgb([v, v, v]));
        let mut dark = flat(30);
        auto_brighten(&mut dark);
        let m = median_luma(&dark);
        assert!(m > 70 && m < 125, "lifted to {m}");
        let mut ok = flat(120);
        let before = ok.clone();
        auto_brighten(&mut ok);
        assert_eq!(ok, before);
        // white stays white, black stays black
        let mut mixed = image::RgbImage::from_fn(64, 64, |x, _| if x < 50 { image::Rgb([20, 20, 20]) } else { image::Rgb([255, 255, 255]) });
        auto_brighten(&mut mixed);
        assert_eq!(mixed.get_pixel(60, 0)[0], 255);
        // colour balance: a dark warm photo stays warm
        let mut warm = image::RgbImage::from_pixel(64, 64, image::Rgb([60, 30, 15]));
        auto_brighten(&mut warm);
        let p = warm.get_pixel(0, 0);
        assert!(p[0] > p[1] && p[1] > p[2], "{p:?}");
    }

    fn mark(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 4]) -> ScaledMark {
        ScaledMark::new(image::RgbaImage::from_fn(w, h, |x, y| image::Rgba(f(x, y))))
    }

    #[test]
    fn a_transparent_mark_changes_nothing_and_an_opaque_pixel_replaces() {
        let base = image::RgbImage::from_pixel(8, 8, image::Rgb([10, 20, 30]));
        let mut out = base.clone();
        let clear = mark(8, 8, |_, _| [200, 100, 50, 0]);
        assert_eq!(clear.rows.0 >= clear.rows.1, true, "no visible rows");
        blend_rows(&mut out, &clear);
        assert_eq!(out, base);
        let opaque = mark(8, 8, |x, y| if (x, y) == (3, 4) { [200, 100, 50, 255] } else { [0, 0, 0, 0] });
        blend_rows(&mut out, &opaque);
        assert_eq!(out.get_pixel(3, 4).0, [200, 100, 50]);
        assert_eq!(out.get_pixel(2, 4).0, [10, 20, 30]);
    }

    #[test]
    fn a_half_transparent_pixel_lands_on_the_average() {
        let mut out = image::RgbImage::from_pixel(4, 4, image::Rgb([0, 100, 255]));
        let half = mark(4, 4, |_, _| [255, 0, 255, 128]);
        blend_rows(&mut out, &half);
        let p = out.get_pixel(1, 1).0;
        for (got, want) in p.iter().zip([127u8, 50, 255]) {
            assert!((*got as i32 - want as i32).abs() <= 1, "{p:?}");
        }
    }

    #[test]
    fn visible_rows_cover_only_rows_with_any_alpha() {
        let one_row = mark(10, 12, |_, y| if y == 7 { [1, 2, 3, 40] } else { [9, 9, 9, 0] });
        assert_eq!(one_row.rows, (7, 8));
        let two = mark(10, 12, |x, y| if (y == 2 && x == 9) || y == 5 { [1, 2, 3, 255] } else { [0, 0, 0, 0] });
        assert_eq!(two.rows, (2, 6));
        let none = mark(10, 12, |_, _| [5, 5, 5, 0]);
        assert_eq!(none.rows, (0, 0));
    }

    #[test]
    fn the_lift_fades_in_smoothly_and_is_capped() {
        assert_eq!(bright_gamma(90), None);
        assert_eq!(bright_gamma(200), None);
        let g89 = bright_gamma(89).unwrap();
        assert!(g89 > 0.95, "{g89}");
        let mut last = 1.0;
        let cap = (-BRIGHT_MAX_EV).exp2();
        for m in (0..90).rev() {
            let g = bright_gamma(m).unwrap();
            assert!(g <= last + 1e-6 && g >= cap - 1e-6, "m {m} g {g}");
            last = g;
        }
        assert!((bright_gamma(5).unwrap() - cap).abs() < 1e-6);
    }

    #[test]
    fn exposure_keeps_black_white_and_colour_and_is_the_identity_at_1() {
        let t = exposure_table(1.0);
        for (i, y) in t.iter().enumerate() {
            assert!((y - i as f32 / (EXPOSURE_POINTS - 1) as f32).abs() < 1e-5);
        }
        let mut img = image::RgbImage::from_fn(4, 1, |x, _| match x {
            0 => image::Rgb([0, 0, 0]),
            1 => image::Rgb([255, 255, 255]),
            2 => image::Rgb([60, 30, 15]),
            _ => image::Rgb([128, 128, 128]),
        });
        let before = img.clone();
        apply_gamma(&mut img, 0.5); // +1 EV
        assert_eq!(img.get_pixel(0, 0)[0], 0, "black stays black");
        assert_eq!(img.get_pixel(1, 0)[0], 255, "white stays white");
        let (a, b) = (before.get_pixel(2, 0), img.get_pixel(2, 0));
        assert!(b[0] > a[0] && b[0] > b[1] && b[1] > b[2], "brighter and still warm: {b:?}");
        // saturation kept: the channel ratio of a dark warm colour stays about the same (a gamma curve would flatten it)
        let ratio = |p: &image::Rgb<u8>| srgb_to_lin(p[2] as f32 / 255.0) / srgb_to_lin(p[0] as f32 / 255.0);
        assert!((ratio(b) - ratio(a)).abs() < 0.05, "{} vs {}", ratio(a), ratio(b));
        assert!(img.get_pixel(3, 0)[0] > 150);
    }

    #[test]
    fn look_tables_are_the_identity_keep_the_ends_and_rise() {
        let id = look_tables(1.0, 0.0, 0.0);
        for ch in 0..3 {
            for (i, y) in id[ch].iter().enumerate() {
                assert!((y - i as f32 / (EXPOSURE_POINTS - 1) as f32).abs() < 1e-5);
            }
        }
        assert_eq!(id[1], exposure_table(1.0));
        for k in [0.125f32, 0.5, 1.0, 2.0, 8.0] {
            for warm in [-100.0f32, -35.0, 0.0, 60.0, 100.0] {
                for contrast in [-100.0f32, 0.0, 45.0, 100.0] {
                    let t = look_tables(k, warm, contrast);
                    for c in t.iter() {
                        assert_eq!(c[0], 0.0);
                        assert_eq!(c[EXPOSURE_POINTS - 1], 1.0, "white stays white");
                        for i in 1..EXPOSURE_POINTS {
                            assert!(c[i] >= c[i - 1] - 1e-6, "rising at k={k} w={warm} c={contrast} i={i}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn warmth_lifts_red_over_blue_and_contrast_fixes_black_mid_and_white() {
        let warm = look_tables(1.0, 60.0, 0.0);
        let (r, g, b) = (warm[0][24], warm[1][24], warm[2][24]);
        assert!(r > g && g > b, "{r} {g} {b}");
        let cool = look_tables(1.0, -60.0, 0.0);
        assert!(cool[0][24] < cool[1][24] && cool[1][24] < cool[2][24]);
        assert_eq!(warm[1], look_tables(1.0, 0.0, 0.0)[1], "green is untouched by warmth");
        assert!((warm[0][24] - cool[2][24]).abs() < 1e-6, "+w on red is -w on blue");
        for c in [-1.0f32, -0.5, 0.3, 1.0] {
            assert!(contrast_curve(0.0, c).abs() < 1e-7);
            assert!((contrast_curve(1.0, c) - 1.0).abs() < 1e-7);
            assert!((contrast_curve(0.5, c) - 0.5).abs() < 1e-6);
        }
        let slope = |c: f32| (contrast_curve(0.51, c) - contrast_curve(0.49, c)) / 0.02;
        assert!(slope(0.5) > 1.3 && slope(-0.5) < 0.8, "{} {}", slope(0.5), slope(-0.5));
        assert!((look_tables(1.0, 0.0, 70.0)[0][32] - 0.5).abs() < 1e-5);
    }

    /// Straighten, crop and shadows (added with the Album finishing settings).
    #[test]
    fn straighten_angle_recovers_a_tilt_and_leaves_level_pictures_alone() {
        // Horizontal stripes, then turned counter-clockwise by 2°: the estimate must turn it back (-2°).
        let mut stripes = image::RgbImage::new(240, 160);
        for (_, y, p) in stripes.enumerate_pixels_mut() {
            let v = if (y / 8) % 2 == 0 { 40 } else { 220 };
            *p = image::Rgb([v, v, v]);
        }
        let tilted = rotate_rgb(&stripes, 2.0);
        let a = straighten_angle(&tilted);
        assert!((a + 2.0).abs() <= 0.5, "estimate {a}, want about -2");
        assert_eq!(straighten_angle(&stripes), 0.0, "level stripes need no turn");
        let flat = image::RgbImage::from_pixel(200, 120, image::Rgb([128, 128, 128]));
        assert_eq!(straighten_angle(&flat), 0.0);
    }

    #[test]
    fn straighten_angle_leaves_a_slope_past_the_limit_alone() {
        // Soft stripes that lean 7° keep looking better the further they are turned: a slope, not a tilt to correct by 5°.
        let mut stripes = image::RgbImage::new(480, 320);
        for (_, y, p) in stripes.enumerate_pixels_mut() {
            let v = (127.0 + 100.0 * (y as f32 * std::f32::consts::TAU / 80.0).sin()) as u8;
            *p = image::Rgb([v, v, v]);
        }
        let lean = |deg: f32| straighten_angle(&straighten_geometry(&stripes, deg));
        assert_eq!(lean(7.0), 0.0);
        assert_eq!(lean(-7.0), 0.0);
        assert!((lean(4.0) + 4.0).abs() <= 0.5, "a tilt inside the limit is still corrected");
    }

    #[test]
    fn straighten_geometry_leaves_no_black_corner() {
        let white = image::RgbImage::from_pixel(100, 60, image::Rgb([255, 255, 255]));
        let out = straighten_geometry(&white, 7.0);
        assert!(out.width() < 100 && out.height() < 60, "cropped, got {}x{}", out.width(), out.height());
        assert!(out.pixels().all(|p| p.0 == [255, 255, 255]), "a black corner survived");
    }

    #[test]
    fn crop_fraction_takes_the_insets() {
        let img = image::RgbImage::new(100, 50);
        let out = crop_fraction(&img, [0.1, 0.2, 0.1, 0.2]);
        assert_eq!((out.width(), out.height()), (80, 30));
        let same = crop_fraction(&img, [0.0, 0.0, 0.0, 0.0]);
        assert_eq!((same.width(), same.height()), (100, 50));
    }

    #[test]
    fn shadows_lift_the_darks_and_keep_white_and_zero_changes_nothing() {
        let mut dark = image::RgbImage::from_pixel(4, 4, image::Rgb([10, 10, 10]));
        let mut white = image::RgbImage::from_pixel(4, 4, image::Rgb([255, 255, 255]));
        apply_tone(&mut dark, 1.0, 0.0, 0.0, 50.0);
        apply_tone(&mut white, 1.0, 0.0, 0.0, 50.0);
        assert!(dark.get_pixel(0, 0)[0] > 10, "shadows lift the darks");
        assert_eq!(white.get_pixel(0, 0).0, [255, 255, 255]);
        let mut a = image::RgbImage::from_pixel(4, 4, image::Rgb([90, 120, 200]));
        let mut b = a.clone();
        apply_look(&mut a, 0.8, 20.0, 10.0);
        apply_tone(&mut b, 0.8, 20.0, 10.0, 0.0);
        assert_eq!(a, b, "shadows 0 is the look as before");
    }

    #[test]
    fn photo_keys_only_grow_when_the_geometry_is_set() {
        let plain = cfg_with_tune("plain|q85", &PhotoTune::default());
        assert_eq!(plain, "plain|q85");
        let turned = cfg_with_tune("plain|q85", &PhotoTune { angle: Some(-2.0), ..Default::default() });
        assert_eq!(turned, "plain|q85|a-2.00");
        let straight = cfg_with_tune("plain|q85", &PhotoTune { straighten: true, ..Default::default() });
        assert_eq!(straight, "plain|q85|st");
        assert_eq!(cfg_with_tune("plain|q85", &PhotoTune { shadows: 10.0, ..Default::default() }), "plain|q85|s10");
    }

    /// Generated by `lookTables({ k: 0.5, warm: 40, contrast: 30 })` in cull.js (the webview's preview); every 8th point.
    /// If this fails, the grid's preview and the export have drifted apart (cull.test.mjs pins the same numbers).
    #[test]
    fn look_tables_match_the_webview() {
        let want: [[f32; 9]; 3] = [
            [0.0, 0.134481, 0.311579, 0.494278, 0.655665, 0.785694, 0.885036, 0.957153, 1.0],
            [0.0, 0.127996, 0.299318, 0.479077, 0.641266, 0.774696, 0.878388, 0.954525, 1.0],
            [0.0, 0.121768, 0.287415, 0.464082, 0.626816, 0.763496, 0.871545, 0.951804, 1.0],
        ];
        let t = look_tables(0.5, 40.0, 30.0);
        for ch in 0..3 {
            for (n, i) in (0..EXPOSURE_POINTS).step_by(8).enumerate() {
                assert!((t[ch][i] - want[ch][n]).abs() < 3e-4, "channel {ch} point {i}: {} vs {}", t[ch][i], want[ch][n]);
            }
        }
    }

    #[test]
    fn apply_look_changes_channels_separately_and_keeps_white_and_black() {
        let mut img = image::RgbImage::from_fn(4, 1, |x, _| match x {
            0 => image::Rgb([0, 0, 0]),
            1 => image::Rgb([255, 255, 255]),
            2 => image::Rgb([100, 100, 100]),
            _ => image::Rgb([40, 40, 40]),
        });
        let before = img.clone();
        apply_look(&mut img, 1.0, 0.0, 0.0);
        assert_eq!(img, before, "the neutral look changes nothing");
        apply_look(&mut img, 1.0, 80.0, 0.0);
        assert_eq!(img.get_pixel(0, 0).0, [0, 0, 0]);
        assert_eq!(img.get_pixel(1, 0).0, [255, 255, 255]);
        let p = img.get_pixel(2, 0);
        assert!(p[0] > p[1] && p[1] > p[2], "a warm grey: {p:?}");
        // contrast alone darkens the shadows and lifts the highlights of a mid-dark / mid-light pair
        let mut c = image::RgbImage::from_fn(2, 1, |x, _| if x == 0 { image::Rgb([64, 64, 64]) } else { image::Rgb([192, 192, 192]) });
        apply_look(&mut c, 1.0, 0.0, 60.0);
        assert!(c.get_pixel(0, 0)[0] < 64 && c.get_pixel(1, 0)[0] > 192);
        // apply_gamma is apply_look with nothing else
        let (mut a, mut b) = (before.clone(), before.clone());
        apply_gamma(&mut a, 0.5);
        apply_look(&mut b, 0.5, 0.0, 0.0);
        assert_eq!(a, b);
    }

    #[test]
    fn warmth_and_contrast_are_cleaned_keyed_and_looked_up_by_name() {
        let c = clean_percent([("a".to_string(), f32::NAN), ("b".to_string(), 250.0), ("c".to_string(), -3.4), ("d".to_string(), 0.2)].into_iter().collect());
        assert_eq!(c.len(), 2);
        assert_eq!(c["b"], 100.0);
        assert_eq!(c["c"], -3.0);
        assert_eq!(percent_for(&c, Path::new("/x/b")), 100.0);
        assert_eq!(percent_for(&c, Path::new("/x/zzz")), 0.0);
        assert_eq!(cfg_with_look("plain|q85", None, 0.0, 0.0), "plain|q85");
        assert_eq!(cfg_with_look("plain|q85", Some(0.8), 0.0, 0.0), cfg_with_gamma("plain|q85", Some(0.8)));
        let w = cfg_with_look("plain|q85", None, 10.0, 0.0);
        assert_eq!(w, "plain|q85|w10");
        assert_eq!(cfg_with_look("plain|q85", None, 0.0, -5.0), "plain|q85|c-5");
        assert_ne!(w, cfg_with_look("plain|q85", None, 15.0, 0.0));
        assert_ne!(cfg_with_look("plain|q85", None, 10.0, 5.0), w);
    }

    #[test]
    fn vertical_fingerprint_is_stable_and_differs_between_opposite_pictures() {
        let vgrad = |flip: bool| {
            image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(48, 64, |_, y| {
                let v = if flip { 255 - (y * 3) as u8 } else { (y * 3) as u8 };
                image::Rgb([v, v, v])
            }))
        };
        assert_eq!(dhash_v(&vgrad(false)), dhash_v(&vgrad(false)));
        assert!((dhash_v(&vgrad(false)) ^ dhash_v(&vgrad(true))).count_ones() > 32);
    }

    #[test]
    fn a_manual_gamma_changes_the_manifest_key_and_replaces_auto_brightness() {
        assert_eq!(cfg_with_gamma("plain|q85", None), "plain|q85");
        assert_ne!(cfg_with_gamma("plain|q85", Some(0.8)), cfg_with_gamma("plain|q85", Some(0.9)));
        assert_ne!(cfg_with_gamma("plain|q85", Some(0.8)), "plain|q85");
        let mut m = std::collections::HashMap::new();
        m.insert("a.jpg".to_string(), 1.0f32);
        assert_eq!(gamma_for(&m, Path::new("/x/a.jpg")), Some(1.0));
        assert_eq!(gamma_for(&m, Path::new("/x/b.jpg")), None);
        // a dark photo: auto would lift it, a manual value of 1.0 leaves it alone, 0.5 (+1 EV) lifts it
        let dark = image::RgbImage::from_pixel(32, 32, image::Rgb([30, 30, 30]));
        let mut manual = dark.clone();
        apply_gamma(&mut manual, 1.0);
        assert_eq!(manual, dark);
        let mut half = dark.clone();
        apply_gamma(&mut half, 0.5);
        assert!(half.get_pixel(0, 0)[0] > 38);
        let mut auto = dark.clone();
        auto_brighten(&mut auto);
        assert!(auto.get_pixel(0, 0)[0] > 30);
        // the webview's values are bounded
        let c = clean_gamma([("a".to_string(), f32::NAN), ("b".to_string(), 99.0)].into_iter().collect());
        assert_eq!(c.len(), 1);
        assert_eq!(c["b"], 8.0);
    }

    #[test]
    fn opposite_pictures_are_far_apart() {
        let d = (dhash(&gradient(false)) ^ dhash(&gradient(true))).count_ones();
        assert!(d > DUP_MAX_DISTANCE, "distance was {d}");
    }
}
