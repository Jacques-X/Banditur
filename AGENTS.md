# AGENTS.md

Guidance for AI coding agents working in this repository. Read this first; it is short on purpose.
Anything that explains *how a feature works* is in README.md → "Technical reference".

## Documents

Four project documents, all tracked in Git. Keep them in sync with the code in the same change.
Nothing is described in two places: put a fact where it belongs and link to it.

| File | Holds |
|------|-------|
| **AGENTS.md** (this file) | Commands, the architecture diagram, where each kind of code lives, conventions, gotchas |
| **README.md** | What the app does, setup, and the "Technical reference": module maps, data flows, the reference backend, build internals, dependencies, current limitations |
| **RELEASE.md** | Release runbook: shipping a version (bump, commit, tag, push the tag; GitHub Actions publishes the release), the models release, post-release checks |
| **DECISIONS.md** | Why deliberate choices were made. Keep history; mark superseded details |

If a change makes a statement in any of them wrong, fix it in the same change. If a change is a
deliberate trade-off, add a DECISIONS.md entry. Bundled third-party Markdown (`sidecar-dist/`, `venv/`)
is not project documentation. Do not add other Markdown files; `update.md`-style plans are temporary.

## What this is

**Banditur** — a Tauri 2 desktop app (Rust + Svelte 5), fully local since 2.2.0: post-production (Ritratti: RAW → JPG
and watermarking, Maltese transcription and subtitles, Murtali, post maker, YouTube download) and planning (Kalendarju
with campaigns and planned posts, Xogħol to-do boards). **Supabase and Vercel are gone**; scheduling,
publishing, the archive and sharing return with an own server (DECISIONS.md, 2026-11-27). `backend/` stays as a
**reference only** (not deployed, not called by the app, not part of a release). The UI is Maltese with English
technical terms. Transcription targets macOS Apple Silicon only.

## Setup and commands

```bash
npm install
python3.13 -m venv venv && venv/bin/python -m pip install -r sidecar/requirements.txt pyinstaller   # or just `npm run build:local`, which creates it
cp src-tauri/banditur-config.example.json src-tauri/banditur-config.json   # an empty {}; still needed by include_str!, gitignored, unused by the app
```

Needs Rust + Cargo, Node 20.x or 22+, cmake (mozjpeg), **Python 3.10–3.13** (3.14+ has no onnxruntime wheel; prefer 3.13). ffmpeg, yt-dlp and Deno are not needed
(the engine and the app bring their own).

| Command | Purpose |
|---------|---------|
| `npm run tauri dev` | App with hot reload |
| `npm run dev` → `http://127.0.0.1:5173/?mock` | UI in a browser with sample data; no Tauri (mock never ships) |
| `npm test` | All `*.test.mjs` under `src/`, `backend/tests/` (reference code, in memory), `scripts/` (by glob, `node:test`) |
| `npm run test:py` | `sidecar/test_maltese.py`, `test_passage.py`, `test_serve.py`, `test_fireworks.py` |
| `npm run build` | Vite build |
| `npm run check` | test + test:py + build |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | Rust unit tests |
| `npm run build:local` | Build only changed pieces (interface, core, engine, model) and install on this Mac (`--dry-run`, `--force <pieces>`, `--yes`, `--no-app`, `--app <path>`) |
| `npm run build:transcribe` | Rebuild only the PyInstaller engine |
| `node scripts/release-pack.mjs` | Run by the release workflow (macOS, after the build): zips the pieces into `release/` and writes `manifest.json`; the tag must be `v` + the `package.json` version (`RELEASE_TAG`, `GITHUB_REF_NAME` or the first argument) |
| `bash scripts/upload-models.sh` | Once, with `gh` logged in: publishes the models as the `models-v1` GitHub release and fills `src-tauri/models.json` (sizes, SHA-256); commit the file |
| `npm run smoke:meta -- --profile <id>` | Reference-backend tool: check a profile against the real Graph API without publishing |

Checks after any change: `npm run check`, the Rust tests when `src-tauri/` changed, and a click-through of the
touched screens at `?mock`.

## Architecture

