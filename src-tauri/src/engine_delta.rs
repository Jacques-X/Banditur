//! Delta engine updates: build the new engine folder from the installed one plus only the files that changed.
//!
//! `scripts/release-pack.mjs` publishes, next to `engine.zip`, `engine-files.json` (Windows:
//! `engine-files-windows-x86_64.json`): every file of the new engine with its unpacked size and SHA-256, its mode, and
//! where its bytes sit inside `engine.zip` (`offset` of the data, `packed` length, `method` 0 = stored / 8 = deflate),
//! plus the symlinks (`scripts/lib/engine-files.mjs` writes it). So nothing is uploaded twice: the files this PC lacks are
//! read out of the one published zip with HTTP `Range` requests and unpacked one by one.
//!
//! The decision is made per file, from the files themselves: a file of the installed engine is reused when its size and
//! SHA-256 equal the new list's (so a damaged or edited installed file is simply downloaded again, and no earlier list is
//! needed). Everything is checked: each downloaded file against its checksum as it is written, then the finished folder
//! against the list (exactly its files, symlinks and sizes). Any problem is an `Err`, and the caller falls back to the
//! whole zip (`release_update.rs`). The new folder shares nothing with the installed one (files are copied, never linked),
//! so a rollback and deleting either version stay as they were. The pure parts are tested below.
use rayon::prelude::*;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub(crate) const LIST_SCHEMA: u32 = 1;

/// Two wanted entries closer than this in the zip are fetched in one request (the bytes between are the headers of
/// the unchanged files in between).
const MAX_GAP: u64 = 128 * 1024;
/// How many times a span is requested before the delta gives up (the caller then downloads the whole zip).
const SPAN_ATTEMPTS: usize = 2;
const MAX_FILES: usize = 200_000;

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct FileEntry {
    pub(crate) path: String,
    pub(crate) size: u64,
    pub(crate) sha256: String,
    pub(crate) mode: u32,
    pub(crate) offset: u64,
    pub(crate) packed: u64,
    pub(crate) method: u8,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct LinkEntry {
    pub(crate) path: String,
    pub(crate) target: String,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct List {
    pub(crate) schema: u32,
    pub(crate) files: Vec<FileEntry>,
    pub(crate) links: Vec<LinkEntry>,
}

/// What the new engine needs from the network: indexes into `List.files`.
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct Plan {
    pub(crate) reuse: Vec<usize>,
    pub(crate) fetch: Vec<usize>,
}

/// One request: `len` bytes of the zip from `start`, holding these entries (by offset).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Span {
    pub(crate) start: u64,
    pub(crate) len: u64,
    pub(crate) entries: Vec<usize>,
}

// ── The list ──────────────────────────────────────────────────────────────────

fn sha_ok(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// A relative path made only of normal names, with `/` separators (never absolute, never `..`, no drive or backslash).
pub(crate) fn safe_rel(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\\', ':', '\0'])
        && path.split('/').all(|c| !c.is_empty() && c != "." && c != "..")
}

/// A symlink target that stays inside the engine folder: relative, and `..` never climbs above the root, resolved
/// from the folder the link lives in.
pub(crate) fn safe_target(link: &str, target: &str) -> bool {
    if target.is_empty() || target.starts_with('/') || target.contains(['\\', ':', '\0']) {
        return false;
    }
    let mut depth = link.split('/').count() as i64 - 1; // folders above the link's own name
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => depth += 1,
        }
    }
    true
}

pub(crate) fn parse_list(text: &str) -> Result<List, String> {
    let list: List = serde_json::from_str(text).map_err(|e| format!("engine file list: {e}"))?;
    if list.schema != LIST_SCHEMA {
        return Err(format!("engine file list: schema {} is not understood", list.schema));
    }
    if list.files.is_empty() || list.files.len() > MAX_FILES || list.links.len() > MAX_FILES {
        return Err("engine file list: no files or too many".into());
    }
    let mut seen: HashSet<&str> = HashSet::new();
    for f in &list.files {
        let method_ok = match f.method {
            0 => f.packed == f.size,
            8 => f.packed > 0 || f.size == 0,
            _ => false,
        };
        if !safe_rel(&f.path) || !sha_ok(&f.sha256) || !method_ok || f.offset.checked_add(f.packed).is_none() || !seen.insert(&f.path) {
            return Err(format!("engine file list: bad entry “{}”", f.path));
        }
    }
    for l in &list.links {
        if !safe_rel(&l.path) || !safe_target(&l.path, &l.target) || !seen.insert(&l.path) {
            return Err(format!("engine file list: bad link “{}”", l.path));
        }
    }
    // The bytes of two entries never overlap in the zip.
    let mut spans: Vec<(u64, u64)> = list.files.iter().filter(|f| f.packed > 0).map(|f| (f.offset, f.offset + f.packed)).collect();
    spans.sort_unstable();
    if spans.windows(2).any(|w| w[0].1 > w[1].0) {
        return Err("engine file list: entries overlap".into());
    }
    Ok(list)
}

