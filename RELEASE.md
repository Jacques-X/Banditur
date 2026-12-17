# Banditur Release Flow

Checked against the release workflow and scripts on **2026-12-01** (from 2.4.0 on, a tag builds the release on GitHub and every Mac updates itself from it; from 2.5.0 the same tag builds the Windows release too).

Since 2.2.0 there is nothing to deploy: **no migrations, no backend deployment, no Vercel, no Supabase, no publishing cron.**
`backend/` is a reference folder only (see DECISIONS.md, 2026-11-27) and is not part of a release. Shipping a version is:
checks, bump, commit, tag, push the tag. GitHub Actions does the rest (a Mac and a Windows build, then one publish).

## One-time setup

- There is no signing key: the signed Tauri updater was removed (DECISIONS.md → "Signed updater removed…", superseded by
  2026-12-01); the Mac app is ad-hoc signed by the workflow (`signingIdentity: "-"` in `src-tauri/tauri.local.json`) and the
  Windows installer is **unsigned** (SmartScreen warns on a manual install).
- The repository must stay public (the app downloads releases without a token). Actions needs "Read and write permissions"
  for the workflow token (Settings → Actions → General), or the `permissions: contents: write` in `release.yml` is enough on a
  default setup.
- **Models**: see "Models" below. `models-v1` (Mac) exists; **`models-v2` (Windows) must be uploaded before tagging 2.5.0**.

## Models

Models are separate GitHub releases (prereleases, never "latest", so updates ignore them) and are listed with sizes and
SHA-256 in `src-tauri/models.json`, which is compiled into the app: **commit the filled file**. An entry with a file of 0 bytes or
an empty checksum is "not published yet" and the app refuses to download it. A single asset must stay under **2 GiB**: the upload script splits bigger files into `parts` (README → Native layer).
`node scripts/upload-models.mjs --list` lists the ids and tags; `--dry-run <ids>` shows what would happen.