```text
Desktop frontend (Svelte 5)
  |-- Tauri IPC --> Rust tools --> Python transcription/render sidecar
  |-- localStorage / app-data folder (Kalendarju, Xogħol, profiles, projects)
  |-- GitHub Releases --> in-app update downloads the changed pieces (interface, engine, app)
  '-- GitHub Releases (models-v1) --> models downloaded on demand (Maltese Whisper, Awdjo)

tag vX.Y.Z --> GitHub Actions (release.yml) builds and publishes the release

backend/  reference only (Vercel + Supabase code): not deployed, not called
```

## Where code lives

| Kind of code | Place |
|--------------|-------|
| Screens (one per tab / Studio tool) | `src/views/*.svelte`, helpers in a folder of the same name (`views/kalendarju/`, `views/xoghol/`, `views/posts/`, `views/ritratti/`, `views/marka/` (watermark packs), `views/traskrittura/`, `views/murtali/`, `views/awdjo/`) |
| Toolbar, modal, toasts, shared widgets | `src/components/` |
| App state, profiles, Tauri wrappers, job lanes, dev mock | `src/lib/` (`app.svelte.js`, `profiles.js`, `tauri.js`, `mock.js`, `photojob.svelte.js`, `studio-jobs.svelte.js`, `projects.svelte.js`, …) |
| Subtitle engine (pure model, Maltese rules, ASS styles, preview, timeline, editor) | `src/subtitles/` |
| Post-maker logic (template format, fit/placement maths, canvas renderer) | `src/postmaker/` |
| Channels a planned post can name | `src/platforms.js` (ids match `SLOT_PLATFORMS` in `backend/api/_lib/event-rules.js`) |
| Strings / Maltese error text | `src/strings.js` |
| Tokens, shared controls, legacy tool CSS | `src/styles/` |
| Native commands | `src-tauri/src/<feature>.rs`, registered in `lib.rs` (in-app updates: `release_update.rs`; its interface side `lib/updates.svelte.js` + pure `lib/updates.js`, the card in `views/Settings.svelte`; model downloads: `models.rs` + `src-tauri/models.json`, interface side `lib/models.svelte.js` + pure `lib/models.js`) |
| Transcription / render / peaks / fireworks sidecar | `sidecar/` (`transcribe.py`, `subtitle_render.py`, `peaks.py`, `maltese.py`, `fireworks.py`, `fireworks_render.py`, `lut.py`, `awdjo.py`, `awdjo_chunks.py`, `reuse_mlx/`), built by `transcribe-bundle.spec` |
| Reference backend (not deployed) | `backend/` — handlers in `backend/api/`, shared modules in `backend/api/_lib/`, SQL in `backend/supabase/`. The desktop imports only `malta-time.js`, `task-rules.js` and `event-rules.js` from `_lib/` |
| Build, release, font and pack scripts | `scripts/` (`build-local.mjs`, `release-pack.mjs` + `lib/release.mjs`, `upload-models.sh`); the release workflow is `.github/workflows/release.yml` |

Module-by-module detail: README → Technical reference → Frontend modules / Native layer (Cloud API there is the reference backend).

## Conventions

- **Tauri commands**: `#[tauri::command]` in a feature module, registered in `lib.rs`; return `Result<T, String>`;
  take `AppHandle` for logging/resources; `TxState` / `RenderState` for sidecar state; CPU-heavy work goes through
  `tauri::async_runtime::spawn_blocking`; small config/file commands may be synchronous. Bump `CORE_API`
  (`components.rs`) when a command changes shape. Events and the sidecar JSON protocol: README → Native layer.
- **Frontend**: Svelte 5 runes. Logic that can be pure lives in `.js` beside the view and has a `*.test.mjs`.
  Saved data is read through `ls.list()` / `ls.object()` (`lib/app.svelte.js`) so a wrong-shaped value cannot break
  start-up. The app makes no server calls of its own (no `api()`, no keys); errors reach the user through `friendlyError()`.
  Xogħol and Kalendarju stores answer server-shaped requests locally (`local-store.js`), so an own server can replace them.
- **Navigation**: the app starts on Home (`0`). Planning: Kalendarju, Xogħol (`1`, `2`); Studio: Video (Traskrittura | Murtali | Awdjo, one toolbar button, `VIDEO_PARTS`), Posts, Ritratti, YouTube (`⌘3`–`⌘6`). `app.tool` holds the screen actually open (`traskrittura`, `murtali` or `awdjo`), never `video`; `openTool('video')` opens the part used last, `openTool('traskrittura')` always Traskrittura (`lib/video-parts.js`). `⌘K` go anywhere, `⌘,` Settings. Plain number keys
  are off inside Studio tools, while typing and with a modal open. Window default 1280×780, minimum 960×580.