// ── Planning ──────────────────────────────────────────────────────────────────

fn local_path(root: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(root.to_path_buf(), |p, c| p.join(c))
}

/// `local` has this file, byte for byte (size first, then the checksum).
fn same_file(local: &Path, f: &FileEntry) -> bool {
    match std::fs::symlink_metadata(local) {
        Ok(md) if md.is_file() && md.len() == f.size => {
            crate::models::sha256_file(local).map(|h| h.eq_ignore_ascii_case(&f.sha256)).unwrap_or(false)
        }
        _ => false,
    }
}

/// Which files the installed engine at `installed` already has, and which must be fetched. Hashes in parallel.
/// Empty files are made, not fetched.
pub(crate) fn plan(list: &List, installed: &Path) -> Plan {
    let reusable: Vec<bool> = list
        .files
        .par_iter()
        .map(|f| f.size > 0 && same_file(&local_path(installed, &f.path), f))
        .collect();
    let mut p = Plan::default();
    for (i, f) in list.files.iter().enumerate() {
        if reusable[i] {
            p.reuse.push(i);
        } else if f.packed > 0 {
            p.fetch.push(i);
        }
    }
    p
}

/// Packed bytes the plan downloads (headers between merged entries not counted).
pub(crate) fn fetch_bytes(list: &List, plan: &Plan) -> u64 {
    plan.fetch.iter().map(|&i| list.files[i].packed).sum()
}

/// The requests for `fetch`: entries in zip order, merged when the gap between them is small.
pub(crate) fn spans(list: &List, fetch: &[usize]) -> Vec<Span> {
    let mut order: Vec<usize> = fetch.to_vec();
    order.sort_by_key(|&i| list.files[i].offset);
    let mut out: Vec<Span> = vec![];
    for i in order {
        let f = &list.files[i];
        match out.last_mut() {
            Some(s) if f.offset >= s.start + s.len && f.offset - (s.start + s.len) <= MAX_GAP => {
                s.len = f.offset + f.packed - s.start;
                s.entries.push(i);
            }
            _ => out.push(Span { start: f.offset, len: f.packed, entries: vec![i] }),
        }
    }
    out
}

// ── Building ──────────────────────────────────────────────────────────────────

fn set_mode(path: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Owner can always read and write what the app installed; the rest (the executable bits) is the list's.
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode((mode & 0o777) | 0o600));
    }
    #[cfg(not(unix))]
    let _ = (path, mode);
}

/// Copy a reused file. On the Mac a big one is cloned (APFS `cp -c`: the copy shares its blocks until either changes,
/// so the second engine tree costs almost no disk); anything else, or a failed clone, is a plain copy.
fn copy_reused(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    if std::fs::metadata(from).map(|m| m.len() >= 1 << 20).unwrap_or(false) {
        let cloned = std::process::Command::new("/bin/cp")
            .arg("-c")
            .arg(from)
            .arg(to)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if cloned {
            return Ok(());
        }
        let _ = std::fs::remove_file(to);
    }
    std::fs::copy(from, to).map(|_| ())
}

fn make_parent(path: &Path) -> Result<(), String> {
    match path.parent() {
        Some(p) => std::fs::create_dir_all(p).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Unpack one entry from `reader` (positioned at its first packed byte) into `dest`, checking its size and checksum.
fn write_entry(reader: &mut dyn Read, f: &FileEntry, dest: &Path) -> Result<(), String> {
    make_parent(dest)?;
    let mut limited = reader.take(f.packed);
    let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    {
        let mut source: Box<dyn Read + '_> = if f.method == 8 {
            Box::new(flate2::read::DeflateDecoder::new(&mut limited))
        } else {
            Box::new(&mut limited)
        };
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let n = source.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > f.size {
                return Err(format!("{}: larger than its list entry", f.path));
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        }
    }
    // Whatever the decoder left of the packed bytes (the next entry starts after them).
    std::io::copy(&mut limited, &mut std::io::sink()).map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())?;
    if total != f.size || limited.limit() != 0 {
        return Err(format!("{}: wrong size", f.path));
    }
    let digest: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !digest.eq_ignore_ascii_case(&f.sha256) {
        return Err(format!("{}: checksum differs", f.path));
    }
    set_mode(dest, f.mode);
    Ok(())
}

