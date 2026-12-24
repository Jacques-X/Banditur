<div align="center">

# Banditur

**Post-production and planning toolkit for organizations**

Built with [Tauri](https://tauri.app) · Rust · Svelte 5 · Vite · Python sidecar

`macOS Apple Silicon` &nbsp;·&nbsp; `Windows 11 x64 + NVIDIA` &nbsp;·&nbsp; `Maltese UI` &nbsp;·&nbsp; `private project`

[Quick Start](#quick-start) · [Features](#features) · [Configuration](#configuration) · [Technical reference](#technical-reference) · [Troubleshooting](#troubleshooting) · [Development](#development)

</div>

> Documentation checked against the source on **2026-12-15**. Since 2.2.0 the app is fully local: Supabase and Vercel are gone (DECISIONS.md, 2026-11-27); the return to an own server began on 2026-12-15: the app signs in to the kazin API (Settings → **Server**) and, while signed in, the calendar, boards, brand guide, watermark packs and the media library live on the server (DECISIONS.md, 2026-12-15). Scheduling and publishing are still not in the app. Version 2.5.0 adds a **Windows** build (DECISIONS.md, 2026-12-01 — Windows port; not yet run on real hardware, see Current limitations); `backend/` stays in the repository as a reference for the own server and is not deployed or called.

## Overview

### Desktop tools (post-production)

| Tool | What it does |
|------|--------------|
| **Album** | One tool for a folder of photos: RAW files (Sony ARW, Canon CR2/CR3, Nikon NEF, etc.) become JPGs, and watermark, size, quality and duplicate skipping happen in the same run, into one ordered output folder |
| **Video → Traskrittura** | Transcribe videos, edit them as subtitles, style and animate them; export SRT / ASS / MP4 / transparent MOV |
| **Video → Murtali** | Drop a fireworks video: the app finds each display from the sound plus a light peak, cuts the dead time, and exports one full 16:9 video or a 9:16 Reel from 6–7 picked displays |
| **Video → Ordna** | Import video into camera bins, choose a reference, align clips by sound and export a multicamera timeline plus B-roll as FCPXML for DaVinci Resolve. |
| **Video → Awdjo** | Drop videos: the speech in each is cleaned of noise by NVIDIA's RE-USE model on the GPU (Metal on the Mac, ONNX Runtime and CUDA on Windows), and a **new file** `<name> (nadif).<ext>` is written next to the original (picture copied untouched, sound replaced) — ready for DaVinci Resolve |
| **Studio → Isfond** | Drop photos: the subject is cut out of its backdrop and the **dust, sugar and other specks are kept** (faint ones semi-transparent), saved as a **new transparent PNG** `<name> (bla isfond).png` next to the original. A *Trab* slider sets how much dust is kept; the preview follows it |
| **YouTube Download** | Save a YouTube URL as MP4 (video) or MP3 (audio) with live progress |
| **Posts** | Make repetitive posts (Awguri, Kondoljanzi…) from a template: portrait + overlay + a name, exported as square, portrait or Story JPG, one by one or in a reviewed batch |

### Planning (local when signed out, on the own server when signed in)

| Area | What it does |
|------|--------------|
| **Kalendarju** | Our own calendar: events with repeats (coloured by their campaign), and campaign planning (campaigns with a weekly post target, planned posts shown as solid chips in the campaign's colour, poster or video, with notes for the maker, a caption and a linked Drive file; status, content mix, owners and ready-by days, empty days flagged), and the **To-do** tab (tasks tied to a post, event or campaign) |
| **Pjana** (Xogħol) | Boards of work (e.g. Videos, Elementi), a page of the sidebar's Admin group (`⌘2`): columns, checklists, notes, due dates, budgets, colour labels, a Board / Gantt view |
| **Profile** | One set of Xogħol boards and Kalendarju data: kept in this app's local storage when signed out; while signed in the server holds one shared set (the single profile `default`). There is no profile switcher: the app shows the profile that was last in use (see *Profiles* below) |
| **Anywhere** | ⌘K (or the search button at the top of the sidebar) finds screens, actions, events and projects. Files dropped on a screen without its own drop target go to the right tool (video → Traskrittura, RAW or a folder → Album; `lib/drop-route.js`; Murtali is opened from Video → Murtali). A system notification appears when a long job ends while Banditur is in the background |

**Not in the app any more (2.2.0):** scheduling and publishing to Facebook and Instagram (Skeda), the post history/archive, monthly reports, Google Drive, the SD-card upload to the archive, and sharing Xogħol/Kalendarju with the committee. They depended on the Supabase/Vercel backend; the return with the own server has begun (2026-12-15): the app signs in to it and, signed in, shares its calendar and boards and reads/writes the brand guide, watermark packs and media library. Scheduling, publishing and the archive are still not in the app (DECISIONS.md, 2026-12-15).

---

## Quick Start

### Prerequisites

Both platforms: **Rust** + Cargo, **Node.js 20.x or 22+** + npm, **Python 3.10–3.13** (prefer 3.13; 3.14+ has no onnxruntime wheel), **cmake** (mozjpeg). Nothing extra for YouTube downloads: the app fetches and updates its own yt-dlp (and Deno if needed) and uses the engine's ffmpeg.

- **macOS Apple Silicon**: `brew install cmake`; `npm run build:local` and the in-app update find a Python (Homebrew locations first) or install `python@3.13` with Homebrew, and build the `venv` themselves.
- **Windows 11 x64** (transcription and Awdjo need an NVIDIA GPU and its driver; nothing else, the CUDA libraries come with the engine): Visual Studio 2022 Build Tools (the C++ workload and a Windows SDK), Rust stable with the MSVC toolchain, Node 22, Python 3.13 (`winget install Python.Python.3.13`; found through `py -3.13`), cmake and NASM (`choco install nasm cmake`). Run `git config core.autocrlf false` before cloning (AGENTS.md → Gotchas).

### Install & Run

```bash
npm install                 # JavaScript dependencies
npm run tauri dev           # app + dev server with hot reload
```

The Python `venv` is created and repaired by `npm run build:local` (Python 3.10–3.13; `venv/bin/python` on the Mac, `venv\Scripts\python.exe` on Windows; pip installs `sidecar/requirements.txt`, or `requirements-windows.txt` on Windows). Dev mode runs `sidecar/transcribe.py` from that `venv`; the Mac also needs the model in `mlx-maltese-whisper-4bit/` or `MLX_MODEL_PATH`, Windows downloads its model from Traskrittura. No config file is needed to build.

To inspect the UI without native processing, run `npm run dev` and open
`http://127.0.0.1:5173/?mock`. This development-only preview uses sample data.

### Build and install here (the normal way)

```bash
npm run build:local             # build only what changed, install it
npm run build:local -- --dry-run   # just show what it would do
```

The app is built in four pieces (interface, app core, transcription engine, Maltese model), each with a
fingerprint, so only the pieces whose files changed are rebuilt (`scripts/lib/pieces.mjs`). The **engine** (555 MB)
are *not* inside the app: `build:local` copies them into
`~/Library/Application Support/app.banditur.desktop/components/` (Windows: see below; once, and again only when they change),
and the app finds them there. The **model** (837 MB) is also copied there for offline/dev use, but normal Macs download it on
demand (see Updates). The app itself is therefore small and rebuilds in a minute or two.
The interface is copied there too, and the app serves the newest installed one: a screen change is a ~3 MB copy
that shows at the next launch (or Settings → Aġġornamenti → reload the interface), with no new app and no need to quit.
If a new interface fails to start, the app falls back to the previous one, then to the one inside the app.
Only a Rust change rebuilds and replaces `/Applications/Banditur.app` (`--app <path>` for another place; quit Banditur first). First run on a Mac
builds and installs everything and records it in `<components>/pieces.json` (so the in-app update knows what this Mac has). Settings → Aġġornamenti (Komponenti) shows the app version and whether each piece is installed. Options: `--force engine,core,ui,model`,
`--yes`, `--no-app`. Needs PyInstaller in the venv (see below) and no signing key.

**On Windows** `build:local` builds the interface, the engine and the app core (`tauri build --bundles nsis --config src-tauri/tauri.local.json`) and prints the installer's path; the interface and engine are copied to `%LOCALAPPDATA%\app.banditur.desktop\components\`. The installer is run silently (`/S`) only with `--install`; otherwise run it yourself. There is no model piece (the Maltese and Awdjo models download from the app).

### Build a release app by hand (rarely needed)

```bash
npm run tauri build
# Produces app artifacts under src-tauri/target/release/bundle/
```

Note: the app no longer bundles the engine and model, so an app built this way has no transcription until they are
in the components folder (`npm run build:local` puts them there). The engine is built by
`npm run build:transcribe` (`scripts/build-engine.mjs`; on the Mac it runs `scripts/build-transcribe-sidecar.sh`), which needs PyInstaller in a 3.10–3.13 venv
(`npm run build:local` arranges both), (the engine does not need the model).
The Mac engine build uses macOS tools (`install_name_tool`, `codesign`) and finds the MLX library for the `venv`'s Python version; the Windows build (`scripts/build-engine.mjs`) runs PyInstaller from the `venv` and checks the result (Build internals).
There is no signed (Tauri) updater: the app updates itself from GitHub releases (next section).

### Updates

Any Mac or Windows PC with Banditur installed can update itself: no clone, no toolchain, no GitHub account or token. A new version is
published as a **GitHub release** (built by GitHub Actions when a tag `vX.Y.Z` is pushed; RELEASE.md). Banditur checks the
latest release at launch and every 3 hours (Settings → Aġġornamenti; "Iċċekkja issa" does it on demand) and shows a dot on
the Settings button when something waits. When the **launch** check finds an update (or one already staged), a dialog opens once
per launch (`components/UpdatePrompt.svelte`): the version, **what changed** (the release notes, one bullet per line) and what will download, with *Aġġorna*
(or *Erġa' ibda biex tispiċċa* for a staged app) and *Aktar tard*. Later finds, during the 3-hourly checks, only light the dot. The card says the version (`2.4.0 → 2.4.1`), what changed (the tag's message),
what will download and how big it is.

**Beta channel**: Settings → Aġġornamenti has a **Beta** switch, off by default. With it on, the app reads the rolling `beta` pre-release instead of the latest stable release. A beta is published only by the manual *Beta release* workflow (`.github/workflows/beta.yml`, version `X.Y.Z-beta.N`); it never becomes latest and creates no version tag. A stable release counts as newer than its betas. The channel is stored in `banditur_update_channel` (RELEASE.md → Beta release; DECISIONS.md 2026-12-17).

**What Aġġorna does**: it downloads only the pieces that changed, each checked by size and SHA-256:

- *Interface* (`ui.zip`, the same file for both platforms) and *engine* (`engine.zip` on the Mac, `engine-windows-x86_64.zip` on Windows): unpacked into `<components>/{ui,engine}/<n>/` and switched on; the
  new interface loads at once (no quit). The engine is usually **95% the same** from one release to the next, so when the release lists its files the app
  keeps what it already has and downloads only the files that changed (typically about 26 MB instead of 205 MB on the Mac; the size shown in Settings is that smaller number). If anything about that goes wrong it downloads the whole engine, as before. The previous engine stays as the rollback either way.
- *App* (`Banditur.app.zip`): unpacked next to the running app. After a confirmation the app closes, a small helper swaps
  `/Applications/Banditur.app` for the new one and reopens it (a few seconds). If a download fails, nothing was touched
  and the old app keeps running. Choosing "Mhux issa" leaves the new app staged; Settings then offers *Erġa' ibda biex tispiċċa*.
- *App on Windows* (`Banditur-setup-windows-x86_64.exe`): the installer is downloaded, checked and staged. After a confirmation ("L-app se tingħalaq, tinstalla u terġa' tinfetaħ waħedha.") the app closes, a PowerShell helper runs the installer silently (`/S`, per user, no admin prompt) and the new app opens. If the installer fails, the old app is opened again.

The update is offered only when the release's version is higher than the installed one. It refuses while a tool is working.
An interface installed by an earlier update is not served once a newer app is installed by hand over it (the app's own embedded interface is then newer); `pieces.json` records which release installed it.
`tauri dev` and an app that is not an installed one (a Mac outside a `.app` bundle, a Windows exe under `target\debug` or `target\release`) cannot update (the card says so).
The Mac app is only **ad-hoc signed** (no Apple Developer account); updates are downloaded by the app itself, so macOS does
not quarantine them. The Windows installer is **unsigned**: the first manual install shows SmartScreen's "unknown publisher" warning (More info → Run anyway); updates made by the app itself do not. The first install of a new Mac is still the manual one (Install & Run above, or a downloaded
`Banditur.app.zip` from the Releases page, with Control-click → Open the first time; on Windows the `Banditur-setup-windows-x86_64.exe` from the same page). An app installed that way has no
transcription engine yet (or one left from an older release, which lacks the newer commands): Settings → Aġġornamenti offers the engine alone from the same release (no restart), and the Maltese
and Awdjo models download from Settings → Komponenti (or the button in Traskrittura / Awdjo).

**Models are not part of an update.** The Maltese transcription model (Mac 837 MB MLX, Windows a CTranslate2 version) and Awdjo's NVIDIA RE-USE model (39 MB, MLX on the Mac, ONNX on Windows) are
downloaded on demand from the `models-v1` (Mac) or `models-v2` (Windows) release (Traskrittura / Awdjo offer the download; Settings → Komponenti lists both
with Niżżel / Neħħi) into `<app data>/models/<id>/` (Windows: `%LOCALAPPDATA%\app.banditur.desktop\models\<id>\`), checked by size and SHA-256 from `src-tauri/models.json`.
A Mac that already has the model from `npm run build:local` shows "installat (kopja lokali)" and uses it.

**The shared Mac's one-time move to 2.4.0.** The shared Mac still updates the old way (`git pull` + `build:local`) to reach
2.4.0; `build:local` now writes `<components>/pieces.json`, so that Mac is recognised as up to date and from 2.4.1 on it
downloads like every other Mac. Internals: Technical reference → Build internals → In-app updates.

---

## Components

Banditur is one component: the **desktop app** (Tauri: Rust + Svelte 5 + a Python sidecar engine; on Windows Settings → Komponenti also shows the device the engine uses, e.g. "installat · CUDA"). Everything it stores is on
the computer (localStorage, the app-data folder). It makes no calls to a server of its own; the only network use is
YouTube downloads (yt-dlp), the GitHub check for in-app updates and the on-demand model downloads. `backend/` (Vercel/Supabase functions) is kept as a
**reference only**, for porting to an own server later; it is not deployed and the app does not call it.

---

## Features

### Desktop: Album — RAW → JPG, watermark, size, duplicates

One screen (`views/Ritratti.svelte`; Studio, `⌘7`) for what used to be two tools (Marka & Ssortja and RAW → JPG).
Pick or drop a folder; the screen counts its RAW and image files (`list_media_files`) and `views/ritratti/plan.js`
decides what runs on the photo lane:

- **JPG / PNG / … folder** → one step (`process_images`): watermark, size, quality, duplicates, blurry photos; these are decided during the run and every skipped photo is named, with its reason, in the log
- **RAW folder, no watermark and no duplicate skipping** → `convert_raw_batch` straight into the output folder
- **RAW folder with a watermark, duplicate or blur skipping** → one `process_images` step (`source: 'raw'`) that reads each RAW file's
  embedded JPEG straight from memory — no intermediate folder. Tick *Żomm ukoll JPGs sħaħ tar-RAW*
  for the old two-step way: `convert_raw_batch` into `<folder>-jpg` (full size, quality 95, kept), then `process_images` from there
  (`next` steps on a photo-lane task)
- **Both kinds in the folder** (cameras that save RAW + JPG) → *Uża r-RAW* / *Uża l-JPGs* chooses
- **Culling grid** (right pane): choosing a folder starts one scan (`scan_photos`, a pass over every photo with a thumbnail each); the grid fills in as it arrives. A repeat scan reuses valid cached measurements and thumbnails for the same source path, size, and nanosecond modification time. The culling worker indexes hash candidates and verifies the existing duplicate rules exactly. `views/ritratti/cull.js` decides from the measurements — duplicate groups (two fingerprints within 10 / 12 bits, or a burst: ≤ 2 s apart and ≤ 14 bits; the sharpest of a group is kept, not the first), out-of-focus (limits 20 / 45 / 90, plus anything under 40 % of its group's best) — so *Aqbeż duplikati*, *Aqbeż mċajpra* and its level re-decide instantly. Chips (*Kollha · Miżmuma · Imwarrba · Duplikati · Mċajpra*), *Warrab is-suġġeriti (N)* (one click: every suggested duplicate or blurry photo with no manual choice becomes a manual reject, one ⌘Z step; `suggestedNames` in `cull.js`) and *Aħbi l-imwarrba* (switched on by that button; leaves the not-kept photos out of *Kollha*, the other chips still list them so they can be brought back), a loupe (double-click, Space/Enter; `photo_preview`, a 2048 px JPEG), **windowed rendering** (only the rows near the viewport, ± 3 rows of overscan, are in the DOM, so a folder of 10,000 photos keeps about 40–60 cells; `views/ritratti/window.js` pure + `window.test.mjs`: the columns come from the grid's width — `repeat(cols, 1fr)` with a fixed row height — the spacers are padding of the inner `.cells` grid, the SVG look filters are built only for the rendered cells and the open photo, and the keyboard scrolls with `scrollToCell` because the target row may not exist; selection, ranges, chips, culling decisions and ⌘Z all work on the full list, not on what is rendered), keys `P` or `C` keep, `X` reject, `U` automatic, `[` `]` brightness, `0` automatic brightness, arrows and ⇧ for ranges, ⌘Z undo. **Dawl** is a non-destructive brightness slider (−100…+100 = ±3 EV, stored as `k = 2^(−EV)` under the name `gamma`, *Awto* = the auto-brightness value); the preview is an SVG `feComponentTransfer` table (65 points on sRGB values), the same curve the export applies. The run then calls `process_images` with `includeFiles` = the kept photos, no duplicate/blur checks of its own, and `gamma` (file name → gamma) for photos with a manual brightness (a manual gamma replaces auto-brightness for that photo and is part of its *already made* key); `rejected` only names the manual rejects in the log. Without a finished scan (cancelled, failed, or a run started during it) the run decides for itself, with the same harsher numbers. Choices are saved per folder in the app data folder, never in the photographer's folder. **Sħana** (warmth) and **Kuntrast** (contrast), −100…+100 in steps of 5 with their own *0* reset, sit under *Dawl* in the loupe and apply to the selection like it; *Żomm biex tqabbel* shows the original for all three, and a photo with any own value shows ☀ (its tooltip lists them, e.g. "Dawl +20 · Sħana +10"). All three are one look of three curves (R, G, B), 65 points each on sRGB values (`lookTables` in `cull.js`, `look_tables` in `image_processor.rs`): exposure per channel with gain = 1/k, red × 2^(+0.25 w) and blue × 2^(−0.25 w) (w = warmth/100; each channel's white point is its own gain, so white stays white), then contrast on the sRGB value, `y = x^p / (x^p + (1−x)^p)`, `p = 2^(1.2 c)`. The grid and loupe use one SVG `feComponentTransfer` per look (id = the rounded triple k / warmth / contrast) with a table per channel; the export builds one 256-entry LUT per channel from the same points (`apply_look`; `apply_gamma(k)` = `apply_look(k, 0, 0)`). `process_images` takes `warm` and `contrast` (file name → −100…100, only non-zero, only kept photos) next to `gamma`; a photo with warmth or contrast uses its own *k*, else the automatic one when auto-brightness is on and the photo is dark, else 1; the *already made* key gets `|w{w}` / `|c{c}` when not zero. Saved choices are `edits.manual / gamma / warm / contrast / cover` in the folder's cull file. **Finishing** (*Ukoll* *Iddawwar ir-ritratti mejlin*, and the loupe's *Ombri*, *Angolu* and *Qtugħ*): the run can straighten a tilted picture by an estimated angle (`straighten_angle` in `image_processor.rs`: a 480 px copy, −5°…+5° in 0.25° steps, the row profile of its vertical gradient inside the inscribed rectangle; 0 unless the best beats level by 5 %). A manual angle (±10°, in the loupe) replaces the estimate. The picture is then turned and cropped to the largest same-aspect rectangle with no black corner, then the manual crop insets (0–40 % per side) apply. *Ombri* lifts the darks inside the look (after exposure, before contrast; `look_tables_tone`, mirrored by `lookTables` in cull.js). The run takes `straighten`, `angle`, `crop` and `shadows` by file name (`CORE_API` 20); the "already made" key gets `|a`, `|x`, `|s` and `|st` only when set. Starting values, untuned. The grid thumbnails and the cover editor do not show the turn, the crop or the shadows yet. A rough file size is shown under *Kwalità* (`views/ritratti/estimate.js`, not measured). **Album cover** (button, in the grid and the loupe; no key, since `C` keeps a photo; needs the overlay from Settings → Watermarks → Album cover): `CoverEditor.svelte` replaces the pane (Esc goes back). A 1080 × 1080 canvas draws the photo (`photo_preview`, 2048 px, read through `fetch` → `createImageBitmap` so the canvas is never tainted) with its own look applied as pixel LUTs from `lookTables` (`lutsFromTables` / `applyLuts`, not a CSS filter), then the overlay, then the title (Montserrat ExtraBold, fitted with `fitText` to ≤ 2 lines in 90 % of the width) and the date (Montserrat SemiBold) at *Fuq / Nofs / Isfel* with a soft shadow (`cover-draw.js` `drawCover`, layout maths in `cover.js`). Drag to move the photo, wheel / pinch / the *Zoom* slider to zoom (postmaker `panPhoto` / `zoomPhotoAt`, the photo always covers the frame), *Ċentra* resets. *Titlu* and *Data* start from Kalendarju: the events on the photo's `taken` day (`eventsFor` + `occurrences`) — one → its title and date, several → a select with the first by start time chosen, none → the folder's name and the photo's day; the date reads "29 ta' Novembru 2026". *Salva l-cover* writes `Album cover.jpg` (quality 0.92; `Album cover (2).jpg` … when it exists) with `save_post_image` into the run's output folder when that folder exists, else a save dialog next to the photo folder; the toast offers *Uri fil-Finder* (the word is *Explorer* on Windows). The setting (photo, pan/zoom, title, date) is saved in the folder's cull file (`edits.cover`) and the photo shows a *Cover* badge. The cover is separate from the run: it does not change keep/reject and the run does not make it

The watermark step (`process_images`) handles images (JPG, PNG, TIFF, BMP, WebP):

- **Per-photographer watermarks**: Applies `portrait.png` and `landscape.png` overlays from installed **watermark packs** (not bundled with the app — add/remove them at runtime, see below)
- **Auto-orientation**: Detects EXIF orientation and rotates before compositing
- **Single output folder**: Assigns filenames and reports results in source filename order; parallel workers can finish writing in a different order
- **Safe duplicate names**: Adds a numeric suffix instead of overwriting when two photos would produce the same JPEG filename
- **Compression controls**: Quality (60–95%) and max dimension (1080–4096 px, or Original)
- **Straighten** (*Iddawwar ir-ritratti mejlin*): on export each photo's tilt is estimated up to 5° and corrected. A photo that would need more is left as it is, because at that point it is usually a hillside or a street rather than a crooked photo; *Angolu* in the loupe turns it by hand (±10°)
- **Fast pipeline** (2026-11-23): (1) a *look* pass fingerprints/scores every photo from a 1/8–1/4-scale JPEG decode (about 1/20 the cost of a full decode) and makes all duplicate/blur decisions before anything is decoded in full; (2) only kept photos are decoded, and only as large as the export needs (JPEG DCT scaling, `decode_image_scaled`; full size when Max size is *Original*); (3) up to 8 worker threads take photos in source order with no batch barriers, while the log, progress and output names still follow filename order; (4) `.banditur-ritratti.json` in the output folder remembers source (size + modified time), settings (watermark files, quality, size) and output, so running the same folder again only makes the new or changed photos (*↺ diġà lest* in the log). RAW → JPG (`convert_raw_batch`) also decodes only as large as needed when it has to resize
- **Optional near-duplicate skipping**: Compares each oriented photo with **every photo kept so far** (folder-wide, not just the previous one) using dHash on the full-size decode, before any resize; skips look-alikes without changing originals
- **Optional auto-brightness** (*Auto-brightness*): after resizing and before the watermark, a photo whose median brightness is below 90 (0–255) gets an exposure lift (in linear light, with a soft shoulder into white) aimed at a neutral median of 112 — full strength at median ≤ 60, fading to nothing at 90, never more than +2.5 EV so a night scene stays a night scene. Blacks stay black, whites stay white, colours keep their saturation, photos that are not dark are untouched. It is part of the *already made* settings key
- **Optional out-of-focus skipping** (*Aqbeż ritratti mċajpra*, three levels): `sharpness()` shrinks to ≤1000 px, softens slightly, takes the Laplacian and averages the variance of the sharpest eighth of an 8×8 grid (so a soft background does not count against a portrait). Limits per level are in `ritratti/plan.js` (`BLUR_LEVELS`: 10 / 25 / 50) and are starting points — the log names every skipped photo with its score. A blurry photo is never the reference for the duplicate check
- **Watermark caching**: Avoids redundant scaling when processing many images

The RAW step (`convert_raw_batch`) extracts the camera-generated JPEG preview from RAW files; this is not sensor-data development:

- **Supported formats**: Sony ARW, Canon CR2/CR3, Nikon NEF, Olympus ORF, Panasonic RW2, DNG, Fujifilm RAF
- **Fast preview extraction**: Extracts embedded JPEG from RAW container (no demosaicing)
- **Fallback parsing**: Full binary scan if TIFF parsing fails
- **Batch processing**: Parallel conversion with compression options
- **Output folder**: Writes `<name>.jpg` files to the chosen output folder (defaults to a sibling `<input-folder>-riżultat` folder); RAW originals are left untouched

### Desktop: Traskrittura — Video Transcription

Transcribe videos with precision and ease:

- **Supported formats**: MP4, MOV, MP3, WAV
- **Word-level timestamps**: Click any timestamp to jump to that moment
- **Precise Maltese timing**: Refines Whisper's word estimates locally with a MASRI Wav2Vec2 CTC alignment pass (dev builds only — see Transcription Models)
- **Confidence highlighting**: Low-confidence words shown in red
- **Model kept loaded**: the engine loads the model when the tab opens and keeps it between videos; it is unloaded after 1 unused minute, also when the tab was opened but nothing was transcribed; *Ikkanċella* stops a transcription
- **Subtitle editor**: Laptop-friendly layout — a slim top bar (the Video tabs, ← back, file name with the language, *Proġett*, *Export ▾*; the Video tabs Traskrittura | Murtali | Awdjo sit at the left of each part's own header row, there is no separate tabs bar), the video on the left, one side panel on the right with three tabs (**Test**: the subtitle list; **Stil**: looks and the everyday controls; **Iċċekkja**: unsure words, hard-to-read captions, names, articles, find & replace) and a timeline bar underneath (play, time, ↶ ↷, *Aqsam*, *Għaqqad*, zoom, *Fit*, *Timeline*, *Safe area*, the shortcuts sheet).
  Drag subtitle edges on the timeline to change timing (snaps to words), or use the keyboard (`?` shows every shortcut; the full list is in Technical reference → Subtitle editing & export). Every edit is undoable and the toast says what was
  undone; buttons explain why when an action can't be done
- **Maltese articles kept together**: "L -festa" / "il- festa" / "f' Malta" become "l-festa" / "il-festa" / "f'Malta"
  after transcription and when retyping. The *Articles* check flags `il-ċens` → `iċ-ċens`, `f'il-` → `fil-` and
  leftover articles for one-click fixing
- **Name consistency**: The *Iċċekkja* tab finds names spelled more than one way ("Ġużeppi" / "Guzeppi") and
  fixes them all at once; plus find & replace
- **Styles & animation**: 3 presets shown as animated tiles — Dinamiku (default: up to 5 words per caption, the caption's keyword big in the accent colour with small light words above and below it, all in one place at 64 % of the height; every word rises into place, *Jitla'*; *Kelma kbira* and, off by default, *Dawwar il-pożizzjoni* under *Pożizzjoni* in the *Stil* tab; the keyword is the one marked with `K`, else the longest word), Pillola (coloured box behind the spoken word) and Klassiku (plain, no animation) — built from layers you can change: entry (fade, slide, pop), word effect
  (karaoke, coloured word, box behind the word, pop, bounce, Jitla' (rise), word by word, one word at a time), keyword emphasis,
  weight, colours, outline/shadow/glow/box, position and alignment. Montserrat (4 weights) is the only font, bundled with full Maltese support, so the
  preview matches the export. Reel (9:16) and wide videos keep text inside Instagram/Facebook safe areas (G shows
  them). An end card (closing text on a black frame after the video), suggested keywords, saved looks (shareable as `.bstyle` files) and an optional corner logo
- **Export**: `.srt` (Cmd/Ctrl+S saves next to the video), styled `.ass`, an MP4 with the subtitles burned in, or a
  transparent ProRes 4444 `.mov` with just the subtitles to lay over any edit. Exports use the bundled ffmpeg (libass)
  and can be cancelled
- **Words per caption**: the slider in *Stil → Aqsam mill-ġdid* re-splits when you let go and uses that value as a maximum. It also respects line capacity, pauses, sentence ends and speaker changes; set *Lines* to 2 or reduce text size for more room
- **Side panel**: always beside the video (it never covers the list); *Stil* shows the scope toggle, the preset tiles and the everyday controls (*Size*, *Fejn*, the colours, *Kelma mitkellma*, *Keywords*); the rest is folded into *Aktar test*, *Pożizzjoni*, *End card u logo* and *Aqsam mill-ġdid*, and the look actions (*Save style*, *Import…*, *Export…*) are at the bottom. The open tab and the open sections are remembered. The whole editor is in Maltese (technical words such as SRT, ASS, MP4, MOV and Timeline stay in English)
- **Remembers**: the folder of your last export, your last tool and your last calendar view
- **Resume**: Edits autosave; dropping the same file again (or picking it from *Recent*, where each entry can be deleted) continues where you left off
- **Local GPU transcription**: MLX Whisper on Apple Silicon; faster-whisper (CTranslate2) on an NVIDIA GPU with CUDA on Windows (CPU fallback)
- **Language support**: Maltese, English, Italian or automatic detection, selected for each request (the installed model determines recognition quality)
- **Menus**: the top bar has *Proġett* (open, Import SRT, Save project, with or without media). The language (*Lingwa*) is chosen on the drop screen and in the re-transcribe dialog; in the editor it shows in the line under the file name. There is no *Għodda* menu: checking is the *Iċċekkja* tab (Export runs the same checks) and *Erġa' traskrivi passaġġ* is the ↻ button on the selected subtitle row. Only one menu is open at a time and menus stay inside the window
- **Passage repair**: Retranscribe a chosen source-time range, compare the text and accept it as one undoable edit; corrections outside the range remain
- **Import and review**: Import timed SRT cues; review confidence, readability, name and article warnings
- **Durable projects**: Native atomic autosave, `.banditur` import/export (references or included media), and relink missing source files. Old localStorage sessions migrate only after a successful native save

### Desktop: Murtali — fireworks → one video and a Reel

Video → **Murtali** (the second tab above the screen; sidebar → Video → Murtali). Traskrittura is unchanged.
- **Open**: drop or pick an `.mp4` / `.mov` / `.m4v`, or reopen a *Riċenti* project. The **sound** says where: bangs and crackle are impulsive, band music, bells and crowd are not; shell bursts are bass-heavy, voices are not. The **light** confirms it: the picture is also read (10 frames/s at 32×18 grey, so it is quick even for 4K, though it does decode the video once) and a sound counts only when the picture brightened in the seconds before it, so wind on the microphone, which lights nothing, is ignored. The *Dawl* tick turns the light check off (daytime shows, or when it misses faint distant bursts); a project saved before light existed reads the picture once when it is reopened. A quiet clip with no audio track is refused ("Dan il-video m'għandux ħoss").
- **Review**: each display becomes an item. *Sensittività* and *Distanza* (qrib / medju / il-bogħod) re-segment instantly; the sound reaches the camera 1–3 s after the burst is seen, so items start 1.5 / 3 / 4.5 s before the first bang and end 1 s after the last. Timeline: waveform, sound-activity line, items over dimmed dead time; drag an edge to trim, `B` split, `J` join, `Delete` drop, `I` / `O` mark a new item, `R` add to / remove from the Reel and `H` hide from / show in the full video (both act on the item under the playhead, else the selected one; also buttons beside the preview), `Space`, `←` `→` ±1 s, `Shift` + `←` `→` jump to the previous / next firework (← first goes back to the start of the current one), `+` `−` zoom, `⌘Z` / `⇧⌘Z`. Edited and hand-made items are never overwritten when detection runs again. *Ara kollox* plays the kept items back to back.
- **Exports** (always the clip's own sound, 0.3 s audio crossfade at every cut, loudness normalised to −14 LUFS; no music, no length limit): **Video sħiħ 16:9** (every kept item in time order; 1920×1080, or 3840×2160 for a 4K source unless *1080p* is ticked; other shapes are fitted over a blurred copy of themselves) and **Reel 9:16** (1080×1920 from the items added with `R`, in the order of the Reel strip; there is no separate list of items — the timeline is the list). The Reel counter guides toward 6–7 (amber outside, never blocking); *Agħżel l-aqwa 7* pre-ticks the 7 loudest. Each Reel item has a full-height 9:16 window, centred at first; drag it over the preview to aim it (*mhux immirat* marks the ones you have not), *L-istess għal kollha* copies one position to the rest. After an export: *Iftaħ* or *Uża fi Skeda*.
- **LUT**: one fixed LUT (Sony S-Log3/S-Gamut3.Cine → Rec.709 Type A, `sidecar/murtali.cube`) is built into the engine and applied automatically to the thumbnails and both exports, on the source pixels before crop and scale. There is no picker, no strength and no preview toggle; to change the look replace that file (the engine is rebuilt because `sidecar/` is fingerprinted, and the thumbnail cache key hashes the file). `sidecar/lut.py` copies it into the job's work folder as `lut.cube` and ffmpeg runs there, so it behaves the same on the Mac and Windows.
- Projects (`kind: "fireworks"`) autosave into the native project store with the measured curves, so reopening never re-analyses unless the file changed (size + modification time).

### Desktop: Awdjo — clean speech, a new file next to the original

Video → **Awdjo** (the third tab above the screen; sidebar → Video → Awdjo, `⌘K` → *Awdjo*). Nothing else: no Resolve integration, no relink.
- **Add**: drop or pick one or more videos (MOV, MP4, M4V, MXF, MKV, AVI, MTS… ; sound-only WAV, MP3, M4A, FLAC… also work and give a WAV). They form a queue; *Ibda* runs it **one file at a time**, with a progress bar per file, *Ikkanċella* (stops the file and the rest of the queue; the partial file is deleted) and the Maltese error under a failed row. *Erġa' pprova l-falliti* and *Neħħi l-lesti* tidy the list.
- **Qawwa** (strength, default 100 %) is a wet/dry mix with the original sound; it is remembered.
- **Per file**: the first audio stream is read with ffmpeg, one channel at a time (mono stays mono, stereo is two passes, 5.1 is six), at the file's own rate when the model supports it (8, 16, 22.05, 24, 32, 44.1, 48 kHz), else 48 kHz. Each channel is enhanced in 2.5 s chunks with 50 % overlap and a Hann cross-fade (RE-USE was trained on clips under 10 s), mixed with the original by *Qawwa*, and written to a **new file next to the original**: `<name> (nadif).<ext>`, then ` 2`, ` 3`… when that exists. The original is never modified and an existing file is never overwritten (the sidecar writes `<name>.partial` and renames it at the end).
- **Output**: the picture is copied (`-c:v copy`, no re-encode) and tags, chapters, the video's timecode and the audio stream's tags are kept (`-map_metadata 0`, `use_metadata_tags`). **MOV and MXF → PCM 24-bit; MP4 and M4V → AAC 320 kbps** (MP4 cannot carry PCM reliably); any other container → MOV with PCM; sound-only input → WAV 24-bit. MXF audio is always 48 kHz. The new sound has exactly the original's number of samples. Only the first audio stream is cleaned and copied; other audio streams, subtitle tracks and data tracks are not carried over.
- **Done row**: the output's name and the time it took, *Uri fil-Finder*, and *Qabbel* — 6 s of the original then 6 s of the clean file from the middle of the clip (webview `<audio>`; AAC/PCM-in-MOV play in WKWebView, an odd file may not: open it in Finder instead).
- **The model** (NVIDIA NemotronLabs RE-USE, 9.6 M parameters, 38.6 MB) is not in the app: the screen offers *Niżżel il-model* the first time, and Settings → Aġġornamenti shows *Awdjo model* with download and remove (`models.rs`, from the `models-v1` GitHub release). It lives in `<app data>/models/nemotron-reuse/`. See Configuration → Awdjo model and licences.
- Runs in the transcription engine (`transcribe --awdjo`), so it needs an engine built with this feature (*Aġġorna l-engine* otherwise) and the Apple GPU (MLX/Metal). It never starts or waits for the Whisper worker; one Awdjo file at a time. The Studio job list and Home's *Issa* list show running / failed / interrupted Awdjo files like the other tools.

### Desktop: Ordna — camera bins and sync for DaVinci Resolve

Open **Video → Ordna**. Each camera has a named bin. Choose *Żid hawn* for the destination and import video files or folders. Use *Żid kamera* for another camera. Optional automatic grouping uses format, model, name and overlap to suggest bins. Check the assignments, especially if two cameras share recording settings.

- Select *Referenza* for the camera that defines Main. Other bins supply Secondary. Move a clip using its camera selector or check B-roll to exclude it from matching. The reference timeline snaps file splits within 1.5 seconds together.
- Press *Qabbel bil-ħoss biss*. Ordna builds a searchable index of Main once per job and compares each eligible Secondary clip with the entire reference. It samples several excerpts and checks competing peaks before refining positions with the waveform. Secondary timestamps never determine a search or placement. The interface checks for the matching engine response before accepting placements.
- Review matched clips in the preview and use ±1 frame controls for fine adjustments. A warning flags numbered filenames that appear out of order. Unmatched clips stay listed in *Mhux imqabbla* (you can retry them) and are written to the end of the B-roll timeline on export. You can retry one or all. Changing reference coverage clears prior placements and adjustments.
- Sony XML sidecars provide extra device and timestamp information. Without a usable recording time, Ordna uses modification time minus duration (marked with an asterisk).

- The file's own start timecode (when it has one, drop-frame included) is written as the start of its asset and clip, because DaVinci matches media by it; a file that starts at 10:23:45:12 declared as starting at 0 is a file it cannot find. Lengths are whole frames of the file's own rate, the sound's channel count is the file's (the FX3's four, not a stereo guess), and the format names carry the rate.
- The Sony card's proxy files (`PRIVATE/M4ROOT/SUB/C0001S03.MP4`) are skipped. *Ikkopja rapport* (above the list) copies a text with every clip's role, start, format and sound answer, for a bug report.

- *Ikteb għal DaVinci* writes Main + Secondary and B-roll as separate FCPXML 1.9 timelines to the chosen folder. Each secondary camera has a consistent lane across reference splits, with extra lanes for overlaps. Empty timelines are skipped and existing files are preserved. The XML references the original media in place.
- Runs in the transcription engine (`transcribe --footage`), so it needs an engine with this feature (*Aġġorna l-engine* otherwise); it never starts the Whisper worker and needs no model.
### Desktop: Isfond — remove the backdrop, keep the dust

Studio → **Isfond** (`⌘K` → *Isfond*). For shots on one plain backdrop (the cannoli on red). An ordinary background remover keeps only what its network calls the subject and throws loose specks away; this tool keeps them.

- **Two passes, laid over each other.** (1) ISNet "general use" gives a soft alpha for the main object. (2) The backdrop's colour is measured all over the photo (the dark end, 15–45 %, of what the network calls background, per cell of a coarse grid and away from the subject's edge: dust only lightens, so a floor half covered in sugar still gives the true dark red; fades, vignettes and shadows are followed), and every pixel is asked how much **white** is mixed into the backdrop there (`u`, 0–1). Dust alpha is that share itself, switched on smoothly above the backdrop's own scatter, and its colour is white, so a faint speck is semi-transparent white and dark backdrop texture is never kept (dust only lightens). The subject alpha is multiplied by a gate: a pixel that is just backdrop (a gap the network filled in, between the pastry and the ribbon) stays clear. The result is `alpha = max(subject, dust)`; the subject's partly transparent edge is un-mixed from the backdrop (`F = (P − (1 − α)·B) / α`), so it sits on any colour without a red halo.
- **Trab** (0–100, default 60, remembered) sets the threshold: 0 keeps the subject only; more keeps smaller and fainter specks, and starts to pick up backdrop noise. The preview (long side 1600 px) redraws when the slider stops moving; the network's answer is kept per photo (`<app data>/cutout/<key>.mask`, 1024×1024, pruned after 30 days), so a slider move redoes only the colour pass. *Fuq* shows the preview on checker squares, white, black or blue.
- **Issejvja** writes the full-size file as a **new** `.png` next to the original (`<name> (bla isfond).png`, then ` 2`, ` 3`…; the original and an existing file are never touched); *Issejvja kollha* saves every photo not yet saved. One job at a time. Input: JPG, PNG, WEBP, TIFF, BMP (RAW through Album first); JPEG EXIF orientation is applied.
- **No backdrop found** (the subject fills the picture, or the network found nothing around it): the result is the subject only and the screen says so.
- **The model** (`isnet-general-use.onnx`, 179 MB, Apache-2.0) is downloaded once by the engine into `<app data>/models/` on first use (progress is part of the job, hash-checked); it runs on the same onnxruntime as the behind-speaker cut-out (CUDA on Windows when present, else CPU; if the card cannot open or run the network, the job moves to the CPU once instead of failing), so the screen is gated by the `matte` capability. Runs as `transcribe --cutout` (*Aġġorna l-engine* with an older engine).
- **Limits.** Works best on one plain backdrop; a patterned floor, a backdrop of several colours or dust bigger than about 1/60 of the photo's width (it counts as backdrop) is not handled. Dark specks are not kept (by design: dark backdrop texture would come with them); coloured crumbs only as far as they are lighter than the backdrop. A very dark pastry edge can turn slightly translucent (the gate). Estimated by test pictures, not yet tuned on real shots: the thresholds (`thresholds()` in `sidecar/cutout.py`) are starting values.

### Desktop: Posts (post maker)

For posts that repeat with only a name and a photo changing:

- **Templates**: a transparent 1080-wide square (1080), portrait (1350) or Story (1920) overlay PNG (exported from Photoshop) plus one or two text boxes, made in the built-in template editor; stored in the app-data folder
- **Making a post**: pick a template, drop in the portrait, drag / scroll / use the slider to place it behind the overlay (hold `H` to see the photo alone), type the name — it shrinks or wraps to fit its box and Maltese letters (ħ ġ ċ ż) are capitalised correctly
- **Output**: *Esporta…* saves a JPG in the selected format
- **Production**: Brand name/colour/logo and starter templates, portable `.btemplate` packs, captions with `[ISEM]`, names/CSV plus selected photos in matching order, row previews/placement review, text-fit and resolution warnings, batch JPG or draft output, and cancellation between rows
- **Projects**: Atomic native autosave, new/resume, `.banditur` export/import with optional media; existing 4:5 templates keep their coordinates

### Desktop: YouTube Download

Download media from a YouTube URL into a chosen folder:

- **One field**: paste a YouTube link (the button says *Niżżel*) or type a song name (*Fittex*; Enter does the same). A search runs `yt-dlp` `ytsearch5:` through the `yt_search` command (no API key, top 5): each hit shows thumbnail, length, title, channel, ↗ (open in the browser) and *Niżżel MP3/MP4* following the format toggle; the button turns into the row's progress and then *✓ Iftaħ*, and the download joins the same queue. The last query and hits are kept only while the app is open
- **Two formats**: *Video (MP4)* (best video+audio, remuxed to mp4) or *Awdjo (MP3)* (extracted audio at 192 kbps); the last choice is remembered
- **Live progress**: Real-time download percentage and a conversion/merge indicator
- **Powered by `yt-dlp`**: The app keeps its own copy (nightly, updated daily and again whenever YouTube breaks it); the engine's ffmpeg does the MP3 extraction / MP4 merge; Deno solves YouTube's JavaScript challenge
- **Input validation**: Accepts only http(s) YouTube links into an existing output folder
- **Jobs and handoffs**: Queue, cancel, retry or remove downloads. There is no history: the list holds only downloads still running, queued or failed (only those are remembered across launches); the last finished one stays above it with *Iftaħ il-file*, *Traskrivi* until closed. RAW and watermark jobs also queue and preserve completed files on retry

### Calendar (Kalendarju)

Events live on this computer while signed out (`src/views/kalendarju/`, `localStorage` key `banditur_calendar`, one calendar per profile); while signed in the Kalendarju reads and writes the own server's calendar (`src/views/kalendarju/server-store.js`, `/v1/admin/calendar/*`, the single profile `default`) and begins empty there — local data is not migrated (DECISIONS.md, 2026-12-15). There is no Google Calendar. Old Google events were not imported.

- **Views**: Month, week, day, list and *Kampanji*, built in-house (no calendar library)
- **Editing**: Create, edit, drag and delete events; click an empty slot to create one. An event has one time (or the whole day); there is no end time
- **Colour**: an event takes its campaign's colour (neutral grey with none); there are no colour labels any more (2026-12-06). Deleting an event, a planned post or a campaign happens at once with *Undo* in the toast
- **Repeats**: Daily, weekly, monthly or yearly with an interval and optional end date. Editing, moving or deleting a repeating event applies to the whole series
- **Malta clock**: `Europe/Malta` applies regardless of computer timezone; ambiguous/missing clock-change inputs are rejected
- **Event page**: clicking an event opens its page in the side panel: when and where, subtitle and post projects and Studio outputs made for it, and *Editja*. *Aħdem fuq dan l-avveniment* makes it the active event, so new Studio work links to it (Home shows a one-line reminder). Home and ⌘K open an event's page through `cal.focus`
- **Campaigns** (`kalendarju/campaigns.js`, `CampaignForm`, `CampaignPage`, `PlanView`): a named run of days (*Mill-* / *Sa*, inclusive) with a colour, a goal and a target of planned posts per week (0 = none). It is a category, not an event: it never draws a bar across the calendar (2026-12-07), it only colours its posts, filters the views and is listed in the side panel (and in the *Kampanji* tab, the one place that draws its run as a bar) (finished ones folded away). Events and planned posts are added to a campaign explicitly, whatever their date; new ones are pre-filled with the campaign when exactly one covers the day. The header's campaign menu (or *Biss* in the list) shows only that campaign's events and planned posts. Deleting a campaign keeps its events and planned posts, unlinked. The campaign page shows counts (planned / idea / abbozz / lest / ippubblikat / events), the **content mix** (*Taħlita*: planned posts by type, and per platform), **who is doing what** (open planned posts per person, with how many are late), each week against the target (scaled for part-weeks, orange when short), the empty days still ahead (each with *+ ippjana*) and its planned posts
- **Planned posts (slots)** (`SlotForm`): a post that is not made yet: title, day, optional time, **format** (*Poster | Video* buttons, stored as the type; `formatOf()` in `campaigns.js` also reads Reel/Vidjo as video and Avviż/Countdown/Sponsor/Grazzi as poster) and **type** (*Tip*: any other text, e.g. Countdown; no Story), **who prepares it** (*Min jagħmlu*, names already used are offered), **ready by** (*Lest sa*; empty = its own day), platforms (a plain list in `platforms.js`: nothing is published from the app), status *Idea → Abbozz → Lest → Skedat → Ippubblikat* (all set by hand: nothing is scheduled automatically; *Skedat* means handed to the scheduler and counts as prepared, like *Lest*), campaign, event, **Noti għall-maker** (`notes`: the brief for whoever makes the post), **Caption** (`caption`, ≤ 2200: the text that goes out) and **Fajl fuq id-Drive** (`media_url`, an https link, with an optional `media_name`; for now a pasted link, a picker needs the server). The post form lists the post's **to-dos** (see below). Home's *Issa* lists planned posts not yet *Lest* whose ready-by day is within 3 days or past (late ones in red); clicking one opens it in Kalendarju (`cal.focusSlot`). Posts are the main layer: **solid chips in the campaign's colour** (grey with none) with a poster (image) or video icon, a video as a pill and a poster square-cornered, a finished one faded, events quieter; a *Poster | Video* filter in the header (hides events while on, kept in `banditur_cal_format`); chips draggable like events; *Ippjana post* in the header or *+ Ippjana post għal dan il-jum*
- **Ready to schedule (frontend only)** (`kalendarju/scheduling.js`): a post is *Lest għall-iskeda* when it has a caption, a linked file and a platform (`missingForSchedule`); the form says what is missing, or when and where it would go out. `scheduleRequest()` builds what the server will get (`slotId`, `when` in Malta wall-clock, `platforms`, `caption`, `media` with kind from the format); a post without a time goes at **07:30** (`DEFAULT_POST_TIME`). There is no auto-schedule switch: a post with every field filled (caption, file, platform; it always has a day) and not yet *Skedat* / *Ippubblikat* is **queued** by itself (`isQueued()`; the form says *Fil-kju għall-iskeda* and the day panel shows a *Fil-kju* pill). Nothing is sent yet: `submitSchedule()` refuses until the own server exists, and is the one function to replace then (it will also move the status to *Skedat*) **Poste issa** (button at the right of the header, and in the post form once the post is ready): creates the post and would publish it at once (`postNowRequest`, `when: 'now'`); until the own server exists `submitSchedule` refuses, the post is saved and a message says it was not published. The header keeps *Post* and *Poste issa* on every tab (from To-do they switch to the calendar first); a divider sets the To-do tab apart from the calendar views.
- **To-do** (`kalendarju/todos.js`, `TodoView`, `TodoList`; rules `cleanTodo` in `shared/event-rules.js`, stored in `banditur_calendar` as `todos`): a task has a title, done, an optional due day, an optional owner and note, and **at most one link** to a planned post, an event or a campaign (none = *Ġenerali*). It is added where it belongs: a *To-do* list (add field, tick, remove) under a post in its form, on an event's page and on a campaign's page; a task for a post starts due on the post's ready-by day, for an event on its day. The Kalendarju tab **To-do** lists them all as Tard / Illum / Din il-ġimgħa / Aktar tard / Lesti, each row naming what it is for in its campaign colour (click it to open the post, event or campaign in the calendar), with an add row (link menu, due day, owner) and an owner filter. Post chips and the day panel show `☐ n` while a post has open tasks; Home's *Issa* lists tasks due today or late. Deleting a post, event or campaign leaves its tasks as general ones. Up to 5000 per profile. The reference backend has no to-dos yet
- **Kampanji view** (`PlanView`): 13 weeks from the start of the month, one row per campaign: its bar, its planned posts per week against the target, a dot on every empty day ahead; the bottom row is the profile's planned posts per week. Click a week to open it in the week view
- **Empty days and counts**: a day counts as busy when it has one of the campaign's planned posts (any status, Ippubblikat too). In the month view an orange dot marks an empty day from today on, inside a campaign, in a week still below the campaign's target (no target, no dots)
- **Storage**: up to 5000 events, 200 campaigns and 5000 planned posts; older saves without campaigns open as empty. Times are stored as Malta wall-clock strings. Validation is the pure `shared/event-rules.js`, imported by the desktop and the reference backend (with `task-rules.js` and `malta-time.js`). A save puts the row the store answered with into the lists on screen (`calendar.svelte.js` `put()`); a removal re-reads the lists because it unlinks other rows, and a refused save (409) shows the newer row the store sends along. The store parses its document once per distinct stored text and hands out copies

### Brand guide (Admin)
Tabs at the top: **Soċjetà** (the main brand, with a second row for its seasonal sub-brands) and one per committee (Żgħażagħ and Armar to start). In *Biddel* you can add, rename and remove committees and seasons. A season shows Soċjetà's content, marked *Minn Soċjetà*, wherever it has none of its own; a committee starts empty. Signed out, sub-brands are kept on this computer. Signed in, they are the server's (`/v1/admin/brand-guides`, `views/brand/server-subs.js`), so every user sees the same ones; the first time a computer signs in, the sub-brands kept on it that the server lacks (same kind and name) are uploaded once, and the local copy is left untouched. A save sends the revision it read; if someone else saved first the server's copy is shown and the edit is not applied.

One page for the committee's brand (Admin → Brand guide, also ⌘K): **logos** (a variant each, with *Niżżel*), **colours** (click copies the hex; RGB shown; the Kalendarju campaign colours listed below, read-only), **fonts** with a live sample, **daqsijiet** (post, square, Story/Reel, link, thumbnail; click copies "1080x1350"), **templates** for posters and videos, a **LUT folder** download, **ton u captions** (voice, rules, hashtags, copyable example captions) and **agħmel / tagħmilx**. *Biddel* edits a draft, *Issejvja* stores it per profile on this computer. The files stay on Google Drive: each logo, template, font and the LUT folder holds a **pasted Drive share link** that the app opens in the browser (other hosts are refused). For a file shared as "anyone with the link" a thumbnail is tried and a plain card shown when Drive refuses. The shipped content is placeholder (the app's own colours, Inter) until the real brand is entered. It has no link to Murtali, which keeps its one built-in LUT. Why links and not an integration: DECISIONS.md 2026-12-07. While signed in to the own server the view instead reads `GET /v1/admin/brand-guide` and saves edits with `PUT` (partial + revision; a 409 reloads the server copy and lets the user re-apply); the server document carries colours, fonts, logos keyed by a media-library id and one `notes` text, so while signed in the daqsijiet/templates/LUT/tone/do-don't sections are replaced by the notes card and a logo cannot be added from here (it needs the media library). The mapping is pure in `brand/server-brand.js` (`fromGuide` / `toPutBody`, tested in `server-brand.test.mjs`).

### Pjana (Xogħol boards)

Boards of work for each profile: **Pjana**, a page of the Admin group (key `2`, ⌘K *Pjana*; named Xogħol until 2026-12-07, the view id `xoghol` and the storage keys keep that name), with the Board / Gantt switch. Not the To-do tab: that is Kalendarju's task list (see Calendar → To-do). While signed in to the own server (Settings → **Server**) the boards live on the server (one `default` profile) and start empty — the local data is never migrated; signed out they are kept on this computer in the app's local storage (`banditur_xoghol`) and work offline.

- **Boards**: none exist until someone makes one. Create as many as needed (up to 20 per profile), e.g. *Videos* or *Elementi*; switch with the tabs under the title (←/→ between tabs). The ⌄ next to the selected tab renames, moves or deletes it (deleting removes its columns and cards, after confirmation). The last board is remembered per profile
- **Columns**: a new board starts with *Biex isir*, *Għaddej* and *Lest*; rename (click the title), add (up to 12 per board), move left/right, or delete an empty column (a board keeps at least one)
- **Cards**: a title plus optional checklist, notes, start and due dates (*Mill-* / *Sa meta*; the card shows the range) an optional **Budget** and **Spent so far** in euros (the card shows `€45.50 / €200`, red when over; the board header shows total Budget · Spent · Left/Over for the cards that have an amount) and one of six colour labels (Aħmar, Oranġjo, Isfar, Aħdar, Blu, Vjola). Each checklist step can also have its own dates, Budget and Spent (the calendar button on the step); step amounts are parts of the card's own amount and are not added to the totals. *Żid kompitu* at the bottom of a column adds one quickly (Enter adds another)
- **Moving**: drag a card within or between columns, or focus it and press `⌥` + arrow keys
- **Ticking**: checklist items can be ticked straight on the card; click the card to edit everything else (`⌘↵` saves)
- **Due dates** use Malta time: overdue cards are red, today amber, the next two days blue. Cards in a board's last column are treated as finished and never show as overdue
- **Another board**: the card dialog's *Board · Kolonna* list moves a card to any board of the profile
- **Gantt**: the *Board | Gantt* switch (top right, remembered) shows the same cards as bars on a calendar, grouped by column, zoomable between *Ġimgħat*, *Xhur* and *Sena* (a year or more at a glance), with today marked. Drag a bar to move it, drag its ends to change the start or due date (`←`/`→` on a focused bar moves it a day, `Shift` changes only the end); click a bar or name to open the card. A card with only a due date is a one-day bar; clicking the row of a card without dates gives it a week from that day. Each card's dated steps show as thin bars under it (the *Steps* button shows or hides them; drag them like cards), and amounts show on the rows, with a total per column. You can add from the chart: *+ Kompitu* in a column header makes a card with a week from today, and the **+** on a card's row adds a step. *PNG* / *PDF* save the board's dated cards and steps as a picture or a PDF that is always one A4 page (landscape for wide charts, portrait for tall ones, scaled to fit; always light)

### Profiles

There is no profile switcher any more (2026-11-29). Xogħol, Kalendarju, projects and the Posts brand are still stored per profile id, and the app opens the profile that was last in use (`banditur_profile_id`, else the first in the seeded list, else `main`). Data saved under other profiles stays on this Mac, untouched and hidden. `lib/profiles.js` still seeds the list at start-up (from the ids found in the stored data), so `app.profileId` resolves the same way as before; it is tested in `profiles.test.mjs`.

---

## Project documentation

All four documents are tracked in Git:
- `README.md` — features, setup, build, and the Technical reference (module maps, data flows, API, build internals).
- `AGENTS.md` — short guide for coding agents: commands, where code lives, conventions, gotchas.
- `RELEASE.md` — release runbook: tag → GitHub Actions builds the release → every Mac updates from Settings.
- `DECISIONS.md` — product/architecture rationale, including superseded decisions.

## Current limitations

- Signed out the app is local-only: the planning data lives on this computer, there is no scheduling or publishing and no Google Drive access; planned posts in Kalendarju are a planning aid with a status you set by hand. The own server (DECISIONS.md, 2026-11-27) is partly built (2026-12-15): the app signs in to it (Settings → **Server**, a staff account) and reads its `/v1/meta`; while signed in the Kalendarju reads and writes the server's calendar and Pjana's boards live on the server — both begin empty there, and the local data stays on this computer, unmigrated — while nothing is scheduled or published from the app yet. While signed in, a finished post file can be uploaded to the server media library (Posts → *Fajl tal-post*, resumable chunked upload); the pasted-link behaviour is unchanged. While signed in the Brand view reads and saves the server's brand guide, the Watermarks modal lists the server's watermark packs (zip uploads to `/v1/admin/watermark-packs`; the local `.bwpack` packs stay on disk untouched), Settings → Server shows the website's publish status (display-only, no rebuild button). Settings → Server → *Kontijiet soċjali* (`views/settings/SocialCard.svelte`, pure `social.js`) lists the Soċjetà accounts the administrator connected on the server's admin website and the person's own Facebook / Instagram / TikTok accounts; *Qabbad* asks the server for a sign-in address (`POST /v1/admin/social/link`), opens it in the browser and polls until the server has the token (tokens never reach the app; Meta then offers the pages to choose); personal accounts are visible only to their owner. A Facebook page can also be added with a pasted token (*Qabbad b’ċavetta*: token, page id, optional Instagram id; `POST /v1/admin/social/accounts/paste`; the server checks it with Meta and never returns it), and the card lists the Maltese steps for getting the token from Meta's developer tools. *Poste issa* in Kalendarju (the header button and the post form's action) saves the post and, while signed in, opens `PostNowDialog.svelte`: the accounts that fit the post's channels (Facebook, Instagram, TikTok; the website has none) are listed, and the person ticks where to publish; each goes to `POST /v1/admin/social/posts` in turn (`postToAccounts` in `kalendarju/scheduling.js`; one failure does not stop the others). The file must be a direct https address (`isDirectMediaUrl`): Drive, Dropbox and similar sharing pages are refused because the platforms cannot download from them. TikTok needs a video and lands in the person's TikTok drafts. The status stays set by hand. Scheduling for later is not built (`submitSchedule` still refuses).
- Native subtitle/post projects live in the app-data folder; use portable export to move them (subtitle sources can be relinked). Reference-only exports require the source files to remain accessible; included media is capped at 2 GB per asset and project JSON at 16 MB. A Posts draft's pinned overlay always travels in the file (it is part of how the draft looks); a photo that has no file on disk travels only with *Esporta bil-media*; a photo that is a file on disk follows the same option as any other source.
- Album's culling limits (`cull.js`: 10 / 12 / 14 bits, blur 20 / 45 / 90, relative 40 %) are untested starting values, tuned only on synthetic images; the scan's brightness is measured on a ~1000 px decode, the run's on the resized output, so a photo near the dark limit may differ by a step.
- Photo cancellation stops between files/batches and batch-post cancellation between rows. Interrupted jobs remain visible and require an explicit retry.
- **Windows is untested on real hardware.** Everything compiles and passes in CI by design, but no Windows PC has run the app yet: the CUDA engine, WebView2 behaviour, the NSIS silent update and the release workflows are unverified (RELEASE.md → Windows checklist).
- **Maltese transcription on Windows** needs the CTranslate2 Maltese model (`maltese-whisper-ct2`), which is not uploaded to `models-v2` yet: until it is, Windows offers only the non-Maltese `large-v3` fallback and Traskrittura refuses Maltese. Its speed and quality against the Mac's MLX model are not measured.
- Awdjo on Windows runs RE-USE through ONNX Runtime: it matches the Mac's output closely on test clips (max difference ~7e-4, 61 dB; a harder clip 59 dB), but its speed on a GPU is unknown (60 sequential scans may be launch-bound; ~20 s per audio second on a 2-core CPU) and it is experimental.
- The Windows installer is unsigned: SmartScreen warns on a manual install.
- Automatic recognition and non-Maltese accuracy depend on the installed Whisper model. Release builds still omit the optional CTC aligner. Imported SRT word timings are estimated inside the original cue boundaries.
- Murtali finds fireworks by sound plus a light peak: a quiet ground show (fountains, no crackle) can be missed, a very distant burst may not light the picture enough (lower *Dawl* by raising *Sensittività*, or untick it), and loud band music beside the camera while a show lights the sky can still be picked up; add or delete items by hand. One clip per project in the screen (the data model already holds several `sources`). Detection defaults are a first guess, not yet tuned on real festa videos (DECISIONS.md).
- Ordna accepts video files. Automatic camera grouping is approximate. Clips under two seconds and clips without audio remain unmatched. Repetition, noise, limited overlap and long silent sections can prevent matching. Index memory grows with recorded duration. Validate XML imports in Resolve with the original media.
- Awdjo's results rest on NVIDIA's model: it can suppress a second speaker when voices overlap, only the first audio stream is processed (others, subtitles and data tracks are dropped), a long recording takes minutes (stereo twice as long; the model is run on 2.5 s chunks), and the audio of a file whose audio stream starts later than the container is shifted by the container's start offset only. The audio-start offset and MXF output were only checked with synthetic clips.

---

## Watermark Packs

Watermarks are **not bundled** with the app. They live in installed packs under the app-data folder
(macOS: `~/Library/Application Support/app.banditur.desktop/watermarks/<pack-id>/`; Windows: `%APPDATA%\app.banditur.desktop\watermarks\<pack-id>\`), so adding or removing
a photographer never needs a rebuild and survives app updates.

Manage them from **Settings → Watermarks** (the buttons *Watermark wieħed*, *Ħafna f'daqqa* and *Manage watermarks*) or **Album → Manage watermarks**:
- **Import pack (.bwpack)** — install/update a `.bwpack` (or `.zip`) file (inside *Manage watermarks*)
- **Ħafna f'daqqa** (*Add many*) — build a whole pack at once: choose all the PNGs in one go (⌘A in the file dialog), check the list (names come from the file names or their folder; portrait/landscape is detected from the picture size; wrong ratios, duplicates and failures are flagged per row), pick or name the pack and press Add. Optionally saves a `.bwpack` to send to others
- **Watermark wieħed** (*one watermark*) — add a single photographer to an existing pack (or a new pack) from PNGs; bumps the pack version. Saving checks each PNG: transparent background and 3:2 / 2:3 within 1%; a refused file is reported with the reason (the bulk screen flags the same ratio per row)
- **Export** — save an installed pack as a `.bwpack` to send to other members
- **Ħassar** / **✕** — delete a whole pack or one watermark

While signed in to the own server, the modal lists the server's packs instead (`GET /v1/admin/watermark-packs`, highest version of each name): *Żid pack (zip)* uploads a zip with a `manifest.json` (name + whole-number version) to `POST /v1/admin/watermark-packs` with a fresh `Idempotency-Key` per upload — a version conflict names the stored version in Maltese; *Niżżel* downloads the zip through `/:id/download`; *Ħassar* deletes with the same confirmation. The local `.bwpack` packs stay on disk untouched and remain the signed-out behaviour; the two formats are different (the server manifest lists every file with its size, the local one lists watermarks). Pure calls in `marka/server-packs.js` (`server-packs.test.mjs`, mocked fetch).

**Album cover** (same Settings section, under the packs): *Agħżel overlay…* picks a square PNG (ideally 1080 × 1080 with transparency; other square sizes are scaled), checks it and copies it to `<app data>/album-cover/overlay.png` (`album_overlay_get` / `album_overlay_set` / `album_overlay_clear`, `album_cover.rs`: only that one file is ever written, PNG only, square, 64–8192 px, ≤ 40 MB); a thumbnail and *Neħħi*. The cover's text style is kept in `localStorage` `banditur_album_text` (`{ pos: top|middle|bottom, color, size: S|M|L }`, default bottom / white / M; title sizes 64 / 88 / 120 px at most). State in `views/ritratti/album.svelte.js`.

A pack is a `.bwpack` file — a plain zip laid out as:

```
Banditur.bwpack
├── manifest.json
├── jacques-xuereb/
│   ├── portrait.png
│   └── landscape.png
└── celine-debono/
    └── landscape.png
```

```json
{
  "format": "banditur-watermark-pack",
  "formatVersion": 1,
  "id": "banditur",
  "name": "Banditur",
  "version": 1,
  "watermarks": [
    { "id": "jacques-xuereb", "name": "Jacques Xuereb" },
    { "id": "celine-debono",  "name": "Celine Debono" }
  ]
}
```

Rules (enforced on import; a failing pack is rejected with nothing installed):
- `format` must be `banditur-watermark-pack`, `formatVersion` must be `1`
- Pack and watermark `id`s: lowercase `a-z`, `0-9` and single `-` (they become folder names); `name`s are free text (≤ 80 chars)
- Each watermark needs `<id>/portrait.png` and/or `<id>/landscape.png` (at least one); other files are ignored
- PNGs must have an alpha channel, portrait taller than wide, landscape wider than tall, **3:2 / 2:3** proportion (e.g. 6000×4000), ≤ 12000 px per side
- A zip whose contents sit inside one top-level folder (macOS "Compress") is accepted too
- Importing a pack whose `id` is already installed replaces it (the app asks first, showing old vs new `version`)

To build a pack from a folder of `<Name>/{portrait,landscape}.png` sub-folders (the old bundled layout):

```bash
python3 scripts/make-watermark-pack.py src-tauri/watermarks --name "Banditur" --id banditur --out watermark-packs/Banditur.bwpack
```

The overlay is stretched to each photo's exact size, which is why packs must be 3:2 / 2:3 — photos of a
different proportion (e.g. 4:3 phone shots) still get a slightly stretched watermark.

### Pack internals

<details>
<summary>Show pack internals</summary>


- An installed pack folder has the same layout as a `.bwpack` zip: `manifest.json` + `<watermark-id>/{portrait,landscape}.png`. Format spec and rules: README → "Watermark Packs"; code: `src-tauri/src/wm_pack.rs` (pure, no Tauri types, has unit tests: `cargo test --lib wm_pack`)
- **Add many…** (Marki modal → `wm-bulk-modal`; `src/wm-bulk.js` + `wm-bulk.test.mjs`): one multi-select PNG dialog; `groupWatermarks()` builds one row per photographer (`nameFromPath()` strips portrait/landscape words, falls back to the parent folder, Title-Cases `jacques-xuereb`; orientation from the picture size, loaded through the asset protocol, else from a word in the file name; ratio must be 3:2 / 2:3 within 2%). The *Add* button calls the existing `add_watermark` once per row (first row creates the pack, the rest reuse its id; each call bumps the pack version), shows per-row success/errors, and can then call `export_watermark_pack`. No Rust changes
- Import validates fully in memory (manifest, ids, PNG signature/alpha/orientation/3:2 ratio, zip-slip, size caps), then writes to a `.staging-*` folder and renames into place, so a failed import never leaves a partial pack. Folders starting with `.` are ignored by `list_packs`
- Manifest writes are atomic (temp file + rename); `add_watermark`/`remove_watermark` bump `version` so re-exported packs supersede older copies
- `src-tauri/watermarks/` is now only the source for the default `Banditur.bwpack`, built with `scripts/make-watermark-pack.py` (it is no longer in `bundle.resources`)

</details>


---

## Configuration

### Environment Variables

| Variable | Default | Options | Purpose |
|----------|---------|---------|---------|
| `WHISPER_LANG` | `mt` | `en`, `fr`, `es`, `mt`, etc. | Transcription language code |
| `BANDITUR_MODEL_PATH` | — | Path (CT2 folder on Windows, MLX folder or HF repo on the Mac) | Model location the app gives the engine (always set; overrides the default). `MLX_MODEL_PATH` is the older name and still works on the Mac |
| `BANDITUR_ASR` | `mlx` on macOS, `ct2` elsewhere | `mlx`, `ct2` | Force the transcription backend |
| `BANDITUR_AWDJO` | `mlx` on macOS, `onnx` elsewhere | `mlx`, `onnx` | Force the Awdjo backend |
| `BANDITUR_VAD` | off | `1` | Turn on faster-whisper's voice-activity filter (Windows backend) |
| `BANDITUR_COMPONENTS_DIR` | per platform | Path | Where the engine, interface and installer staging live |
| `FORCE_ALIGN` | enabled when available | `0`, `false`, `no` to disable | Optional Maltese CTC timing refinement in development |

Example:
```bash
WHISPER_LANG=en npm run tauri dev
```

### Own server

The app's only server connection is to the own kazin API (the return begun 2026-12-15; DECISIONS.md, 2026-12-15). The API base URL is set in Settings → **Server** (stored as `banditur_server_url` in localStorage; the built-in default is `https://api.stcatherineband.org.mt`, so no setup is needed; an empty value goes back to it). A sign-in's session token is stored as `banditur_server_session` and removed on sign-out; the app holds no API keys. Signed out, no server request is made until the person signs in or creates an account (start-up restores a stored token and reads `/v1/meta` only when a session exists).

### Transcription Models

On the Mac, uses a pre-trained **Maltese-optimized MLX Whisper model**, downloaded on demand from the `models-v1` GitHub release into `<app data>/models/maltese-whisper/` (Traskrittura offers the download when it is missing; Settings → Komponenti too). The search order is `MLX_MODEL_PATH`, that folder (when both files have their exact size), the copy `npm run build:local` installs in the components folder (shown as "installat (kopja lokali)"), the app bundle (older builds), the project checkout (`mlx-maltese-whisper-4bit/`, gitignored). Maltese transcription refuses to start while none exists (otherwise the engine would fall back to the non-Maltese Whisper model).

On **Windows** the Maltese Whisper is a ready **CTranslate2** model (`maltese-whisper-ct2`: `config.json`, `vocabulary.json`, `tokenizer.json`, `README.md` (the model card, with the licence), `model.bin`), released as `models-v2` and downloaded into `%LOCALAPPDATA%\app.banditur.desktop\models\maltese-whisper-ct2\`; the engine runs it with faster-whisper on CUDA (float16, beam 5, VAD off), falling back to CPU int8 when CUDA cannot start. `model.bin` (3.09 GB) is above GitHub's 2 GiB asset limit, so it is published in parts and the app joins and checks them (Native layer → models). Published with `scripts/upload-models.mjs` (RELEASE.md → Models). Until it is published, Windows has only faster-whisper's non-Maltese `large-v3`.

When the optional alignment dependencies are available in development, Banditur uses
`carlosdanielhernandezmena/wav2vec2-large-xlsr-53-maltese-64h` to force-align
each recognised word with the audio. This improves subtitle timing locally; the
alignment model is downloaded from Hugging Face on its first use. Set
`FORCE_ALIGN=0` to retain Whisper's original timestamp estimates.

> **Release builds:** the packaged transcription sidecar leaves out PyTorch to stay small, so this
> alignment pass only runs in dev (`npm run tauri dev`). Release builds skip it and use Whisper's own
> word timings.

> The MASRI alignment model and its CTC aligner dependency are non-commercial
> licensed. This configuration must not be used in a commercial release without
> the appropriate permissions.

#### Model sources

- **Maltese Whisper, Windows**: [`carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h-ct2`](https://huggingface.co/carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h-ct2), CC-BY-4.0 (a CTranslate2 conversion of Whisper large fine-tuned on MASRI Maltese data). Credit: Carlos Daniel Hernández Mena, MASRI Project, University of Malta. Mirrored in `models-v2` with `model.bin` split in parts; `tokenizer.json` comes from `openai/whisper-tiny`; the default 80-mel feature extractor is right for it.
- **Maltese Whisper, Mac**: the source of the Mac model was never recorded (a Whisper large v1/v2 shape: 80 mels, vocabulary 51865); most likely the same fine-tune (`carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h`). `scripts/verify-model-source.py` can confirm it (RELEASE.md → Models).
- **Non-Maltese fallback**: Mac [`mlx-community/whisper-large-v3-mlx`](https://huggingface.co/mlx-community/whisper-large-v3-mlx); Windows faster-whisper's `large-v3`, downloaded by faster-whisper itself.
- **MASRI alignment** (development only): [`carlosdanielhernandezmena/wav2vec2-large-xlsr-53-maltese-64h`](https://huggingface.co/carlosdanielhernandezmena/wav2vec2-large-xlsr-53-maltese-64h).
- **Awdjo**: NVIDIA's original [`nvidia/NVIDIA-NemotronLabs-RE-USE`](https://huggingface.co/nvidia/NVIDIA-NemotronLabs-RE-USE), mirrored in our `models-v1` release; Windows uses our ONNX export of the same weights (`models-v2`).
- **Person cut-out** (*Wara l-ispeaker*): [`u2net_human_seg.onnx`](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx).
- **Isfond subject cut-out**: [`isnet-general-use.onnx`](https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx) (rembg's copy of the DIS project's ISNet, Apache-2.0; 178,648,008 bytes, SHA-256 `60920e99…964a`).

#### Awdjo model and licences

Awdjo uses **`nvidia/NVIDIA-NemotronLabs-RE-USE`** (OpenMDW-1.1: commercial use allowed, no restriction on the audio it produces). The older `nvidia/RE-USE` checkpoint is non-commercial (NSCLv1) and must not be used. The weights (`model.safetensors`, `config.json`, NVIDIA's `LICENSE`; 38.6 MB) are copies of NVIDIA's files, published once by `scripts/upload-models.sh` in the `models-v1` GitHub release of this repository (so the app never needs Hugging Face) and downloaded by `models.rs` (`platform::download`) into `<app data>/models/nemotron-reuse/` (outside the repo and outside `components/`, so `build:local` never touches them); a download is accepted only when every file has the size and SHA-256 listed in `src-tauri/models.json`. The network code is vendored in `sidecar/reuse_mlx/` from [mlx-audio](https://github.com/Blaizzy/mlx-audio) (`mlx_audio/sts/models/nemotron_reuse`, MIT, © 2024 Prince Canuma; commit `93cfb9ff82c1`) with NVIDIA's copyright and SPDX headers kept; `LICENSE-mlx-audio.txt` and `NOTICE-NVIDIA.txt` sit beside it and are bundled into the engine (both platforms). On Windows the model is an ONNX graph built from NVIDIA's safetensors by `scripts/export-reuse-onnx.py` (no torch; opset 17; one ONNX `Scan` per bidirectional Mamba block), published as `nemotron-reuse-onnx` in `models-v2` (38.9 MB) with NVIDIA's `LICENSE`, and run by `sidecar/reuse_onnx/` (numpy + onnxruntime, CUDA provider then CPU) with the same chunking. mlx-audio itself is **not** installed: it depends on `scipy` and `transformers`, which the release engine excludes; the vendored code needs only `mlx` and `numpy`, so the engine bundle grows by about 60 KB of Python. Third-party licences for Awdjo: NVIDIA RE-USE (OpenMDW-1.1), mlx-audio (MIT).

To use a different model, set `BANDITUR_MODEL_PATH`:
```bash
BANDITUR_MODEL_PATH=mlx-community/whisper-large-v3-mlx npm run tauri dev
```

### Subtitle fonts
- Montserrat is the only font family: `public/fonts/` holds SemiBold, Bold, ExtraBold and Black plus one shared licence, `OFL-Montserrat.txt`: served to the webview at `/fonts/…` (`@font-face` injected by `preview.js`) and shipped to the renderer as the Tauri resource `fonts/` (`bundle.resources`)
- The variable font is instanced to a single weight per file and renamed (e.g. "Montserrat ExtraBold") so libass and WebKit pick exactly the same face by family name
- Every font must pass `scripts/check-fonts.py` (Poppins and DM Serif Display were rejected for missing ħ / ġ / ċ)

### Secrets & Sensitive Config

The app holds no keys and no config file is compiled in (`get_config` and the `include_str!` of `banditur-config.json` are gone; a leftover gitignored `src-tauri/banditur-config.json` is ignored by the app and by the fingerprints). Older installs may still have the previous connection settings in `localStorage` (`banditur_config`, with the API key): the app removes that key at start-up.

---

## Technical reference

How the code fits together, for people and agents changing it. AGENTS.md has the short version (commands, where code lives, conventions, gotchas); this section has the detail.

### Frontend modules (`src/`)
- **Svelte 5 (runes) + Vite** since the 2026-10-22 UI redo ("A5 · Kwiet Toolbar"). `main.js` only mounts `App.svelte`
- `App.svelte` — sidebar + one `<section>` per screen. Kalendarju is in the main bundle; every other screen is its own chunk from the `SCREENS` table (`import()`), fetched the first time it is opened (a loading note shows, and a retry button if the import fails, e.g. a half-copied installed interface) and only the two planning screens are fetched ahead when the app is idle. A screen is mounted the first time it's opened and then kept (hidden), so running jobs, a half-written post or an open subtitle edit survive tab switches. Traskrittura, Murtali, and Awdjo pause their visual playback or comparison when hidden. Global keys: `0` Home, `1` Kalendarju, `2` Pjana (not inside Studio tools), `⌘3`–`⌘6` Studio tools, `⌘K` go anywhere, `⌘,` Settings (Ctrl+… on Windows, where the toolbar has no drag region and the native title bar is used)
- `components/` — `Sidebar` (Kalendarju, the foldable groups Admin / Video / Photo, search and Settings with its update dot; ⌘B hides it completely), `MenuButton` (small action menus), `Modal` (Esc, focus trap, focus return; `anyModalOpen()` mutes shortcuts), `Toasts`, `ConfirmDialog`, `Icon`, `FolderField`, `JobPanel`, `VideoTabs` (the Video parts' segmented control, drawn inside each part's header row, `.vhead`), `CommandPalette`
- `lib/` — `platform.js` / `platform.svelte.js` (OS, `modKey(e)`, `keys('⌘Z')` → "Ctrl+Z" on Windows, the file-manager word, `data-os` on `<html>`; mock `?mock&platform=windows`), `paths.js` (the only place paths are split, joined or named; accepts `\`), `capabilities.js` / `capabilities.svelte.js` (`engine_capabilities` → gates Awdjo and *Wara l-ispeaker*; refreshed at start-up, on Settings → Aġġornamenti and after `update_install`; with `awdjo: false` the screen says "Awdjo għadu mhux disponibbli fuq Windows." and last-used, saved screen and ⌘K skip it, `matte: false` disables *Wara l-ispeaker*), `app.svelte.js` (navigation, the profile id, theme, toasts, `confirm()`; `ls.list()` / `ls.object()` read saved lists and objects and return an empty one when the stored value has the wrong shape — use them for anything that is mapped or iterated at start-up), `profiles.js` (pure: seeding and editing the profile list), `tauri.js` (wrappers; outside Tauri they go to the dev mock; `allowFolder(path)` widens the asset scope for a user-chosen folder and never throws: await it before showing those files), `health.svelte.js` (Settings → Sistema check), `photojob.svelte.js` (the shared Marka / RAW run: `log`, `progress`, `done`, `raw-done` events), `format.js` (Maltese dates), `mock.js` (dev only), `colorpicker.js` (installed in `main.js`: takes over every `<input type="color">` app-wide — WebKit only offers a fixed swatch grid — with a colour wheel, brightness slider, R/G/B and hex fields and the last 10 colours (`banditur_recent_colors`); the input still gets `input` events while picking and `change` when the popover closes, so existing listeners and `bind:value` work; Esc restores the old colour, Enter / click outside keeps the new one)
- `views/` — `Kalendarju` (+ `kalendarju/`: `model.js` dates and repeats, `campaigns.js` campaign maths (statuses, formats, mix), `scheduling.js` readiness and the schedule request, `todos.js` task grouping and links (`TodoView`, `TodoList`), `local-store.js` (the local document), `server-store.js` (the server calendar: mapped rows, revision rules), `calendar.svelte.js` state, `MonthGrid`, `TimeGrid`, `AgendaList`, `PlanView`, `EventPage`, `CampaignPage`, `CampaignForm`, `SlotForm`), `Xoghol` (+ `xoghol/`: `model.js` pure ordering/date helpers, `board.svelte.js` state and optimistic saves, `server-store.js` (the server's boards: cards, columns and checklists as dense 0-based positions, revision retries, the checklist's atomic tick route), `TaskCard`, `TaskDialog`, `GanttView` with `gantt-model.js` (scales, range, ticks, bar and drag maths) and `gantt-export.js` (canvas PNG + tiny one-image PDF writer)), `Home` (first-run checklist, *Issa*, *Kompla* (last three projects), the active event, *Jmiss* without what *Issa* shows; `home/home.js`), `Traskrittura`, `Murtali` (+ `murtali/`: `segments.js` sound curves → items (`activity`, `findSegments`, `redetect`, distance presets), `items.js` pure undoable edits of `{ items, reel }`, `history.js` undo/redo stacks (a drag = one step), `reel.js` best-7, the 9:16 `cropWindow` (same maths as `crop_window()` in `fireworks_render.py`), export jobs, length checks, `timeline.js` pixel/zoom/hit-test maths, `Timeline` / `ReelStrip` / `CropWindow` / `LutPreview` components, all with `*.test.mjs`; `lib/video-parts.js` resolves which Video part a tool id opens), `Posts` (+ `posts/`: `media-link.js` pure rules for the post file link — a pasted link, or while signed in an upload to the server media library whose URL is stored on the project as `data.mediaUrl` (a relative `/v1/media/…` answer, which the API gives when `PUBLIC_API_URL` is unset, is made absolute with the server's base URL); `WorkPanel` wires the upload card with progress, cancel and resume), `Brand` (+ `brand/`: `brand.js` pure model: defaults, `clean`/`parse`, Drive-link and thumbnail rules, hex maths; `server-brand.js` pure mapping of the server guide — `fromGuide` / `toPutBody`; `brand.test.mjs` + `server-brand.test.mjs`), `Album` (+ `ritratti/`: `plan.js` what to run, `cull.js` pure culling decisions and brightness maths, `scan.svelte.js` scan + saved choices + undo + the photo cache's size and clear, `window.js` windowing maths, `CullGrid.svelte` grid and loupe, `CoverEditor.svelte` album cover editor, `cover.js` pure cover rules (default title/date from events, Maltese date, text layout, file name), `cover-draw.js` canvas drawing, `album.svelte.js` overlay + text style; watermark packs in `marka/` (local `.bwpack` packs + `server-packs.js` pure server calls: list / multipart upload with a fresh `Idempotency-Key` / download bytes / delete), `YouTube` (+ `youtube/query.js`), `Settings` (sections *Sistema, Dehra, Server, Watermarks, Aġġornamenti, Shortcuts*, ids unchanged; while signed in the Server section also holds the display-only publish-status card (`settings/publish.js`))
- Ordna: `views/Ordna.svelte` (camera bins, timeline preview, sync controls, export), `views/ordna/ordna.js` (pure: `videoPaths`, `signature`, `autoGroup`, `invalidateSync`, `syncJob` / `applySync`, `timelines`, `fcpxml`, `exportFiles`; `ordna.test.mjs`), `fileUrl` in `lib/paths.js`; strings in `OR`; the `footage-update` event
- Awdjo: `views/Awdjo.svelte` (drop zone, model card, *Qawwa*, queue, before/after), `views/awdjo/awdjo.js` (pure: output name `outputCandidates`/`freeOutput`, container → sound format `soundFormat`, queue helpers; `awdjo.test.mjs`), `lib/models.svelte.js` (shared model state for Traskrittura, this screen and Settings → Aġġornamenti; pure helpers `lib/models.js`); strings in `AW` (`strings.js`); `awdjo-update` / `awdjo-model` events; `VIDEO_PARTS` is `['traskrittura', 'murtali', 'awdjo', 'ordna']`
- Isfond: `views/Isfond.svelte` (drop zone, *Trab* slider, preview stage with *Fuq* backgrounds, list, *Issejvja*; one job at a time, the latest preview request wins), `views/isfond/isfond.js` (pure: extensions, `outputCandidates`/`freeOutput`, dust clamp, list helpers; `isfond.test.mjs`). Gated by `matteOk()`.
- Awdjo: `views/Awdjo.svelte` (drop zone, model card, *Qawwa*, queue, before/after), `views/awdjo/awdjo.js` (pure: output name `outputCandidates`/`freeOutput`, container → sound format `soundFormat`, queue helpers; `awdjo.test.mjs`), `lib/models.svelte.js` (shared model state for Traskrittura, this screen and Settings → Aġġornamenti; pure helpers `lib/models.js`); strings in `AW` (`strings.js`); `awdjo-update` / `awdjo-model` events; `VIDEO_PARTS` is `['traskrittura', 'murtali', 'awdjo']`
- `styles/` — `app.css`, the one global stylesheet: Tailwind, the shadcn-svelte neutral tokens (only `--primary` is Banditur red, light and dark on `html[data-theme]`) and a few window-level rules. The captions editor's own markup is styled by `subtitles/editor.css`, the colour picker by `lib/colorpicker.css`
- `lib/components/ui/` — shadcn-svelte components (added with its CLI, `components.json`); `$lib` is the alias for `src/lib`
- **Preview in a browser**: `npm run dev`, open `http://127.0.0.1:5173/?mock` — every screen works with sample data (no Tauri, no backend). The mock never ships (`import.meta.env.DEV` guard)
- `ui.js` — dependency-free helpers (`escapeHtml`, `baseName`, `resultFolder` for the default `<folder>-riżultat` output); safe to import from node tests. `lib/tauri.js` re-exports `baseName`. Shared pieces elsewhere: `ago()`/`elapsed()` and the Malta date labels in `lib/format.js`, `components/ImageOptions.svelte` (quality + max size for Marka and RAW)
- `subtitles/` — the Traskrittura subtitle editor, kept out of `main.js`:
  - `model.js` — pure data model: cues/words, split/join/trim/roll/move-word, re-splitting, name variants, find & replace, line wrapping, readability checks (`cueIssues`), suggested keywords, timeline helpers, SRT, and the undoable `SubtitleDoc`. An undo step is a **delta**, not a copy of the document: `apply(fn, label, range)` keeps only the cues in `range` (`EDIT_RANGE` names what each editor operation may change; with no range it compares before and after and keeps just the span that differs), and the listeners get `(kind, label, {at, removed, inserted})` so the screen redraws only those rows and blocks. `replace()` (re-split, import, passage replacement) keeps one full snapshot. `beginLive`/`commitLive` turn a drag into one delta step. `new SubtitleDoc(cues, {verify: true})` throws when an edit strays outside its range (used by `undo.test.mjs`)
  - `maltese.js` — keeps articles / short forms attached (`mergeTokens`, `mergeWords`) and the "Artikli" check (`articleIssue`); mirrored in `sidecar/maltese.py`, both tested against `maltese-cases.json`. A token that starts with a hyphen ("-soċjetà") always joins the word before it — real Whisper output splits every article form that way ("is -soċjetà", "taż -żurrieq", "n -nies")
  - `names.js` — capital letters for names: built-in Maltese localities, saints ("Santa Katarina") and the user's own list (localStorage `banditur_sub_names`), matched case-insensitively and fixed with the article kept lower case ("taż-żurrieq" → "taż-Żurrieq"); shown under *Ittri kapitali* in the *Iċċekkja* tab
  - `styles.js` — bundled fonts (+ measured libass size ratio `em`), the layered look (look / layout / animation), the 3 presets (Gold = default, Pill, Classic), format & safe areas (`layoutFor`), shared timing math (`wordSlots`, `frameState`) and the `.ass` generator (`prepareAss()` works out each caption's look, layout, word slots and line breaks once and `build('all' | 'front' | 'behind')` writes a file from it, so the behind-the-speaker export, which needs two files, lays the captions out once; `buildAss()` is the one-file shortcut)
  - `preview.js` — draws the cue over the video (`cueHtml`, also used by the animated preset tiles), safe-area guides and the corner logo. During playback it measures the video's picture box only on layout changes/seeks, and when only inline styles change between frames (karaoke fill, pop scale, fades) it updates those attributes instead of rebuilding the overlay, so animated looks don't re-render the text 60×/s
  - `timeline.js` — waveform + cue blocks (scrubbing and word-highlight drags seek at most once per frame; scrubbing pauses playback and resumes it on release): drag edges to trim (each block is independent; Shift rolls a shared cut), drag the middle to move a block anywhere, also past others (`moveCueFree`: it jumps into any gap it fits, never overlaps), zoom, snapping; `patch({at, removed, inserted})` redraws only the blocks of an edit
  - Big line / end card: `PUNCH` and `effectiveLook()` in `styles.js` (layout is computed per cue, slant is `\fax-0.2` in ASS and `skewX(-11.3deg)` in the preview); the end card is an ASS event after the video plus `endCardSeconds` in the render job (`tpad`/`apad` in `sidecar/subtitle_render.py`; the Rust command passes it through). The export prints the font libass picked (`done.fonts`).
  - `panel.js` — pure: the side panel's tabs (`TABS`, `normalizeTab`), the count on the *Iċċekkja* tab (`checkBadge`) and the remembered folded sections (`restoreSections`, `sectionOpen`, `withSection`); `mirror.js` — the hidden `crossorigin` twin of the video that the speaker cut-out reads (`createMirror`, pure `needsSeek`)
  - `editor.js` — UI controller (slim bar, side panel, cue list, shortcuts, export menu, autosave, resume); Tauri APIs are injected so it can run in a plain browser
- `postmaker/` — the Posts tool (Studio → Posts), kept out of `main.js`:
  - `model.js` — pure and unit-tested: template format (`normalizeTemplate`, `normalizeZone`, `makeId`), Maltese-aware `applyCase`/`fileSlug`, `fitText` (biggest size from `maxSize` down to `minSize` that fits the box in ≤ `maxLines` lines; two lines are balanced) and the photo placement maths (`zoomPhotoAt`, `panPhoto`, `clampPhoto` — the photo can never leave an empty strip inside the frame; `resolutionLevel` warns when it is enlarged past 1×/1.5×)
  - `render.js` — `drawPost()` paints photo → overlay → text onto the template-sized 1080-wide canvas. The preview, the template editor and the export all use it, so they match. `loadFonts()` waits for the bundled Montserrat faces (registered by `ensureFonts()` from `subtitles/preview.js`)
  - `views/posts/PostMaker.svelte` (Svelte, since 2026-11-03) — the make screen: template chips, drag/wheel/slider/arrow-key photo placement, hold `H` to hide the overlay, name fields, export (`save_post_image`). It exposes `show()` and `open(project)` and hands `WorkPanel` a small `maker` object (state, loadPhoto, renderBlob, reload, overlayFor, restore, setFormat, setBatch, newProject). While a batch runs (`busy`) its controls are disabled and the stage is inert. `views/posts/TemplateEditor.svelte` — pick the overlay, drag/resize the text boxes on the canvas, font/colour/alignment/case/size limits (number fields apply on Enter/blur)
  - `views/posts/WorkPanel.svelte` — "Proġetti, templates u batch": project autosave/open/export (`saveProject`, `.banditur`), branded starter template, `.btemplate` packs, brand (localStorage `banditur_brand:<profile>`), and the reviewed batch (names/CSV + photos → JPGs, cancellable). Pure helpers in `postmaker/production.js` (CSV names, pack validation, starter layout), tested in `production.test.mjs`
- The subtitle editor's markup is `views/traskrittura/editor.html` (imported `?raw`); `editor.js` finds its elements inside that root. `.pm-stage canvas` still resets `font-feature-settings` so the preview matches the export
- `strings.js` for i18n/Maltese translations; `friendlyError()` there turns HTTP codes / "Failed to fetch" into a plain Maltese sentence (original text kept in brackets)
- `platforms.js` — the channels a planned post can name (`PLATFORMS`: id, label, short tag, icon); the ids match `SLOT_PLATFORMS` in `shared/event-rules.js`. Nothing is published from the app
- `lib/server/` — the connection to the own kazin server (foundation, 2026-12-15): `client.js` (pure fetch wrapper: `baseUrl()` / `token()` read localStorage `banditur_server_url` / `banditur_server_session`; `request(method, path, {body, query, idempotencyKey, signal})` → parsed JSON or an `ApiError {status, code, message, fields, retryAfter}` built from the `{error:{code,message,fields}}` envelope; idempotent POSTs carry an `Idempotency-Key` uuid, honour `Idempotent-Replay` and retry once on 409 `request_in_progress` after `Retry-After`, 1 s when the header is missing; `setBaseUrl()` refuses plain `http://` unless the host is this machine, `isSafeBaseUrl()`), `session.js` (the pure sign-in state machine, injectable so the tests need no server: `attemptLogin`, `attemptRegister` + `validateSignup` (sign-up: `POST /v1/admin/auth/register`, 202 pending and no key), `restoreState`, `signOutState`, `compareSemver`, `needsUpdate`), `session.svelte.js` (the runes `server` state and `signIn` / `signUp` / `backToSignIn` / `signOut` / `restore` / `meta`; `App.svelte` restores and reads `/v1/meta` at start-up), `profiles.js` (`defaultProfileId()` → `"default"`, the one fixed server profile), `uploads.js` (resumable chunked upload to the server media library, plain JS with an injectable fetch: `uploadFile({name, contentType, bytes, onProgress, signal, persist})` reads the limits, starts with a fresh `Idempotency-Key` and stores the `uploadId`, sends the parts with progress, completes, and aborts on cancel; an interrupted upload resumes through the state endpoint, sending only the parts the server lacks; `kindOf`, `readLimits`, `startUpload`, `uploadState`, `sendPart`, `completeUpload`, `abortUpload`, `sha256Hex`). Settings → **Server** holds the API URL, the staff sign-in (with the two-factor code field when asked) and the *Kont ġdid* tab (username 3–40 of lowercase letters, digits, `.` `_` `-`; display name; password 12–256 twice; the server allows 5 sign-ups an hour; success shows the *waiting for approval* notice, and an administrator approves the account on the server side, then the person signs in; no key is issued before) and the signed-in card; every failure degrades gracefully (a Maltese sentence through `friendlyError()` / `serverError()`, never a crash). Strings in `SERVER`.
- Communicates with Rust backend via Tauri commands and event listeners

### Native layer (`src-tauri/src/`, commands registered in `lib.rs`)
- **Rust + Tauri 2**
- Core business logic:
  - `restart_app()`: restart after an update
  - Platform (`platform.rs`): `app_platform()` → `{ id: "macos-aarch64" | "windows-x86_64" | "linux-x86_64", os }`; `allow_folder(path)` (absolute existing folder, asset scope, recursive) and `allow_file(path)` — Rust also allows paths itself in `scan_photos`, `cull_load`, `list_media_files`, `analyse_fireworks` and `process_video`; no static scope covers `D:\`. Helpers used by every module: `reveal` (Mac `open -R`, elsewhere the opener plugin's `reveal_item_in_dir`), `download` (ureq, https-only redirects followed by hand, 3 attempts, no retry on 4xx, 20 s connect / 60 s read; replaces `curl`), `unzip` (zip crate, rejects escaping entries, skips symlinks, keeps unix exec bits; replaces `unzip`), `which`, `no_window` (CREATE_NO_WINDOW), `heavy_data_dir` (Windows `app_local_data_dir`, else `app_data_dir`)
  - `engine_capabilities()` (`components.rs`) → `{ asr: "mlx"|"ct2", device: "metal"|"cuda"|"cpu", awdjo, matte, detail }` by running `<engine> --capabilities` (90 s timeout, cached per engine source and version; `detail` is the engine's reason when onnxruntime cannot be imported, shown on the greyed-out Isfond screen). No engine installed: the platform default (Mac `{mlx, metal, true, true}`, others `{ct2, cpu, false, false}`), not cached. An installed engine that does not answer (too slow, crashed, too old for the flag): the command **fails** and nothing is cached, so the interface treats it as unknown and offers every tool (each says what is wrong) and asks again next time; before 2.7.7 this case was remembered as "nothing works" and switched Isfond, Awdjo and the behind-speaker captions off on Windows
  - `process_images()`: Watermark images in bounded parallel batches with ordered decisions and logs (`watermark_id` = `"<pack-id>/<watermark-id>"`); optional `gamma` (file name → gamma, the culling grid's manual brightness) and `rejected` (names for the log)
  - Album culling (`photo_scan.rs`): `scan_photos(inputDir, source, jobId)` measures each photo (≤ 8 workers, source order; events `photo-scan { id, i, total, item }` with `item` = `{ name, path, hash, hash_v (16 hex chars), sharp, median, w, h, taken, size, mtime, thumb }` or `{ name, path, error }`, then `photo-scan-done { id, count, cancelled }`), on the photo lane's guard so `cancel_photo_job` stops it and it never overlaps a run; thumbnails (360 px, quality 80) go to `<app cache>/ritratti-thumbs/<fnv(path|size|mtime)>.jpg` and are reused (a cache hit touches the file); **the cache has a 1 GiB soft limit** (`photo_cache.rs`, std only, unit-tested): at the end of a scan the least recently used files go first, except the thumbnails of the scanned folder, every 16th new preview prunes previews only, and temporary files older than an hour are removed; `photo_cache_info()` → `{ bytes, files, limit }` and `photo_cache_clear()` (refused while a scan or run holds the photo lane) are the regeneration path (Settings → Sistema → *Cache tar-ritratti* → *Naddaf*, which also scans the open folder again) and a deleted file is simply made again by the next scan or loupe; `photo_preview(path)` → a cached 2048 px oriented JPEG (`…-2048.jpg`); `cull_load(dir)` / `cull_save(dir, json)` keep the choices in `<app data>/ritratti-cull/<fnv(folder)>.json`. File names are hashed with FNV-1a (no sha crate in the app)
  - Album album cover (`album_cover.rs`): `album_overlay_get() → Option<path>`, `album_overlay_set(src) → path` (reads the PNG the user picked, never writes there; checks the PNG signature, a square size of 64–8192 px and ≤ 40 MB, then writes `<app data>/album-cover/overlay.png` through a temp file) and `album_overlay_clear()`. `process_images` also takes `warm` and `contrast` (file name → −100…100, cleaned to whole numbers, zero dropped). `CORE_API` is 16 (history: AGENTS.md → Gotchas)
  - Watermark packs (`watermark_packs.rs` → logic in `wm_pack.rs`): `list_watermark_packs`, `inspect_watermark_pack` (validate + report installed version, installs nothing), `import_watermark_pack` (streams: `read_pack_file(root, file)` copies each PNG entry from the zip into a hidden `.staging-*` folder next to the installed packs through a capped `io::copy`, so memory holds only the manifest and a copy buffer, never a pack; each file is checked there by its PNG header (`check_png_reader`) and the whole pack is then swapped into place with `install_pack`, which keeps the old pack until the new one is complete; a failed, rejected or previewed pack removes its staging folder, `StagedPack` drops it; the replacement confirmation stays in the UI, driven by `inspect_watermark_pack`), `export_watermark_pack`, `delete_watermark_pack`, `add_watermark` (add/replace one watermark, optionally creating a pack; bumps version), `remove_watermark`
  - `convert_raw_batch()`: Extract embedded JPEG previews from RAW files
  - `yt_download()`: Download a YouTube URL as MP4/MP3 via `yt-dlp` (in `ytmp3.rs`), streaming progress as `yt-update` events
  - `preload_transcribe()`: Start the transcription worker (loads the model) if it is not running
  - `process_video(requestId?)`: Send one request to the worker (restarted once if it died); returns the request id
  - `cancel_transcribe()`: Stop the worker and emit `cancelled` for the request in flight
  - `save_srt()`: Write a `.srt`, `.ass` or `.bstyle` (shared subtitle look) file to disk (other extensions are rejected)
  - `render_subtitles(video_path, ass, output_path, mode, fonts, logo, end_card_seconds)` / `cancel_render()` (`subtitle_render.rs`): export a burned-in MP4 (`mode: "burn"`) or a transparent ProRes 4444 MOV (`mode: "alpha"`) by running the transcription sidecar in `--render` mode, with the bundled fonts (`Resources/fonts`, or `public/fonts` in dev) and an optional corner logo; streams `render-update` events
  - One-shot jobs (`one_shot.rs`): the loop Murtali, Awdjo and the subtitle export share. `one_shot::spawn` writes `<temp>/banditur-<name>-<pid>-<nanos>/job.json`, runs `transcribe <flag> <job.json>`, forwards each JSON line as the tool's event (`fireworks-update` / `awdjo-update` with the request id added, `render-update` without) and ends on `done` / `error` / `cancelled`; a non-zero exit becomes an error (an old engine's `--fireworks` / `--awdjo` error is replaced by the "update the engine" text; the export also reports a non-zero exit after `done`, as it always did), the held child is released and the temp folder removed, also when the engine could not be started. Each tool keeps its own state (`job_slot!`), request checks, one-job-at-a-time refusal and `cancel_*` command (`one_shot::cancel` writes `cancel`).
  - Murtali (`fireworks.rs`): `analyse_fireworks(path, requestId)` (audio only), `fireworks_thumbs(path, times, requestId)` (JPEGs cached under the app cache dir, keyed by path + file fingerprint + times), `render_fireworks(job, requestId)` (`job` = `{ kind: "full" | "reel", output (.mp4), size?, items: [{ path, start, end, crop? }] }`; the output must not be a source), `cancel_fireworks()`, `fireworks_fingerprint(path)` → `{ size, mtimeMs }`. The built-in LUT takes no argument (the thumbnail cache key includes the LUT file's text). Analysis and render share one child ("Diġà qed nipproċessa…"); thumbnails run unattached. An engine without the modes answers with a file-not-found error naming `--fireworks`, shown as "Aġġorna l-engine (Settings → Aġġornamenti)"
  - Ordna (`footage.rs`): `footage_run(job, requestId)` (`{ op: "probe", paths }` or `{ op: "sync", main, clips, pipeline }`; spawns `transcribe --footage`; one at a time, `FootageState`), `cancel_footage`, `footage_expand(paths)` (files stay, folders are walked: hidden entries skipped, links not followed, depth 8, at most 20,000 files; the interface keeps the videos), `footage_save(dir, base, files [{ label, text }])` (writes `<base> - <label>.fcpxml`, never over an existing file: a taken name moves the whole set to `<base> 2`; names are plain, no separators). `CORE_API` 17
  - Isfond (`cutout.rs`): `cutout_run(job { path, dust, output? }, requestId)` — with `output` a save (a new `.png`, the original and existing files refused, full size), without it a preview (long side 1600 px, a file Rust names in `<app cache>/cutout-preview/`, pruned after a day); the request carries only the path, the dust and that output, the model and cache folders are set by Rust; `cancel_cutout()`. The webview reuses `awdjo_taken` (free name) and `reveal_in_finder`.
  - Awdjo (`awdjo.rs`): `awdjo_run(job { path, output, strength }, requestId)` (checks the pair — original exists, output is a new file whose extension is one of the containers in `sidecar/awdjo-formats.json` (`.mov/.mp4/.m4v/.mxf/.wav`) next to it, never the original, never an existing file — and that the model is installed; spawns `transcribe --awdjo`; one at a time, `AwdjoState`), `cancel_awdjo`, `awdjo_taken(paths)` (which names exist, so the screen picks the first free `(nadif)` name), `reveal_in_finder(path)` (`platform::reveal`; the Mac keeps `open -R` so the file is selected in Finder)
  - `audio_peaks(media_path)` (`subtitle_render.rs`): waveform for the timeline when a session is reopened without re-transcribing (`transcribe --peaks`) → `{ rate: 50, peaks: [0–255] }`
  - `load_style_file(path)` (`subtitle_render.rs`): read a `.bstyle` look file (≤ 512 KB) chosen by the user
  - Post templates (`post_templates.rs`): `list_post_templates`, `get_post_template_overlay(id)` (overlay as a `data:` URL so the canvas is never tainted and `toBlob` works), `save_post_template(manifest, overlay_path?, overlay_bytes?)` (validates a decoded PNG in the selected format), `delete_post_template(id)`, `save_post_image` (raw request body + percent-encoded `path` header; only JPEG/PNG data to a `.jpg/.jpeg/.png` path)
- Parallel processing via **Rayon** for RAW conversion and watermarking; watermarking runs in batches of up to 8 photos: decode, then encode/write, are parallel (Rayon) while duplicate checks, output names, logs and progress stay sequential in filename order
- Watermark scaling cached per (width, height) to avoid redundant resizing
- Models (`models.rs`): `model_status()` (this platform's models only, by `platforms` in `models.json`: `{ id, label, installed, bytes, dir, elsewhere, published }`; `published: false` when a file has 0 bytes or an empty SHA-256), `model_download(id)` (one per id at a time), `model_remove(id)` (refused for Awdjo's model while Awdjo runs)
- Updates (`release_update.rs`, `engine_delta.rs`): `update_status`, `update_install`, `update_restart`, `update_clear_result` (see Build internals → In-app updates)
- Event emission: `log`, `progress`, `done`, `raw-done`, `transcribe-update`, `render-update`, `fireworks-update`, `awdjo-update`, `model-download`, `update://progress`, `yt-update`
- CPU-heavy image/RAW work and blocking render setup use `tauri::async_runtime::spawn_blocking()`. Other commands include synchronous configuration/template/file operations and async sidecar handling; inspect the relevant module before changing concurrency.

#### Tauri plugins
- `tauri_plugin_shell` — spawn the Python transcription sidecar (note: `yt_download` spawns `yt-dlp` directly, not via this plugin)
- `tauri_plugin_dialog` — file/folder pickers
- `tauri_plugin_opener` — open output folder in Finder/Explorer, and reveal a file on Windows

#### Event emission
- Backend emits events via `app.emit("event_name", payload)`
- Payloads are structs that derive `serde::Serialize`
- Frontend listens via `listen()` from `src/lib/tauri.js`
- Common events:
  - `log(tag: String, msg: String)` — info, warn, error, ok, file tags
  - `progress` — payload `{ fraction: f64 }`, from 0 to 1
  - `done(processed: u32, failed: u32, duplicates: u32, output_dir: String, elapsed_ms: u64)` — watermark summary
  - `raw-done(converted: u32, skipped: u32, output_dir: String, elapsed_ms: u64)` — RAW conversion summary
  - `transcribe-update(serde_json::Value)` — transcription events from sidecar
  - `footage-update({type, id, ...})` — Ordna job: `status`, `progress` (0–100), `done { op: "probe", clips }` or `done { op: "sync", pipeline: "audio-index-1", results }`, `error`, `cancelled`
  - `cutout-update({type, id, ...})` — Isfond job: `status`, `progress` (0–100), `done { path, width, height, dust }` (`dust` false = subject only), `error`, `cancelled`.
  - `awdjo-update({type, id, ...})` — Awdjo job: `status`, `progress` (0–100), `done { path, rate, channels, samples, seconds }`, `error`, `cancelled`; `model-download({id, type: progress | done | error, value?, message?})` — a model download
  - `fireworks-update({type, id, ...})` — Murtali analysis / thumbnails / export; `id` is the request id the UI passed in
  - `yt-update({type, ...})` — YouTube download progress / converting / done / error

#### Python sidecar protocol
Stdout is newline-delimited JSON. Each message must include `"type"` field:
```json
{"type": "status", "message": "Loading model..."}
{"type": "progress", "value": 45.5}
{"type": "ready"}
{"type": "done", "srt_path": "/path/to/file.srt", "all_words": [...], "timing_source": "masri_ctc"}
{"type": "error", "message": "..."}
```
- Serve mode (no arguments) loads the model, emits `ready` (withheld from the frontend), then handles one JSON request per stdin line (`{"id","op":"transcribe","path","language","start","end"}`; `{"op":"shutdown"}` or closing stdin ends it). Every event of a request carries its `id`; a failing request emits `error` and the loop goes on (`sidecar/test_serve.py`)
- Direct mode (a JSON request as the argument) handles one request and exits; it skips `ready`
- Render mode (`--render <job.json>`) emits `status`, `progress` (0–100), then `done` (`{path}`), `cancelled` or `error`, and always exits 0 after reporting
- Murtali modes (one-shot, no model; the final events carry the same fields the screen reads): `--fireworks <job.json>` (`{path}` → `done { duration, fps, width, height, rate: 10, rms, transient, low, peaks, peaks_rate: 50 }`, or `error`), `--fireworks-thumbs <job.json>` (`{path, times, dir}` → `done { files }`), `--fireworks-render <job.json>` (see Fireworks below → `done { path }`). Stdin `cancel` or EOF stops ffmpeg, like `--render`
- Footage mode (`--footage <job.json>`, `sidecar/footage.py`) reads video metadata through ffmpeg. Main provides reference paths and offsets. Secondary provides IDs, paths, durations and bin IDs. The engine indexes 24 band envelopes at 8 kHz in overlapping blocks, searches the full recording and refines clear placements with GCC-PHAT. Each result is either `audio` with an offset or `unmatched` without one. The interface writes FCPXML.
- Isfond mode (`--cutout <job.json>`, `{path, output, dust 0–1, maxSide, cacheDir, modelDir}`; one photo, no Whisper model; ffmpeg decodes and writes the PNG, numpy does the maths in 256-row bands): `status`, `progress`, then `done { path, width, height, dust }`, or `error` / `cancelled`. `sidecar/cutout.py`.
- Awdjo mode (`--awdjo <job.json>`, `{path, output, model_dir, strength}`; one file, no Whisper model): `status`, `progress` (0–100), then `done { path, rate, channels, samples, seconds }`, `cancelled` or `error`; it decodes channel by channel (ffmpeg pipe, f32), enhances in chunks (`sidecar/awdjo_chunks.py`, pure and tested; the network is `sidecar/reuse_mlx/`), writes an interleaved float file in a temp folder and muxes it with the untouched picture
- `--capabilities` (no model, no stdin) prints one line `{"asr":"ct2","device":"cuda","awdjo":true,"matte":true,"onnx_error":""}` and exits; the Rust side caches it (`engine_capabilities`)
- Environment the app sets: `BANDITUR_MODEL_PATH` (the Maltese model folder; `MLX_MODEL_PATH` as well on the Mac), `BANDITUR_ENGINE_DIR`; optional `BANDITUR_ASR`, `BANDITUR_AWDJO`, `BANDITUR_VAD` (Environment Variables above). Which backend serves `ready`: `asr_backend.py` (`MlxBackend`, `Ct2Backend`; the Windows one warms up with 1 s of silence so a missing CUDA DLL fails before `ready`, falls back to CPU int8, and retries once on a CUDA error at the first file; word timestamps on, beam 5)
- Peaks mode (`--peaks <media>`) prints one `{"type": "peaks", "rate": 50, "peaks": [...]}` line (or `error`)
- All messages flushed with `flush=True` to ensure real-time delivery

#### File path resolution
- Input/output paths are `String` from JavaScript, converted to `PathBuf` in Rust
- Watermark packs dir: `packs_root()` in `watermark_packs.rs` → `app.path().app_data_dir().join("watermarks")` in both debug and release (created on demand)
- The engine is resolved by `components.rs`: components folder, then the app bundle, then the checkout. The Mac launches the `transcribe` wrapper script (`externalBin`); Windows spawns `transcribe-bundle.exe` from the engine folder directly (`tauri.windows.conf.json` has no `externalBin`), in dev `venv\Scripts\python.exe sidecar\transcribe.py`. For YouTube download, `yt-dlp` (`yt-dlp.exe` nightly on Windows) and Deno (`x86_64-pc-windows-msvc` zip on Windows) live in `<app data>/tools/` (Windows: local data), downloaded and updated by the app; ffmpeg comes from the engine (`ffmpeg*.exe` inside imageio-ffmpeg on Windows)
- Windows data folders: components (`engine/`, `ui/`, `staged-app/`, `installed.json`, `pieces.json`, `update.log`), models and tools under `%LOCALAPPDATA%\app.banditur.desktop\`; everything else (projects, packs, cull files) under `app_data_dir` (Roaming)
- The model folder is resolved by `components.rs` (downloaded `<app data>/models/<id>/`, the components copy, the bundle, the checkout) and passed as `BANDITUR_MODEL_PATH`

### Cloud API (`backend/` — reference only, not deployed)

> **Reference only since 2.2.0.** `backend/` is kept in the repository so its rules and handlers can be ported to an own server later. It is not deployed, the desktop does not call it, and the GitHub Actions publish cron was removed. The pure modules both sides use (`malta-time.js`, `task-rules.js`, `event-rules.js`) live in `shared/`; the desktop imports nothing from `backend/`. `npm run test:backend` runs `backend/tests/` (in-memory, no network) with the backend's own dependencies. What follows describes that reference code.

The `backend/` directory contains Node.js serverless functions written for Vercel. They handled social media scheduling and publishing:

**Core API endpoints (10 handlers in the current source):**
- `api/schedule.js` — POST: Create a new scheduled post (saves to Supabase; optional `event_id`, `campaign_id`)
- `api/history.js` — GET: Fetch paginated post history (filterable by status, `event_id`, `campaign_id`, searchable by caption; optional `from`/`to` ISO window on `scheduled_time`, used by the Calendar's day list; `status=summary` returns `{ upcoming (next 4 active), pending, failed, latestFailed }` in one request for Home/Skeda — `_lib/history-summary.js`; the desktop falls back to the two older calls against a backend without it)
- `api/posts/[id].js` — GET a post; PATCH queued edits/rescheduling/media; POST retry/verify; POST `{ action: 'campaign', campaign_id }` adds a post to a Kalendarju campaign (or `''` takes it out) at any status except while publishing, changing nothing else; DELETE cancel/remove. Mutations compare revisions and claim via status CAS before external work. Published/unknown destinations block editing; cancelling a native Facebook schedule requires remote verification. Shared media is left for retention cleanup.
- `api/cron/process.js` — GET/POST (auth: `CRON_SECRET`, not `API_KEY`): publishes due posts to FB/IG (old WordPress jobs fail with a clear message, since the WordPress publisher was removed) and hands eligible Facebook posts to Facebook's native scheduler. Triggers and cadence: see the scheduling note below. The handler accepts both `GET` and `POST`.
- `api/meta.js` — Consolidated utility endpoint:
  - `GET ?type=version` — `backend_version` and `minimum_desktop_version` (from `BACKEND_VERSION` / `MIN_DESKTOP_VERSION`)
  - `GET ?type=profiles` — committee profile list (id + name, never exposes tokens)
  - `GET ?type=live-posts` — live FB/IG posts pulled from the Graph API
  - `POST {action:'cleanup', paths:[...]}` — remove uploaded media from Supabase Storage
- `api/drive/[...slug].js` — Google Drive proxy (catch-all route):
  - `GET /api/drive/posters[?folderId=...]` — list files in a Drive folder
  - `GET /api/drive/find?date=YYYY-MM-DD` — files under the Drive root whose name contains that date (the calendar's poster suggestions; the name must hold the date as DD:MM:YY)
  - `GET /api/drive/file/:id` — stream a single Drive file
- `api/reports/monthly.js` — GET: PR report data (`from`/`to`, optional `profile_id`,
  `compare_from`/`compare_to`). Trend comparison defaults to the immediately-preceding
  period (calendar-aware: a full month/quarter/year compares against the true previous
  one, not just "N days back") unless `compare_from`/`compare_to` are given. Page
  impressions and FB follower net change are queried for the exact `from..to`/comparison
  range via `since`/`until`. Absolute Facebook/Instagram follower totals are current counts
  fetched at report time, not historical snapshots.
- `api/media.js` — POST, dispatched by `?action=`: `sign-upload` issues a path-scoped Supabase
  signed-upload token; `check` does a pre-flight reachability check on up to 10 media URLs before
  scheduling. Consolidated into one file (CONSOLIDATE-1) rather than two under `api/media/` to keep the
  function count down.
- `api/events.js` — Kalendarju when shared (`createEventsHandler(client)`): `GET ?profile_id=` → `{ events, campaigns, slots }`; `POST` (idempotent by `request_id` or a client `id`); `POST ?type=import` (a Mac's events, ids kept, existing ones skipped); `PATCH ?id=` with `revision` (409 + `current`); `DELETE ?id=` (its planned posts lose the link); campaigns and planned posts: `POST|PATCH|DELETE ?type=campaign|slot` (same idempotency and revision rules; a link to a campaign/event that is gone is dropped, not refused; deleting a campaign unlinks its events and slots). An import may carry campaigns and slots (campaigns first, slots last). Tables `calendar_events` (wall-clock `start_wall`/`end_wall`, `tz`, `campaign_id`), `calendar_campaigns` (`from_day`/`to_day`, `target`) and `calendar_slots` (`day`, `time`, `platforms`, `status`, `campaign_id`, `event_id`, `post_id`). Migrations `20261122_sharing.sql`, `20261127_campaigns.sql`, `20261206_slot_caption_media.sql`, `20261206_drop_labels.sql` (drops `calendar_events.label` and `calendar_settings`)
- `api/tasks.js` — Xogħol (`createTasksHandler(client)` for tests). Tables `task_boards` → `task_columns` (`board_id`) → `tasks` (`column_id`), all with `profile_id`:
  - `GET ?profile_id=` — `{ boards, columns, tasks }` of the profile. No board is created automatically
  - `POST { type: 'board'|'column'|'task', request_id, profile_id, … }` — idempotent create (same `request_id` → same row). A board is returned as `{ ...board, columns }` with its starting columns (Biex isir, Għaddej, Lest), inserted with `request_id`s derived from the board's, so a retried create neither duplicates nor misses them. A column needs `board_id`; limits 20 boards per profile, 12 columns per board
  - `PATCH ?type=board|column|task&id=` — partial edit. A `revision` in the body must match (else `409` with `current`); moves (`column_id`/`position`) are sent without one, last move wins
  - `POST ?type=import { profile_id, boards, columns, tasks }` — a Mac's boards copied up when sharing is switched on; ids kept, existing rows skipped, invalid ones reported in `bad`
  - `PATCH ?id= { op: 'check', item_id, done }` — ticks one checklist item with a compare-and-swap retry, so concurrent ticks on different items both survive
  - `DELETE ?type=board|column|task&id=` — deleting twice is fine; a column must be empty and cannot be its board's last; a board is deleted with its cards and columns (explicitly, and by `on delete cascade`)
  - A card's `column_id` may point to another board of the same profile (moving between boards)
  - Validation is in `shared/task-rules.js`, also imported by the desktop (`src/views/xoghol/model.js`)

**Shared modules** (`_lib/`, not functions): `auth.js`, `cors.js`, `delivery.js` (resumable Graph publishing; exports `GRAPH`, the one place the Graph API version is set), `post-rules.js` (validation/status), `profiles.js` (the only reader of `COMMITTEE_PROFILES`; credentials), `google.js` (Drive client), `poster-date.js` (poster file names), `task-rules.js` (Xogħol validation) and `malta-time.js` now live in `shared/` because the desktop uses them too. The function-count rule is in AGENTS.md → Gotchas.

**Authentication:**
- Application endpoints require `Authorization: Bearer ${API_KEY}`. The cron accepts only `CRON_SECRET`; CORS preflight is handled separately.
- Facebook/Instagram credentials stored in `COMMITTEE_PROFILES` env var (JSON array of committee accounts)
- Google service account credentials in `GOOGLE_SERVICE_ACCOUNT_CREDENTIALS` env var.
- `ARCHIVE_FOLDER_ID` — root folder of the SD-card archive on the Shared Drive (defaults to `DRIVE_FOLDER_ID`); the service account needs Content manager there.

> **Scheduling note (reference):** `backend/vercel.json` configures a **once-daily** fallback (`0 0 * * *`). The regular trigger is `.github/workflows/cron.yml` (removed in 2.2.0; see git history), a GitHub Actions workflow that hit `/api/cron/process` every 15 minutes with `CRON_SECRET` (requires the `VERCEL_URL` and `CRON_SECRET` repo secrets to be set). Eligible posts — ordinary Facebook posts (not Reels or Stories) more than 10 minutes and up to 30 days ahead — are handed to Facebook's native scheduler; everything else waits for a worker run. Each run handles at most 5 due posts within its time budget, so worker-published destinations may appear late. If the Actions workflow is ever disabled, publishing degrades to the daily Vercel run (Vercel Cron calls with `GET`, which `cron/process.js` accepts alongside `POST`).

**Data flow:**
1. Desktop app calls `POST /api/schedule` to schedule a new post
2. The worker (triggers and limits: scheduling note above) hands eligible Facebook posts to the native scheduler, then publishes due posts
3. For each due post:
   - Resolves credentials from `COMMITTEE_PROFILES` by profile_id
   - Calls resumable `advanceDelivery()` per destination, persisting IDs, containers and stages after every step
   - Persists `publishing` before the external commit boundary; ambiguous responses become `unknown`, never automatic resubmission
   - Polls Instagram containers/Facebook video publishing status and derives aggregate status from all destination states
4. Desktop app fetches history via `GET /api/history` to show results

### Data flows

#### Watermark & Sort
1. User picks input folder, a watermark (grouped by pack with a heading per pack in Album; last choice remembered in `localStorage`), quality, max dimension, watermark toggle, "Neħħi duplikati wara xulxin" toggle (off by default, remembered in `localStorage` as `banditur_dedupe`)
2. UI calls `process_images()` command (`skipDuplicates` ↔ `skip_duplicates`)
3. Rust backend:
   - Resolves `watermark_id` via `wm_pack::resolve_watermark` (ids validated — no path traversal) and loads its portrait/landscape PNGs (warns per missing orientation; stops if both missing or pack not installed)
   - Scans input directory for supported formats (JPG, PNG, TIFF, BMP, WebP)
   - Spawns a blocking task and processes files in batches (≤8, one per core) in sorted filename order; results are logged in order
   - For each file:
     - Decode (mozjpeg or image crate)
     - Read EXIF orientation; apply rotation in-memory (8 orientations handled)
     - Resize if max_dim specified (Triangle filter)
     - If `skip_duplicates`: dHash (9×8 grey) of the oriented image; Hamming distance ≤ `DUP_MAX_DISTANCE` (5) to the last kept photo → `Outcome::Duplicate`, not written, counted in `DoneEvent.duplicates`
     - Detect portrait vs landscape by height > width
     - Fetch cached, pre-scaled watermark; composite onto image
     - Encode JPEG with mozjpeg at target quality
     - Save directly to the selected output folder (adds a ` (2)`-style suffix instead of overwriting when two sources map to the same JPEG name)
     - Emit `log` event with filename and result
   - Emits `progress` event (fraction done) per file
4. Frontend updates progress bar and log viewer
5. Backend emits `done` event with summary (processed count, failed count, output path, elapsed ms)
6. Frontend offers to open output folder

#### RAW Conversion
1. User picks input folder, quality, max dimension
2. UI calls `convert_raw_batch()` command
3. Rust backend:
   - Scans for RAW formats (ARW, CR2, CR3, NEF, ORF, RW2, DNG, RAF: the one list `shared/raw-extensions.json`, read by `raw_extensions()` in Rust and `lib/raw-ext.js` in the interface)
   - For each file (in parallel via Rayon):
     - Parses TIFF IFD (big-endian or little-endian) to find embedded JPEG
     - Validates the embedded JPEG is > 50 KB (sufficient resolution) and ≤ 100 MB (guards against corrupt/crafted length tags)
     - Extracts raw bytes without transcoding
     - If extraction fails, falls back to binary scan (`0xFF 0xD8` marker) — slower but robust
     - Optionally resizes if max_dim specified
     - Saves `<stem>.jpg` into the chosen output folder (the UI defaults it to a sibling `<input-folder>-riżultat` folder)
     - Emits `log` event per file
   - Fujifilm RAF is read first by its header (`FUJIFILMCCD-RAW `, big-endian JPEG offset at byte 84 and length at 88, bounds-checked; `raf_jpeg_span()`), so no IFD walk or whole-file read. Canon CR3 (an ISO-BMFF container) has no fast path and still goes through the whole-file scan
   - TIFF parsing is manual byte-level work with no dependency: little-endian (`II`) and big-endian (`MM`), searching the IFD chain for the preview (tag 0x0201 = offset, 0x0202 = length) and sub-IFDs via 0x014a (SubIFD) and 0x8769 (ExifIFD). The binary fallback finds the largest `0xFF 0xD8 … 0xFF 0xD9` span
   - What is extracted is the camera's **preview-quality** JPEG, not the full-resolution demosaiced image. The fallback scan is slow, can pick up spurious JPEG data in metadata and must find a JPEG over 50 KB; some newer formats (e.g. Sony A1/A7RV ARW) have unusual TIFF structures that only the fallback handles. With no resize the embedded bytes and tags are kept as they are (un-rotated)
4. Backend emits `raw-done` event with success/skipped counts, output path and elapsed ms

#### Video Transcription
1. User opens Transcription tab → `preload_transcribe()` starts the worker (`transcription.rs`) if none is running
2. The engine runs in **serve mode**: loads the model once (MLX on the Mac, CTranslate2 on Windows), emits `{"type": "ready"}`, then reads requests from stdin and stays loaded between videos (1 unused minute → stopped, counted from the last request or from `preload_transcribe`)
3. User picks a file → the UI makes a request id and calls `process_video(video_path, requestId)`; Traskrittura keeps one `transcribe-update` listener and ignores events of any other id
4. Rust backend:
   - Writes the request as one JSON line to the worker; if that fails (the worker died) it starts a new one and tries once more
   - Forwards only events of the request in flight (an older engine without ids gets the id added); `done`/`error` free the worker; if the process ends mid-request the UI gets an `error`. `cancel_transcribe()` kills the worker
   - Passes `BANDITUR_MODEL_PATH` (and `MLX_MODEL_PATH` on the Mac) pointing to the local model
5. Python sidecar:
   - Resolves `ffmpeg` via `_find_ffmpeg()` — prefers the binary shipped with `imageio-ffmpeg` (collected into the release bundle), then `PATH`, then (Mac) `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`
   - Extracts audio (ffmpeg, 16kHz mono) to a temp `.wav`
   - Transcribes with MLX Whisper or faster-whisper (`asr_backend.py`; per-request language; legacy default `WHISPER_LANG=mt`)
   - Force-aligns Maltese words against the extracted waveform with the optional local MASRI Wav2Vec2 CTC model when its dependencies are available; falls back to Whisper timing if that optional pass fails or can't run. Release bundles don't include the aligner, so they skip it (see Known Quirks)
   - Keeps Maltese articles / short forms attached (`sidecar/maltese.py`: "L" "-festa" → "l-festa", "f'" "Malta" → "f'Malta")
   - Computes waveform peaks from the temp WAV (`sidecar/peaks.py`, 50 per second, 0–255)
   - Emits JSON events: `status`, `progress`, `done` (with SRT path, word list, `timing_source`, `peaks`, `peaks_rate`)
   - Frontend listens to `transcribe-update` events
6. Frontend (`src/subtitles/editor.js`):
   - Waits for the video's size, then groups the words into cues (`buildCues`: max words, max pause, `cueCharBudget()` — what fits on two lines at this look and format —, sentence ends, speaker changes) and merges split articles (`mergeArticlesInCues`, unless turned off in *Split*)
   - Edits go through the undoable `SubtitleDoc` (delta undo, above); after an edit `patchLists()` replaces only the affected rows (and their neighbours, whose first/last word are draggable towards them) and renumbers the rest, and the timeline patches its blocks the same way; a full redraw (`renderAll`) is kept for loading, a cancelled live edit, and a snapshot step. Rows use `content-visibility: auto` so a 3,000-cue list lays out only what is on screen. The *Ittri kapitali* badge waits 150 ms for a pause in editing (it matches every word against ~140 names). `node --expose-gc scripts/bench-traskrittura.mjs [cues]` measures edit latency and undo memory on a large transcript. The session (cues, look, split settings, logo, end card, waveform) autosaves as a versioned native project. Legacy `banditur_subs:<media path>`/`banditur_peaks:<media path>` records are removed only after a successful migration
   - Caption-free sections: cues only cover their words, so pauses already leave gaps; *Split* tab → "Parti mingħajr caption" + *Naddaf il-gaps* (`applyGaps`) pulls back cues stretched across pauses longer than the slider
   - Dropping a file that has a saved session shows an inline resume card ("Continue" / "Transcribe again"); the drop screen also lists recent sessions (*Recent*). Each recent has a × (first click turns it into "Delete?", a second within 3 s deletes only the saved edits and waveform via `deleteSavedSession()`; never the video) and *Clear all* (`clearSavedSessions()`, same two-step). Cmd/Ctrl+S saves `.srt` next to the source via `save_srt()`

#### Fireworks (Murtali)
1. Drop / pick a video → `analyse_fireworks`. `sidecar/fireworks.py` uses one metadata probe and streams 16 kHz mono PCM through bounded working buffers. It measures per 0.1 s: `rms` (loudness), `transient` (onset strength, spectral flux, relative to the clip's 99th percentile) and `low` (share of energy below 150 Hz), all 0–255, plus 50 Hz waveform peaks. A second ffmpeg pass decodes the picture (10 fps, 32×18 grey) and `LightStream` turns it into the `light` curve piece by piece: it keeps one piece, the previous frame and one number per frame, never the whole decoded picture, and gives the same numbers as computing it at once (`test_fireworks.py`). The UI adds `fireworks_fingerprint` and saves everything (curves included) in the project.
2. `views/murtali/segments.js` decides: `activity()` (mostly `transient`, weighted up by `low`, minus a rolling low-percentile baseline) → `findSegments()` (hysteresis from the sensitivity slider, gaps under 2.5 s merged, items under 1 s dropped, then asymmetric padding by *Distanza*) → `redetect()` (keeps `auto: false` items, replaces the rest, keeps ids / crop / keep flag of a matching old item so a Reel selection survives a slider move).
3. Thumbnails: `fireworks_thumbs` at `peakAt` minus the distance delay (the brightest burst is seen before the loudest bang is heard), with the built-in LUT applied the same way as the export.
3b. (removed: the LUT has no preview; `read_lut`, `LutPreview.svelte` and `lut.js` are gone.)
4. Export: `reel.js` `exportJob()` → `render_fireworks` → `sidecar/fireworks_render.py`: one `-ss start -t dur+0.3 -i` input per item; video: the built-in LUT first, always (`sidecar/lut.py`: the `.cube` is copied to the work folder as `lut.cube` and named by that relative name, with ffmpeg run in the work folder, so no path (spaces, Maltese letters, Windows `C:\`) is escaped in the graph; `lut3d` tetrahedral), then `fps` + (`full`: scale, or blurred-background fit for non-16:9; `reel`: `crop=w:h:x:0` + scale to 1080×1920, portrait sources scaled/padded) → trim to the item → `concat`; audio `aresample/aformat` → padded to exact length → `acrossfade=0.3` chain → `loudnorm=I=-14:TP=-1.5` → libx264 CRF 18 + AAC 192k, `+faststart`. More than 30 items render in chunks of 30 (no loudnorm), are joined by stream copy, and one last pass normalises the sound (the audio crossfade is missing at each chunk joint).

#### Awdjo
1. The screen asks `awdjo_taken` for the first free `name (nadif)[ n].ext` (`views/awdjo/awdjo.js`), then `awdjo_run` → `sidecar/awdjo.py` (`process()`): `ffmpeg -i` is parsed for the first audio stream's rate and channel layout (`inspect_text`), `working_rate()` keeps a supported rate (else 48 kHz; MXF always 48 kHz).
2. FFmpeg decodes the first stream once to an interleaved float file. Each channel is enhanced in 2.5 s chunks with a 1.25 s hop and a Hann overlap window. Settled samples are mixed with the dry audio by *Qawwa*, clipped to ±1, and written to the output mapping. The MLX and ONNX backends use the same chunk interface.
3. `mux_args()`: the original and the float file as inputs, `-map 0:v -c:v copy -map 1:a`, PCM 24-bit or AAC 320 k, metadata/chapters from the original, `-itsoffset` when the container starts late, `-progress pipe:1` (90–99 %), written to `<output>.partial` and renamed. A cancel (stdin line or EOF) stops between chunks or kills ffmpeg and removes every temporary file.
4. Working buffers are bounded by chunk length. The decoded and cleaned interleaved files use temporary disk space proportional to duration and channel count. Awdjo releases its temporary decoded file before muxing.
5. `awdjo.ModelCache` can hold one loaded enhancer across the files of a queue and release it after an idle time. **It is not wired into the app**: every file is still its own process that loads the model. `scripts/bench-awdjo-queue.py --model-dir <dir>` measures load time, cold against warm per file and peak memory on the real weights; run it on a Mac and on a Windows GPU before wiring (DECISIONS.md, 2026-12-07).

#### Behind-speaker matte
Behind-speaker captions (`sidecar/matte.py`): `matte.mp4` is rebuilt only when needed. After a build `matte.json` records the source's cache key (path, size, modified time), the length in frames and a digest of exactly which frames are cut out; a run that finds the video and a record equal to what it would build reuses the video, and any difference (a new frame cut out, a changed source, a damaged or missing record or video) rebuilds it. The frames themselves were already kept per source.

#### Subtitle editing & export

Subtitle autosave creates the snapshot at the end of the debounce or when the editor flushes before a switch. Legacy local recovery data is considered if it is newer than the saved project. Waveform extraction streams audio, and behind-speaker inference batches frames while carrying the smoothing window across batches.
1. Layout: the Svelte Traskrittura view hides its drop screen while the editor is open; the editor has its own slim bar (← back, file name and meta, *Export ▾*; the screen's *Lingwa · Proġett · Għodda* row moves into it while a file is open). Video left, **one side panel** right with the tabs *Test* (`#tx-segments`, the one-line cue list), *Stil* and *Iċċekkja* (`.sub-panel`, tab buttons `.sub-dtab[data-dtab=text|style|check]`, the open tab in `banditur_sub_tab`), the timeline bar underneath with the edit buttons (↶ ↷ *Aqsam* *Għaqqad*), zoom, *Timeline*, *Safe area* and the shortcuts button. *Stil* keeps the everyday controls on top and folds the rest into `<details class="sub-sec">` sections (open state in `banditur_sub_sections`; the *Iċċekkja* sections start open). The tab label *Iċċekkja* carries the number of unsure words plus hard-to-read captions; its two rows jump to the next one (`U`, `E`). Each row shows only its first warning badge. Under 861 px wide the video and the panel stack. The editor UI is Maltese with English technical terms (`SUB` / `TX` in `strings.js`) The editor UI is Maltese with English technical terms (`SUB` / `TX` in `strings.js`)
2. Shortcuts (editor visible, not typing; capture phase so they win over the global 0–3 view keys): `B` split · `J` join · `I`/`O` trim start/end to playhead · `Q`/`W` roll the cut with the previous/next cue · `1`/`2` move first/last word to the neighbouring cue · `[`/`]` nudge the selected word's highlight ∓50 ms (`{`/`}` ∓10 ms) · `K` keyword · `⌥`+arrows (`⇧` ×5) or dragging the caption on the paused video: exact place of this caption (`posX`/`posY` in `cue.look`; *Pożizzjoni awtomatika* resets it) · `P` big line (per-caption style `punch`: large, slanted, upper case, mid-frame) · `U` next unsure word · `E` next hard-to-read cue · `Enter`/double-click edit · `Delete` remove · `Space` play/pause · `↑`/`↓` cue · `←`/`→` ±1 s · `+`/`−` zoom · `T` timeline · `G` safe-area guides · `S` the *Stil* tab (and focus in it; `Esc` goes back to *Test*) · `?` shortcut sheet · `⌘Z`/`⇧⌘Z` undo/redo (the toast names the step undone)
3. Target cue: actions apply to the cue under the playhead, else the selected one (trim: the selected one). It's marked ▸ in the list and outlined in the timeline. Buttons are disabled with the reason in their tooltip when an action can't run (`reason()` dry-runs the op on a copy of the neighbouring cues); keyboard attempts toast the reason
4. Cue rows show readability badges from `cueIssues()` (`fast` > 20 chars/s, `short` < 0.7 s, `lines` > 2 lines). Hover tools: ✎ edit, ⇤/⇥ move word, ✕ delete. The first/last word of a row can be dragged onto the neighbouring row
5. Timeline (`timeline.js`): drag an edge to trim independently, hold Shift on a touching edge to roll the shared cut, drag the middle to move; snaps to word boundaries and the playhead (Alt = no snap); `Esc` cancels a drag. ⌘/Ctrl + scroll zooms around the pointer
6. **Names**: name spellings that differ beyond letter case (diacritics stripped, `ħ`→`h`, one-edit fuzzy matches for ≥ 5 letters; ties prefer the spelling with Maltese letters). **Articles**: `findArticleIssues()` flags assimilation mismatches (`il-ċens` → `iċ-ċens`, `id-festa` → `il-festa`), short form + article (`f'il-` → `fil-`) and dangling articles, each with a one-click fix — never changed automatically. Plus find & replace
7. **Style**: presets (Dinamiku, Pillola, Klassiku) are animated tiles (`createTiles`, hover previews on the video); the look's layers are editable below (entry, word effect, emphasis; font, size, case, colours, outline/shadow/glow/box; position, alignment, margin, chars per line, safe area; logo). Scope "Subtitle magħżul": the preset tiles set a per-cue preset (animation layers only), and every other control in the *Stil* panel changes only the selected caption — stored as `cue.look` (partial overrides, `setCueLook`/`resetCueLook` in `model.js`; allowed keys `CUE_LOOK_KEYS` in `styles.js` — box, lines and safe area stay video-wide and are greyed out). `effectiveLook()` merges them; `buildAss()` restates font, bold, size/outline/shadow, colour and outline colour inline (`\fn \b \fs \bord \shad \1c \3c`) for such captions, and the pill layer takes its own accent. Controls show the selected caption's values, labels of overridden settings turn blue, a slider drag is one undo step, setting a value back to the video's removes the override, and the row shows "Stil għalih". *✕ Bħall-bqija tal-video* clears both the caption's own preset and its look overrides (`resetCueLook`). Picking a preset designed for shorter cues offers a one-click re-split. Looks can be saved (`banditur_sub_looks`), exported/imported as `.bstyle` JSON (`{format: 'banditur-subtitle-style', formatVersion: 1, name, look}`)
7b. **Anchor & safe area**: every caption is anchored on its vertical middle (`\an5`, `\an4` when left-aligned; the preview translates by −50 %), so making the text bigger or adding a line grows it evenly up and down and it stays at the same height. *Margin* is the distance from the frame edge to that middle line; with *Żomm 'il bogħod…* on, the margin is at least the format's safe area + 4 % of the height (fixed, not size-based). The **Safe area** toggle in the timeline bar (`G`, remembered as `banditur_sub_guides`) draws the dashed safe rectangle and, on vertical videos, a sketch of the Reels UI (side buttons, user/caption/audio, top bar, red-tinted zones) — preview only, never exported
7c. **Jitla' (word effect `rise`, Dinamiku)**: a word is invisible until it is spoken, then fades in while rising 0.5 em into place (220 ms, ease-out cubic); the keyword line grows 90 % → 100 % (250 ms) and the whole block fades out over the last 180 ms; nothing overshoots and the block does not move. The timing is pure code in `styles.js` (`riseWord`, `riseKeyScale`, `riseFadeOut`, `riseAt`, `riseEdges`) read by `frameState()` for the preview and `buildAss()` for the export. libass cannot move a word inside a line, so the export writes **one event per word** (from the word's start to the cue's end) holding the whole caption laid out as it will stand, with every other word fully transparent (`\alpha&HFF&`), and moves the event: `\move` for the rise, `\t` on `\1a \3a \4a` for the fade and on `\fscx \fscy` for the keyword line, cut into short linear pieces (`RISE_EDGES`, `RISE_SCALE_EDGES`) because libass cannot ease. An invisible zero-width run (U+200B) at full size ends the keyword line so its line height, and with it the other lines, stays put while it is scaled. The entry layer is ignored for this effect. The keyword line holds `KEY_FIT` (1.5) × `maxChars` letters at full size and shrinks to `TIER_MIN` (0.6) beyond that; the small words wrap at `tierHelperChars()`; captions are cut and checked against `fitLimits()` (3 lines for the big-keyword layout). Position *Taħt in-nofs* (`lowmid`) puts the middle of the caption at 64 % of the height. A stored look or caption with the removed preset Deheb keeps its values (`REMOVED_PRESETS`, `migrateCueStyles()`)
8. Preview: `cueHtml()` uses the same `layoutFor()`/`frameState()`/`wrapLines()` as the export and each font's measured `em` ratio, with the same bundled font files, so it lines up closely with libass (checked side by side; glyph rendering differs slightly). Custom transport controls in the timeline header, so nothing covers the subtitles
9. Export menu: MP4 (burn), MOV (alpha), Save SRT, SRT/ASS as…. MP4 / MOV: the frontend builds the `.ass` (PlayRes = video size) and calls `render_subtitles`; Rust writes a temp job (`job.json` + `subs.ass`), adds `fontsDir`, spawns `transcribe --render <job.json>`, forwards stdout as `render-update` events (shown in a strip under the bar) and deletes the temp dir afterwards
10. `sidecar/subtitle_render.py`: probes the video with `ffmpeg -i`, links the bundled fonts plus any requested system family into a private `fontsdir`, and runs ffmpeg with `ass=subs.ass:fontsdir=fonts` — H.264 CRF 18 + AAC for `burn`; a transparent `color` source + `ass…:alpha=1` → ProRes 4444 (`yuva444p10le`) for `alpha`; an optional logo is overlaid with `overlay=…:shortest=1`. Progress from `-progress pipe:1`. Writing `cancel` to stdin (or stdin closing) stops ffmpeg and deletes the partial file

#### Post maker (Posts)

Batch review retains file paths and loads the current photo on demand. Replaced image bitmaps are closed after the new image is ready.
1. Templates live in the app-data folder as `post-templates/<id>/template.json` + `overlay.png` (like watermark packs: outside the bundle, survive updates). `template.json` = `{ version: 2, width:1080, height:1350, id, name, zones: [{ id, label, x, y, w, h, font, color, align, valign, case, minSize, maxSize, maxLines, lineHeight, shadow, sample }] }` — boxes in the selected 1080-wide frame, 1–2 zones, the first is required when exporting. Height is 1080, 1350 or 1920; old version-1 templates default to 1350
2. The user picks a template and a portrait (`createImageBitmap(file, { imageOrientation: 'from-image' })`), positions it (state `{ zoom, cx, cy }`, zoom 100–800 %), types the name(s); `drawPost()` redraws on every change
3. *Esporta…* renders an off-screen canvas to JPEG (quality 0.93), asks for a path with the save dialog and calls `save_post_image`; 
4. `views/posts/WorkPanel.svelte` (with `postmaker/production.js`) adds portable `.btemplate` packs, square/portrait/Story formats, branded starters, durable projects and reviewed names/CSV batches. Story preview guides use the existing subtitle safe-area geometry and are omitted from exports. While signed in, *Fajl tal-post* uploads the finished file to the server media library and stores the returned URL on the project as `data.mediaUrl` (pure rules in `posts/media-link.js`); the pasted-link field stays available always.
11. Timing and splitting rules: `setWordStart()` pins word 0 to the cue start and constrains later word starts between their neighbours; timeline drags form one undo step (stored as a delta of the cues that changed); `[`/`]` nudge 50 ms, `{`/`}` 10 ms. The words-per-caption value is a maximum, also constrained by line wrapping, pauses, sentence ends and speaker changes; re-splitting sorts words by time, and changing size or line settings can offer a re-split when captions no longer fit
12. Remembered values: export folder, last Studio tool, calendar view and theme. The last screen is not restored; start-up is always Kalendarju. UI strings live in `src/strings.js`, the Svelte views and `views/traskrittura/editor.html`; `index.html` is the app shell

#### Xogħol boards
1. `views/Xoghol.svelte` (the Pjana page) loads the profile's boards through `xoghol/board.svelte.js`, which sends `/api/tasks`-shaped requests to `xoghol/local-store.js`: one JSON document in localStorage (`banditur_xoghol`), validated with the shared `task-rules.js` (`shared/`), tested in `local-store.test.mjs`. While signed in, the same functions read and write the server's `/v1/admin/boards/*` routes through `xoghol/server-store.js` (profile `default`, tested in `server-store.test.mjs`): the app's tasks are the server's cards (notes ↔ description, label ↔ the first label), positions are dense 0-based indexes there, all boards are read at once, a stale move or rename re-reads and retries once, and a dead session signs out and asks to sign in again. The signed-in view starts empty (the local data is never migrated). The store parses the document once per distinct stored text; `board.svelte.js` puts each save's answer into the lists (nothing is read back after a save that worked), snapshots only the rows a change edits in place (`snap(...ids)`) and re-reads the board only after a failed save. It shows one board at a time (`board.boardId`; tabs; last choice in `localStorage` as `banditur_xoghol_board:<profile>`, falling back to the first board) and an empty state with a name field while the profile has none. does not poll (nothing changes behind its back)
2. Changes are optimistic: the board updates at once, the request follows, the server's row replaces the local one, and a failure restores the snapshot with a toast and re-reads the board. Cards being created have a `tmp-` id and cannot be moved/opened until saved
3. Order uses fractional `position`s (`model.js` → `positionAt`/`planMove`): a move normally rewrites only the moved card; when neighbours are too close, the target column is renumbered
4. Drag uses pointer events (not HTML5 drag-and-drop, which the webview's file-drop handling interferes with): 5 px threshold, a floating copy follows the pointer, a dashed gap marks the drop place (`dropIndex` against card midpoints), the board/column auto-scroll near edges, Esc cancels. Keyboard: `Enter` opens, `⌥`+arrows move (`keyboardTarget`)
5. `xoghol/TaskDialog.svelte` edits title, label, dates, Budget/Spent, column, checklist (each step: optional dates, Budget, Spent) and notes and saves with the revision it opened with. On `409` it re-reads the board and offers "Ara l-verżjoni tagħhom" or "Issejvja tiegħi xorta". While signed in it sends only what changed since the dialog was opened and merges the checklist step by step, so two people's changes to different things both stay; only the same field or the same step's text asks, and "xorta" then overwrites that alone
6. Boards and columns share the title/position code (`rename(type…)`, `shift(type…)`); deleting a board removes its columns/cards locally and shows the neighbouring board. The dialog's column list covers every board ("Board · Kolonna")
7. Dates are `YYYY-MM-DD`: `start_date` (optional, must be ≤ `due_date`; `datesProblem()` in `task-rules.js` also checks a PATCH that changes only one end) and `due_date`, compared with today's Malta date (`dueInfo`, `datesInfo` for the card's range); a board's last column counts as finished (no overdue colours). Money is whole cents: `budget_cents` / `spent_cents` on a card and on a checklist step (`task-rules.js`, `eurosToCents`/`centsToInput`/`moneyText`/`moneyInfo`/`budgetTotals` in `model.js`); step amounts are never added to totals. Checklist steps may carry `start_date`/`due_date` (validated in `cleanChecklist`); `stepsOf()` in `gantt-model.js` returns the dated ones and `chartRange` includes them. The `?mock` preview uses the same local store (the browser's localStorage). While signed in the server cannot express the start dates, the card/step amounts and the step dates: they stay on screen but are lost on reload (one notice per launch, `XOGHOL_SERVER` in `strings.js`); boards also cannot be reordered there (listed oldest first), so a board left/right shift is a no-op while signed in.
8. Gantt (`xoghol/GanttView.svelte`, mode in `banditur_xoghol_view`, zoom in `banditur_xoghol_scale`): rows are the board's columns then cards in board order (`ganttRows`); the range (`chartRange`) covers today and every dated card, padded and aligned to weeks/months, and the view compensates `scrollLeft` when it grows to the left. Bars drag with pointer capture; `dragDates` moves or resizes (≥ 1 day) and `setDates()` in `board.svelte.js` saves start+due optimistically without a revision check. The Gantt shows a sub-row per dated step (`setStepDates`, drag like a card; `showSteps` in `banditur_xoghol_steps`) and can create from the chart: `addTask(columnId, title, {start_date,due_date})` and `addStep(taskId, text, dates)`. Export draws its own canvas (`drawGantt`, dated cards and steps, with amounts) and saves through the Rust `save_post_image` command, which accepts `.pdf` when the bytes start with `%PDF-`. The PDF is always A4: `a4Fit()` picks landscape when the chart is wider than tall, scales it to fit inside 28 pt margins and centres it (`pdfWithJpeg(..., page)`); a very tall chart is shrunk onto one page

#### Own server (signed in)
1. Settings → **Server**: the API base URL (localStorage `banditur_server_url`, default `https://api.stcatherineband.org.mt`; editable) and the staff sign-in (`POST /v1/admin/auth/login`, the two-factor code field when asked); the key is stored as `banditur_server_session` and sent as `Authorization: Bearer` on every request (`lib/server/client.js`). At start-up `App.svelte` restores the stored token (`GET /v1/admin/auth/me`) and reads `/v1/meta` (the "app too old" notice, display-only)
2. Calendar: `kalendarju/server-store.js` reads `/v1/admin/calendar/{events,campaigns,posts,todos}` and writes with the shared rules' validation; a PATCH carries the revision and only the changed fields, in one request (the store remembers the rows it handed out). When someone else saved meanwhile, both changes are kept field by field (`lib/server/merge.js`); if both changed the same field nothing is written, the form says so, and saving again keeps this version of that field. A drag has no revision: the last one wins. Removals re-read the lists. `calendar.svelte.js` puts each answer into `cal.*`; the signed-in-aware selectors (`eventsFor` / `slotsFor` / `todosForProfile`) answer with the server's lists while signed in, so Home, ⌘K and the Brand view's campaign colours follow the server too
3. Boards: `xoghol/server-store.js` over `/v1/admin/boards/*` (the flow above); a dead session (401) signs out and asks to sign in again
4. Media: Posts → *Fajl tal-post* uploads the finished file in resumable chunks (`lib/server/uploads.js`: limits → start → parts → complete, the `uploadId` stored in `banditur_posts_upload` so an interrupted upload resumes; the returned URL is stored on the project as `data.mediaUrl`); watermark packs over `/v1/admin/watermark-packs` (zip upload / download / delete); the brand guide over `/v1/admin/brand-guide` (partial `PUT` + revision); the publish status over `/v1/admin/publish/status` (display-only)
5. Signed out none of these routes is ever called: every screen keeps its local behaviour exactly

#### YouTube Download
0. Song search: `yt_search(query, limit = 5)` (`ytmp3.rs`) cleans the query of control characters (max 200), runs `yt-dlp --flat-playlist -J --no-warnings ytsearchN:<query>` with an argument array (never a shell; the query is one element, always behind `ytsearchN:`), 45 s timeout, no Deno and no daily-update wait (the app's existing yt-dlp is used; a due update runs in the background afterwards), `yt_warm` (called once when the YouTube screen opens) fetches, unpacks and loads yt-dlp ahead of time, `ytdlp_run.py` imports yt-dlp from `<file>.unpacked` (unpacked from the zip so Python can cache bytecode; falls back to the zip), the screen caches hits per text, errors through `explain_ytdlp_error`, and maps `entries[]` to `{ id, title, channel, duration_s, thumbnail, url }` (`parse_search`, unit-tested; entries without a plain id are dropped). `views/youtube/query.js` decides link or search (`isYouTubeUrl`, a real host comparison) and cleans the hits
1. User enters a YouTube URL, picks an output folder, and chooses MP4 or MP3
2. UI calls `yt_download(url, output_dir, format)`
3. Rust backend (`ytmp3.rs`):
   - Validates the format and the URL (must be an http(s) YouTube link) and that the output folder exists
   - Gets its tools (one download at a time, `TOOLS_LOCK`): its own `yt-dlp` — the plain-Python file (`yt-dlp`, a zipapp) from the **nightly** channel, fetched with `platform::download` into `<app data>/tools/yt-dlp.pyz` (Windows: the local data folder) on first use and downloaded again when `tools/yt-dlp.checked` is over 24 h old. It is **not run as a program** (the standalone `yt-dlp.exe` unpacks itself into `%TEMP%`, which Windows blocked with a ucrtbase.dll error): the engine runs it, `transcribe-bundle --ytdlp <file> <args>` (`sidecar/ytdlp_run.py` imports it from the zip and calls `yt_dlp.main`), so the lines read back are the same. A Homebrew/pip/PATH copy is used only if there is no engine or the download fails; `ffmpeg` from the engine (`components::engine_ffmpeg()` → `_internal/imageio_ffmpeg/binaries/ffmpeg-*` in the installed engine, the app bundle, `sidecar-dist` or the venv; system ffmpeg as fallback; no ffprobe needed); a JS runtime — Homebrew/`~/.deno` Deno, else the app's own Deno (`deno-<arch>-apple-darwin.zip`, Windows `deno-x86_64-pc-windows-msvc.zip`, unzipped by `platform::unzip` into `tools/`), else Homebrew Node — passed with `--js-runtimes`. A system yt-dlp is asked (`--help`) whether it knows `--js-runtimes` and `--remote-components`; the latter (`ejs:github`) is added for pip installs that lack the challenge-solver scripts
   - Spawns `yt-dlp` with `--` before the URL (argument-injection guard)
   - Parses stdout for `[download] NN%` progress and conversion/merge markers
   - If the run fails with an "outdated" error (403, extraction/challenge failure, `looks_outdated()`), updates the app's yt-dlp immediately and retries once
   - Emits `yt-update` events: `{type:"preparing", message}` (fetching/updating tools), `{type:"progress", value}`, `{type:"converting"}`, `{type:"done", path, title}`, `{type:"error", message}`
4. Frontend updates the progress bar and offers to open the downloaded file

### Production workflow internals (2026-10-29)

<details>
<summary>Show production workflow internals (the scheduling/publishing items describe the reference backend)</summary>


- `backend/api/_lib/post-rules.js` owns shared pure destination validation and status aggregation; `delivery.js` owns resumable Graph stages. `malta-time.js`, `event-rules.js` and `task-rules.js` are shared with the desktop and live in `shared/` at the repository root, outside `backend/`: a deployment of `backend/` alone must also ship `shared/` (Vercel: include files outside the root directory). Keep every other backend import inside `backend/`.
- `schedule.js` accepts `request_id` UUIDs; its unique partial index handles repeated/concurrent submissions. Old clients can omit the ID. `posts/[id].js` uses `revision` plus a status CAS shared with the worker; a trigger increments revisions on every DB update. Handler factories support isolated tests.
- `deliveries` stores each destination's `state`, ID, container/child IDs, upload stage, retry deadline and errors. A remote ID alone is not proof that a video is published. Unknown/publishing outcomes are reviewable; retries skip confirmed published/scheduled destinations. Do not reset an unknown outcome without explicit acknowledgement.
- Worker recovery releases claims older than ten minutes while preserving delivery records. Ordinary future Facebook posts can use native scheduling; Reels/Stories use their dedicated endpoints when due. Per-run shared budget is 16 seconds, at most five jobs; external network calls also have timeouts. GitHub cadence remains fifteen minutes. Daily GET maintenance refreshes engagement and collects retained media.
- Referenced active/failed/pinned media is kept. Published references expire after `media_retention_days`; unreferenced uploads get a 24-hour grace period. Cancelling or editing a post does not delete shared media immediately.
- **Project summaries and records**: `list_projects` returns *summaries* (every field but `data`, plus `summary`: owner `profileId`, `cues` of a subtitle project, `items` and `sourcePath` of a Murtali one); `lib/project-summary.js` builds the same shape for the browser mock. Each project has a small `<id>.meta.json` beside its record; `list_projects` reads only those, and a project without one (or older than its record) is read whole once and its summary written. `projects.items` therefore holds summaries, and `getProject(id)` (`read_project`) fetches the complete record when a project is opened (Traskrittura `loadSavedSession` is async, Murtali `loadProject`, Posts `open`). Home, ⌘K, the recent lists and the event page need nothing more.
- **Posts drafts keep no image bytes in their JSON** (`postmaker/draft.js`): `data.overlayRef` pins the overlay revision (`overlay-<sha16>.png` in `projects/<id>/`, copied from the template by `pin_post_overlay`), `data.photoAsset` is a copy of a photo that has no file on disk (`photo-<sha16>.jpg`, `save_project_asset`), and a photo that is a file keeps `mediaPath` plus `data.photoSource` (`{ size, mtimeMs }` from `file_fingerprint`), checked on open (missing: the draft opens without it; changed: it opens with a notice). Asset names carry the first 16 hex digits of their SHA-256, which `read_project_asset` and import verify; assets nothing refers to are removed on save once a minute old, and with the project on delete. Editing a template after a draft was made does not change that draft; choosing a template again, or editing the template while the draft is open, pins the new overlay at the next save. Drafts saved before this change (inline `data.overlay` / `data.photo` data URLs) still open and move to files on their next save. `projects.svelte.js` serialises writes and caches the summaries; `projects.rs` validates versioned JSON, writes atomically under app-data/projects, and imports/exports `.banditur` ZIPs with optional streamed media/logo. Imports get fresh IDs, restrict named entries and clean up failed extractions. JSON/text cap 16 MB; each portable asset cap 2 GB. Browser mock fallback uses localStorage only.
- The Posts work panel (`views/posts/WorkPanel.svelte`, formerly `postmaker/workflows.js`) extends the existing engine: formats, projects, per-profile branding/starters, `.btemplate` packs and batch review/export/drafts. One `drawPost()` still draws previews and output. Native pack import validates all decoded PNGs before staged installation. New project IDs prevent overwriting earlier work; reopened projects retain their original event link.
- `subtitles/import.js` parses SRT and replaces source-time passages while preserving outside edits. Passage replacement is one undo step. Editor review combines readability/confidence, articles and names; source relink preserves project identity. Recognition language is a per-request UI selection.
- Background polling: only the in-app update check (every 3 hours) uses `lib/visible.js` `everyVisible()`: nothing runs while the window is hidden, and one catch-up run happens when it is shown again.
- `studio-jobs.svelte.js` persists a common activity index. Photo jobs have one serial lane (its saves are throttled to once a second while a job runs, with a final save when it ends and on `pagehide`), download jobs another. Correlated native IDs plus completed-file lists support cancellation/retry without replaying successful files. Restarted running/queued jobs become interrupted and need operator action. `photo_jobs.rs` guards exclusivity and cancellation.
- The app opens on Kalendarju; the Home screen (overdue posts, active jobs, *Jmiss*, *Kompla*) was removed on 2026-12-17 (DECISIONS.md). Event workspaces link native projects and Studio outputs through `eventId`.
- New native commands: `list_projects` (summaries), `read_project`, `pin_post_overlay`, `save_project_asset`, `read_project_asset`, `file_fingerprint`, `save_project`, `delete_project`, `export_project`, `import_project`, `read_work_text`, `save_work_text`, `list_media_files`, `cancel_photo_job`, `cancel_download`, `import_post_templates`. Existing photo/download commands accept optional job IDs; photo commands accept retry include lists.
- The composer, its drafts and the IndexedDB media store were removed in 2.2.0 with Skeda.

</details>

### Known quirks

- **Transcription**: one long-lived worker per app (`TxState`: the child, the request id in flight, last use). Only one request at a time: a second `process_video()` while one runs is refused with a Maltese message. The worker accepts a JSON request or a legacy plain path.
- Language is selected per request (`mt`/`en`/`it`/`auto`), defaulting to `WHISPER_LANG`. A passage is extracted directly by ffmpeg (`-ss`/`-t`, so the whole video is not decoded) before recognition and its word times are offset back to source time; the Maltese CTC pass is used only for Maltese requests. `masri_alignment_enabled()` checks that both `torch` and `ctc_forced_aligner` import, so a bundle without them keeps Whisper's timings instead of failing.
- MLX Whisper (Apple Silicon GPU) is much faster than standard Whisper but needs the custom `mlx-maltese-whisper-4bit` model. On Windows the same job is faster-whisper on CUDA (float16); VAD is off because it can drop quiet Maltese speech (DECISIONS.md, 2026-12-01). The first alignment run is slower while its model downloads.
- **YouTube**: the MP4 format string is `bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b`, remuxed to mp4. The output filename is `%(title)s.%(ext)s`; `yt-dlp` sanitises path separators in titles.
- **Parallel work**: RAW conversion uses Rayon (`files.par_iter()` in `raw_converter.rs`), so its logs arrive in completion order; atomic counters track progress. Watermarking uses batches capped at 8 / core count: parallel decode, sequential duplicate and name decisions, parallel resize/composite/encode/write, then logs and progress in filename order. Physical file write completion need not follow that order.

### Build internals

#### Dev build
```bash
npm run tauri dev
```
The `transcribe` sidecar wrapper walks up from `target/debug/` to find the project root and invokes `sidecar/transcribe.py` directly via the venv Python. This gives full Metal GPU acceleration.

#### Release build

**Windows** (`npm run build:transcribe` → `scripts/build-engine.mjs`): `venv\Scripts\python.exe -m PyInstaller --noconfirm --clean --distpath sidecar-dist --workpath build transcribe-bundle.spec` (onedir; the spec has platform branches: it collects `faster_whisper`, `ctranslate2`, `onnxruntime`, the `nvidia` cuBLAS/cuDNN/runtime/cuFFT/cuRAND DLLs, `reuse_onnx` and its licence texts, keeps `tokenizers`, `av` and `huggingface_hub`, and excludes torch, scipy, transformers, hf_xet, nltk, ctc_forced_aligner, pyannote and mlx). The script then checks the exe, the forbidden packages for that platform, the bundled ffmpeg, the cuBLAS and cuDNN `bin` folders and `ctranslate2`. `register_cuda_dlls()` adds those folders (site-packages, `_MEIPASS`, `_internal`, the exe folder) with `os.add_dll_directory` and `PATH` at start, so users need only the driver. The engine zip is large (cuDNN ~660 MB, cuBLAS ~450 MB unpacked) and must stay under GitHub's 2 GiB asset limit (`checkAssetSize` fails at 2 GiB).

The Mac transcribe sidecar uses a **release bundle plus dev fallback** to preserve Metal GPU acceleration in release builds:

**Tier 1 — Release (PyInstaller `--onedir` bundle):**
- `--onedir` keeps all `.so` files at fixed paths inside `Contents/Resources/` instead of extracting to `/tmp`, which is required for MLX to initialise the Metal backend
- The bundle is built into `sidecar-dist/transcribe-bundle/` (gitignored) and `npm run build:local` copies it to `<app data>/components/engine/<n>/` (no longer a Tauri resource; see "Local pieces")
- The wrapper script at `src-tauri/binaries/transcribe-aarch64-apple-darwin` execs `$BANDITUR_ENGINE_DIR/transcribe-bundle` when the app sets it (components folder), else the Resources bundle (older builds)

**Tier 2 — Dev fallback:**
- If the Resources bundle is not present (dev context), the wrapper walks up from `pwd` to find the project root and runs `sidecar/transcribe.py` via the venv Python

**Full release build:**
```bash
npm run tauri build
```

`tauri.conf.json`'s `beforeBuildCommand` is just `npm run build`; the engine is built by `npm run build:transcribe` (or `npm run build:desktop` = both) and, through `build:local`, only when its fingerprint changed. The Mac script:
- needs `venv/` with `pyinstaller` installed (the model is not needed to build)
- runs PyInstaller with `transcribe-bundle.spec` (onedir `COLLECT`; collects `mlx_whisper`, `mlx`, `onnxruntime` (the session API only: `add_onnxruntime()` leaves out its transformers / tools / quantization sub-packages and their sympy / pygments dependencies), `imageio_ffmpeg` and the `subtitle_render`, `maltese` and `peaks` modules; **excludes `torch`, `torchaudio`, `scipy`, `hf_xet`, `transformers`, `tokenizers`, `nltk`, `ctc_forced_aligner`, `pyannote`, `numba` and `llvmlite`** to keep the bundle small. mlx-whisper imports `numba` only for the word-timing alignment, so `sidecar/numba_shim.py` stands in for it (a `numba` whose `jit` returns the function, and `dtw_cpu` as numpy anti-diagonals: the same float32 comparisons, so the same alignment path, checked against the upstream loop and against numba in `test_numba_shim.py`; about 50 ms per 100-token × 1,500-frame window on a laptop CPU, against numba's 1 ms plus its compile on every start). Audit of the v2.6.0 engine.zip (205 MB): `mlx` 80 MB (`mlx.metallib` + `libmlx`, needed), `llvmlite` 40 MB (now gone), `imageio_ffmpeg` 22 MB (the one ffmpeg), `onnxruntime` 21 MB (matte only; DECISIONS.md 2026-12-07 on making it optional), the bootloader's PYZ 24.6 MB (of which about 10 MB was sympy, pygments, numba's Python and onnxruntime's tools: now gone))
- fixes the MLX rpaths and ad-hoc re-signs the MLX libraries
- fails if the bundle is missing `mlx.metallib` or the bundled ffmpeg, or contains any of those excluded packages

`bundle.resources` in `tauri.conf.json` now holds only the fonts; the engine and model are installed separately (below). To rebuild only the sidecar: `npm run build:transcribe`. Shipping a version: RELEASE.md.

##### Local pieces (`npm run build:local`)
Four pieces, each fingerprinted (`scripts/lib/pieces.mjs`: SHA-256 over its input files; the model by name+size): **interface** (`src`, `index.html`, `vite.config.js`, `package.json`, `package-lock.json`, `public`, `shared/`, `sidecar/awdjo-formats.json`; test files ignored), **core** (`src-tauri/src`, `src-tauri/build.rs`, Cargo files, `tauri.conf.json`, capabilities, icons, the launcher script (Mac), `models.json`, fonts, `shared/raw-extensions.json` and `sidecar/awdjo-formats.json` (both read with `include_str!`); plus the interface while `UI_LOADER` is `false`), **engine** (`sidecar/` excluding Python tests, `transcribe-bundle.spec`, the build scripts, the venv's Python version), **model**. Fingerprints are **per platform**: `fingerprintAll()` includes `platform`, the core and engine hashes include the platform id and that OS's inputs (Windows core: `tauri.windows.conf.json` instead of `src-tauri/binaries`; Windows engine: `requirements-windows.txt` and `build-engine.mjs` instead of `requirements.txt` and the bash script; the Windows model piece is empty), the interface hash is the same on both. Banditur's own version number is hashed out of `package.json`, `package-lock.json`, the Cargo files and `tauri.conf.json` (`withoutVersion()`), so a version bump alone changes no fingerprint and a screens-only release downloads only the interface. `.build-cache/manifest.json` (gitignored) remembers what was last built; `makePlan()` decides build/install per piece and `scripts/build-local.mjs` (`runBuild`, tested with fake steps in `build-local.test.mjs`) carries it out. An equivalent active engine is reused after its file tree is checked by the local builder or updater. Both platforms sort the PyInstaller standard-library archive during packaging. Otherwise, the engine and model are copied (APFS clone, falling back to a copy) to `<components>/{engine,model}/<n>.partial`, checked against the source by `treeHash`, renamed, then `installed.json` is written last; the previous version is kept, older ones removed (`scripts/lib/components.mjs`: `componentsDir` and `engineExeName()` per OS). After every real run it records the version and the ui / core / engine fingerprints in `<components>/pieces.json` (`writePieces`; core and version only when the app was installed), which the in-app update compares with a release's manifest. The core is built with `tauri build --bundles app --config src-tauri/tauri.local.json` (no DMG, no signing key) and replaces `/Applications/Banditur.app` unless the app is running. Rust: `src-tauri/src/components.rs` reads `installed.json` and resolves the engine (`BANDITUR_ENGINE_DIR`) and model (`BANDITUR_MODEL_PATH`: the downloaded `<app data>/models/<id>/` first, then the Mac's components copy) for every sidecar launch (`sidecar_command()`: transcription, render, peaks) — components folder, then the app bundle, then the checkout (dev); with none it fails with a Maltese message pointing to `npm run build:local`. `components_status` feeds Settings → Aġġornamenti (Komponenti). **Interface loader** (`src-tauri/src/ui_loader.rs`, `UI_LOADER = true`): `lib.rs` wraps the embedded assets with `LayeredAssets`; if `installed.json` names a usable `<components>/ui/<n>/` (has `index.html` and a `ui.json` whose `needsCoreApi` <= `CORE_API`) it is served instead, alone, same origin. `choose()` picks it; the version being tried is stored in `ui-state.json` and cleared by the `interface_ready` command (called from `App.svelte` once mounted); a version still marked trying at the next launch is added to `bad` and the next older one is used, then the embedded one. `reload_interface` re-selects and reloads (Settings → Aġġornamenti, and after a background update). `build-local` builds `dist`, refuses inline scripts (CSP), and installs with `ui.json`. Bump `CORE_API` by hand when a Rust command changes shape (it is 12). Only a Rust/config change needs a new app.

##### Python environment (`scripts/lib/python-env.mjs`)
Per OS: the Mac as below; Windows uses `venv\Scripts\python.exe`, finds Python through `py -3.13`, `-3.12`, `-3.11`, `-3.10` then `python`/`python3` (64-bit, 3.10–3.13), never Homebrew (with none found the error says `winget install Python.Python.3.13`), installs `requirements-windows.txt`, and afterwards uninstalls CPU `onnxruntime` and force-reinstalls `onnxruntime-gpu==<pin> --no-deps` (warning if `CUDAExecutionProvider` is missing). `.build-cache/deps.json`, keyed by platform, holds the requirements hash and Python minor; a change reinstalls. Pure decisions (`parsePythonVersion`, `isSupported` 3.10–3.13, `candidatePaths`, `pickPython`, `requiredImports` from `requirements.txt` plus PyInstaller, `planEnv`) and `ensurePythonEnv` with injectable steps; `realPythonEnv` is the real layer (argument arrays, never a shell; output to a log file or the terminal). The venv is **ok** when `venv/bin/python` runs (its version is read by running it), is in range and imports `mlx_whisper`, `imageio_ffmpeg`, `numpy`, `onnxruntime`, `PyInstaller`. Otherwise: missing/broken/unsupported → **create/recreate**; missing packages → **install** in place. A Python is searched as `python3.13` … `python3.10` in `/opt/homebrew/bin`, `/usr/local/bin`, `$(brew --prefix)/bin`, then on `PATH`, then plain `python3` only when in range (x86_64 Pythons are skipped on macOS). With none, and Homebrew present, `brew install python@3.13` runs (`HOMEBREW_NO_AUTO_UPDATE=1`, `NONINTERACTIVE=1`), then the search repeats; without Homebrew it fails with "No Python 3.10–3.13 found. Install one: brew install python@3.13". Rebuild: the old `venv` is moved to `venv.old`, the new one is created **at `venv`** (its scripts embed the path, so it cannot be built elsewhere and renamed), `pip install --upgrade pip` (optional) then `-r sidecar/requirements.txt pyinstaller`, imports verified, `venv.old` deleted; on any failure the new folder is deleted and `venv.old` moved back (a run that finds `venv.old` and no `venv` restores it first). `build-local` runs it before building the engine, prints `Python environment: …` in the plan, and a dry run only inspects. Tests: `python-env.test.mjs`.

##### In-app updates (`release_update.rs`, `release.yml`, `release-pack.mjs`)
**Publishing**. A `v*` tag or a manual release run starts the shared JavaScript checks on Ubuntu. The Mac and Windows jobs then build their own interface and native artifacts and run the platform Python tests. The Windows job also runs the Rust library tests and requires the ONNX Runtime CUDA provider before packaging. The shared engine setup action uses the same Python environment installer as `build:local`. The publish job merges both packs, uploads them to a draft, and then makes it public. See RELEASE.md for the recovery steps if publishing fails. `release-pack.mjs` checks that the tag is `v` + `package.json`'s version, zips (Mac: `ditto`; `ui.zip` = `dist/` contents, `engine.zip` = the engine bundle's contents, `Banditur.app.zip` with `--keepParent`; Windows: its own engine zip and the setup exe copied as `Banditur-setup-windows-x86_64.exe`) and writes the platform's manifest (`manifest.json` for the Mac, `manifest-windows-x86_64.json` for Windows; `ASSETS_BY_PLATFORM`, `manifestName` in `lib/release.mjs`) — `{ schema: 1, version, tag, coreApi, notes (the annotated tag's message), pieces: { ui, core, engine: { fingerprint, asset, bytes, sha256 } } }` — with the fingerprints of `fingerprintAll()` (the same function `build:local` uses). The pure parts are in `scripts/lib/release.mjs` (`release.test.mjs`). The models release (`models-v1`) is created with `--latest=false`, so `releases/latest` is always an app release.

**Checking and installing** (Rust, `src-tauri/src/release_update.rs`; pure functions and tests beside it): `update_status` fetches `https://github.com/Jacques-X/Banditur/releases/latest/download/<manifest for platform_id()>` (ureq, 30 s; no token, the repository is public) and returns `{ configured (runs from a .app, or an installed Windows exe), current, latest, notes, available, pieces: {ui, core, engine}, bytes, pending, busy, fetchError, lastResult }`. *Available* = the manifest's version is higher than the app's (and than `pieces.json`'s); *pieces* = those whose manifest fingerprint differs from `<components>/pieces.json` (`{ version, ui, core, engine }`; a missing record means everything; the engine also when none is installed). `update_install` (one at a time) downloads each changed piece (`platform::download`; the engine by delta when the release has a file list, see below) into `<components>/downloads/` (progress: `update://progress` `{ piece, pct }`), checks size and SHA-256 (`models.rs` helpers), unpacks (Mac: `/usr/bin/ditto -x -k`; Windows `platform::unzip`; the engine's completion marker is its executable's name), and: engine/ui → `<kind>/<n>.partial` → `<n>` (n = highest + 1; the interface also gets `ui.json { version, needsCoreApi }`), then `installed.json` is rewritten keeping its other keys and types (`ui` a string, `engine` a number), older versions pruned except the previous one; core → Mac `<components>/staged-app/` plus `pieces.next.json`; Windows: the installer, checked for size, SHA-256 and a leading `MZ`, staged as `staged-app\Banditur-setup.exe` + `Banditur-setup.exe.json { sha256, bytes }` (kept out of `pieces*.json` so those match the Mac's) plus `pieces.next.json`. Without a core change `pieces.json` is written at once. It returns `{ restart, ui }`. On Windows `update_restart` re-verifies the staged installer, writes `update-helper.ps1` (UTF-8 BOM) and starts System32 `powershell.exe` with separate arguments (pid, installer, SHA-256, components, exe, version) as `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`, then the app exits after 600 ms. The helper waits up to 60 s for the pid (else it relaunches and nothing changes), re-checks the SHA-256, runs the installer `/S` and waits; exit 0 → `pieces.next.json` becomes `pieces.json` and `staged-app` is removed; it writes `update-result.json` in the Mac's shape, logs to `update.log` and relaunches (on failure `ok: false` and the old app starts). On the Mac `update_restart` writes `<components>/update-helper.sh` (static text; the pid, staged app, target app, folder and version are **arguments**, never part of the script) and starts it detached in its own process group, then quits; the helper waits for the pid (60 s), moves the app to `Banditur.app.old`, moves the staged one in, clears the quarantine attribute, moves `pieces.next.json` to `pieces.json`, deletes the old app, writes `update-result.json` (`{ ok, version, at }` or `{ ok: false, error, at }`; on a failure the old app is put back) and `open`s the app; its log is `<components>/update.log`. `update_clear_result` forgets the result after the interface showed it. Interface: `lib/updates.svelte.js` (state, 3-hourly check via `everyVisible`, `startUpdate()`: install → restart confirmation, or reload the interface), pure helpers in `lib/updates.js` (`updates.test.mjs`), the card in `views/Settings.svelte`, the dot in `components/Toolbar.svelte`, texts in `strings.js` (`UPD`).

**Delta engine updates** (`scripts/lib/engine-files.mjs` + `release-pack.mjs` on the publishing side, `src-tauri/src/engine_delta.rs` + `platform::open_range` + `release_update.rs` on the app's). Next to `engine.zip` each platform publishes `engine-files.json` (Windows `engine-files-windows-x86_64.json`): `{ schema: 1, zip, files: [{ path, size, sha256, mode, offset, packed, method }], links: [{ path, target }] }`, one entry per file of the new engine with its unpacked size and SHA-256 and the place of its bytes **inside `engine.zip`** (`offset` of the data after the local header, `packed` length, `method` 0 stored or 8 deflate, read from the zip's central directory), so nothing is uploaded twice. The manifest's `pieces.engine.files` `{ asset, bytes, sha256 }` points at it (schema stays 1: an app that does not know the field ignores it). If the list cannot be made (a file missing from the zip, a zip64 archive) `release-pack` prints a warning and the release ships without it. On `update_install`, when the engine changed and an engine is installed, the app downloads and verifies the list, **hashes the installed engine's files** (rayon) and reuses each one whose size and SHA-256 equal the list's (so a damaged or edited file is just fetched again, and no earlier release's list is needed), then reads the others out of the published `engine.zip` with `Range` requests (`platform::open_range`: https only, redirects followed by hand, refuses anything but a 206 for exactly the span asked for; entries closer than 128 KiB share a request; a span is tried twice), inflates each (`flate2`), checks its size and SHA-256 as it is written, makes the symlinks, and finally checks that the folder holds exactly the list's files, links and sizes. Reused files are **copied** (on the Mac a file over 1 MB with `cp -c`, an APFS clone, so the second tree costs little disk), never linked, so the new folder is complete and independent: it goes through the same `<n>.partial` → `<n>`, `installed.json` and prune steps as a zip (`install_with`), and the previous version stays as the rollback. Any failure (no list or a bad one, no installed engine, a server that ignores `Range`, a checksum or network error, or a delta that would still fetch 70% of the zip) removes the partial folder, logs `[update] delta engine not used: …` and downloads the whole zip. `update_status` shows the delta's size (list fetched and installed files hashed once per release and engine, then cached). Progress is `update://progress` for `engine` over the fetched bytes. Windows uses the same code; it has symlink-free engines, and a list that has links is refused there (full zip). Tests: `engine-files.test.mjs`, `release-pack.test.mjs`, `engine_delta.rs`, `platform.rs` (ranges), `release_update.rs`.

**Integrity, not authenticity**: the SHA-256s protect against damaged downloads and truncated files; whoever can publish a release on the repository can publish an update (DECISIONS.md, 2026-12-01).

##### Models (`models.rs`, `src-tauri/models.json`, `scripts/upload-models.sh`)
`models.json` (compiled in with `include_str!`) lists each model: id, release tag, label, `platforms` and its files (name in the folder, asset name on the release, exact size, SHA-256; the weights last). `models.rs`: a model lives in `<app data>/models/<id>/` and counts as installed when every file has its exact size; a download goes through `<id>.partial/` (`platform::download`, size and SHA-256 per file, `model-download` progress events), and the folder is renamed into place only when everything matched. A model with a file of 0 bytes or an empty SHA-256 is "not published yet" (`published: false`) and refuses to download. A file over GitHub's 2 GiB asset limit has `"parts"` (asset, bytes, SHA-256, in order; the file's own bytes and SHA-256 are the whole's): the app checks and appends each part to the staged file, then deletes that part before downloading the next. It verifies the complete file before the staging folder is published. Entries: `maltese-whisper` and `nemotron-reuse` (Mac, `models-v1`), `maltese-whisper-ct2` (installed when `model.bin` is complete) and `nemotron-reuse-onnx` (Windows, `models-v2`). `model_status` also reports `elsewhere` (the Maltese model found in the components folder, the bundle or the checkout). Frontend: `lib/models.svelte.js` + pure `lib/models.js`. `scripts/upload-models.mjs <ids…>` (needs `gh`) uploads only the named models to their own tag (creating a prerelease if missing) and writes sizes and checksums into those entries; `upload-models.sh` wraps it for the two Mac models (RELEASE.md → Models).

**Generated files:** `src-tauri/gen/schemas/` is regenerated by every Tauri build and is not
tracked; only the macOS/Windows icons in `src-tauri/icons/` are kept (the mobile sets were unused).

---

## Troubleshooting

### Watermarks not found
Open **Settings → Watermarks** and check the pack is installed (a fresh install has none — import `Banditur.bwpack`). A watermark with only one orientation logs a warning and leaves photos of the other orientation unmarked.

### RAW conversion produces no output
- Check that RAW file contains an embedded JPEG preview > 50KB
- Some newer RAW formats require fallback binary scanning (slower but supported)

### Transcription errors
- Transcription uses the ffmpeg binary from the `imageio-ffmpeg` package (bundled in release builds) and falls back to a system ffmpeg (`brew install ffmpeg`)
- Check Python environment: `venv/bin/python -c "import mlx_whisper; print(mlx_whisper.__version__)"` (Windows: `venv\Scripts\python.exe -c "import faster_whisper, ctranslate2"`)
- Verify the file is MP4, MOV, MP3 or WAV

### Windows: engine, CUDA, installer
- Settings → Komponenti shows the engine's device. "CPU" (or Traskrittura very slow) means the engine could not start CUDA: update the NVIDIA driver; the engine brings its own CUDA libraries, so a "DLL not found" message means the engine folder is incomplete (reinstall it from Settings → Aġġornamenti, or `npm run build:local -- --force engine`).
- In a dev `venv`: `venv\Scripts\python.exe -c "import onnxruntime; print(onnxruntime.get_available_providers())"` must list `CUDAExecutionProvider`. If not, the CPU `onnxruntime` overwrote the GPU one: `python -m pip uninstall -y onnxruntime`, then `python -m pip install --force-reinstall --no-deps onnxruntime-gpu==<pin from requirements-windows.txt>` (`build:local` does this).
- SmartScreen "Windows protected your PC" on the installer: the installer is unsigned; choose More info → Run anyway.
- Awdjo or *Wara l-ispeaker* greyed out: the engine reported that it cannot (`--capabilities`); see its note in the screen.
- Antivirus holding back `transcribe-bundle.exe` or the engine folder: allow `%LOCALAPPDATA%\app.banditur.desktop\components`. Logs: `update.log` there for updates.

### YouTube download errors
- The first download needs internet to fetch yt-dlp (and Deno). yt-dlp needs the engine to be installed. If tools seem broken, quit the app and delete the `tools/` folder (Mac `~/Library/Application Support/app.banditur.desktop/tools/`, Windows `%LOCALAPPDATA%\app.banditur.desktop\tools\`); they are fetched again
- "YouTube biddel xi ħaġa…" means even the newest yt-dlp can't handle today's YouTube; the app re-checks for a fix each day and on each failure, so try again later
- Common yt-dlp errors are shown as a Maltese hint with the original line in brackets
- The URL must be an http(s) YouTube link and the output folder must already exist

### Performance issues
- RAW conversion uses Rayon across files. Watermarking uses bounded parallel batches while preserving filename-order decisions and logs.
- Transcription uses MLX on Apple Silicon and CUDA on Windows. Intel Macs, Windows without an NVIDIA GPU (CPU only, slow) and comparative speed claims have not been validated.
- Watermark scaling is cached per-size; large batches of identically-sized images are optimized

---

## Development

### Releases

Shipping a desktop version (version number, commit, tag, push) and the
checks afterwards are all in **RELEASE.md**. How Macs update is under "Updates" above.

### Where things are

AGENTS.md → "Where code lives" maps each kind of code to its folder; the Technical reference above has the
module-by-module detail (Frontend modules, Native layer, Data flows; Cloud API is reference only).

### Testing

Run checks from the repository root:
```bash
npm test                    # every *.test.mjs under src/ and scripts/ (found by glob)
npm ci --prefix backend && npm run test:backend   # the reference backend's own tests (backend/tests/)
npm run test:py             # every sidecar test (Maltese rules, passages, serve mode, ASR backends, Murtali, matte, Isfond, Awdjo chunking/mux/end-to-end, the RE-USE network on MLX where MLX exists and on ONNX)
npm run build
npm run check               # the three above
cargo test --manifest-path src-tauri/Cargo.toml --lib
```
`npm run test:backend` runs the reference backend's delivery/worker/API tests (isolated in-memory database and Graph
fixtures; the backend owns its `@supabase/supabase-js` dependency and CI runs it as a separate job). `npm test` covers the timezone/report/import/passage tests and the subtitle, post-maker and
watermark suites; each case is reported. A new `something.test.mjs` is picked up
automatically if it uses `node:test`. GitHub Actions runs the shared JavaScript suite once per CI run on Ubuntu. CI still builds the interface and runs Rust and Python tests on macOS and Windows. The Windows trial engine and installer are built separately when their inputs change, or together through a manual CI run. Native tests cover project validation/atomic writes, templates, watermark
packs and duplicate fingerprints. Python passage tests run without loading the MLX model.
For a Rust-only check without bundled model/sidecar resources:
```bash
TAURI_CONFIG='{"bundle":{"active":false,"resources":null,"externalBin":null}}' cargo test --manifest-path src-tauri/Cargo.toml --lib
```
Use `npm run dev` with `?mock` for sample UI checks;
use `npm run tauri dev` and the RELEASE.md checks for native integrations.

### Common Tasks

- **Add a Tauri command**: AGENTS.md → Conventions (feature module, register in `lib.rs`, bump `CORE_API`).
- **Rebuild everything from scratch**: `npm run build:local -- --force ui,core,engine` (the model is copied,
  not built). Deleting `src-tauri/target/` makes the next core build a full compile of tens of minutes.

---

## Tech Stack

### Desktop (Tauri)
| Layer | Technology |
|-------|-----------|
| **App Framework** | Tauri 2 (Rust + Vite) |
| **Frontend** | Svelte 5 + Vite |
| **Desktop Plugins** | shell, dialog, opener, notification |
| **Installer** | Mac: ad-hoc signed `.app`; Windows: NSIS per-user (`tauri.windows.conf.json`) |
| **Image Processing** | `image` crate, mozjpeg, kamadak-exif |
| **RAW Parsing** | Custom TIFF IFD parser (manual byte-level) |
| **Parallel Processing** | Rayon (RAW conversion and bounded watermark batches) |
| **Transcription** | MLX Whisper (Apple Silicon GPU) or faster-whisper / CTranslate2 (NVIDIA CUDA) via the Python engine |
| **Awdjo** | NVIDIA RE-USE: vendored MLX network, or ONNX Runtime on Windows |
| **HTTP, unzip** | `ureq`, `zip` (no `curl` or `unzip` processes) |
| **YouTube Download** | `yt-dlp` + `ffmpeg` (resolved at runtime) |

### Reference backend (`backend/`, not deployed)
| Layer | Technology |
|-------|-----------|
| **Runtime** | Node.js serverless functions (written for Vercel) |
| **Database / storage** | Supabase (Postgres, Storage) |
| **API Integrations** | Facebook Graph API v25.0, Instagram Graph API, Google Drive |

The desktop does not use any of it. **Updates** come from GitHub releases (`release_update.rs`, `.github/workflows/release.yml`).

### Dependencies

The manifests are the list: `package.json`, `src-tauri/Cargo.toml`, `sidecar/requirements.txt` (Mac), `sidecar/requirements-windows.txt` (Windows), `backend/package.json`.
Notes that the manifests don't say:

- `numpy` is capped below 2.6 for Numba (which mlx-whisper imports in a dev venv; the release engine has no numba, `sidecar/numba_shim.py` stands in).
- `ctc-forced-aligner` (pinned commit) pulls in `torch`; it is dev-only and excluded from the release engine, so
  installed builds use Whisper's word timing (see Transcription Models).
- `requirements-windows.txt` pins `faster-whisper` 1.2.1, `ctranslate2` 4.9.1 (CUDA 12, cuDNN 9), `nvidia-cublas-cu12`, `nvidia-cudnn-cu12`, `nvidia-cuda-runtime-cu12`, `nvidia-cufft-cu12`, `nvidia-curand-cu12` and `onnxruntime-gpu` 1.26.0 (the last CUDA 12 build; 1.27+ wants CUDA 13). faster-whisper drags in CPU `onnxruntime`, which must be replaced by the GPU wheel after install (Troubleshooting). Wheels were checked for cp313 win_amd64 only.
- `pyinstaller` is installed separately (by the venv setup, next to `requirements.txt`, not in it); it only builds the engine.
- `imageio-ffmpeg` ships the ffmpeg binary the engine uses, so installed apps need no system ffmpeg.
- `@supabase/supabase-js` is a dependency of `backend/package.json` only (the reference backend's tests resolve it from there); the desktop's `package.json` has no Supabase.

The reference database schema is `backend/supabase/schema.sql`.

---

## License

Private project; no licence file.

### Captions behind the speaker
Press `Y` on a caption to put it behind the person. A bar appears: **Aqta' l-ispeaker** cuts the person out of those frames (first time downloads a ~176 MB model). Works in the MP4 export; the transparent MOV keeps them in front.
In the preview the cut-out is drawn on a canvas over the captions from a hidden, muted twin of the video (`subtitles/mirror.js`, kept in step with the visible one); the visible `<video>` is a plain element, because WKWebView could decode a `crossorigin` video for the canvas yet paint it black.