- **Look**: theme follows the system; Traskrittura, Murtali and Posts can force dark in Settings → Appearance. Toasts bottom-centre
  (errors stay until dismissed). `Modal.svelte` owns focus trap/Esc/focus return; `confirm()` uses `ConfirmDialog.svelte`.
  Preset ids stay stable while labels change (Dinamiku / Pillola / Klassiku); a removed preset id (Deheb) stays in `REMOVED_PRESETS` (`styles.js`) so stored looks and captions keep their values.
- **Backend (reference)**: `backend/` is not deployed and not called. Keep the desktop's imports from it to the pure modules `malta-time.js`, `task-rules.js` and `event-rules.js` (and list them in `scripts/lib/pieces.mjs` so a change rebuilds the interface). Handler factories (`createXHandler(client)`) exist so its tests run against an in-memory database.
- **Money, dates**: Xogħol money is whole cents; dates are `YYYY-MM-DD` compared with Malta's date; Malta summer/winter
  boundaries matter (`malta-time.js`).
- **Docs and tests**: new behaviour gets a test and a README line; a deliberate trade-off gets a DECISIONS entry.

## Gotchas

- A fresh install has **no watermarks** until a pack is imported; Ritratti blocks a watermarked run until one is chosen.
  Packs must be 3:2 / 2:3: the overlay is stretched to each photo.
- Watermark compositing is `blend_rows()` in `image_processor.rs`, on an RGB photo: per output size the scaled mark is cached with its first/last visible rows, alpha 0 is skipped, 255 copied, anything between is `(src*a + dst*(255-a) + 127) / 255` per channel (same look as `imageops::overlay`: fully opaque white may show as pure white on dark photos).
- Output JPEGs are re-encoded by mozjpeg without EXIF; the RAW converter's no-resize path keeps the embedded preview's
  bytes and tags untouched.
- **PyInstaller must be `--onedir`**: `--onefile` extracts to `/tmp` and MLX cannot start Metal.
- Release engine bundles exclude `torch`, `torchaudio`, `scipy`, `hf_xet`, `transformers`, `tokenizers`, `nltk`, `ctc_forced_aligner` and `pyannote` (the build script fails if any is present; `huggingface_hub`, `safetensors`, `numba`, `tiktoken` stay, mlx-whisper needs them), so the MASRI alignment pass runs only in dev
  (`timing_source: "whisper"` otherwise). The aligner and its model are non-commercial licensed.
- Transcription is **one long-lived worker** (sidecar serve mode): the model stays loaded between videos, every event
  carries the request id, one request at a time, stopped after 1 unused minute (after warming or after a request) or by `cancel_transcribe`.