- **`models-v1` (Mac)**, once, from a Mac with `gh` logged in and `mlx-maltese-whisper-4bit/` present: `bash scripts/upload-models.sh`
  (downloads NVIDIA's RE-USE files, takes the local Maltese model, writes `models.json`).
- **`models-v2` (Windows)**, from the Mac that has the Maltese model, with `gh` logged in. Two models, each uploaded on its own:
  1. **`maltese-whisper-ct2`** (CC-BY-4.0, ready CTranslate2 conversion; no conversion step). Download the repo and the tokenizer into `ct2-maltese-whisper/`:
     `venv/bin/python -c "from huggingface_hub import snapshot_download; snapshot_download('carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h-ct2', local_dir='ct2-maltese-whisper')"`
     and `venv/bin/python -c "from huggingface_hub import hf_hub_download; hf_hub_download('openai/whisper-tiny','tokenizer.json', local_dir='ct2-maltese-whisper')"`.
     Upload it together with the Awdjo model (step 2) with `node scripts/upload-models.mjs maltese-whisper-ct2 nemotron-reuse-onnx`: it splits every file over
     1.9 GB (`--part-size` changes it; `model.bin` becomes `maltese-whisper-ct2.model.bin.001`, `.002`), uploads the parts and writes them to `models.json`; commit that file.
     Compare a few transcriptions with the Mac's before shipping. (`scripts/verify-model-source.py` and `scripts/convert-model-ct2.py` are optional tools: checking where the Mac model came from, converting a checkpoint yourself.)
  2. **`nemotron-reuse-onnx`** (Awdjo on Windows). Already exported (`scripts/export-reuse-onnx.py --model-dir <dir> --out <dir>/model.onnx`;
     38,852,367 bytes, SHA-256 in `models.json`). Upload with
     `node scripts/upload-models.mjs nemotron-reuse-onnx --dir nemotron-reuse-onnx=<folder with model.onnx, config.json, LICENSE>`.
  Both create the release `models-v2` if it is missing. Until `maltese-whisper-ct2` is published, Windows transcription offers only the
  non-Maltese `large-v3` and Traskrittura refuses Maltese; Awdjo works without it.
- To ship a **new version** of a model: change the files, upload them under a new tag (`models-v3`, and the tag in `models.json`), commit; the old tag stays for older apps.

## Build prerequisites (local builds and development)

- Use Node.js 20.x or 22+ for the checked-in dependency locks. Install frontend dependencies with `npm install`.
- Rust/Cargo and cmake are required for the desktop build. **macOS Apple Silicon**: the engine build uses `install_name_tool` and `codesign`.
  **Windows 11 x64**: Visual Studio 2022 Build Tools (C++, Windows SDK), Rust stable (MSVC), Node 22, Python 3.13, cmake and NASM
  (`choco install nasm cmake`), `git config core.autocrlf false`. No config file is needed to build.
- The Python `venv/` (3.10–3.13, with `sidecar/requirements.txt` or, on Windows, `requirements-windows.txt`, and PyInstaller) is created and repaired by `build:local`.
  The engine build does not need the Maltese model. The CI release builds its own venv.
- The Mac sidecar build finds the MLX extension (`core.cpython-*-darwin.so`) for whichever CPython the
  `venv` uses, and stops if it finds none or more than one.

## Desktop App

The release workflow runs the shared JavaScript tests on Ubuntu, then builds on macOS and Windows in parallel, with the Rust tests in a third parallel job (*test-rust*; *publish* waits for all three).
The *publish* job runs after both packages are ready. The tag's GitHub release holds nine assets: Mac `ui.zip`, `engine.zip`, `Banditur.app.zip`, `manifest.json`, `engine-files.json`; Windows
`engine-windows-x86_64.zip`, `Banditur-setup-windows-x86_64.exe`, `manifest-windows-x86_64.json`, `engine-files-windows-x86_64.json` (the Windows manifest points at the Mac's
`ui.zip`). The `engine-files*.json` lists are what lets an installed app download only the engine files that changed (a few hundred KB each, made by `release-pack.mjs` from the engine folder and its zip; nothing to do by hand). If one cannot be made, the pack step prints a `::warning::` and that platform's release ships without it: the app then downloads the whole engine zip, so check the build log for that warning. Manifests hold the version, notes, per-piece fingerprints, sizes and SHA-256. Each computer compares the fingerprints with
what it has and downloads only what changed (README → Updates). Installed or staged pieces release their source downloads before the updater fetches the next piece. *publish* creates the release as a **draft**, uploads, then makes it public
and latest, so nobody sees half a release. The engine zip for Windows carries the CUDA libraries: the workflow fails if an asset reaches 2 GiB.
For trial builds, CI builds the Windows engine and installer when their respective build inputs change. To get both, open **Actions → CI → Run workflow** and leave **Build both Windows trial artifacts** selected. Download `banditur-windows-engine` and `banditur-windows-installer` from that run.

### Shipping a new version

**The button (no Mac, no terminal)**: merge what belongs in the release (CI green on `main`), then Actions → **Prepare release** → *Run workflow*
on `main`: type the version (`2.7.6`) and the release notes, one short line per change separated by ` | `. It sets the version in
every place below (`scripts/bump-version.mjs`), commits it to `main`, makes the annotated tag (the notes are its message) and
pushes both, then starts the *Release* workflow on that tag (a tag pushed with the workflow token does not start it by itself).
It refuses a version that already has a tag or is not higher than the newest one, and a `main` whose CI failed (queued or
running checks do not stop it: *Release* runs its own tests). From there it is step 4 below: watch *Release* in the Actions tab.
The manual route below still works (a Mac or any clone that may push to `main` and tags).

1. Run the checks: `npm run check`, and `cargo test --manifest-path src-tauri/Cargo.toml --lib` when `src-tauri/` changed.
2. Bump the version in the five places (see "Version numbers" below) and commit it on `main`.
3. Tag it **annotated** (the message becomes the release notes shown in Settings **and in the dialog every user sees at launch**: write what changed for the user, one short line per change, in Maltese or English; an empty message shows "no notes"):
   `git tag -a vX.Y.Z -m "<what changed>"`.
4. `git push origin main vX.Y.Z`. The *Release* workflow starts on the tag: both builds (tests, engine, interface, app or installer, packing), then publish (`release-pack.mjs merge`, `gh release create --draft`, upload, publish). Watch it in the repository's **Actions** tab; do not run `gh release create` by hand. Stable releases are published only by the *Release* workflow; a beta is published only by the *Beta release* workflow (the rolling pre-release `beta`, never latest).
5. When it is green, the release is public. Macs and Windows PCs see it in Settings → Aġġornamenti within 3 hours (a dot on the Settings
   button), or at once with *Iċċekkja issa*.

The workflow refuses a tag that is not `v` + the version in `package.json`. It can also be started by hand (Actions →
Release → Run workflow, with an existing tag) to build a tag again, for instance after a runner hiccup, if nothing was published.

**If a build job fails**: nothing is published, so fix the cause and push the **next patch** version. Do not move a tag that is already on GitHub.
**If publish fails**: a **draft** release may be left behind (drafts are invisible to the apps). Delete it (`gh release delete vX.Y.Z --yes`, or in the Releases page) before re-running; keep the tag only if nothing was public, otherwise release the next number.

### Beta release

A beta is a test build for another device, published to the rolling pre-release `beta` and never offered as latest.
Steps:

1. Bump `package.json` to a beta version such as `2.8.0-beta.1` and commit it. `scripts/bump-version.mjs` refuses a
   suffix (`VERSION_RE` is `MAJOR.MINOR.PATCH` only), so set the version by hand in the same commit; no tag is made.
2. Actions → **Beta release** → *Run workflow* on that commit. It runs the same tests, the same Mac and Windows builds
   and the same Rust tests as *Release*, then uploads the pieces to the `beta` pre-release (`--clobber`, prerelease,
   `--latest=false`). It never touches `releases/latest` and never creates or moves a version tag.
3. Check the `beta` pre-release holds the assets: both manifests, `ui.zip`, both engines, both app pieces, and the
   `engine-files*.json` lists.
4. Test on the other device with the **Beta** switch on (Settings → Aġġornamenti; README → Updates).

A stable release counts as newer than its betas: `2.8.0` is newer than `2.8.0-beta.1`, so once the stable release
exists it wins over any beta of the same version.

### Version numbers

`MAJOR.MINOR.PATCH`: a new feature bumps MINOR (2.1.0), fixes and small changes bump PATCH (2.1.1). Set the same number
in `package.json`, `package-lock.json` (its two top-level `version` fields), `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml` and the `banditur` entry of `src-tauri/Cargo.lock`. Then:

```bash
git commit -am "Version X.Y.Z: <what changed>"
git tag -a vX.Y.Z -m "<what changed>"
git push origin main vX.Y.Z
```

Never move a tag that is already on GitHub: release the next number instead. An update is offered only when the release's
version is higher than the installed one. Only the pieces that changed are downloaded: the version number itself is left out of
the fingerprints (`withoutVersion()` in `scripts/lib/pieces.mjs`), so a release that only touches the screens downloads only the
interface and needs no quit; Rust or app settings bring the app (Windows: the installer, which closes and reopens the app); the engine only when `sidecar/`, its spec, its build script or
its Python version changed. Fingerprints are per platform, so a Mac-only or Windows-only change downloads nothing on the other one. After an interface-only release, Settings → Components still shows the app core's older number;
Aġġornamenti shows the release's.

### The move to 2.4.0 (once)

The shared Mac gets 2.4.0 the old way: it still runs the previous version's pull-and-build update, then `npm run build:local`
records `<components>/pieces.json`. From 2.4.1 on it updates by download like every other Mac. Publish 2.4.0 itself as a
release too (tag `v2.4.0` after `upload-models.sh`), so Macs without a clone can install it and 2.4.1 has something to compare with.

## Verification after a release

Windows has never run on real hardware before 2.5.0, so do the Windows checklist below on the first release, on a Windows 11 PC with an NVIDIA GPU. The Mac checks that follow are unchanged.

### Windows checklist

- **Install**: run `Banditur-setup-windows-x86_64.exe` from the release (SmartScreen: More info → Run anyway). It installs for the current user, no admin prompt. Settings → Komponenti lists the engine as installed with **CUDA** as its device; if it says CPU, see README → Troubleshooting.
- **Transcribe**: download the Maltese model from Traskrittura (`models-v2`), transcribe the three clips used on the Mac: text and timings close to the Mac's, a second video starts without loading the model, *Ikkanċella* works, the log shows CUDA and the speed is sensible. Also with the model not yet published: Traskrittura says so instead of transcribing in a wrong language.
- **Album on `D:\`**: a folder of RAW and JPG on another drive: thumbnails and the loupe appear (asset scope via `allow_folder`), culling, *Dawl* / *Sħana* / *Kuntrast* preview matches the made JPG, album cover, output next to the folder; nothing appears in the photo folder.
- **Murtali**: analysis and a full and a Reel export from a fireworks clip; the built-in LUT shows in the exported file (and the thumbnails).
- **Captions**: burned-in MP4 and transparent MOV export with Montserrat (libass has the fonts); *Wara l-ispeaker* (matte) works, and its first-time model download.
- **YouTube**: an MP4 and an MP3 download (yt-dlp's Python file, run by the engine, and Deno fetched into `%LOCALAPPDATA%\app.banditur.desktop\tools\`); no console window flashes.
- **Awdjo**: download the model, clean a short MOV and an MP4: a `… (nadif)` file next to the original, same length, original untouched; note the speed (GPU speed was never measured) and compare a clip with the Mac's result.
- **Shortcuts and wording**: Ctrl+Z, Ctrl+K, Ctrl+, , Ctrl+3–6 work; texts say Explorer and the Windows wording from `lib/platform.js`; native title bar; reveal-in-folder opens Explorer with the file selected.
- **Updater** (publish 2.5.1 with each kind of change and update from 2.5.0): *interface only* (reloads, no quit), *engine only* (Settings offers it, no restart; with an engine file list the card shows a size far below the engine zip's), *core* (confirm, the app closes, the installer runs silently, the app reopens with the new version and a toast; `update.log` in the components folder has the helper's log), declining the restart, and a failed download (network off: the old app keeps running and `downloads\` is gone). A broken installer must leave the old app running.

### Mac and common checks

- **Update from the previous version** (a Mac running the last release, or `build:local` of it): after publishing, Settings →
  Aġġornamenti shows the new version, what will download and its size. Press Aġġorna: the interface reloads (or the app asks,
  closes and reopens within seconds) and Settings shows the new version and a green "Imġedded". Check each case once:
  an interface-only change (no quit: a release where only `src/` changed besides the version), a release with a core change (confirm, quit,
  reopen, toast "Banditur ġie aġġornat"), declining the restart ("Mhux issa": the card then offers *Erġa' ibda biex tispiċċa*),
  and a failed download (switch Wi-Fi off during it: the old app keeps running, the card shows the error, `<components>/downloads/` is gone).
  `<components>/update.log` has the helper's log.
- **Delta engine update**: publish a release that changes only `sidecar/`, update from the previous one and check that Settings shows a size of a few tens of MB (not ~200 MB), that the engine works after (a transcription), that `<components>/engine/` holds the new and the previous folder, and that pointing `installed.json`'s `engine` back at the previous number still starts the old engine. Then damage a file in the installed engine (or switch the network off partway) and update again: it must still end with a working engine (the whole zip is the fallback).
- **Models**: Settings → Komponenti lists both (each platform sees only its own models). On a Mac with no models, download the Maltese one from Traskrittura (progress, then a
  transcription works) and Awdjo's from Awdjo; remove each and download again; a Mac that has the model from `build:local` shows
  "installat (kopja lokali)". Interrupt a download (quit during it): nothing half-installed shows up.
- Open Xogħol: create a board, add/tick/move a card, quit and reopen the app, and check it is all still there.
  Switch to Gantt, drag and resize a bar and a step bar, add a card and a step from the chart, give a card a Budget and check the totals, and save a PNG and a PDF (open both; the PDF must be one A4 page).
- Open Kalendarju: add a campaign and a planned post, mark it *Ippubblikat*, quit and reopen, and check Home's *Issa* and *Jmiss*.
- After `npm run build:local` with a changed core: the interface and core must agree on `CORE_API` (now 14); `build:local` builds both together, and Settings → Components shows a mismatch. Transcribe two videos in a row (the second starts without loading the model) and try *Ikkanċella*.
- Album culling: choose a real folder (RAW and JPG, ideally 1 000+ photos); the grid fills while scanning and stays smooth to scroll, bursts and out-of-focus shots are flagged, `P`/`X`/`U`/`[`/`]` and ⌘Z work, the loupe opens, the *Dawl* preview matches the made JPG, and a second run only re-makes the photo whose slider moved. Nothing may appear in the photo folder.
- Album warmth, contrast and album cover: in the loupe move *Sħana* and *Kuntrast* (the picture changes live, *Żomm biex tqabbel* shows the original, ☀ and its tooltip list the values), run, and compare the made JPG with the loupe (same colours; white stays white); change only one photo's *Sħana* and run again: only that photo is re-made. In Settings → Watermarks → Album cover choose a square PNG (a JPG or a non-square PNG is refused) and set the text position; in Album press `C`: drag/zoom the photo, check the title and date against Kalendarju (an event on that day, several events, none), *Salva l-cover* → `Album cover.jpg` in the output folder (a second save gives `Album cover (2).jpg`), and its look matches the editor. Quit and reopen the folder: the cover and its *Cover* badge come back. After `npm run build:local` with a changed core, `CORE_API` must be 14 on both sides.
- After `npm run build:local`: Settings → Components shows the app version and whether the engine and model are installed (no piece versions); open Traskrittura and transcribe a short clip.
- Awdjo (Mac; `build:local --force engine` after changing it): the engine bundle needs no new Python package (`sidecar/reuse_mlx/` is vendored; mlx-audio, scipy and transformers must stay out, and the build script already fails when they are present). Open Video → Awdjo, download the model (from the `models-v1` release), clean a short stereo MOV and an MP4: the new `… (nadif)` file must sit next to the original, play in DaVinci Resolve with the same length and timecode, and the original must be untouched. Settings → Components lists *Awdjo model* with remove. Weights are downloaded from GitHub, not bundled; their licence file stays in `<app data>/models/nemotron-reuse/`.
- Open the installed build, resume a subtitle session, check a sample export's font/timing,
  and verify watermark/template data survives the update. The release sidecar excludes the
  optional CTC aligner, so installed word timings use Whisper rather than the dev MASRI pass.

## Reference backend (`backend/`, not released)

`backend/` (Vercel functions, Supabase migrations, the Meta smoke test `npm run smoke:meta`) is kept only as a reference
for porting to an own server. Do not deploy it, and do not apply its migrations to a live project from here. Its tests
run with `npm test`. If an own server is built, its runbook belongs in this file.
