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
| **RELEASE.md** | Release runbook: shipping a version (bump, commit, tag, push the tag; GitHub Actions builds both platforms and publishes), the models releases, post-release checks |
| **DECISIONS.md** | Why deliberate choices were made. Keep history; mark superseded details |

If a change makes a statement in any of them wrong, fix it in the same change. If a change is a
deliberate trade-off, add a DECISIONS.md entry. Bundled third-party Markdown (`sidecar-dist/`, `venv/`)
is not project documentation. Do not add other Markdown files; a plan file is temporary and deleted when its work ships.

## What this is

**Banditur** — a Tauri 2 desktop app (Rust + Svelte 5) for **macOS Apple Silicon** and **Windows 11 x64 with an NVIDIA GPU** (2.6.0), fully local since 2.2.0: post-production (Album: RAW → JPG
and watermarking, Maltese transcription and subtitles, Murtali, post maker, YouTube download) and planning (Kalendarju
with campaigns and planned posts, a To-do tab of Xogħol boards). **Supabase and Vercel are gone**; scheduling,
publishing, the archive and sharing return with an own server (DECISIONS.md, 2026-11-27). `backend/` stays as a
**reference only** (not deployed, not called by the app, not part of a release). The UI is Maltese with English
technical terms. Transcription is MLX Whisper on the Mac and faster-whisper (CTranslate2, CUDA) on Windows; Awdjo is MLX on the
Mac and ONNX Runtime on Windows; the engine says what it can do (`--capabilities`) and the interface hides what it cannot.

## Setup and commands

```bash
npm install
npm run build:local     # creates the Python venv (and repairs it later), builds what changed, installs it
```

**macOS**: Rust + Cargo, Node 20.x or 22+, cmake (mozjpeg), **Python 3.10–3.13** (3.14+ has no onnxruntime wheel; prefer 3.13).
**Windows 11 x64**: Visual Studio 2022 Build Tools (C++ and a Windows SDK), Rust stable (MSVC), Node 22, Python 3.13 (`winget install Python.Python.3.13`),
cmake and NASM (`choco install nasm cmake`); an NVIDIA driver to run the engine on the GPU. ffmpeg, yt-dlp and Deno are not needed on either
(the engine and the app bring their own). Nothing needs `src-tauri/banditur-config.json` any more.

| Command | Purpose |
|---------|---------|
| `npm run tauri dev` | App with hot reload |
| `npm run dev` → `http://127.0.0.1:5173/?mock` | UI in a browser with sample data; no Tauri (mock never ships). `&platform=windows`, `&noawdjo`, `&nomatte`, `&nocaps`, `&device=cpu` imitate Windows and engine capabilities |
| `npm test` | All `*.test.mjs` under `src/`, `backend/tests/` (reference code, in memory), `scripts/` (by glob, `node:test`) |
| `npm run test:py` | `scripts/run-py-tests.mjs`: runs every `sidecar/test_*.py` with the venv's Python (else `python3`/`python`/`py -3`) and fails if any failed; MLX tests skip off a Mac |
| `npm run build` | Vite build |
| `npm run check` | test + test:py + build |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | Rust unit tests |
| `npm run build:local` | Build only changed pieces and install them. Mac: interface, core, engine, model, installs the app (`--dry-run`, `--force <pieces>`, `--yes`, `--no-app`, `--app <path>`). Windows: interface, engine and core (NSIS installer; its path is printed), no model piece; the installer runs silently only with `--install` |
| `npm run build:transcribe` | Rebuild only the PyInstaller engine (`scripts/build-engine.mjs`; Mac runs the bash script, Windows runs PyInstaller itself) |
| `node scripts/release-pack.mjs [--platform macos-aarch64\|windows-x86_64] [tag]` | Run by the release workflow after each platform's build: zips the pieces into `release/` and writes the platform's manifest; the tag must be `v` + the `package.json` version. `release-pack.mjs merge <macDir> <windowsDir> <outDir>` (publish job) joins both |
| `node scripts/upload-models.mjs <ids…> [--dir id=path] [--dry-run\|--list]` (`npm run upload:models`) | With `gh` logged in: uploads only the named models to their own tag from `models.json` and writes sizes and SHA-256 into those entries; commit the file. `upload-models.sh` wraps it (no argument = the two Mac models, `models-v1`) |
| `npm run smoke:meta -- --profile <id>` | Reference-backend tool: check a profile against the real Graph API without publishing |