- Xogħol and Kalendarju are local only. There is no profile switcher; data is still keyed by a profile id (`app.profileId`, the one last in use, `lib/profiles.js`): never rename an id or drop the key, or stored data disappears from view. Undo-in-the-toast puts the saved localStorage value back (`lib/undo.js`).
- Kalendarju **campaigns and planned posts (slots)** ride on the same local store; rules in `backend/api/_lib/event-rules.js` (imported), maths in `views/kalendarju/campaigns.js`. A slot's status is set by hand; *Ippubblikat* (`done`) means it went out, is closed for work (`isOpen`) but still counts for weekly targets and gaps. `post_id` stays in the data and is unused.
- The sidecar finds ffmpeg itself (`_find_ffmpeg()`: imageio-ffmpeg first) because app bundles launch with a minimal `PATH`.
- **Murtali** (`views/murtali/`, `src-tauri/src/fireworks.rs`, `sidecar/fireworks*.py`) detects from the sound plus a light peak: Python measures (audio curves, and a `light` curve from a 10 fps 32×18 grey decode of the picture; empty when the video can't be read), `segments.js` decides (`withLight`: a sound counts only after a light peak within the distance window), so a slider re-segments instantly. Saved projects without `curves.light` are re-analysed once on open. The video is never re-encoded except in the two exports (own sound only, no music); one Murtali analysis or export at a time; it never starts the Whisper model. `aresample` after `loudnorm` fails in ffmpeg 4.4: pin the format with `aformat` instead. A project LUT (`.cube`) goes through `sidecar/lut.py` (copied to `lut.cube` in the work folder — never put a user path inside a filter graph) and is previewed by `views/murtali/LutPreview.svelte` (WebGL2); the `<video>` uses `crossorigin="anonymous"` for that and falls back without it.
- **Awdjo** (`views/Awdjo.svelte`, `views/awdjo/`, `src-tauri/src/awdjo.rs`, `sidecar/awdjo*.py`, `sidecar/reuse_mlx/`) cleans speech with NVIDIA **NemotronLabs RE-USE** (`nvidia/NVIDIA-NemotronLabs-RE-USE`, OpenMDW-1.1, commercial use allowed; never the older non-commercial `nvidia/RE-USE`). The MLX network is vendored from mlx-audio (MIT) because mlx-audio needs `scipy` and `transformers`, which the release engine excludes: keep it dependency-free (mlx + numpy only) and keep the NVIDIA/MIT headers and `LICENSE-mlx-audio.txt` / `NOTICE-NVIDIA.txt` (bundled by `transcribe-bundle.spec`). The weights (38.6 MB) are NVIDIA's files republished in the `models-v1` GitHub release (`scripts/upload-models.sh`, not Hugging Face at run time) and downloaded by `models.rs` into `<app data>/models/nemotron-reuse/` (not the repo, not `components/`), with NVIDIA's `LICENSE` next to them. It runs as the one-shot `transcribe --awdjo` (own state `AwdjoState`, event `awdjo-update`; never touches the Whisper worker; one file at a time). The output is always a **new** file next to the original (`<name> (nadif).<ext>`, picture `-c:v copy`; MOV/MXF/WAV → PCM 24-bit, MP4/M4V → AAC 320 k, other containers → MOV): never overwrite, never write on the original, and the sound has exactly the original's sample count. Container → codec is decided twice and must stay in step: `soundFormat()` (`views/awdjo/awdjo.js`) and `AUDIO_OUT` (`sidecar/awdjo.py`). `test_reuse.py` needs MLX (skipped elsewhere) and uses a tiny network; the real weights were never in the tests.
- Missing model falls back to `mlx-community/whisper-large-v3-mlx`, which is the non-Maltese model; so Traskrittura refuses Maltese transcription while the Maltese model (`<app data>/models/maltese-whisper/`, downloaded from `models-v1`, or a `build:local` copy) is missing. **Models** (`models.rs`, `src-tauri/models.json`): a model counts as installed only when every file has its exact size; downloads go through `<id>.partial/` with size + SHA-256 checks and are renamed into place; empty checksums mean "not published yet" and refuse to download. A new model version is a new `models-vN` tag plus the tag in `models.json`.
- YouTube: `yt-dlp` is spawned directly with `--` before the URL; the song search (`yt_search`) passes the user's text as one `ytsearchN:` argument, never through a shell; the app downloads its own `yt-dlp` and Deno on first use.
- `src-tauri/gen/schemas/` is generated and untracked; only macOS/Windows icons are kept.
- `_to_delete*/` and `.xfer*/` transfer leftovers are git-ignored; delete them rather than commit them.
- **In-app updates** (README → Updates; Build internals → In-app updates): a `vX.Y.Z` tag makes `release.yml` build and publish `ui.zip`, `engine.zip`, `Banditur.app.zip` and `manifest.json` (per piece: fingerprint from `pieces.mjs`, asset, size, SHA-256); never publish by hand and never move a published tag. `release_update.rs` reads `releases/latest/download/manifest.json` (unauthenticated; the repo must stay public; the models release is `--latest=false` so it never counts as latest), offers an update only when its version is higher than the app's, and downloads only the pieces whose fingerprint differs from `<components>/pieces.json` (written by Rust after an install and by `build:local` after a build). Engine and interface are installed like `components.mjs` does (`<n>.partial` → `<n>`, `installed.json` rewritten keeping other keys and types, previous version kept); the app core is only **staged** (`staged-app/` + `pieces.next.json`) until `update_restart` starts `update-helper.sh` detached, which swaps the bundle after the app quits (restores the old one on failure, writes `update-result.json`, reopens). The helper script is static text: every path and value is an argument, never interpolated (the version is cut to `[0-9.]`). Integrity is SHA-256 only, the app is ad-hoc signed. Banditur's own version number is hashed out of `package-lock.json`, the Cargo files and `tauri.conf.json` (`withoutVersion()` in `pieces.mjs`), so a screens-only release downloads only the interface and the app keeps its older number (the updater compares with the higher of the app's version and `pieces.json`'s); keep the fingerprint inputs identical between CI and `build:local` (CI uses an empty `banditur-config.json`). `CORE_API` is 11 (4: the first `update_*` commands; 5: the fireworks commands; 6: the Awdjo commands; 7: `make_matte`; 8: `yt_search`; 9: the Ritratti culling commands; 10: the album cover overlay commands and `warm` / `contrast` on `process_images`; 11: the GitHub-release `update_*` commands, the `model_*` commands, `awdjo_model_*` removed). `archive_*` and `get_config` in `src-tauri/` are registered but unused since 2.2.0 (remove them when `cargo` is available).
- **The Python venv self-heals** (`scripts/lib/python-env.mjs`, used by `build-local` before it builds the engine): missing, broken, unsupported (outside 3.10–3.13) → rebuilt with a found or Homebrew-installed Python 3.13; missing packages or a changed `requirements.txt` / Python → `pip` inside it. Always call `venv/bin/python -m pip …` / `-m PyInstaller`, never the `pip` script (a venv's scripts embed its path). PyInstaller is installed with the requirements but is not listed in `requirements.txt`. Never put a path in a shell string.
- Do not imply the installed app was updated because the source was edited; `npm run build:local` (or the in-app update) is a separate step (RELEASE.md).
- Current limitations (local-only features, estimated SRT timings, Murtali detection, unused Rust):
  README → Current limitations. Keep them explicit when describing behaviour.

- Behind-speaker captions: `sidecar/matte.py` (`--matte`, `make_matte` command in `fireworks.rs`, `CORE_API` 7) makes per-frame masks; `render_subtitles` takes `assBehind` + `matte` (only a `matte.mp4` under `<app_data>/matte`); `buildAss(..., {layer:'front'|'behind'|'all'})`; editor state `matte` is saved in the project. The preview's cut-out reads frames from a hidden `crossorigin` twin of the video (`src/subtitles/mirror.js`); never set `crossorigin` on the visible `#tx-video` (WKWebView paints it black). The captions editor is one side panel with three tabs (Test | Stil | Iċċekkja; `src/subtitles/panel.js`, markup `views/traskrittura/editor.html`): keep every `id` / `data-look` / `data-act` hook when moving controls.
- **Ritratti culling** (`views/ritratti/cull.js` pure decisions + tests, `scan.svelte.js`, `CullGrid.svelte`; `src-tauri/src/photo_scan.rs`): Rust measures once (`scan_photos`), JS decides, the run gets `includeFiles` + `gamma` (file name → gamma) and no checks of its own. The brightness preview (SVG gamma filter) and `apply_gamma` in `image_processor.rs` must stay the same curve; `brightGamma` (JS) and `bright_gamma` (Rust) are pinned by tests on both sides. Scan and run share the photo lane's single guard, so the run stops a running scan first. Cull choices go to the app data folder, thumbnails to the app cache, never into the photo folder. Thresholds are starting values (top of `cull.js`). **Look = three curves**: Dawl, Sħana and Kuntrast are one look (`lookTables` in cull.js, `look_tables` / `apply_look` in `image_processor.rs`, 65 points per channel); the grid's SVG filters, the cover canvas's pixel LUTs and the export LUTs all come from the same points, and Rust pins a JS-generated table (`look_tables_match_the_webview`), so change both together. **Album cover** (`views/ritratti/cover.js` pure + tests, `cover-draw.js`, `CoverEditor.svelte`, `album.svelte.js`; `src-tauri/src/album_cover.rs`): one fixed PNG overlay in `<app data>/album-cover/`, text at three fixed spots, the cover's settings in the folder's cull file (`edits.cover`); load photos for the canvas with `fetch` → `createImageBitmap`, never an `<img>` on the asset URL (taints the canvas).
