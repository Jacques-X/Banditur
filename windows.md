# Windows port (temporary plan, delete when done)

Target: **Windows 11 x64 with an NVIDIA GPU**, same features as the Mac, same GitHub-release updater.
Built on top of the uncommitted 2.4.0 work and the new release updater (`release_update.rs`, `.github/workflows/release.yml`,
`scripts/release-pack.mjs`, `scripts/lib/release.mjs`). **Commit and ship that first**; every agent branches from it.

## What is Mac-only today (found in the tree)

| Area | Mac-only thing | Windows answer |
|------|----------------|----------------|
| Transcription | `mlx-whisper`, 4-bit MLX weights (`mlx-maltese-whisper-4bit`, large-v2 shape, 80 mels) | Same Maltese model as **CTranslate2** run by `faster-whisper` on CUDA (float16) |
| Awdjo | RE-USE through vendored MLX (`sidecar/reuse_mlx/`) | Same NVIDIA weights through **ONNX Runtime (CUDA EP)** — spike first (Mamba scan export); fallback below |
| Matte | `onnxruntime` (CPU/CoreML) | `onnxruntime-gpu` (already ONNX, low risk) |
| Engine launcher | `src-tauri/binaries/transcribe-aarch64-apple-darwin` is a bash script used as Tauri `externalBin` | No externalBin on Windows: spawn `<engine>\transcribe-bundle.exe` directly |
| Downloads | `/usr/bin/curl` (`models.rs`, `ytmp3.rs`) | `ureq` (already a dependency) everywhere |
| Unzip | `/usr/bin/ditto` (updater), `/usr/bin/unzip` (Deno) | `zip` crate (already a dependency) |
| Reveal | `/usr/bin/open -R` (`awdjo.rs`, `reveal_in_finder`) | `tauri-plugin-opener` `reveal_item_in_dir` on both OSes |
| YouTube tools | `yt-dlp_macos`, `deno-*-apple-darwin.zip`, Homebrew paths, `which` | `yt-dlp.exe`, `deno-x86_64-pc-windows-msvc.zip`, `where` |
| Paths | `components_base_for` uses `$HOME/Library/...` or XDG | `%LOCALAPPDATA%\app.banditur.desktop\components` (engine + CUDA libs are GBs: never Roaming) |
| Asset scope | `$HOME/**` | Photo folders on `D:\` etc. are outside it: allow the chosen folder at runtime (`asset_protocol_scope().allow_directory`) |
| Updater core swap | `.app` + `/bin/sh` helper swaps the bundle | Download the **NSIS installer** (per-user), run it `/S` after quit, it relaunches |
| Build | bash `build-transcribe-sidecar.sh`, `codesign`, `install_name_tool`, Homebrew Python | Node/PowerShell build, `py -3.13`, cmake + NASM for mozjpeg |
| UI | ⌘ shortcuts, "Finder", traffic-light padding (`titleBarStyle: Overlay`) | Ctrl, "Explorer", native title bar |

Pure Rust (Ritratti, RAW previews, watermarks, culling, album cover, post templates), Kalendarju/Xogħol, Murtali analysis
(numpy + imageio-ffmpeg) and subtitle rendering (ffmpeg/libass) should port as-is; verify libass is in the Windows ffmpeg.

## Fixed contracts (every agent codes against these; change only via the lead)

1. **Platform id**: `macos-aarch64`, `windows-x86_64`. Rust `platform_id()` in a new `src-tauri/src/platform.rs`; command `app_platform` → `{ id, os, gpu }`.
2. **Engine executable**: `transcribe-bundle` (mac) / `transcribe-bundle.exe` (win) at the engine dir root. `components::engine_dir` checks the right name.
3. **Engine capabilities**: `transcribe-bundle --capabilities` prints one JSON line
   `{"asr":"mlx"|"ct2","device":"metal"|"cuda"|"cpu","awdjo":bool,"matte":bool}`. Rust command `engine_capabilities` (cached per engine version).
   The UI hides/disables a tool when its flag is false. JSON protocol of every existing mode stays identical.
4. **Model env var**: `BANDITUR_MODEL_PATH` (mac keeps also setting `MLX_MODEL_PATH`). Windows model folder = CTranslate2 layout
   (`model.bin`, `config.json`, `tokenizer.json`, `preprocessor_config.json`, `vocabulary.json`).
5. **models.json**: each model gets `"platforms": ["macos-aarch64"]` or `["windows-x86_64"]`; new entries
   `maltese-whisper-ct2` and (if the spike succeeds) `nemotron-reuse-onnx`, tag `models-v2`. Same id shown in the UI per platform ("Maltese model").
6. **Release assets** (per tag): unchanged for mac — `manifest.json` (schema 1, mac), `ui.zip`, `engine.zip`, `Banditur.app.zip` — so Macs on 2.4.x keep updating.
   Added: `manifest-windows-x86_64.json` (schema 1, same shape; `core.asset` = `Banditur-setup-windows-x86_64.exe`),
   `engine-windows-x86_64.zip`. `ui.zip` is shared (the interface is platform-neutral; same fingerprint).
7. **Data folders**: components + models + tools in `app_local_data_dir` on Windows; everything else stays in `app_data_dir`. Mac unchanged.
8. **CORE_API → 12** (`app_platform`, `engine_capabilities`, platform-aware model commands). Only agent A edits `CORE_API`.

## Agents (6 Sonnet, two waves, each in its own git worktree / branch `win/<letter>`)

Every agent: read AGENTS.md first; touch **only its owned files**; add tests for new pure logic; run `npm run check` and
`cargo test --lib` (or the Python tests it owns); end with a handoff note (what changed, doc lines needed, what is unverified
on real Windows). No docs edits except agent F (avoids merge conflicts in the four big docs).

### Wave 1 (parallel)

**A — Rust core portability** · owns `src-tauri/src/*` except `release_update.rs`; `src-tauri/tauri*.json`, new `tauri.windows.conf.json`, `Cargo.toml`, `capabilities/`
- `platform.rs`: `platform_id()`, `reveal(path)`, `download(url, dest, progress)` (ureq, replaces both curl uses, keeps resume/size/sha checks), `unzip(zip, dest)` (zip crate, keeps exec bits on unix), `which(name)`.
- `components.rs`: Windows base (`%LOCALAPPDATA%`), exe name, `sidecar_command` spawns the exe directly on Windows (`app.shell().command(path)`), `BANDITUR_MODEL_PATH`; `engine_capabilities` command.
- `models.rs`: filter `models.json` by platform; `ytmp3.rs`: Windows yt-dlp/Deno URLs, `.exe` names, ffmpeg path inside imageio-ffmpeg's Windows folder, no Homebrew lookups.
- `tauri.windows.conf.json`: `externalBin: []`, NSIS target `currentUser`, no Overlay title bar; runtime asset-scope allow for user-chosen folders (all folder pickers go through one helper).
- Any `/`-joined paths or `HOME` reads in Rust → `PathBuf` / Tauri path API. Remove unused `archive_*`/`get_config` while here (AGENTS.md asks for it).
- Tests: path helpers, capability parsing, models filtering; `#[cfg(windows)]` tests run in CI.

**C — Windows ASR engine** · owns `sidecar/transcribe.py` (backend split), new `sidecar/asr_backend.py`, `sidecar/requirements-windows.txt`, `transcribe-bundle.spec` (platform branches), new `scripts/convert-model-ct2.py`
- `asr_backend.py`: `MlxBackend` (today's code moved) and `Ct2Backend` (faster-whisper, `device="cuda", compute_type="float16"`, CPU int8 fallback); same segments/words dicts, same language handling (`mt`/`en`/`it`/`auto`), same long-lived serve mode + 1-minute idle unload, same cancel.
- `--capabilities` flag (contract 3). `matte.py`: prefer CUDA EP when present.
- CUDA libs: `nvidia-cublas-cu12` + `nvidia-cudnn-cu12` wheels, registered with `os.add_dll_directory` at start-up; the spec bundles them (onedir).
- `convert-model-ct2.py`: from the original HF Maltese checkpoint if available (**ask Jacques for its source**), else de-quantise the MLX 4-bit weights → HF `WhisperForConditionalGeneration` → `ct2-transformers-converter --quantization float16`. Runs on the Mac, once; outputs files + sha256 for models.json.
- Tests: `test_serve.py` parametrised over backends with a stub model; a WER/timing spot check script comparing MLX vs CT2 on 3 clips (run on the Mac + Windows by hand).

**D — Awdjo on Windows (spike, time-boxed)** · owns `sidecar/awdjo.py` (backend split), new `sidecar/reuse_onnx/`, new `scripts/export-reuse-onnx.py`
- Export NVIDIA RE-USE to ONNX (opset ≥ 17), selective scan unrolled/chunked if needed; run with onnxruntime-gpu.
- Gate: output vs MLX on the same clip, max abs diff < 1e-3 after the existing chunking (`awdjo_chunks.py`) and **exact sample count**. Keep `AUDIO_OUT` and the "new file next to the original" rules untouched.
- If the gate fails in the time box: report it, set `awdjo:false` on Windows, stop. (Fallback for later: PyTorch CUDA as a separate optional download — not in v1.)
- Keep NVIDIA licence files next to the weights, as today.

**E — Interface** · owns `src/**`
- `lib/platform.svelte.js` (from `app_platform`, mock: `?mock&platform=windows`); one `modKey` helper used by every shortcut handler and label (`⌘` ↔ `Ctrl`), `strings.js` "Finder" → platform word.
- Toolbar/title-bar spacing per platform; fonts fall back to Segoe UI; path display/basename helpers that accept `\` (3 `split('/')` call sites today).
- Hide/disable Traskrittura/Awdjo/matte controls from `engine_capabilities` with a clear Maltese message.
- Settings → Aġġornamenti/Components: platform-aware labels (installer restart instead of "quit and swap"), model list from the filtered catalogue.
- Re-check WebView2 behaviour of the two `crossorigin` rules (`#tx-video` black-paint rule is a WKWebView issue; keep the mirror approach) and `createImageBitmap` cover loading.

**F — Build tooling, CI, docs** · owns `scripts/build-local.mjs`, `scripts/lib/{python-env,pieces,components}.mjs`, `package.json` scripts, new `scripts/build-engine.mjs` (replaces the bash script on both OSes or wraps it), `.github/workflows/ci.yml` (new), AGENTS.md / README.md / RELEASE.md / DECISIONS.md
- `python-env.mjs`: `venv\Scripts\python.exe`, find Python via `py -3.13`, no Homebrew on Windows (clear error + winget hint), per-OS requirements file.
- `build-local` on Windows: builds UI, core (NSIS not needed locally — `tauri build --bundles nsis` optional), engine; installs pieces into the Windows components base; fingerprints per platform.
- `package.json`: `test:py` via a Node runner (no `python3`/`&&` chains that break in cmd); `build:transcribe` → `node scripts/build-engine.mjs`.
- `ci.yml`: PR checks on `macos-14` and `windows-latest` (npm test, cargo test, test:py CPU-only, Vite build).
- Docs: merge the handoff notes of A–E; DECISIONS entry "2026-12 — Windows port" (CT2 vs MLX, ONNX Awdjo or not, NSIS updater, LocalAppData).

### Wave 2 (after A and F merge)

**B — Updater on Windows + release pipeline** · owns `src-tauri/src/release_update.rs`, `scripts/release-pack.mjs`, `scripts/lib/release.mjs`, `.github/workflows/release.yml`
- Manifest name per platform (contract 6); `MANIFEST_URL` from `platform_id()`. Mac path byte-for-byte unchanged (tests stay green).
- Extraction through `platform::unzip` (keep `ditto` on mac only if symlinks in `.app` need it — they do; keep it).
- Windows core: download the installer to `<components>\staged-app\`, verify sha256, `update_restart` starts a detached PowerShell/cmd helper that waits for the pid, runs `setup.exe /S`, writes `update-result.json`, relaunches. Same result-file and lock semantics as the mac helper. `configured` = running from the installed location (not `tauri dev`).
- `release.yml`: jobs `build-mac` (today's steps) + `build-windows` (windows-latest, CUDA-free build; the CUDA DLLs come from pip wheels) upload to a **draft** release; `publish` job flips it to published only when both succeeded (so `releases/latest` never shows a half release). Watch the 2 GB asset limit for `engine-windows-x86_64.zip`.
- Tests: manifest per platform, helper script argument escaping, Windows `is_pending`/`staged_ok`.

### Wave 3 — lead integration (me, or one more Sonnet agent)
Merge `win/*` in order A → F → C → D → E → B, resolve conflicts, bump to **2.5.0**, run all checks on both CI runners, tag a pre-release.

## Manual verification on the Windows PC (cannot be done by agents)
- First install from the NSIS installer (SmartScreen "unknown publisher" — unsigned for now); Settings → Components: engine, CUDA device shown.
- Download the Maltese model; transcribe the same 3 clips as on the Mac (text and timings close; speed with CUDA).
- Ritratti on a folder on `D:\` (asset scope), RAW + JPG, culling, Dawl/Sħana/Kuntrast preview = export, album cover.
- Murtali analysis + export; captions export with fonts; behind-speaker matte; YouTube download (yt-dlp.exe + Deno).
- Awdjo (if enabled): MOV/MP4, `(nadif)` file next to the original, same length.
- Updater: publish 2.5.1 with UI-only, engine-only and core changes; each applies; a broken download leaves the old app.

## Open questions for Jacques
1. Where did the Maltese Whisper checkpoint come from (HF id)? Converting from the original beats de-quantising 4-bit.
2. Code-signing certificate for Windows, or accept SmartScreen warnings?
3. Is the Windows PC one machine (like the shared Mac) or several?