/// Read one span through `open(start, len)` and write its entries. Tried twice: a dropped connection costs one span.
fn fetch_span(
    list: &List,
    span: &Span,
    dest: &Path,
    open: &dyn Fn(u64, u64) -> Result<Box<dyn Read + Send>, String>,
) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..SPAN_ATTEMPTS {
        let attempt = (|| -> Result<(), String> {
            let mut reader = open(span.start, span.len)?;
            let mut at = span.start;
            for &i in &span.entries {
                let f = &list.files[i];
                let gap = f.offset - at;
                let skipped = std::io::copy(&mut reader.by_ref().take(gap), &mut std::io::sink()).map_err(|e| e.to_string())?;
                if skipped != gap {
                    return Err("the download ended early".into());
                }
                write_entry(&mut reader, f, &local_path(dest, &f.path))?;
                at = f.offset + f.packed;
            }
            Ok(())
        })();
        match attempt {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// The finished folder holds exactly the list's files (with their sizes) and symlinks, nothing else.
pub(crate) fn verify_tree(list: &List, dest: &Path) -> Result<(), String> {
    let mut files: std::collections::HashMap<String, u64> = Default::default();
    let mut links: HashSet<String> = HashSet::new();
    fn walk(dir: &Path, rel: &str, files: &mut std::collections::HashMap<String, u64>, links: &mut HashSet<String>) -> Result<(), String> {
        for e in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
            let e = e.map_err(|e| e.to_string())?;
            let name = e.file_name().to_string_lossy().into_owned();
            let r = if rel.is_empty() { name } else { format!("{rel}/{name}") };
            let md = std::fs::symlink_metadata(e.path()).map_err(|e| e.to_string())?;
            if md.file_type().is_symlink() {
                links.insert(r);
            } else if md.is_dir() {
                walk(&e.path(), &r, files, links)?;
            } else {
                files.insert(r, md.len());
            }
        }
        Ok(())
    }
    walk(dest, "", &mut files, &mut links)?;
    let wanted_links: HashSet<String> = list.links.iter().map(|l| l.path.clone()).collect();
    if files.len() != list.files.len()
        || links != wanted_links
        || list.files.iter().any(|f| files.get(&f.path) != Some(&f.size))
    {
        return Err("the new engine does not match its file list".into());
    }
    Ok(())
}

/// Build the new engine in `dest` (which must not exist): reused files copied from `installed`, the rest read through
/// `open(start, len)` (the zip's bytes), symlinks made, then the whole folder checked against the list.
/// `progress` gets the packed bytes fetched so far. On any error the caller deletes `dest` and takes the whole zip.
pub(crate) fn build(
    list: &List,
    plan: &Plan,
    installed: &Path,
    dest: &Path,
    open: &dyn Fn(u64, u64) -> Result<Box<dyn Read + Send>, String>,
    progress: &mut dyn FnMut(u64),
) -> Result<(), String> {
    std::fs::create_dir(dest).map_err(|e| e.to_string())?;
    for &i in &plan.reuse {
        let f = &list.files[i];
        let to = local_path(dest, &f.path);
        make_parent(&to)?;
        copy_reused(&local_path(installed, &f.path), &to).map_err(|e| format!("{}: {e}", f.path))?;
        set_mode(&to, f.mode);
    }
    for f in list.files.iter().filter(|f| f.size == 0) {
        write_entry(&mut std::io::empty(), &FileEntry { packed: 0, method: 0, ..f.clone() }, &local_path(dest, &f.path))?;
    }
    let mut done = 0u64;
    for span in spans(list, &plan.fetch) {
        fetch_span(list, &span, dest, open)?;
        done += span.entries.iter().map(|&i| list.files[i].packed).sum::<u64>();
        progress(done);
    }
    for l in &list.links {
        let to = local_path(dest, &l.path);
        make_parent(&to)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(&l.target, &to).map_err(|e| format!("{}: {e}", l.path))?;
        #[cfg(not(unix))]
        return Err(format!("{}: symlinks are not made on this system", l.path));
    }
    verify_tree(list, dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::DeflateEncoder, Compression};

    fn scratch(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("banditur-delta-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn sha(data: &[u8]) -> String {
        Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
    }

    /// A fake zip: each file's packed bytes behind a 40-byte "header", and the list that describes them.
    struct Fixture {
        list: List,
        blob: Vec<u8>,
    }

    fn fixture(files: &[(&str, Vec<u8>, bool, u32)], links: &[(&str, &str)]) -> Fixture {
        let mut blob = vec![];
        let mut entries = vec![];
        for (path, data, deflate, mode) in files {
            blob.extend_from_slice(&[b'H'; 40]);
            let packed = if *deflate {
                let mut e = DeflateEncoder::new(vec![], Compression::default());
                e.write_all(data).unwrap();
                e.finish().unwrap()
            } else {
                data.clone()
            };
            entries.push(FileEntry {
                path: path.to_string(),
                size: data.len() as u64,
                sha256: sha(data),
                mode: *mode,
                offset: blob.len() as u64,
                packed: if data.is_empty() { 0 } else { packed.len() as u64 },
                method: if *deflate { 8 } else { 0 },
            });
            if !data.is_empty() {
                blob.extend_from_slice(&packed);
            }
        }
        let list = List {
            schema: 1,
            files: entries,
            links: links.iter().map(|(p, t)| LinkEntry { path: p.to_string(), target: t.to_string() }).collect(),
        };
        Fixture { list, blob }
    }

    fn opener(blob: Vec<u8>) -> impl Fn(u64, u64) -> Result<Box<dyn Read + Send>, String> {
        move |start, len| {
            let end = (start + len) as usize;
            if end > blob.len() {
                return Err("past the end".into());
            }
            Ok(Box::new(std::io::Cursor::new(blob[start as usize..end].to_vec())))
        }
    }

    fn data(seed: u8, n: usize) -> Vec<u8> {
        (0..n).map(|i| (i as u8).wrapping_mul(seed).wrapping_add(seed)).collect()
    }

    fn write_tree(root: &Path, files: &[(&str, &[u8])]) {
        for (p, d) in files {
            let path = local_path(root, p);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, d).unwrap();
        }
    }

    fn sample() -> (Fixture, Vec<u8>, Vec<u8>, Vec<u8>) {
        let (a, b, c) = (data(3, 5000), data(7, 80_000), data(11, 300));
        let links: &[(&str, &str)] = if cfg!(unix) { &[("lib/big.so.1", "big.so")] } else { &[] };
        let fx = fixture(
            &[("run", a.clone(), true, 0o755), ("lib/big.so", b.clone(), true, 0o644), ("lib/sub/c.txt", c.clone(), false, 0o644), ("empty", vec![], false, 0o644)],
            // Windows engines have no symlinks, and a list with one is refused there (test below).
            links,
        );
        (fx, a, b, c)
    }

    #[test]
    fn only_changed_files_are_fetched_and_the_rest_is_copied() {
        let (fx, a, b, c) = sample();
        let old = scratch("old1");
        // The installed engine has the same `lib/big.so` and `lib/sub/c.txt`, an old `run`, and a file that left.
        write_tree(&old, &[("run", b"old run"), ("lib/big.so", &b), ("lib/sub/c.txt", &c), ("gone.txt", b"x")]);
        let p = plan(&fx.list, &old);
        assert_eq!(p.reuse, vec![1, 2]);
        assert_eq!(p.fetch, vec![0], "only run; the empty file is made, not fetched");
        assert_eq!(fetch_bytes(&fx.list, &p), fx.list.files[0].packed);

        let dest = scratch("new1").join("n");
        let asked = std::cell::RefCell::new(vec![]);
        let inner = opener(fx.blob.clone());
        let open = |s: u64, l: u64| {
            asked.borrow_mut().push((s, l));
            inner(s, l)
        };
        let mut seen = vec![];
        build(&fx.list, &p, &old, &dest, &open, &mut |n| seen.push(n)).unwrap();
        assert_eq!(*asked.borrow(), vec![(fx.list.files[0].offset, fx.list.files[0].packed)], "one request, for run only");
        assert_eq!(std::fs::read(dest.join("run")).unwrap(), a);
        assert_eq!(std::fs::read(dest.join("lib/big.so")).unwrap(), b);
        assert_eq!(std::fs::read(dest.join("lib/sub/c.txt")).unwrap(), c);
        assert_eq!(std::fs::read(dest.join("empty")).unwrap(), b"");
        assert!(!dest.join("gone.txt").exists());
        assert_eq!(*seen.last().unwrap(), fx.list.files[0].packed);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dest.join("run")).unwrap().permissions().mode() & 0o777, 0o755);
            assert_eq!(std::fs::read_link(dest.join("lib/big.so.1")).unwrap(), PathBuf::from("big.so"));
        }
        // The installed engine is untouched: it is the rollback.
        assert_eq!(std::fs::read(old.join("run")).unwrap(), b"old run");
        assert!(old.join("gone.txt").exists());
    }

    #[test]
    fn a_damaged_or_missing_installed_file_is_fetched_again() {
        let (fx, _a, b, c) = sample();
        let old = scratch("old2");
        let mut bad = b.clone();
        bad[100] ^= 1; // same size, one bit off
        write_tree(&old, &[("lib/big.so", &bad), ("lib/sub/c.txt", &c)]);
        let p = plan(&fx.list, &old);
        assert_eq!(p.reuse, vec![2]);
        assert_eq!(p.fetch, vec![0, 1]);
        let dest = scratch("new2").join("n");
        build(&fx.list, &p, &old, &dest, &opener(fx.blob.clone()), &mut |_| {}).unwrap();
        assert_eq!(std::fs::read(dest.join("lib/big.so")).unwrap(), b);
        // With no installed engine at all everything is fetched.
        let none = plan(&fx.list, &scratch("nothing"));
        assert_eq!(none.reuse.len(), 0);
        assert_eq!(none.fetch, vec![0, 1, 2]);
    }

    #[test]
    fn near_entries_share_a_request_and_far_ones_do_not() {
        let mut list = List::default();
        for (i, (offset, packed)) in [(100u64, 50u64), (180, 20), (200_000, 10), (200_010, 5)].into_iter().enumerate() {
            list.files.push(FileEntry { path: format!("f{i}"), offset, packed, ..Default::default() });
        }
        let s = spans(&list, &[3, 0, 2, 1]);
        assert_eq!(s, vec![Span { start: 100, len: 100, entries: vec![0, 1] }, Span { start: 200_000, len: 15, entries: vec![2, 3] }]);
    }

    #[test]
    fn a_wrong_checksum_or_a_short_download_fails_the_build() {
        let (mut fx, _a, b, c) = sample();
        let old = scratch("old3");
        write_tree(&old, &[("lib/big.so", &b), ("lib/sub/c.txt", &c)]);
        let p = plan(&fx.list, &old);
        // The list promises other bytes than the zip holds.
        fx.list.files[0].sha256 = sha(b"something else");
        let dest = scratch("new3").join("n");
        let e = build(&fx.list, &p, &old, &dest, &opener(fx.blob.clone()), &mut |_| {}).unwrap_err();
        assert!(e.contains("checksum"), "{e}");
        // A zip cut short.
        let (fx, ..) = sample();
        let cut = fx.blob[..fx.list.files[0].offset as usize + 3].to_vec();
        let dest = scratch("new3b").join("n");
        assert!(build(&fx.list, &p, &old, &dest, &opener(cut), &mut |_| {}).is_err());
    }

    #[test]
    fn a_failing_request_is_tried_twice_then_the_build_fails() {
        let (fx, ..) = sample();
        let old = scratch("old4");
        let p = plan(&fx.list, &old);
        let calls = std::cell::Cell::new(0);
        let open = |_: u64, _: u64| -> Result<Box<dyn Read + Send>, String> {
            calls.set(calls.get() + 1);
            Err("offline".into())
        };
        let dest = scratch("new4").join("n");
        assert_eq!(build(&fx.list, &p, &old, &dest, &open, &mut |_| {}).unwrap_err(), "offline");
        assert_eq!(calls.get(), SPAN_ATTEMPTS);
        // One dropped connection is survived.
        let inner = opener(fx.blob.clone());
        let first = std::cell::Cell::new(true);
        let flaky = |s: u64, l: u64| {
            if first.replace(false) {
                return Err("reset".to_string());
            }
            inner(s, l)
        };
        let dest = scratch("new4b").join("n");
        build(&fx.list, &p, &old, &dest, &flaky, &mut |_| {}).unwrap();
    }

    #[test]
    fn an_entry_that_unpacks_to_more_than_listed_is_refused() {
        let (mut fx, ..) = sample();
        fx.list.files[1].size -= 1; // claims fewer bytes than the deflate stream holds
        let old = scratch("old5");
        let p = plan(&fx.list, &old);
        let dest = scratch("new5").join("n");
        assert!(build(&fx.list, &p, &old, &dest, &opener(fx.blob.clone()), &mut |_| {}).is_err());
    }

    #[test]
    fn the_finished_folder_must_match_the_list_exactly() {
        let (fx, a, b, c) = sample();
        let dir = scratch("verify");
        write_tree(&dir, &[("run", &a), ("lib/big.so", &b), ("lib/sub/c.txt", &c), ("empty", b"")]);
        #[cfg(unix)]
        std::os::unix::fs::symlink("big.so", dir.join("lib/big.so.1")).unwrap();
        #[cfg(unix)]
        verify_tree(&fx.list, &dir).unwrap();
        std::fs::write(dir.join("stray"), "x").unwrap();
        assert!(verify_tree(&fx.list, &dir).is_err(), "an extra file");
        std::fs::remove_file(dir.join("stray")).unwrap();
        std::fs::write(dir.join("run"), "short").unwrap();
        assert!(verify_tree(&fx.list, &dir).is_err(), "a wrong size");
    }

    fn list_json(files: &str, links: &str) -> String {
        format!(r#"{{"schema":1,"files":[{files}],"links":[{links}]}}"#)
    }

    fn file_json(path: &str, method: u8, offset: u64, packed: u64, size: u64) -> String {
        format!(r#"{{"path":"{path}","size":{size},"sha256":"{}","mode":420,"offset":{offset},"packed":{packed},"method":{method}}}"#, "a".repeat(64))
    }

    #[test]
    fn a_good_list_parses_and_bad_ones_are_refused() {
        let ok = list_json(&[file_json("a/b", 8, 40, 10, 99), file_json("c", 0, 100, 5, 5)].join(","), r#"{"path":"a/l","target":"b"}"#);
        let l = parse_list(&ok).unwrap();
        assert_eq!(l.files.len(), 2);
        assert_eq!(l.links[0].target, "b");
        for bad in [
            list_json(&file_json("../x", 8, 40, 10, 99), ""),
            list_json(&file_json("/x", 8, 40, 10, 99), ""),
            list_json(&file_json("a\\\\b", 8, 40, 10, 99), ""),
            list_json(&file_json("C:x", 8, 40, 10, 99), ""),
            list_json(&file_json("a//b", 8, 40, 10, 99), ""),
            list_json(&file_json("x", 9, 40, 10, 99), ""),
            list_json(&file_json("x", 0, 40, 10, 99), ""), // stored but packed != size
            list_json(&[file_json("x", 8, 40, 10, 99), file_json("x", 8, 100, 10, 99)].join(","), ""),
            list_json(&[file_json("x", 8, 40, 10, 99), file_json("y", 8, 45, 10, 99)].join(","), ""), // overlap
            list_json(&file_json("x", 8, 40, 10, 99), r#"{"path":"l","target":"../../etc/passwd"}"#),
            list_json(&file_json("x", 8, 40, 10, 99), r#"{"path":"l","target":"/etc/passwd"}"#),
            list_json("", ""),
            "{}".to_string(),
            "nope".to_string(),
            ok.replace("\"schema\":1", "\"schema\":2"),
            ok.replace(&"a".repeat(64), "xyz"),
        ] {
            assert!(parse_list(&bad).is_err(), "{bad}");
        }
    }

    #[cfg(not(unix))]
    #[test]
    fn a_list_with_symlinks_is_refused_where_none_can_be_made() {
        let fx = fixture(&[("a", b"x".to_vec(), false, 0o644)], &[("l", "a")]);
        let p = plan(&fx.list, &scratch("nolink-old"));
        let dest = scratch("nolink-new").join("n");
        assert!(build(&fx.list, &p, &scratch("nolink-old"), &dest, &opener(fx.blob.clone()), &mut |_| {}).is_err());
    }

    #[test]
    fn symlink_targets_cannot_leave_the_engine_folder() {
        assert!(safe_target("lib/x", "y"));
        assert!(safe_target("lib/x", "../top"));
        assert!(!safe_target("lib/x", "../../top"));
        assert!(safe_target("a/b/c", "../../d/e"));
        assert!(!safe_target("x", "../y"));
        assert!(!safe_target("x", "/abs"));
        assert!(!safe_target("x", ""));
        assert!(safe_rel("a/b.c") && !safe_rel("") && !safe_rel("a/./b") && !safe_rel("a/.."));
    }
}