Checks after any change: `npm run check`, the Rust tests when `src-tauri/` changed, and a click-through of the
touched screens at `?mock`.

## Architecture

```text
Desktop frontend (Svelte 5)
  |-- Tauri IPC --> Rust tools --> Python transcription/render sidecar
  |-- localStorage / app-data folder (Kalendarju, Xogħol, profiles, projects)
  |-- GitHub Releases --> in-app update downloads the changed pieces (interface, engine, app / installer)
  '-- GitHub Releases (models-v1 Mac, models-v2 Windows) --> models downloaded on demand (Maltese Whisper, Awdjo)

Python engine: asr_backend.py (MLX | CTranslate2), awdjo.py (reuse_mlx | reuse_onnx); `--capabilities` tells the UI what exists

tag vX.Y.Z --> GitHub Actions (release.yml): build-mac + build-windows --> publish (draft, then latest)

backend/  reference only (Vercel + Supabase code): not deployed, not called
```

## Where code lives

| Kind of code | Place |
|--------------|-------|
| Screens (one per tab / Studio tool) | `src/views/*.svelte`, helpers in a folder of the same name (`views/kalendarju/`, `views/xoghol/`, `views/posts/`, `views/ritratti/`, `views/marka/` (watermark packs), `views/traskrittura/`, `views/murtali/`, `views/awdjo/`, `views/brand/`) |
| Toolbar, modal, toasts, shared widgets | `src/components/` |
| App state, profiles, Tauri wrappers, job lanes, dev mock | `src/lib/` (`app.svelte.js`, `profiles.js`, `tauri.js`, `mock.js`, `photojob.svelte.js`, `studio-jobs.svelte.js`, `projects.svelte.js`, …) |
| Subtitle engine (pure model, Maltese rules, ASS styles, preview, timeline, editor) | `src/subtitles/` |
| Post-maker logic (template format, fit/placement maths, canvas renderer) | `src/postmaker/` |
| Channels a planned post can name | `src/platforms.js` (ids match `SLOT_PLATFORMS` in `backend/api/_lib/event-rules.js`) |
| Platform, modifier keys, paths, engine capabilities | `src/lib/platform.js` (+ `.svelte.js`: OS, `modKey`, `keys()`, file-manager word), `src/lib/paths.js` (the only place paths are split or joined), `src/lib/capabilities.js` (+ `.svelte.js`: gates Awdjo and behind-speaker captions) |
| Strings / Maltese error text | `src/strings.js` (words that name the OS are getters) |
| Tokens, shared controls, legacy tool CSS | `src/styles/` |
| Native commands | `src-tauri/src/<feature>.rs`, registered in `lib.rs`; OS differences (platform id, reveal, download, unzip, `which`, `no_window`, `allow_folder`) in `platform.rs` (in-app updates: `release_update.rs`; its interface side `lib/updates.svelte.js` + pure `lib/updates.js`, the card in `views/Settings.svelte`; model downloads: `models.rs` + `src-tauri/models.json`, interface side `lib/models.svelte.js` + pure `lib/models.js`) |
| Transcription / render / peaks / fireworks sidecar | `sidecar/` (`transcribe.py`, `asr_backend.py` (MLX and CTranslate2 backends, CUDA DLL registration), `subtitle_render.py`, `peaks.py`, `maltese.py`, `fireworks.py`, `fireworks_render.py`, `lut.py`, `awdjo.py`, `awdjo_chunks.py`, `reuse_mlx/`, `reuse_onnx/`, `matte.py`), built by `transcribe-bundle.spec`; Windows packages in `requirements-windows.txt` |
| Reference backend (not deployed) | `backend/` — handlers in `backend/api/`, shared modules in `backend/api/_lib/`, SQL in `backend/supabase/`. The desktop imports only `malta-time.js`, `task-rules.js` and `event-rules.js` from `_lib/` |
| Build, release, font and pack scripts | `scripts/` (`build-local.mjs`, `build-engine.mjs`, `run-py-tests.mjs`, `release-pack.mjs` + `lib/release.mjs`, `upload-models.mjs`, model tools `verify-model-source.py`, `convert-model-ct2.py`, `export-reuse-onnx.py`); workflows `.github/workflows/release.yml` and `ci.yml` (shared JavaScript checks in `test.yml`, native CI on macOS and Windows) |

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
- **Platforms**: a shortcut or label is written with the Mac symbols and passed through `keys('⌘Z')` (→ "Ctrl+Z" on Windows); handlers test `modKey(e)`, never `metaKey` directly. Every path is split, joined or named only through `lib/paths.js` (it accepts `\`). Before showing a user-chosen file through the asset protocol, `await allowFolder(path)` (`lib/tauri.js`). In Rust every process spawned for work gets `platform::no_window` (a console window flashes on Windows otherwise), downloads go through `platform::download`, zips through `platform::unzip`, program lookup through `platform::which`; **never** `curl`, `unzip`, `which` or a Homebrew path in new code (the one existing exception: the Mac updater unpacks `Banditur.app.zip` with `ditto`, which keeps the bundle's symlinks). Reveal-in-folder uses `platform::reveal`.
- **Navigation**: the app starts on Home (`0`). The toolbar is Home plus two sections, each a plain name (no arrow) whose pages slide out sideways inline (`lib/nav-sections.js` `SECTIONS`, markup in `components/Toolbar.svelte`): **Soċjali** (Kalendarju `⌘1`, its To-do tab shows the Xogħol boards, there is no Xogħol screen or key `2`; Posts `⌘4`, Brand guide (view `brand`, no digit)), **Studio** (Traskrittura `⌘3`, Murtali, Awdjo, Album `⌘5` (was Ritratti until 2026-12-07; the id `ritratti`, `views/Ritratti.svelte`, `views/ritratti/` and stored keys keep the old name), YouTube `⌘6`). Hover (150 ms) or click opens a section, only one is open at a time; a click pins it until Esc, a pick, an outside click or the name again. The section holding the open page stays out while nothing else is hovered or pressed (Studio while in Traskrittura). The name just hovered or pressed is anchored under the pointer: while the slide runs, `Toolbar.svelte` shifts the centred pill so that name's left edge stays put (clamped so it never touches the app name or the buttons at the right), and recentres when the pointer leaves the bar. `fit()` measures with Studio (the widest) open. `app.tool` holds the screen actually open (`traskrittura`, `murtali` or `awdjo`), never `video`; there is no Video toolbar button, `openTool('video')` still opens the part used last (`lib/video-parts.js`). `⌘K` go anywhere, `⌘,` Settings. Plain number keys
  are off inside Studio tools, while typing and with a modal open. Window default 1280×780, minimum 960×580.
- **Look**: theme follows the system; Traskrittura, Murtali and Posts can force dark in Settings → Appearance. Toasts bottom-centre
  (errors stay until dismissed). `Modal.svelte` owns focus trap/Esc/focus return; `confirm()` uses `ConfirmDialog.svelte`.
  Preset ids stay stable while labels change (Dinamiku / Pillola / Klassiku); a removed preset id (Deheb) stays in `REMOVED_PRESETS` (`styles.js`) so stored looks and captions keep their values.
- **Backend (reference)**: `backend/` is not deployed and not called. Keep the desktop's imports from it to the pure modules `malta-time.js`, `task-rules.js` and `event-rules.js` (and list them in `scripts/lib/pieces.mjs` so a change rebuilds the interface). Handler factories (`createXHandler(client)`) exist so its tests run against an in-memory database.
- **Money, dates**: Xogħol money is whole cents; dates are `YYYY-MM-DD` compared with Malta's date; Malta summer/winter
  boundaries matter (`malta-time.js`).
- **Docs and tests**: new behaviour gets a test and a README line; a deliberate trade-off gets a DECISIONS entry.

## Gotchas

- A fresh install has **no watermarks** until a pack is imported; Album blocks a watermarked run until one is chosen.
  Packs must be 3:2 / 2:3: the overlay is stretched to each photo.
- Watermark compositing is `blend_rows()` in `image_processor.rs`, on an RGB photo: per output size the scaled mark is cached with its first/last visible rows, alpha 0 is skipped, 255 copied, anything between is `(src*a + dst*(255-a) + 127) / 255` per channel (same look as `imageops::overlay`: fully opaque white may show as pure white on dark photos).
- Output JPEGs are re-encoded by mozjpeg without EXIF; the RAW converter's no-resize path keeps the embedded preview's
  bytes and tags untouched.
- **PyInstaller must be `--onedir`** on both platforms: `--onefile` extracts to a temp folder, where MLX cannot start Metal and the CUDA DLLs are not found.
- Release engine bundles exclude `torch`, `torchaudio`, `scipy`, `hf_xet`, `transformers`, `nltk`, `ctc_forced_aligner` and `pyannote`, and on the Mac also `tokenizers`; on Windows `mlx` and `mlx_whisper` are excluded instead, and `tokenizers`, `av`, `huggingface_hub` stay (faster-whisper needs them). The build fails if a forbidden package is present (`forbiddenFor(platform)` in `build-engine.mjs`; `huggingface_hub`, `safetensors`, `numba`, `tiktoken` stay on the Mac, mlx-whisper needs them), so the MASRI alignment pass runs only in dev
  (`timing_source: "whisper"` otherwise). The aligner and its model are non-commercial licensed.
- **Windows data folders**: components (engine, interface, installer staging), models and the yt-dlp/Deno tools live under `%LOCALAPPDATA%\app.banditur.desktop\` (`app_local_data_dir`; they are GBs, never Roaming; `BANDITUR_COMPONENTS_DIR` overrides the components base); projects, watermark packs, cull files and the rest stay in `app_data_dir` as on the Mac. The engine is `transcribe-bundle.exe`, spawned directly (no `externalBin`). Windows config is `src-tauri/tauri.windows.conf.json`: Tauri merges it as a JSON merge patch, so an array there (`externalBin`, `window`) replaces the base whole.
- **Engine capabilities**: `transcribe-bundle --capabilities` prints one JSON line (`asr`, `device`, `awdjo`, `matte`; no model load); `engine_capabilities` caches it per engine, an old or missing engine gets the platform default. Env vars the engine reads: `BANDITUR_MODEL_PATH` (always set; `MLX_MODEL_PATH` too on the Mac), `BANDITUR_ASR=mlx|ct2`, `BANDITUR_AWDJO=mlx|onnx`, `BANDITUR_VAD=1` (VAD off by default). Without a model path Windows uses faster-whisper's `large-v3` by name.
- **onnxruntime on Windows**: faster-whisper pulls in CPU `onnxruntime`, which shares a folder with `onnxruntime-gpu`; after any install the CPU wheel must be uninstalled and `onnxruntime-gpu==<pin>` force-reinstalled with `--no-deps` (`python-env.mjs` does it for local builds and through the shared CI and release action; the pin is read from `requirements-windows.txt`). Otherwise the CUDA provider silently disappears. CUDA DLLs come from the `nvidia-*` wheels and are registered by `register_cuda_dlls()` at engine start; users need only the driver.
- **Line endings**: the repository is LF; on Windows set `git config core.autocrlf false` (CI and the release workflow do), or fingerprints and tests differ. The interface fingerprint is the same on both platforms (`ui.zip` is shared), so a CRLF checkout would make Windows's interface differ from the Mac's and the release merge fails.
- Transcription is **one long-lived worker** (sidecar serve mode): the model stays loaded between videos, every event
  carries the request id, one request at a time, stopped after 1 unused minute (after warming or after a request) or by `cancel_transcribe`.
- Xogħol and Kalendarju are local only. There is no profile switcher; data is still keyed by a profile id (`app.profileId`, the one last in use, `lib/profiles.js`): never rename an id or drop the key, or stored data disappears from view. Undo-in-the-toast puts the saved localStorage value back (`lib/undo.js`).
- **Brand guide** (`views/Brand.svelte`, pure model and tests in `views/brand/`): per-profile JSON in `banditur_brand:<profileId>`, always read through `parse()` / `clean()` (damaged data gives the defaults; an emptied list stays empty). Files are pasted https Drive links only (`driveLink()` drops any other host, so keep every link going through it before `openUrl`); the app has no Drive access (DECISIONS.md 2026-12-07). Campaign colours are read from the Kalendarju store, never copied. Editing works on a draft that *Issejvja* cleans and stores.
- Kalendarju **campaigns and planned posts (slots)** ride on the same local store; rules in `backend/api/_lib/event-rules.js` (imported), maths in `views/kalendarju/campaigns.js`. A slot's status is set by hand; *Ippubblikat* (`done`) means it went out, is closed for work (`isOpen`) but still counts for weekly targets and gaps. `post_id` stays in the data and is unused. A slot also holds `caption`, `media_url` / `media_name` (an https Drive link); a post with caption, file, platform and day is queued by itself (`isQueued`, no switch); its status runs idea → draft → ready → **scheduled** → done (*scheduled* counts as prepared, `isPrepared`); poster/video is the type text read by `formatOf()`. Readiness and the schedule request are pure (`kalendarju/scheduling.js`); `submitSchedule()` stays a refusal until the own server exists, a post without a time goes out at 07:30.
- The sidecar finds ffmpeg itself (`_find_ffmpeg()`: imageio-ffmpeg first) because app bundles launch with a minimal `PATH`.
- **Murtali** (`views/murtali/`, `src-tauri/src/fireworks.rs`, `sidecar/fireworks*.py`) detects from the sound plus a light peak: Python measures (audio curves, and a `light` curve from a 10 fps 32×18 grey decode of the picture; empty when the video can't be read), `segments.js` decides (`withLight`: a sound counts only after a light peak within the distance window), so a slider re-segments instantly. Saved projects without `curves.light` are re-analysed once on open. The video is never re-encoded except in the two exports (own sound only, no music); one Murtali analysis or export at a time; it never starts the Whisper model. `aresample` after `loudnorm` fails in ffmpeg 4.4: pin the format with `aformat` instead. The one **built-in LUT** (`sidecar/murtali.cube`, bundled by `transcribe-bundle.spec`; replace the file to change the look) goes through `sidecar/lut.py` on every export and thumbnail (copied to `lut.cube` in the work folder, named relatively with ffmpeg run there — never put a user path or a Windows path inside a filter graph); there is no picker, strength or preview.
- **Awdjo** (`views/Awdjo.svelte`, `views/awdjo/`, `src-tauri/src/awdjo.rs`, `sidecar/awdjo*.py`, `sidecar/reuse_mlx/`) cleans speech with NVIDIA **NemotronLabs RE-USE** (`nvidia/NVIDIA-NemotronLabs-RE-USE`, OpenMDW-1.1, commercial use allowed; never the older non-commercial `nvidia/RE-USE`). On Windows the same weights run through ONNX Runtime (`sidecar/reuse_onnx/`, numpy + onnxruntime only; `model.onnx` made by `scripts/export-reuse-onnx.py`, published as `nemotron-reuse-onnx` in `models-v2` with NVIDIA's `LICENSE`; `awdjo.py` picks the backend, `BANDITUR_AWDJO` overrides); chunks, wet/dry, `AUDIO_OUT`, the exact sample count and the new-file rule are the same for both. The MLX network is vendored from mlx-audio (MIT) because mlx-audio needs `scipy` and `transformers`, which the release engine excludes: keep it dependency-free (mlx + numpy only) and keep the NVIDIA/MIT headers and `LICENSE-mlx-audio.txt` / `NOTICE-NVIDIA.txt` (bundled by `transcribe-bundle.spec` on both platforms; `reuse_onnx` headers point at them). The ONNX path agrees with MLX to ~7e-4 max difference (61 dB) on a test clip; keep `test_reuse_onnx.py` green when touching either network. The weights (38.6 MB, `models-v1`; the 38.9 MB ONNX file in `models-v2`) are NVIDIA's files republished in a GitHub release (`scripts/upload-models.mjs`, not Hugging Face at run time) and downloaded by `models.rs` into `<app data>/models/nemotron-reuse/` (Windows: `<local data>\models\nemotron-reuse-onnx\`) (not the repo, not `components/`), with NVIDIA's `LICENSE` next to them. It runs as the one-shot `transcribe --awdjo` (own state `AwdjoState`, event `awdjo-update`; never touches the Whisper worker; one file at a time). The output is always a **new** file next to the original (`<name> (nadif).<ext>`, picture `-c:v copy`; MOV/MXF/WAV → PCM 24-bit, MP4/M4V → AAC 320 k, other containers → MOV): never overwrite, never write on the original, and the sound has exactly the original's sample count. Container → codec is decided twice and must stay in step: `soundFormat()` (`views/awdjo/awdjo.js`) and `AUDIO_OUT` (`sidecar/awdjo.py`). With `awdjo: false` (the engine cannot) the screen says so and last-used, saved screen and ⌘K never land on it. `test_reuse.py` needs MLX (skipped elsewhere) and uses a tiny network; the real weights were never in the tests.
- Missing model falls back to `mlx-community/whisper-large-v3-mlx` (Mac) or faster-whisper `large-v3` (Windows), which are the non-Maltese models; so Traskrittura refuses Maltese transcription while the Maltese model (Mac `<app data>/models/maltese-whisper/` from `models-v1`, or a `build:local` copy; Windows `<local data>\models\maltese-whisper-ct2\` from `models-v2`) is missing. **Models** (`models.rs`, `src-tauri/models.json`): each entry has `platforms` and `model_*` commands see only this platform's; a model counts as installed only when every file has its exact size; downloads go through `<id>.partial/` with size + SHA-256 checks and are renamed into place; bytes 0 or an empty SHA-256 is the **placeholder rule**: "not published yet", the download is refused. A file over 2 GiB (the GitHub asset limit) is published as `"parts"` by `upload-models.mjs` and joined by `models.rs` (`maltese-whisper-ct2`'s `model.bin`). A new model version is a new `models-vN` tag plus the tag in `models.json`.
- YouTube: yt-dlp (the app's downloaded plain-Python file) is run by the engine (`transcribe-bundle --ytdlp <file> <args>`, `sidecar/ytdlp_run.py`), never as `yt-dlp.exe` (Windows blocks its unpack into %TEMP%), with `--` before the URL; the song search (`yt_search`) passes the user's text as one `ytsearchN:` argument, never through a shell; the app downloads its own `yt-dlp` and Deno on first use.
- `src-tauri/gen/schemas/` is generated and untracked; only macOS/Windows icons are kept.
- `_to_delete*/` and `.xfer*/` transfer leftovers are git-ignored; delete them rather than commit them.
- **In-app updates** (README → Updates; Build internals → In-app updates): a `vX.Y.Z` tag makes `release.yml` build on a Mac and a Windows runner and publish, per platform, a manifest and the pieces; never publish by hand and never move a published tag. Assets: Mac `manifest.json`, `ui.zip`, `engine.zip`, `Banditur.app.zip` (byte-compatible with the 2.4.x format, so older Macs keep updating); Windows `manifest-windows-x86_64.json`, `engine-windows-x86_64.zip`, `Banditur-setup-windows-x86_64.exe`; `ui.zip` is **shared** (the Windows manifest points at the Mac's copy). The publish job creates a **draft**, uploads, then flips it to latest, so `releases/latest` never shows half a release. `release_update.rs` reads the platform's manifest from `releases/latest/download/` (unauthenticated; the repo must stay public; the models releases are `--latest=false`), offers an update only when its version is higher than the app's, and downloads only the pieces whose fingerprint differs from `<components>/pieces.json` (written by Rust after an install and by `build:local` after a build). Engine and interface are installed like `components.mjs` does (`<n>.partial` → `<n>`, `installed.json` rewritten keeping other keys and types, previous version kept); the app core is only **staged** until `update_restart` starts a helper detached that swaps it after the app quits and writes `update-result.json`: Mac `update-helper.sh` swaps the bundle (`staged-app/` + `pieces.next.json`); Windows `update-helper.ps1` (PowerShell, `CREATE_NEW_PROCESS_GROUP`, never `DETACHED_PROCESS`, which would show a console) runs the staged NSIS installer with `/S` (`staged-app\Banditur-setup.exe` + a `.json` with its size and SHA-256). Helper scripts are static text: every path and value is an argument, never interpolated (the version is cut to `[0-9.]`). Integrity is SHA-256 only (Mac ad-hoc signed, Windows installer unsigned). Banditur's own version number is hashed out of `package.json`, `package-lock.json`, the Cargo files and `tauri.conf.json` (`withoutVersion()` in `pieces.mjs`), so a screens-only release downloads only the interface and the app keeps its older number (the updater compares with the higher of the app's version and `pieces.json`'s). **Fingerprints are per platform** (`fingerprintAll()` includes `platform`; core and engine hashes hold the platform id and that OS's inputs; the interface hash is shared): keep the inputs identical between CI and `build:local`. `CORE_API` is 12 (4: the first `update_*` commands; 5: the fireworks commands; 6: the Awdjo commands; 7: `make_matte`; 8: `yt_search`; 9: the Album culling commands; 10: the album cover overlay commands and `warm` / `contrast` on `process_images`; 11: the GitHub-release `update_*` commands, the `model_*` commands, `awdjo_model_*` removed; 12: `app_platform`, `allow_folder` / `allow_file`, `engine_capabilities`, `model_*` filtered by platform, `archive_*` and `get_config` removed).
- **The Python venv self-heals** (`scripts/lib/python-env.mjs`, used by `build-local` before it builds the engine): missing, broken, unsupported (outside 3.10–3.13) → rebuilt with a found Python (Mac: Homebrew `python@3.13` is installed if none; Windows: `py -3.13` … `-3.10`, then `python`; no installer, the error says `winget install Python.Python.3.13`); missing packages or a changed requirements file / Python → `pip` inside it (`.build-cache/deps.json`, keyed by platform). Always call the venv's `python -m pip …` / `-m PyInstaller` (`venv/bin/python`, `venv\Scripts\python.exe`), never the `pip` script (a venv's scripts embed its path). PyInstaller is installed with the requirements but is not listed in them. Never put a path in a shell string.
- Do not imply the installed app was updated because the source was edited; `npm run build:local` (or the in-app update) is a separate step (RELEASE.md).
- Windows has not been run on real hardware yet (no compile, CUDA, WebView2 or silent-installer check): say so when describing it (README → Current limitations). Show user files from any drive: the asset scope is widened at run time by `allow_folder` / `allow_file`, there is no static scope for `D:\`.
- Never write `archive_*` or `get_config`: they are gone (2.5.0).
- Current limitations (local-only features, estimated SRT timings, Murtali detection, Windows status):
  README → Current limitations. Keep them explicit when describing behaviour.

- Behind-speaker captions: `sidecar/matte.py` (`--matte`, `make_matte` command in `fireworks.rs`, `CORE_API` 7) makes per-frame masks; `render_subtitles` takes `assBehind` + `matte` (only a `matte.mp4` under `<app_data>/matte`); `buildAss(..., {layer:'front'|'behind'|'all'})`; editor state `matte` is saved in the project. The preview's cut-out reads frames from a hidden `crossorigin` twin of the video (`src/subtitles/mirror.js`); never set `crossorigin` on the visible `#tx-video` (WKWebView paints it black). The captions editor is one side panel with three tabs (Test | Stil | Iċċekkja; `src/subtitles/panel.js`, markup `views/traskrittura/editor.html`): keep every `id` / `data-look` / `data-act` hook when moving controls.
- **Album culling** (`views/ritratti/cull.js` pure decisions + tests, `scan.svelte.js`, `CullGrid.svelte`; `src-tauri/src/photo_scan.rs`): Rust measures or reuses the source-fingerprinted cache in `scan_photos`. Bump `MEASUREMENT_VERSION` when the measurement record or algorithm changes. The culling worker groups exact duplicate candidates, and JS decides, the run gets `includeFiles` + `gamma` (file name → gamma) and no checks of its own. The brightness preview (SVG gamma filter) and `apply_gamma` in `image_processor.rs` must stay the same curve; `brightGamma` (JS) and `bright_gamma` (Rust) are pinned by tests on both sides. Scan and run share the photo lane's single guard, so the run stops a running scan first. Cull choices go to the app data folder, thumbnails to the app cache, never into the photo folder. Thresholds are starting values (top of `cull.js`). **Look = three curves**: Dawl, Sħana and Kuntrast are one look (`lookTables` in cull.js, `look_tables` / `apply_look` in `image_processor.rs`, 65 points per channel); the grid's SVG filters, the cover canvas's pixel LUTs and the export LUTs all come from the same points, and Rust pins a JS-generated table (`look_tables_match_the_webview`), so change both together. **Album cover** (`views/ritratti/cover.js` pure + tests, `cover-draw.js`, `CoverEditor.svelte`, `album.svelte.js`; `src-tauri/src/album_cover.rs`): one fixed PNG overlay in `<app data>/album-cover/`, text at three fixed spots, the cover's settings in the folder's cull file (`edits.cover`); load photos for the canvas with `fetch` → `createImageBitmap`, never an `<img>` on the asset URL (taints the canvas).
