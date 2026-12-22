# Decisions

A short log of the non-obvious product and architecture decisions behind Banditur —
the *why* that the README, AGENTS.md, and RELEASE.md don't capture. Add an entry
when a choice would otherwise be re-litigated later.

Reviewed against the source on **2026-11-27**. Dated entries are in date order and preserve history; a superseded
choice says so in its heading *(superseded …)*, so the current decision is the latest entry on a subject. Current implementation details belong in AGENTS.md and README.md.

---

## Product

### Who it's for
Banditur is built for **Maltese band/festa committees** (każini u għaqdiet) — volunteer
teams managing event photography and social media. This drives several choices: the
UI and feature names are **Maltese-first** (*Marka & Ssortja*, *Skeda*, *Traskrittura*, *Xogħol*),
multi-profile support maps to multiple committees, and transcription targets Maltese.

### Maltese-first UI
Feature and status strings are Maltese (`src/strings.js`). The audience is local
volunteers, not an international user base, so Maltese is the primary language rather
than an i18n afterthought. Captions still pass non-Latin Maltese characters (ħ, ġ, ċ)
through unchanged when bolding for Facebook/Instagram.

---

## Architecture

### Single API key baked into the desktop binary
**Decision:** application API endpoints authenticate against one shared `API_KEY`, compiled
into the app via `include_str!` of `banditur-config.json`, with optional local Settings overrides.
The cron uses `CRON_SECRET` instead. (The update manifest was public too; it is gone, see "Signed updater removed".)
**Why:** the app is distributed only to a **small, trusted group** of committee members,
so a shared key is an accepted trade-off for simplicity over per-user auth.
**Trade-off / known risk:** the key is extractable from the distributed binary (it is not
secret on the client). This is acceptable at the current trust level and distribution size.
**Revisit if:** distribution widens beyond the trusted group — at which point move to
per-user identity (e.g. Supabase Auth) and key rotation. `CRON_SECRET` is already kept
separate from `API_KEY` so the cron path isn't exposed by the client key.

### Cron every 15 minutes via GitHub Actions, with Facebook native scheduling
**Decision:** `.github/workflows/cron.yml` (GitHub Actions) POSTs to `/api/cron/process` every
15 minutes with `CRON_SECRET`. Ordinary Facebook posts (not Reels or Stories) more than 10 minutes and up to 30 days ahead are handed to Facebook's native
scheduler for publication at the requested time. `backend/vercel.json` keeps a once-daily Vercel
cron as a fallback.
**Why:** the Vercel **Hobby plan** only allows daily crons, and GitHub Actions scheduled
workflows are free. This replaced the interim plan of pinging the endpoint from a
local/self-hosted server.
**Trade-off:** Instagram posts, Reels, Stories and near-term Facebook posts can publish up to ~15 minutes late (GitHub can delay
scheduled runs further under load), and each run publishes at most 5 due posts. The repo is public,
so GitHub disables its scheduled workflows after 60 days without repository activity — a quiet
spell with no commits would silently stop the 15-minute trigger.
Facebook jobs already handed to its native scheduler can still publish there; new or not-yet-handed-off jobs and Stories still depend on a cron run. The Vercel fallback calls with `GET`, which the
handler accepts alongside `POST`.
**Revisit when:** worker-published posts need minute-level precision, or more than 5 posts
are regularly due in the same 15 minutes — then move to Vercel Pro crons or a dedicated scheduler.

### Local-time scheduling
**Decision:** scheduled times are entered in the user's local (Malta) time and converted to
an absolute UTC ISO instant on the client before being sent to the backend.
**Why:** committees think in local event time. Sending an absolute instant avoids the UTC
backend misreading a bare wall-clock string. (This corrected an earlier bug where naive
`datetime-local` values were treated as UTC.)

### Google Calendar stays separate from scheduled posts
**Superseded 2026-11-12:** Google Calendar was removed; see "Own local calendar" below. The post-layer rule (posts are never stored as events) still holds.
**Decision:** the Calendar tab reads and writes Google Calendar only; scheduled posts remain
in Supabase-backed Skeda/Arkivju views and are never overlaid onto the calendar.
**Why:** committee events and publication jobs look similar on a timeline but have different
ownership, failure modes, and audit trails. Keeping them separate avoids accidental edits to
posts while planning events.
**Update 2026-10-16:** the Calendar side panel now also lists the selected day's scheduled posts, read-only
(no drag, no edit, no overlay on the grid), so planners can see what is going out without risking an edit.
**Superseded (current implementation):** Kalendarju now has a separate, toggleable post layer
(`banditur_cal_posts`): scheduled/published posts appear on the grid with their own colour, queued
posts can be dragged to reschedule (revision-checked, reverted on failure) and clicked to edit or
duplicate. Google events and posts remain separate data — posts are never written to Google Calendar.
**Original trade-off:** users do not see posts and events in one combined calendar. Calendar labels are
stored as Google private event metadata (`banditurLabel`), while label colours and visibility
remain local UI preferences.

### Report date-range trends query the Graph API directly, no snapshot table
**Decision:** `reports/monthly.js` computes follower/reach trends by calling Meta's Graph API
insights edge with `since`/`until` set to the exact period being reported (and the exact
comparison period), summing the daily buckets — rather than running a new daily cron job that
snapshots page insights into our own Supabase table.
**Why:** Graph API already retains enough insights history (`page_impressions`, `page_fan_adds`,
`page_fan_removes`) to answer "what happened in this specific date range" directly. A
self-maintained snapshot table would duplicate data Meta already serves, add a new cron job and
migration to operate, and — worse — would only start producing real historical trends from the
day it was deployed onward, with nothing for reports covering earlier periods.
**Trade-off:** page-level insights metrics are periodically deprecated or restricted by Meta on
a per-Page basis outside our control, so `fetchPageInsights` fetches each metric independently
and degrades gracefully (returns `null` for that one figure) rather than failing the whole
report if e.g. `page_fan_adds` stops being available. Absolute follower counts (`fb_followers`/
`ig_followers`) are still always "right now", since Graph API doesn't expose historical
snapshots of those — only the derived net change (`fb_follower_change`) is period-scoped.
**Revisit when:** Meta deprecates one of the metrics this relies on for good, or reports
routinely need a per-day (not just per-period) breakdown that summing daily buckets on every
request can't cheaply provide.

### Watermarks are runtime-installed packs, not bundled
**Decision:** photographer watermarks are distributed as `.bwpack` files (a zip with a
versioned `manifest.json` + `<id>/{portrait,landscape}.png`) and installed into the app-data
folder at runtime, instead of being baked into the app via `bundle.resources`.
**Why:** adding or changing a photographer used to require a new signed build and update for
everyone. Packs can be imported, exported, edited (add/remove one watermark) and deleted from
Settings, and they survive app updates. The format is strict (fixed file names, validated ids,
alpha PNGs, 3:2/2:3, format version) so a hand-made or broken pack is rejected with a clear
message instead of confusing the processor. A pack holds many photographers; the existing set
ships as one pack (`Banditur.bwpack`).
**Trade-off:** a fresh install has no watermarks until someone imports the pack, and packs have
to be passed around as files.
**Revisit when:** packs change often enough that members fall out of sync — then host packs in
Supabase Storage and let the app install/update them from the server.

### Original vanilla frontend + Tauri (frontend superseded by Svelte 5)
**Decision:** the frontend is plain HTML/CSS/JS (`src/main.js`); the shell is Tauri (Rust).
**Why:** **simplicity and longevity** — no framework/build churn, a small surface that's easy
to maintain solo, and Tauri's small native binaries plus Rust for fast image/RAW work.
**Superseded 2026-10-22:** the UI now uses Svelte 5 runes and Vite; `src/main.js` mounts
`App.svelte`. The subtitle editor/post maker retain vanilla modules, and the shell remains Tauri.

### RAW conversion extracts the embedded JPEG preview
**Decision:** RAW files are converted by pulling the embedded full-size JPEG preview out of
the container (TIFF IFD parse, with a binary-scan fallback), not by demosaicing the sensor data.
**Why:** committees want fast, good-enough JPEGs for posting, not raw-developer fidelity.
Extraction is dramatically faster and avoids a heavy RAW-processing dependency.
**Trade-off:** output quality is bounded by the camera's embedded preview; no exposure/white-
balance development.

### On-device Maltese transcription (MLX Whisper)
**Decision:** transcription uses a local, 4-bit Maltese-tuned Whisper model via Apple's MLX
(`mlx-maltese-whisper-4bit`), bundled into the app.
**Why:** Maltese accuracy plus GPU-accelerated speed on Apple Silicon, with no per-use API
cost and no audio leaving the machine. Falls back to a generic MLX model if the local one
is missing.

### Subtitle export runs in the transcription sidecar, styled as ASS
**Decision:** Traskrittura's styles and animations are written as an `.ass` file in the frontend
(`src/subtitles/styles.js`) and burned in / rendered transparent by ffmpeg's libass filter, run from
the existing transcription sidecar (`transcribe --render`). The in-app preview reuses the same timing
math rather than rendering frames with libass.
**Why:** the sidecar already ships a libass-enabled ffmpeg (imageio-ffmpeg), so this adds no new
binary or dependency. ASS covers every preset (karaoke `\kf`, per-word colour/alpha, `\t` scaling,
`\move`, `\fad`) and is also a useful export on its own (VLC, Aegisub, DaVinci). Live sync with an
editing app was deliberately left out for now.
**Trade-off:** the preview uses WebKit fonts, so it's close to the export but not pixel-identical.
Bundled Montserrat files are passed through a private libass fonts directory and fontconfig;
exports report the selected font. System-font-only discovery is superseded by the bundled-font approach.
**Revisit when:** users need pixel-exact previews (render preview frames with libass) or an
editing-app integration.

### Subtitle fonts are bundled, and the preview copies libass's sizing
**Original decision:** ship several open-licence fonts (checked for ħ ġ ċ ż) with the app and use the same files
for the preview (`@font-face`) and the export (libass `fontsdir`). The preview sizes each font with
its measured libass ratio (`unitsPerEm / (usWinAscent + usWinDescent)`).
**Why:** with system fonts the presets looked generic, and the preview could only approximate the
export. Many popular display fonts (Poppins, DM Serif Display) lack Maltese letters, so every font is
checked by script before it's included.
**Current scope (2026-10-14 onward):** Montserrat only, in SemiBold, Bold, ExtraBold and Black.
The bundled-font approach remains; the original nine-font selection is superseded. Font changes
use `scripts/build-fonts.py` and `scripts/check-fonts.py`.

### Release builds skip the MASRI timing pass
**Decision:** the release sidecar leaves out PyTorch and `ctc_forced_aligner`; the alignment pass
checks they're importable and otherwise keeps Whisper's timings.
**Why:** PyTorch would add well over a gigabyte to an app that's already ~1 GB.
**Trade-off:** word timings (and so karaoke/pop animations) are less precise in installed apps
than in dev.
**Revisit when:** timing precision matters more than download size — then add torch and the
aligner back to `transcribe-bundle.spec` and drop its torch exclusion/check.

### YouTube download shells out to `yt-dlp` directly
**Decision:** `ytmp3.rs` spawns `yt-dlp` itself rather than going through the Tauri shell allowlist.
Since 2026-11-11 it is the app's own copy in `<app data>/tools/`, not the host's (see that entry).
**Why:** Inputs are validated (YouTube http(s) URL + existing output dir, `--` argument guard) to
compensate for skipping the allowlist.

---

## Non-goals (for now)
- No live end-to-end tests. `npm test` covers the API handlers, delivery worker and Xogħol against
  in-memory fakes, plus the subtitle/post-maker/watermark/Xogħol models; Rust and Python tests cover
  packs, templates, projects, duplicates and Maltese rules. Native and live external flows (Meta,
  Google, Supabase, MLX) still need manual testing.
- No Windows/Linux focus — built and tested on macOS (Apple Silicon) first.
- No public/multi-tenant SaaS — single trusted distribution, not open signup.

## 2026-12-17 — Home is removed; Kalendarju opens first

The Home screen (its overdue-post list, active jobs and the next-14-days list) is gone from the app, with its sidebar row, its ⌘K entry and the 0 / ⌘0 shortcut. The app starts on Kalendarju. Decided with Jacques, who asked for Kalendarju to be the home screen.

- **Why.** Kalendarju is where Jacques starts every day, and a second start screen repeated what it already shows.
- **Trade-off.** The overdue-post and active-jobs summaries are no longer shown on start-up; they remain in their own screens.

## 2026-12-17 — Beta channel: a rolling pre-release, off by default

Decided with Jacques, who approved publishing pre-releases for test builds.
- **What it is.** A **Beta** switch in Settings → Aġġornamenti, **off by default**; with it on, the app reads the
  rolling `beta` pre-release instead of `releases/latest`. The stable path is unchanged: a `vX.Y.Z` tag still builds
  and publishes through `release.yml`, and an app with the switch off never sees a beta. The beta is published by
  `.github/workflows/beta.yml` (the same builds and runners as *Release*, then `gh release upload beta … --clobber`,
  `--prerelease --latest=false`); RELEASE.md → "Beta release" has the steps.
- **Why.** Test builds can be tried on another device without offering them to every user: a prerelease that is never
  latest is invisible to the ordinary update check, so nothing changes for anyone who does not ask for it.
- **Trade-off: the `beta` tag is moved on each beta publish.** That is the one exception to "never move a published
  tag", and it applies only to the rolling pre-release, never to a version tag (`vX.Y.Z` stays fixed).
- **Trade-off: a beta counts as older than its stable release.** `2.8.0-beta.1` is older than `2.8.0`, so once the
  stable release exists it wins over the betas of the same version; the update comparison needs no special case.

## 2026-10-13 — Reel captions are sized up per format

Caption size is a percentage of the frame's shorter side. On a 9:16 reel that
read small once watched full-screen on a phone (checked on a real export), so
`layoutFor()` multiplies it by `FORMAT_SCALE` (reel 1.3, square 1.1, wide 1).
Line length still comes from what fits across the frame, so cues re-split to
fewer words where needed. Preset values are maintained in `src/subtitles/styles.js`; the later three-preset decision
defines the current scope.

## 2026-10-14 — Three presets, one font family

Decision (user): keep Gold (from an example reel; default), Pill and Classic (standard, no animation) and
discard the other presets; Montserrat is the only font. Rationale: a small, consistent set that matches the
association's real reels. Customisation is unchanged — presets are only starting points. Fonts removed from
`public/fonts/`; saved looks with other fonts fall back to Montserrat Bold. Montserrat is wider than the reel's
font, so Gold is 5.2% of the shorter side (measured against the example: same text width).

## 2026-10-14 — Watermark packs are built in bulk (dialog language later superseded)
The watermark PNGs already exist; the tedious part was adding photographers one by one. *Add many…* builds a pack from a multi-select of PNGs (names from file names, orientation from picture size) using the existing `add_watermark` command, so no Rust change was needed. The new dialog was originally in English like the editor; the later Maltese UI decision supersedes that language choice.

## 2026-10-14 — Traskrittura UI in plain English *(superseded 2026-10-16: now Maltese, see below)*
Decision (user): the editor uses English, with no unusual Maltese words (captions, split, join, style, names, export).
Everything else keeps its existing Maltese. The strings live in `SUB` / `TX` in `src/strings.js`; the three presets
are Gold, Pill and Classic.

## 2026-10-14 — Exact word-count proposal (superseded); editable word timing
Decision (user): the words-per-caption slider ignores the character budget, so it always gives that many words
(long captions wrap, or get flagged "too long"). A word's highlight can be retimed on the timeline or with `[` / `]`;
the first word of a caption is pinned to the caption start.
**Current implementation:** the word count is a maximum, additionally constrained by line
capacity, pauses, sentence boundaries and speaker changes (`buildCues()` and `resplit()`).

## 2026-10-14 — Style panel docked, toasts at the bottom
The style drawer docks beside the caption list from 861 px wide (it overlays below that), and toasts everywhere
appear bottom-centre, so neither covers captions or header buttons.

## 2026-10-14 — Big line, end card, shared Tools layout, export font report
Decision (user: "implement all but the preview one"): the following subtitle-export and layout features were implemented.
- **Big line**: a per-caption style (`punch`) — upper case, ~1.9× size, slanted, mid-frame. Layout is computed per caption.
- **End card**: closing text on a black frame after the video; the video and audio are extended by the exporter.
- **Tools layout**: the three form tabs share one width, status card and footer alignment.
- **Export font report**: the export prints which font file libass actually used (`Font: MontserratBlack-Regular`), turns
  red if it isn't Montserrat, and gives ffmpeg a private fontconfig. Confirmed on a real export on the Mac (Montserrat).
- Historical open issue: the **preview** font in the built app. Current preview code registers
  the bundled Montserrat faces; preview/export parity still needs checking in installed builds.

## 2026-10-16 — Maltese everywhere, English for technical words
Decision (user): the whole app, including Traskrittura, is Maltese. Technical words stay English (SRT, ASS, MP4, MOV,
ProRes, Reel, Post, Template, Settings, API Key, Timeline, Play/Pause, Zoom). Replaces the 2026-10-14 "plain English
editor" decision. Strings are in `SUB` / `TX` (`src/strings.js`), the style options in `src/subtitles/styles.js`
and the static editor labels in `src/views/traskrittura/editor.html`; current screens also contain Svelte labels.

## 2026-10-16 — Platforms are one list; TikTok and Website / App are placeholders
Decision (user): the posting page will eventually publish to Facebook, Instagram, TikTok and the organisation's own
website/app backend. The website is **not** WordPress. All platform rules now live in `src/platforms.js`; TikTok and
Website / App are shown greyed out ("Dalwaqt") and cannot be selected. WordPress is hidden from the composer but kept in
the list so old posts still display. The backend is unchanged: `schedule.js` must accept `tt` / `web`, and a publisher must
exist, before `available` is set to true.

## 2026-10-16 — Drafts keep their media (IndexedDB)
Drafts and the autosave used to store only text, so an offline "draft" lost its photos. Files now go to IndexedDB
(`src/media-store.js`); localStorage keeps the text and the count. If IndexedDB is unavailable the draft still saves,
without media, and the user is told when a draft's media cannot be loaded.

## 2026-10-16 — Keyboard and safety defaults (navigation superseded 2026-10-22)
- `⌘↵` schedules only from Skeda; number keys `1`–`4` follow the new nav order (Skeda, Kalendarju, L-Arkivju, Għodda).
- A publish time in the past asks for confirmation; closing the window during a running job asks first.
- Errors stay on screen until closed; raw HTTP/network errors are shown as a Maltese sentence with the original in brackets.
- The UX pass targeted legible text and stronger secondary contrast; this historical target is
  not a current app-wide accessibility certification.

## 2026-10-18 — Optional removal of near-duplicate neighbours in Watermark
- A "duplicate" means a burst-style near-identical neighbour, not a byte-identical file. Detection is a 64-bit dHash on the oriented image, before resize/watermark.
- Each photo is compared with the last **kept** one (not the previous file), so a slow drift across a sequence cannot chain-delete photos. Threshold: Hamming distance ≤ 5 of 64 — deliberately strict, since keeping an extra photo is cheaper than losing a different one.
- Duplicates are skipped, never written to the output folder and listed in the log; originals are never touched. The toggle is off by default and remembered.

## 2026-10-18 — Maximized window and legacy large-screen layout (dimensions superseded)
- `tauri.conf.json` sets `"maximized": true` (not exclusive fullscreen, so the menu bar and Dock stay reachable). The 920×780 size is kept as the restore size; minimum stays 700×580.
- From 1500px wide, the composer, tool panels and Calendar widen with the window instead of staying in a fixed column (block at the end of `styles.css`). Checked at 700, 1024, 1440, 1920 and 2560px: no horizontal scroll.

## 2026-10-18 — Mark & Sort runs in parallel batches
- Was one photo at a time. Now batches of up to 8 (capped by core count): decode in parallel → sequential decisions (duplicates, output names via `reserve_path`) → resize/watermark/encode/write in parallel → ordered logging. Output names, log order and the duplicate rule are unchanged.
- The batch cap bounds memory (a decoded 24 MP photo is ~70 MB). Not done: JPEG DCT-scaled decoding for big downsizes (more code, riskier).

## 2026-10-18 — YouTube download: runtime hand-off and readable errors
- yt-dlp needs a JS runtime for YouTube and only finds Deno on the PATH. `ytmp3.rs` now looks for Deno/Node in the usual places and passes `--js-runtimes` when this yt-dlp supports it (checked via `--help`, so older versions don't break on an unknown flag).
- Errors go through `explain_ytdlp_error`: a Maltese sentence saying what to do (update yt-dlp, install Deno, check the internet, video unavailable) plus the original line. Not tested against live YouTube (no access from the build machine).
- Spotify download: deliberately not built (DRM-protected streams).

## 2026-10-19 — Post maker: native canvas and data templates (format/batch limits superseded)

Navigation moved from Għodda to Studio in the 2026-10-22 UI rewrite. The 2026-10-29 workflow implementation supersedes the 4:5-only/no-batch limits below while retaining the canvas and data-template design.
Decision (user): a tool for repetitive posts (Awguri, Kondoljanzi): a different portrait each time, fixed wording in the overlay, only the name changes; 4:5 only; no batch mode; the template is authored inside the app from a Photoshop overlay PNG; lives in Għodda; the result can go straight into Skeda.
- **Native 2D canvas, no Fabric/Konva** — the whole job is a movable photo, auto-fitted text and one export, which is a few hundred lines; it keeps the "no framework, no new dependency" rule. One `drawPost()` serves the preview, the editor and the export.
- **Templates are folders in the app-data directory** (`post-templates/<id>/template.json` + `overlay.png`), like watermark packs: adding or fixing one needs no signed build and survives updates. The overlay must be exactly 1080×1350 (checked in Rust), so there is no scaling logic and a text box means the same thing everywhere.
- **The overlay reaches the canvas as a `data:` URL** (`get_post_template_overlay`): an `asset://` image would taint the canvas and block `toBlob`; the asset protocol is also outside the CSP's `connect-src`.
- **`save_post_image` takes the raw bytes in the request body** (path in a percent-encoded header) instead of a JSON array of numbers, and refuses anything that is not JPEG/PNG data going to a `.jpg/.jpeg/.png` path — the command is reachable from the webview, so it must not become a general write primitive (same reasoning as `save_srt`).
- **Fonts**: only the bundled Montserrat weights (already checked for ħ ġ ċ ż), so the template editor cannot pick a font that lacks Maltese letters.
- **The preview canvas resets `font-feature-settings`**: the app sets `ss01/ss03` on `<body>` and a canvas in the page inherits it, which swapped E and Z for Montserrat alternates in the preview only (the export canvas is off-screen and was unaffected). Found in a browser test; the CSS rule must stay.
- **Not built (yet)**: sharing templates as a pack file, batch mode (a list of names → many images), other aspect ratios, a real crop/safe-area overlay for Stories.

## 2026-10-22 — Svelte toolbar UI (current implementation)

The UI was replaced by Svelte 5 views and shared components, while keeping Tauri and the
existing subtitle/post-maker engines. Home is always the initial screen. Social contains
Skeda, Kalendarju, L-Arkivju and Rapporti (keys 1–4; Xogħol was added as key 5 on 2026-11-03);
Studio tools use Cmd/Ctrl+5–9.
Settings is a page, and screen instances remain mounted after first use to preserve work.
Current window configuration is 1280×780, minimum 960×580, maximized at startup. This
supersedes the earlier 920×780 / 700×580 dimensions and legacy `styles.css` layout claims.

## 2026-10-29 — Four maintained project documents

At the user's request, project documentation is limited to README.md (overview), AGENTS.md
(technical guide), RELEASE.md (operations) and DECISIONS.md (rationale). Historical review,
remediation and feature-plan documents were removed. Describe current limitations honestly
in the maintained docs, without treating suggestions as implemented features. Generated
third-party documentation/licences stay with their dependencies.


## 2026-10-29 — Production workflows within the existing architecture

The user approved implementing the full feature plan while preserving the current code's
style and reasoning. Keep Svelte views/runes, shared controls/tokens, Maltese UI, Tauri file
operations, the injected subtitle editor and one canvas post renderer. New workflow modules
extend those engines; they do not replace them with a separate application framework.

- **Publication evidence per destination**: Aggregate success must follow confirmed IDs/status, including video processing. Persist preparation state and the publish boundary. A network timeout can mean success, so ambiguous outcomes require review rather than blind retry. Request UUIDs deduplicate scheduling and revisions protect edits against workers/other clients.
- **Shared clock and validation**: Pure rules are imported by composer/API. Malta wall times are explicit and invalid/ambiguous DST times rejected. The calendar stores Malta wall-clock strings, so it needs no timezone library.
- **Local durable work**: Versioned JSON in app-data with atomic replace avoids browser quota for subtitle/design projects; the browser mock retains a localStorage fallback. Portable ZIPs optionally stream media and get new IDs on import. Existing browser subtitle sessions migrate only after a successful native write. Draft media remains IndexedDB-backed with visible failures.
- **Controlled batch work**: Single native photo lane and single download lane preserve predictable events/resources. Completed-file lists support retry; cancellation honours existing files and stops at natural boundaries. Duplicate preview decisions freeze a skip list, so keeping a candidate cannot silently skip a different photo later.
- **Template production**: Supported 1080-wide formats are square/portrait/Story, preserving old 4:5 defaults. Templates remain data, packs validate before installation, branding is profile-scoped, and names/CSV map to photos in explicit order. Review and output share the same renderer. This supersedes the 2026-10-19 restrictions.
- **Targeted subtitle repair**: Slice audio before inference and offset back to source time; replacement is one undoable edit preserving outside corrections. SRT keeps cue boundaries while estimating word timings. The installed model determines language quality.
- **Retention and reporting honesty**: Shared media survives edits/deletion and remains referenced by active/failed jobs; retention/pinning and daily collection govern disposal. Reports expose latest observed engagement, current followers and measured coverage. Unavailable data is not fabricated as zero.

The source/test implementation is separate from rollout. Schema migration, real external
API smoke tests, the rebuilt MLX sidecar and a signed installed-app check remain release
steps; editing these files does not deploy them.


## 2026-11-03 — Xogħol: shared to-do boards on the backend

Decision (user): a card-based, movable to-do list under Social, named **Xogħol**, shared with the
committee, per profile, columns (Kanban), cards with checklist toggles, notes, a due date
and a fixed set of colour labels (no custom labels), and nothing added to Home.

- **Stored in Supabase through one new handler (`api/tasks.js`)**, not in the app-data folder, because
  the board is shared. The service-role key stays on the backend like every other table; RLS allows
  only the service role. This brings the function count to 11 of the Hobby plan's 12.
- **Polling every 30 seconds instead of live updates.** Supabase Realtime would need client-side
  access rules for the shared desktop key, which is extractable (see "Single API key baked into the
  desktop binary"). Polling is enough for a committee to-do list.
- **Conflicts are handled per kind of change.** Dialog edits carry a revision and are refused when
  someone else changed the card (the user can see theirs or save anyway). Moves and checklist ticks
  carry no revision: a move is last-writer-wins and a tick is applied server-side to one item with a
  compare-and-swap retry, so two people working on the same card at once don't block each other.
- **Fractional positions** so a move rewrites one row; a column is renumbered only when there is no room.
- **Pointer-event drag**, no library: the webview's window-level file drop interferes with HTML5
  drag-and-drop, and the subtitle timeline already drags this way. Alt+arrows give a keyboard path.
- **No offline editing**: a change that cannot be saved is rolled back with a message, unlike Skeda
  drafts. Revisit if committees need to plan offline.
- **The last column means "done"** for due-date colouring, since columns can be renamed.
- **Several boards per profile, all made by the users (update, same day).** Decision (user): "one
  videos, one elements etc. — nothing permanent, the user adds as needed". So no board exists until
  someone creates one; a new board starts with Biex isir / Għaddej / Lest, which are ordinary,
  editable columns. Boards live in `task_boards`; all boards of a profile load in one request, so
  switching tabs is instant and polling stays one call. A card can move to another board from its
  dialog. The migration was changed in place, since it had not been deployed.

## 2026-11-03 — Codebase streamlining

At the user's request, repeated helpers were merged and dead code removed without changing behaviour:
one Graph API base (`GRAPH` in `_lib/delivery.js`), one reader of `COMMITTEE_PROFILES`, one Google
client module, one folder-listing helper in Rust (`files_with_ext`), one transcription sidecar
command, one pack-info builder, and shared frontend helpers (dates, "ago", content-type names, the
`-riżultat` folder, file base names, the image quality/size controls). The legacy string-HTML
renderers in `src/ui.js` and other unused exports were deleted. Build output that was tracked by
mistake (`__pycache__`, `src-tauri/gen/schemas/`) is now ignored, the unused iOS/Android icon sets
were removed, and the four identical Montserrat licences became one file.
Small one-line helpers that are private to a module (e.g. `clamp`) were left where they are: sharing
them would add imports without removing real duplication.

## 2026-11-03 — Media checked and photos fixed before scheduling

Decision (user): catch what Meta would refuse in the composer instead of after publishing.
Files are measured in the browser (`createImageBitmap`, a `<video>` element), so no upload or
native call is needed. Photo fixes run on a canvas and always produce a JPEG within the strictest
chosen platform's limits; padding uses a blurred copy of the photo rather than black bars. Videos
get errors/warnings only: re-encoding would need a new native ffmpeg command, deferred until it
can be tested on the Mac. The limits live in one file (`media-check.js`) because Meta changes
them; they were taken from Meta's publishing docs and two scheduling vendors' guides on 2026-11-03.
Errors block scheduling; shape preferences (9:16 Stories/Reels, carousel shapes) only warn.

## 2026-11-03 — Moving the vanilla modules to Svelte, in stages

Decision (user): move the post maker and the subtitle editor from hand-built DOM modules to Svelte
gradually, without visible change. Stage 1 (done): the post maker's make screen and template editor
are Svelte components (`views/posts/`); the old `postmaker/index.js` is gone. The model, the one
`drawPost()` renderer and `workflows.js` are unchanged; the new screen keeps the classes and ids the
projects/batch panel relies on, and was checked pixel-for-pixel against the old one in `?mock`.
Stage 2 (done): the projects/batch panel is `views/posts/WorkPanel.svelte`, with its pure parts
in `postmaker/production.js`; `workflows.js` is gone. The panel no longer reaches into the screen's
DOM: it calls a small `maker` interface, and a `busy` flag locks the screen during a batch. This
also fixed an old bug where, after reviewing a batch, Zoom/Reset/Export stayed disabled until the
next change. Next: stage 3, the subtitle editor.

## 2026-11-03 — Smoother subtitle playback

Reported (user): playback in Traskrittura glitched sometimes. Measured in the preview: animated looks
(karaoke, pop, slide) rebuilt the whole caption overlay every frame, and the picture box was re-measured
every frame. Now only changed inline styles are updated between frames (karaoke: full rebuilds went from
~58/s to only when the caption changes), with identical markup and pixels at sampled frames. Two real
bugs were fixed: the 0.65 s preview after nudging a word (`[`/`]`) could pause playback the user had
started (pressing Space during it, or nudging while playing), and scrubbing the timeline while playing
seeked on every pointer move. Scrubbing now pauses, seeks at most once per frame and resumes on release.
Not addressed: anything in the video decoding itself (WebKit / the asset protocol) — if stutter remains
with a plain look, check the source file (very high bitrate or HEVC 10-bit) first.

## 2026-11-06 — Xogħol kept on the Mac for now

Decision (user): keep Xogħol fully local for now, after it failed because the backend and migration had
not been deployed. Boards live in the app's localStorage (`banditur_xoghol`), handled by
`views/xoghol/local-store.js`, which answers the same requests as `backend/api/tasks.js` and validates
with the same `task-rules.js`. Nothing needs deploying; boards are per computer and not shared. The
backend endpoint, migration and tests are kept for when sharing is wanted. Home now shows Xogħol with
its open-card count (the earlier "nothing on Home" choice was about overdue reminders).
Trade-off: localStorage belongs to this app install; deleting the app's data loses the boards.

## 2026-11-06 — Xogħol Gantt view

Decision (user): add a Gantt chart to Xogħol as another view of the same cards (not a separate
tool), with bars dragged to move/resize, a weeks-to-months scale, and PNG and PDF export. Cards gained
an optional `start_date` (≤ `due_date`, checked in `task-rules.js`, the local store, the backend and the
migration); a due-only card is a one-day bar. Export is drawn on a canvas rather than screenshotting the
DOM (no extra dependency, always light and print-friendly) and the PDF is a hand-written one-page file
embedding that picture as a JPEG — enough for sharing/printing; text in it is not selectable.
`save_post_image` now also accepts `.pdf` with PDF bytes. No dependencies (task links), critical path
or day/hour scale — not asked for.
Later the same day (user): a third, wider zoom, *Sena* (3 px/day, a year or more), and every zoom
now stretches its range to fill the window.

## 2026-11-07 — Local modular builds (`npm run build:local`)

Decision (user): the app is only ever built locally, so there is no update server. Instead of shipping
one 1.4 GB app, it is built in four fingerprinted pieces (interface, app core, engine, model) and only
the changed ones are rebuilt and installed. The engine (555 MB) and model (837 MB) left the app bundle
and live in `<app data>/components/{engine,model}/<n>/` with `installed.json` written last; the app
finds them there (falling back to the bundle and the checkout for dev). `build:local` replaces the
signing/DMG/publish flow for day-to-day work (no updater artifacts, no key). The engine's launcher
script takes `BANDITUR_ENGINE_DIR`, so the existing sidecar mechanism and permissions are unchanged.
Interface loader (phase 3, 2026-11-07): the app wraps Tauri's own asset store (`Context::set_assets`) and
serves `<components>/ui/<n>/` when one is usable, so the origin stays `tauri://localhost` (no custom scheme:
localStorage, IPC permissions, asset protocol and CSP are unchanged). Each installed interface has a
`ui.json` with `needsCoreApi`; a version that never calls `interface_ready` is marked bad in `ui-state.json`
and the next launch uses the older one, then the embedded one. Written without a real window to test in:
unit-tested (choice, fallback, path safety) but the first real `build:local` plus a screen change must be checked. Kept but dormant at the time: `publish-update.mjs`, `/api/updates`, the
Settings update check (its release build has no engine/model) — **superseded 2026-11-24**: all three were removed, see "Signed updater removed". Trade-offs: the first `build:local`
on a Mac is as slow as before; transcription needs the components folder to exist.


## 2026-11-11 — Xogħol: budgets, step timelines, adding from the Gantt, A4 PDF

Decision (user): cards get a Budget and a Spent amount (euros, stored as whole cents), shown on the card, in the
board header, and in the Gantt (per row and per column). Checklist steps get optional dates, Budget and Spent;
dated steps appear as a thin "timeline within the timeline" under their card in the Gantt. Step amounts are
treated as parts of the card's own amount and are not added to totals (adding both would count money twice);
the dialog shows the steps' sum against the card's budget instead. Cards and steps can be created from the Gantt
(*+ Kompitu* per column, **+** per card). New UI words for technical terms are in English (Budget, Spent, Left,
Over, Steps); the rest stays Maltese. The exported PDF is always one A4 page (landscape or portrait by the chart's
shape, scaled to fit), replacing the earlier "page the size of the chart". Not done: multi-page PDFs for very tall
charts, a currency setting (euros only), budgets on the shared backend (no SQL columns yet).

## 2026-11-11 — YouTube download: the app manages its own yt-dlp, ffmpeg and Deno

Problem (user): downloads stopped working again. The old approach relied on Homebrew's yt-dlp, ffmpeg and
Deno, and a stale `brew` copy is the usual reason YouTube downloads break. The error hint also put
"unable to download video data: HTTP Error 403" under "check the internet" (the network check ran first).
Decision: the app downloads the standalone `yt-dlp_macos` (nightly channel — the one yt-dlp recommends
when YouTube changes) to `<app data>/tools/yt-dlp` with the system curl, runs `yt-dlp -U` once a day, and
on an "outdated" failure updates at once and retries once. ffmpeg is **kept** (no real alternative for
MP3 and for merging YouTube's separate video/audio streams; avoiding it would mean M4A-only audio or
360p single-file video) but now comes from the engine's imageio-ffmpeg instead of Homebrew — checked that
yt-dlp accepts the `ffmpeg-macos-…` file name and works without ffprobe. Deno: a Homebrew one if present,
else downloaded once into `tools/`. Homebrew yt-dlp/ffmpeg/Node remain fallbacks. The UI shows a
"preparing" line while tools download. Unit-tested (error hints, ffmpeg lookup, update timing); not run
against live YouTube from the build machine — check one MP4 and one MP3 on the Mac.
Trade-offs: first download needs ~80 MB of tools; nightly yt-dlp can very occasionally regress (the
daily update usually fixes it); downloading executables at runtime means the app trusts GitHub releases
of yt-dlp and Deno over HTTPS.

## 2026-11-12 — Stability pass: saved data, request limits, new submissions

Context: an audit for stability and tidiness. Checked with `npm test` and a Svelte compile of every
view; the Rust core and a full `npm run build` were **not** run (the audit machine had no Rust
toolchain and no macOS Rollup binary) — run `npm run build` and the Rust tests on the Mac.

Decisions:
- **Saved lists are read defensively.** `ls.list()` / `ls.object()` replace `ls.json(...).map(...)`
  where a module runs at start-up (Studio jobs, photo tasks, downloads, drafts, caption templates,
  recent jobs, local config). One damaged localStorage value used to be able to stop the whole
  interface from loading. The remembered YouTube list is capped at 50.
- **Backend calls end.** `api()` aborts after 90 s (`timeout` option) and reports an unreadable
  (non-JSON) answer in Maltese. A timed-out request has no `status`, so the composer treats it as
  "may have arrived" and keeps the pending submission, as it already did for a dropped connection.
- **A re-used post or an opened draft is a new submission.** They used to keep the earlier
  `request_id` (and "Erġa' uża dan il-post" also the earlier pending body), so scheduling again was
  answered by the backend's idempotency check with the first post and nothing new was created. Only a
  draft holding an interrupted submission keeps its identity.
- **`auth.js` and `cors.js` live in `backend/api/_lib/`.** In `api/` they counted as two more
  functions: 13 with `tasks.js`, over the Hobby limit of 12.
Trade-off: 90 s is longer than any function here should run; it is a floor against hanging, not a
performance target.

## 2026-11-12 — Documents tracked; AGENTS.md short, README holds the detail

The four maintained documents (see 2026-10-29) stay four, but their division changed and
all of them are now tracked in Git. `.gitignore` used to exclude every Markdown file except
README.md, so AGENTS.md, DECISIONS.md and RELEASE.md had no history and no backup; they were
checked for keys, tokens and real profile IDs first (none).

AGENTS.md had grown to 78 KB, repeated much of README.md and was read in full by every agent
session. It is now about 10 KB: commands, the architecture diagram, where each kind of code lives,
conventions, gotchas. The walkthroughs it used to hold (module maps, native commands, cloud API,
data flows, build internals, dependency tables, production-workflow internals) moved to
README.md → Technical reference; README's older, thinner "Architecture Overview" was dropped in
their favour. Rule kept: a fact lives in one place and the other documents link to it.
Statements dropped rather than moved were wrong: the model and engine are no longer bundled
into the app, and 20261103 (Xogħol tables) is optional, not required.
Trade-off: README.md is now about 100 KB. Humans use the feature sections and the table of
headings; the Technical reference is for whoever changes the code.

## 2026-11-12 — Streamlining: one rule for replacing the composer, screens on demand

- **Replacing the composer.** Seven places used to keep the current post as a draft before loading
  another, with different rules about asking and about a failed save. There is now one function
  (`replaceWith` / `keepCurrent` in `composer.svelte.js`). Rule: ask whenever the action did not start
  in Skeda (calendar, archive, Home, Studio hand-offs); always keep the old post as a draft; if that
  draft cannot be saved, say so and change nothing. The per-row drafts of a Posts batch are not
  replacements and still save directly.
- **Photo lane saves.** The lane used to rewrite two saved lists, with every finished path, on every
  photo. It now saves at most once a second while running, on every state change and on `pagehide`.
- **Screens on demand.** Only Home is in the main bundle; the other eleven screens are separate
  chunks, fetched when first opened and ahead of time when idle. Mounted screens still stay mounted.

### Own local calendar replaces Google Calendar
**Decision (2026-11-12):** Kalendarju is built in-house (`src/views/kalendarju/`) and keeps events per profile in `localStorage` (`banditur_calendar`). FullCalendar, Luxon, `api/calendar.js` and the Google Calendar client are gone, freeing a Vercel function slot (10 of 12). Events stay local for now; a server is a later step (notes in `calendar.md`).
**Why:** the committee is moving away from Google Calendar and wants to own its calendar.
**Trade-offs:** event times are Malta wall-clock strings (`YYYY-MM-DDTHH:mm`, all-day end exclusive), so layout needs no DST maths, but they are not instants. Recurrence is series-only (no single-occurrence edits or exceptions). Old Google events were not imported. Events exist on one Mac only and are not shared between committee members.

## 2026-11-22 — Decluttered screens, same look; English for technical terms

Decision (user): "declutter the UX, keep the UI", then "use English when needed for terms such as
portrait/landscape". The look (tokens, components, layouts) is unchanged; screens show less by default.
Nothing was removed as a feature: each item moved behind a menu, a disclosure or the toolbar.
- **Home** keeps only what needs you: the greeting, one *Issa* list (failed/overdue posts, stuck or running
  Studio jobs, unfinished projects), shown only when it has something in it; the event's work only when an
  event is open (from Kalendarju), with *Agħlaq*; and *Jmiss*, always shown: queued posts and calendar events
  for the next 14 days, each opening the archive or the calendar on that day. The ten Social/Studio tiles are
  gone (the toolbar and the number keys already do that), and with them Home's Xogħol open-card count.
- **No history** (user, same day): Home's *Xogħol riċenti* list and its store (`banditur_jobs`, `logJob`) are
  removed, and the old key is deleted at start-up. YouTube lists only downloads still running, queued or failed
  (each can be retried or removed); the last finished one stays with its actions until closed, and only
  unfinished ones are remembered across launches.
- **Skeda**: Kategorija, Avveniment and media retention sit under *Aktar għażliet* with a one-line summary
  when something isn't the default. *Save draft*, the drafts list and *Ibda mill-ġdid* are one *Drafts* menu.
  Platforms that cannot be used yet (TikTok, Website / App) are not shown at all.
- **Traskrittura**: the eight top-bar buttons became two menus, *Proġett* and *Għodda*.
- **Rapporti**: category, event and custom comparison are behind *Filtri*; the coverage line stays visible.
- **Settings**: *Profiles* (the toolbar switches profiles) and *Traskrittura* (its one button is in
  Traskrittura's recent list) were removed; *Updates* is now *Components*, without the update check (the signed
  updater is dormant and its build has no engine or model; since removed, 2026-11-24).
- One shared `components/MenuButton.svelte`, styled like the toolbar menus.
- **Terms**: portrait, landscape, square, crop, padding, resolution, width/height, compression, alignment,
  line height, file/media (not *medjum*), model and engine (not *mudell*, *magna*), audio, Import/Export on
  buttons. Ordinary words (size, colour, box, column) stay Maltese. Applies to the Rust and sidecar messages
  and the backend's two media errors too, so the backend needs a deploy for those to change.

## 2026-11-22 — Top bar: every screen one click away

Decision (user: "make the top bar more usable"). The bar used two menus (*Social · …* and *Studio · …*), so
every switch took two clicks and the screens weren't visible. Now each screen is its own tab in the same
segmented control: Home, then Skeda, Kalendarju, L-Arkivju, Rapporti, Xogħol, then the five Studio tools
(Marka & Ssortja and RAW → JPG shortened to *Marka* and *RAW*). To fit, every tab uses the same style, picked by measuring
the bar (it depends on the profile name too): icon + label, else label only, else icon only. *(Same day: the first
version used fixed widths and mixed words for Social with icons for Studio; that looked inconsistent and could
overlap a long profile name.)* Every tab keeps a tooltip with its name and shortcut (Studio tools also their
description) and an accessible name. The bar is a three-column grid, so the centre tabs can no longer overlap
the profile or the health indicator. The failed-posts badge sits on L-Arkivju. Shortcuts are unchanged.

## 2026-11-22 — UX round: events in Kalendarju, ⌘K, drops, undo, notifications, honest timing, sharing

Decision (user: "8 kalendarju, do the rest" of a ten-point UX list).
- **Event page in Kalendarju** (`kalendarju/EventPage.svelte`), not on Home: an event's details, poster, posts,
  projects and Studio outputs in the side panel, with *Post ġdid* and *Editja*. Opening a page does not change
  anything global; *Aħdem fuq dan l-avveniment* (the old "event workspace") is an explicit switch, and Home shows a
  one-line reminder while one is active. Home, ⌘K and Rapporti open a page through `cal.focus`.
- **⌘K finds everything** (`CommandPalette.svelte`, matching in `lib/palette.js`): screens, actions, Settings
  sections, events, projects, queued posts, and a caption search in L-Arkivju as the last row. Maltese letters
  match their plain forms (*xoghol* finds *Xogħol*). Replaces "⌘K = archive search"; a search button in the top bar
  makes it findable.
- **Drops go where they belong** (`lib/drop-route.js`) on screens without a drop target of their own. A folder is
  recognised by having no extension (the webview cannot ask the disk); a folder named like a file is the price.
- **Undo instead of "Are you sure?"** for local data (events, labels, cards, columns, boards): `lib/undo.js` puts the
  saved value back, but only if nothing else changed it since. Shared data still asks first: it cannot be put back
  for everyone. Deletes on the server (posts) and on disk (packs, templates) keep their confirmations.
- **Notifications** when a long job ends while the app is in the background (`notify()` in `lib/tauri.js`:
  `tauri-plugin-notification` and its npm package pinned to **2.3.3** — newer ones need Tauri / `@tauri-apps/api`
  2.11+, which would have upgraded the whole Tauri stack and fails `tauri build`'s version check against 2.10 — plus one dock bounce). Nothing when Banditur is in front.
- **Honest publish time** (`skeda/publish-window.js`): only ordinary Facebook posts at least 25 minutes ahead are
  shown on the minute (handed to Facebook's scheduler at a worker run >10 min before; runs are 15 min apart);
  everything else shows "20:00–20:15", or per platform when mixed.
- **First-run checklist** on Home (*Ibda hawn*): backend, profile, watermark pack, engine and model; ticks itself off;
  *Aħbi* hides it for good.
- **Rapporti's event filter** is a list of the calendar's events instead of a free-text id.
- **Transcription worker** (an earlier plan, step 8): the sidecar's serve mode keeps the model loaded and takes one request
  per line; every event carries the request id; Rust forwards only the request in flight, restarts a dead worker
  once, stops it after ten idle minutes, and `cancel_transcribe` kills it. `CORE_API` → 2. The other fixes listed
  under step 8 (shared line reader for render, render temp folder, unique YouTube job id, two-strike interface
  check) were not part of this.
- **Sharing Xogħol and Kalendarju** (Settings → Sharing, off by default, per kind). The existing `api/tasks.js` gained
  an import; a new `api/events.js` (function 11 of 12) mirrors the local calendar store, with validation shared
  through `backend/api/_lib/event-rules.js`. Turning sharing on checks the server first (a missing migration is
  named), then offers to copy the Mac's data up **keeping ids**, because posts and projects point at event ids.
  The local copy is never changed by sharing, so switching back shows it as it was. Changes show at once and are
  saved in the background; a failed save reloads the server's list. Polling: Xogħol 30 s, Kalendarju 60 s, only
  while the screen is open. Supersedes "Xogħol kept on the Mac for now" (2026-11-06) and the local-only part of
  "Own local calendar" (2026-11-12) — both remain the default.

## 2026-11-22 — Fewer tabs: Ritratti, and Skeda with its archive and reports

Decision (user, from a list of groupings: "1, 2 and 4, not 3"). The top bar goes from eleven tabs to eight:
Home · Skeda · Kalendarju · Xogħol | Traskrittura · Posts · Ritratti · YouTube.
- **Ritratti = Marka & Ssortja + RAW → JPG.** RAW → JPG was nearly always the step before the watermark (it had a
  "send to Marka" button), and both used the same photo lane and options. One screen now looks at the folder and
  `ritratti/plan.js` decides the steps; RAW with a watermark or duplicate skipping is converted to `<folder>-jpg` first
  (full size, quality 95, **kept**, so the plain JPGs are not lost) and the watermark step runs from there. A folder
  with both RAW and JPG asks which to use instead of guessing. No native change: the two Rust commands are unchanged,
  and photo-lane tasks gained `next` steps. Saved "last tool" values `marka` / `raw` open Ritratti.
- **Skeda holds L-Arkivju and Rapporti** as tabs (*Post ġdid · L-Arkivju · Rapporti*) under one top-bar tab; they look
  at the same posts. The three screens stay separate components with their own view ids, so every link and
  `go('arkivju')` still works; the top-bar tab and key `1` return to the part used last. Their page titles went (the
  tabs say it). Number keys are now `1` Skeda, `2` Kalendarju, `3` Xogħol; Studio `⌘5`–`⌘8`.
- Not done: YouTube into Traskrittura (user: no).


## 2026-11-23 — Cards → Arkivju
- **Everything goes to a person folder.** `Ritratti/<Fotografu>` and `Footage/<Vidjografu>`, required even for one
  person (user: "always ask for name"). No camera → photographer linking (user: no).
- **Drive decides what is a duplicate**, because several Macs upload. Fingerprint = name + size + capture time, stored in
  `appProperties` (hashed to fit 124 bytes) and checked in batches before upload; hand-added files match on name + size
  in the target folder; a post-upload check bins the newer copy if two Macs raced; same-name different file is renamed
  ` (2)`. The fingerprint uses the camera's own time even after a clock fix, so a fix cannot create duplicates.
- **Bytes never pass through Vercel.** The backend opens the resumable session (needs the `drive` write scope and
  Content manager on the Shared Drive); Rust uploads in 8 MB chunks with retry, resume (`bytes */size` query) and md5.
  Put into the existing drive function (Hobby limit: 12 functions).
- **Never delete from the card.** "Safe to format" is only said when every file is verified on Drive.
- Added Rust crates: `ureq` 2, `md-5`, `chrono` (clock feature). `Cargo.lock` gains them on the next build.

## 2026-11-23 — Ritratti: folder-wide duplicates and out-of-focus skipping
- **Duplicates compare against every kept photo**, not only the previous one (`nearest_kept`), so a repeat shot far from its twin is caught. Threshold unchanged (5/64 bits, deliberately low). A photo is compared with *kept* photos only, so chains cannot drift.
- **Both checks run on the full-size decode, before the output resize** (their own small copies), so "Max size" does not affect them and skipped photos are never resized or encoded.
- **Blur = best-tiles Laplacian variance**, not whole-frame, so shallow-depth portraits are not rejected. The three limits are untested starting values (only synthetic images were available) — tune `BLUR_LEVELS` after trying real folders; the preview exists for that.
- A reviewed preview freezes both lists (`skipFiles`, `blurryFiles`) like it already did for duplicates. (superseded 2026-11-24: preview removed)

## 2026-11-23 — Ritratti pipeline speed
- **Decide first, decode later.** Duplicate and blur decisions come from a cheap shrunk decode (1/8–1/4 scale), so skipped photos never pay for a full decode, resize or encode. The same `look()` is used by Preview so what you review is what runs. Measured on a synthetic 24 MP JPEG (dev build): decode + resize 1323 → 387 ms with DCT scaling; the look pass 59 ms.
- **No batch barriers.** Worker threads pull photos in source order; results are reported in order, so logs and output names are unchanged. Workers are capped at 8 (memory: each holds one decoded photo).
- **RAW goes straight through `process_images`** (embedded preview from memory), dropping the intermediate `-jpg` folder write/read and the extra decode. Trade-off: the full-size JPGs are no longer kept unless *Żomm ukoll JPGs sħaħ tar-RAW* is ticked (default off). Preview works for RAW this way.
- **Re-runs skip finished work** through `.banditur-ritratti.json` (source size + mtime, settings incl. watermark file stamps, output name + size). Any change re-makes that photo. Decisions (duplicate/blur) are still taken from the look pass first, so results stay consistent.
- Not changed: JPEG encoding already runs with optimize-coding off (fast); watermark scaling is cached.

## 2026-11-24 — Ritratti: auto-brightness
- **Median, not mean, brightness**, so a stage with bright lights on a dark scene still reads as dark. One gamma curve on R, G and B (no per-channel levels, so no colour casts); applied after the resize (cheap) and before the watermark (the logo is not lifted).
- **Smooth and capped**: no effect from median 90 up, full from 60 down, gamma never below 0.5 — two similar photos either side of a cut-off look alike, and fireworks or a night procession are lifted toward readable, not turned into daytime. Target median 112 ("neutral", deliberately below mid-grey).
- It is off by default, remembered, and part of the *already made* key (turning it on re-makes photos). Limits are starting values like the blur ones; tune `BRIGHT_*` in `image_processor.rs` after trying real folders.

## 2026-11-24 — Ritratti preview removed
- **The preview/review modal (`inspect_photos`, the keep/skip/blurry lists) is gone.** It cost a separate full pass over the folder and was rarely worth it; duplicates and out-of-focus photos are decided live during the run, and the run's log names every skipped photo and why. Supersedes the "reviewed preview freezes both lists" line of the 2026-11-23 duplicate/blur entry, and the "Preview works for RAW" remark in the pipeline-speed entry.
- `CORE_API` is 3 (`process_images` lost `keep_files`/`skip_files`/`blurry_files`, `inspect_photos` was removed). A retry still strips those keys from old persisted tasks.

## 2026-11-24 — Arkivju uploads 3 at a time, sessions/finish batched
- **Three files at once** (`PARALLEL` in `archive-job.js`): one file at a time left a fast connection idle during the round trips (session, finish) of each file. The speed limit is divided by three so the total stays at the user's number.
- **`sessions` / `finishMany`** do those round trips for a group in one request (cap 25; sequential on the server so folder creation cannot race; one bad item becomes `{ error }`, not a failed batch). Same router, no new Vercel function. A 404 (older backend) falls back to per-file calls.
- **Cancel is a generation counter** (`CANCEL_GEN`), because with several transfers a "reset on start" flag would let a transfer that starts after a pause clear the cancel of the others.
- The local backup copy is its own lane instead of running before each upload. Job saves while running are debounced (~2 s); state changes and new sessions still save at once.
- A file that fails verification (`!ok`) is now marked failed with its message instead of stopping the job as "offline".

## 2026-11-24 — Efficiency pass (bundle, passages, uploads, polling, export)
- **Engine bundle** also excludes `transformers`, `tokenizers`, `torchaudio`, `nltk`, `ctc_forced_aligner`, `pyannote` (all imported lazily; alignment and diarization already degrade without them). The build script fails if any is present.
- **A passage is cut by ffmpeg** (`-ss` before `-i`, `-t` after) instead of decoding the whole video and slicing the WAV.
- **Home counts in one request** (`GET /api/history?status=summary`), and background timers (`lib/visible.js`) rest while the window is hidden. Arkivju card polling (native, cheap) and the calendar clock are left alone.
- **Photo export in RGB**, watermark blended only over the rows where it has visible pixels (same formula and look as before). RAF previews are read from the header's JPEG offset; CR3 stays on the whole-file scan.
- **Desktop no longer bundles `@supabase/supabase-js`**: the signed-URL upload is one `fetch`. The package stays a root *dev* dependency because backend tests import the handlers that use it.

## 2026-11-24 — Signed updater removed; the shared Mac builds from GitHub *(the update mechanism is superseded 2026-12-01: releases built by GitHub Actions and downloaded; the removal of the signed Tauri updater stands)*
- **Decision (user):** the dormant signed Tauri updater is gone (`tauri-plugin-updater`, `@tauri-apps/plugin-updater`, `capabilities/desktop.json`, `createUpdaterArtifacts`, `release:app`, `publish:update`, `scripts/publish-update.mjs`, `scripts/build-updater-release.sh`, `/api/updates`, and `latest_desktop_version` / `updates_configured` in `/api/meta`). The signing key is no longer needed and the `UPDATE_*` Vercel variables can be deleted. The older entries about the updater are marked superseded above.
- **Why:** the engine, model and interface live outside the app (2026-11-07), so the Tauri updater only ever covered the app core, and its build had no engine or model. One shared Mac already has the toolchain; letting it pull the repository and run `build:local` is simpler than signing, hosting and publishing releases, and it updates all four pieces the same way.
- **How:** Settings → Aġġornamenti (`source_update.rs`, `scripts/update.mjs`, `lib/updates.svelte.js`). Interface/engine/model-only updates build in the background and reload the interface; a core change quits the app, a detached helper builds, installs and reopens it. Fast-forward only, never destructive: tracked local changes or a diverged branch refuse the update. A failed build leaves the old app, which is reopened with the error shown. `CORE_API` is 4.
- **Trade-offs:** it needs the toolchain, a clone and a GitHub credential on that Mac (README → "Updates on the shared Mac"), and a core update takes up to 15 minutes with the app closed. Other Macs have no update path: they are built by hand with `build:local`.

## 2026-11-24 — Updates follow the clone's upstream branch, not a setting *(`stable` recommendation superseded 2026-11-26: the shared Mac follows `main`; the whole clone-based update superseded 2026-12-01)*
- The clone follows `@{u}` of its checked-out branch (`git rev-list HEAD..@{u}`, `git pull --ff-only`). There is no "update channel" setting: to follow `stable` instead of `main`, check out the other branch in the clone (or clone with `-b`).
- **Why:** a setting would be a second place that can disagree with what the clone has checked out, and a pull of a branch other than the checked-out one cannot be fast-forward-only without switching branches (which could discard work). The recommended `-b stable` gives the committee a deliberate "ready to ship" step by pushing to `stable`.
- The clone is found through `<components>/source.json`, written by every real `build:local`, so nothing is configured by hand; with no `source.json` the app says updates are not set up.

## 2026-11-24 — The in-app update cleans build output, but keeps Rust's release cache *(superseded 2026-12-01: the app no longer builds anything; `scripts/update.mjs` is gone)*
- **Decision (user):** after a successful in-app update, `scripts/update.mjs` removes `build/`, `sidecar-dist/`, `src-tauri/target/debug/` and `src-tauri/target/release/bundle/` (`CLEAN_PATHS`). Nothing is removed after a failed build, and a removal error does not fail the update.
- **Kept on purpose:** `src-tauri/target/release/` (~2 GB of compiled dependencies; without it every app-core update is a full compile of tens of minutes) and `dist/` (a core rebuild embeds it as the fallback interface).
- **Needed for it:** `makePlan` no longer rebuilds an engine or app whose fingerprint is unchanged and which is installed, just because `sidecar-dist/` or the built `.app` is missing. Without that, cleaning `sidecar-dist/` would rebuild the engine (10+ min) on every update.

## 2026-11-26 — The update stashes local edits and always runs npm install *(superseded 2026-12-01: no git, no npm in the update)*
- **Decision (user):** the update flow is the one used by hand on the shared Mac: `git stash` → `git pull` → `git stash pop` → `npm install` → `npm run build:local`. Supersedes "tracked local changes refuse the update" above and "npm install only when `package-lock.json` changed".
- **How:** `source_update.rs` stashes only when `git status --porcelain --untracked-files=no` is not empty, and only tracked files (no `-u`), so ignored folders — the model, `venv/`, `node_modules/`, the config — are never moved (they were never at risk from `git pull` either). The pull stays `--ff-only`; a diverged branch is still refused. If the pull fails the stash is popped straight back. If the pop clashes, git keeps the stash; the files are reset to the pulled code so it can build, and Settings says the edits are in `git stash`. `pip install` still runs only when `sidecar/requirements.txt` changed.
- **Trade-off:** `npm install` on every update adds some seconds even when nothing changed; a clashing local edit is set aside rather than blocking the update, so it has to be re-applied by hand from the stash.

## 2026-11-26 — The shared Mac follows `main`; releases are tagged *(superseded 2026-12-01 for updates: Macs follow GitHub releases, not `main`; tagging stays)*
- **Decision (user):** no `stable` branch. The shared Mac's clone is on `main`, so every push to `main` is offered as an update. Each release bumps the version (MINOR for features, PATCH for fixes), is tagged `vX.Y.Z` and published as a GitHub release (RELEASE.md → Version numbers). A tag already on GitHub is never moved; the next number is released instead.
- **Trade-off:** there is no separate "ready to ship" step: push to `main` only what should reach the committee's Mac.

## 2026-11-26 — Murtali: fireworks cut from the sound, one Video tab
- **Detection started from the sound only** (superseded the same day by the light check below). One ffmpeg audio decode is seconds even for an hour of 4K, needs no video decoding and no new dependency (numpy + ffmpeg). Bangs and crackle are impulsive (spectral flux) and bass-heavy; band music, bells and crowd are loud but sustained. **Trade-off:** a quiet ground show (fountains, no crackle) can be missed and loud band music beside the camera can be picked up; the fix is manual (add / delete items on the timeline), not more heuristics.
- **Python measures, JavaScript decides.** The sidecar returns three 0.1 s curves; thresholds, merging, padding and the sensitivity slider run in `segments.js`, so a setting re-segments instantly and the curves are cached in the project (no re-analysis unless size + mtime changed). Manual items (`auto: false`) are never overwritten.
- **Asymmetric padding, set by "Distanza".** Sound arrives 1–3 s after the burst is seen and the shell's climb is quiet, so items start 1.5 / 3 / 4.5 s before the first bang and end 1 s after the last. The thumbnail uses the same delay.
- **One Video tab with two screens** (Traskrittura | Murtali) like Skeda's three, instead of another toolbar button. `app.tool` keeps naming the open screen, so every existing `openTool('traskrittura')` (drops, YouTube *Traskrivi*, handoffs) is untouched; only the toolbar button and ⌘5 know the group (`lib/video-parts.js`).
- **Re-encode, never stream copy** for both exports: cuts land between keyframes, 16:9 / 9:16 need scaling or cropping, and a 0.3 s audio crossfade hides a chopped bang. Always the clip's own sound, loudness-normalised to −14 LUFS so bangs do not clip on phones (**user decision:** no music, no length limit). `aresample` after `loudnorm` fails in ffmpeg 4.4, so the format is pinned with `aformat`. More than 30 items render in chunks (no crossfade at the chunk joints).
- **Reel framing: a centred full-height 9:16 window per item that the user drags** (**user decision**). The video is not analysed, so the app cannot know where the fireworks are; a static window per item has no jitter. *mhux immirat* is a reminder, not a block.
- **Reel length is advisory** (**user decision**): the counter shows `n / 6–7` and never blocks. The amber warnings (count outside 6–7, *mhux immirat* text, Facebook/Instagram length, 50 MB) were removed at the user's request; Skeda still checks the file when it is used there.
- **LUT: one per project, applied before crop/scale** (**user decision:** camera log → normal, whole project, live preview, strength slider). The export uses ffmpeg's `lut3d` (tetrahedral) on the source pixels, then blends at the chosen strength in 16-bit RGB; the preview is a WebGL2 shader with the LUT as an 8-bit 3D texture (trilinear), so the preview can differ very slightly from the export — the export is the reference. The `.cube` is copied to a plain temp name before ffmpeg sees it, because user paths (spaces, Maltese letters, quotes) can't be escaped safely inside a filter graph. New projects start with the last LUT chosen (same camera, same log); the LUT is not part of undo.
- **Picking for the Reel is a key on the timeline** (**user decision**, replaces the items grid): `R` toggles the item under the playhead (else the selected one), `H` hides it from the full video (and takes it out of the Reel). The grid of cards was cumbersome; the timeline already shows every item, its Reel number and dims hidden ones. Thumbnails are now made only for Reel items (the strip).
- **Detection defaults are a first guess** (sensitivity 0.5 → hysteresis on 0.35 / off 0.175, merge gap 2.5 s, minimum 1 s, post-roll 1 s, baseline = 20th percentile over ±60 s). They still have to be tuned on real festa videos (a night aerial show from far, one from close, a long ground show, a daytime petard clip with a band nearby); record the values here when done.

## 2026-11-26 — Murtali: a sound only counts with a light peak
- **Problem (user):** in windy places the sound alone gave many false positives (wind on the microphone is loud and impulsive).
- **Decision (user):** detect from sound **and** light. The sidecar makes a second ffmpeg pass over the picture at 10 frames/s, 32×18 grey (`area` scaling), and measures how much it **brightened** since the previous frame (mean positive change, 0–255 relative to the clip's 99th percentile, with a floor so a clip with almost no flashes does not stretch its own noise). It is one more 0.1 s curve (`light`) next to `rms` / `transient` / `low`.
- **Rule (`segments.js` → `withLight`):** the sound score at a moment is multiplied by `clamp(maxLight / need, 0, 1)`, where `maxLight` is the brightest baseline-corrected light in the window from (distance lead-in + 1 s) before it to 0.5 s after it, and `need` falls from 0.45 to 0.12 as sensitivity rises. The window follows *Distanza* because the light comes first and the sound arrives 1.5–4.5 s later. Hysteresis, merging and padding are unchanged and run on the gated score.
- **Why brightening, not brightness:** a lit stage, a moon or a town's glow is bright all the time; a burst is a sudden rise. Falls are ignored, so a flash is one event, not two.
- **Trade-offs:** the video is now decoded once (small scale, so quick, but not the seconds the audio alone took); a very distant burst may brighten the 32×18 picture too little (raise sensitivity or untick *Dawl*); daytime shows have no light peak, so the tick turns the check off (saved per project). Unreadable video, or a project saved before this change (no `curves.light`), falls back to sound only; opening an old project re-analyses it once, keeping manual items.
- **Not tuned on real footage yet:** `LIGHT_FLOOR` 0.6, the thresholds 0.45 / 0.12 and the 1 s slack are first guesses (see the defaults entry above).

## 2026-11-27 — Folder → Drive upload; Drive refusals fail the file, not the job
- **Decision (user):** besides the card prompt, Home has *Tella’ folder…*: any folder's files (every type, subfolders kept) go into a Drive folder chosen by browsing the archive Shared Drive, optionally inside a new folder. It reuses the card upload jobs (parallel, resumable, verified, duplicates skipped by fingerprint) and needs no backend change: `ls`, `sessions` and `finishMany` already take any path of 1–6 folders below the archive root.
- **Kept simple on purpose:** no review or event grouping (that is what the card flow is for), no local backup copy, no "safe to format". Files deeper than 6 folders below the archive root are left out and the job says so, rather than flattening them silently.
- **Only inside the archive Shared Drive:** the backend's service account writes there and nowhere else; letting the app pick any Drive location would need user OAuth.
- **Drive refusals:** previously any archive_put error without an HTTP status (including "Drive wieġeb 403." and "Drive ma kkonfermax…") counted as "no connection", so the job paused and retried every minute for ever. Now those get a status (`putError()`), the file is marked failed and the rest go on; *Kompli* retries the failed ones. Transport errors still pause the job as offline.

## 2026-11-27 — Kalendarju for campaign planning: campaigns, planned posts, empty days
Decision (user: campaigns as date ranges, planned post slots, gaps and load view; shared like events).
- **Campaigns are date ranges; posts are added to them.** **Superseded the same day** (user: "I can add posts to the
  campaign"): the first version counted every post inside a campaign's days. Now `scheduled_posts.campaign_id`
  (text, no foreign key: the calendar may live on a Mac) links a post explicitly, like `event_id`, and counts,
  gaps, the filter and the campaign page use only linked posts. Adding an existing post is a metadata-only
  `POST /api/posts/<id> { action: 'campaign' }` — the PATCH edit resets delivery state, so it must never be used
  just to link — and it works on published posts too.
- **Planned posts ("slots") are calendar data, not drafts.** They live with the events (same store, same sharing,
  same undo) and carry no caption or media; Skeda drafts stay local. *Agħmel il-post* hands the slot's id to the
  composer, and only a successful schedule marks it *Skedat* — an abandoned composer leaves it open.
- **Empty-day marks only where they matter**: in the month view only for weeks below the campaign's target (a dot,
  not a word); a mark on every quiet day was noise. The campaign page still lists every empty run ahead.
- **One endpoint**: campaigns and slots go through `api/events.js` (`?type=campaign|slot`), so no new Vercel
  function (still 10 of 12). New tables in `20261127_campaigns.sql`; deletes unlink in the handler as well as by
  foreign key, so behaviour never depends on the constraint.

## 2026-11-27 — Planned posts: who, by when, what type
Decision (user: "4, 5" — owners/deadlines and content mix).
- **Owner is a free-text name**, not an account: the app has no users. Names already used are offered.
- **Ready-by defaults to the post's own day**; Home warns 3 days ahead and keeps warning when late, until the
  planned post is *Lest* (then it is the poster's job, not the preparer's).
- **Type reuses the post's existing *Kategorija*** (free text, 80 chars) instead of a new posts column, so the
  mix counts posts and planned posts together, and Rapporti's category filter already works on it. A suggested
  list (`CONTENT_TYPES` in `kalendarju/campaigns.js`) keeps spellings consistent; types are matched ignoring case.
- **Xogħol card from a planned post** is a one-way copy (title, who, due date) into the board on screen; the two
  are not kept in sync.

## 2026-11-27 — Supabase and Vercel dropped; server features return with a custom backend (3.0)
Decision (user). The desktop app no longer depends on Supabase or Vercel; 2.2.0 ships fully local. This supersedes
the earlier entries on the shared API key, the Vercel/Supabase backend, signed media uploads, sharing, Skeda, the
archive upload and reports: they describe code that is no longer in the app.
- **Removed from the app**: Skeda (composer, scheduling, drafts, media upload, L-Arkivju, Rapporti, the queue and
  failed counts, every hand-off into the composer); the Settings connection and sharing sections and the API key
  (`lib/api.js`, `lib/sharing.svelte.js`, `lib/queue.svelte.js`; a saved `banditur_config` is deleted at start-up);
  the backend/Drive/Supabase health checks; SD-card and folder upload to Drive (`lib/archive*.js`, `views/archive/`,
  the Home panel, the event page's archive count); the Drive poster picker and suggestions; sharing of Xogħol and
  Kalendarju (local stores only); the dev-mock endpoints for all of these; `.github/workflows/cron.yml`.
  `.vercel/` was never tracked (git-ignored); the Vercel and Supabase projects themselves were not touched.
- **Kept**: Kalendarju campaign planning and planned posts (the post parts went: the scheduled-posts layer, linking
  posts to campaigns, "Agħmel il-post"; the last status is now *Ippubblikat*, set by hand), Xogħol, all Studio
  tools (Traskrittura, Murtali, Posts, Ritratti, YouTube), Home, ⌘K and the in-app updater (it never used Vercel).
- **`backend/` stays in the repository as a reference** for porting to an own server. It is not deployed, not called
  and not part of a release (RELEASE.md). The desktop still imports three pure rule modules from it
  (`malta-time.js`, `task-rules.js`, `event-rules.js`), and `npm test` still runs its in-memory tests.
- **Profiles are local.** The list came from `/api/meta?type=profiles`; it is now `banditur_profiles` in
  `localStorage`, seeded from the ids already used by stored Xogħol/Kalendarju/project data (ids never change, so no
  data is orphaned), edited in Settings → Profili. Removing a profile keeps its data.
- **Rust left alone** because it could not be compiled when this was done: the `archive_*` commands and `get_config`
  in `src-tauri/` are registered but unused; `banditur-config.example.json` is now `{}`. *(Both commands and the `include_str!` were removed in 2.5.0, 2026-12-01 — Windows port.)*
- **Why**: one fewer paid and externally managed service to keep alive for a volunteer committee, and publishing,
  sharing and the archive are better designed once, against an own server, than patched onto the current one.

## 2026-11-28 — Captions: Dinamiku (big keyword, rotating places, exact places)
- **Source:** an example reel (small light helper words around one huge accent-coloured keyword, placed differently per phrase). **Decision (user):** our colours and Montserrat; position rotation on by default in the preset; no strike-through; no pill/overlay graphics.
- **Big keyword = a layout, not an emphasis.** `look.tier`: each caption's keyword (its marked words, else its longest word) gets its own line at full size in `look.font` (Montserrat Black) and the accent colour; the words before and after it go on lines of their own at `TIER_HELPER` (0.5) of the size in `look.helperFont` (SemiBold). Preview (`cueLines()` → per-line size/font) and export (`\fs`/`\fn` at each line start) share the same lines, so they match. The keyword is not stored: marking with `K` still decides it, otherwise it is derived, so re-splitting never loses it.
- **Rotation is derived, not stored.** `withRotation()` gives caption *i* the slot `ROTATION[i % 6]` (fractions of the frame, all inside the Reels safe area); nothing is saved per caption, so re-splitting or reordering re-deals the slots. The big line (P) ignores it.
- **An exact place is stored per caption** (`cue.look.posX/posY`, middle of the caption, fractions of the frame, kept inside the safe area when that is on): dragging the caption on the paused preview (one undo step), `⌥`+arrows, *Pożizzjoni awtomatika* to reset. A place of its own beats rotation. Manual places always centre the text (an5), whatever the alignment.
- **Not yet:** text *behind* the speaker (needs a person matte from the video; stage 2, with a downloaded segmentation model).
- **Superseded 2026-11-28 (calm Dinamiku):** rotation is off by default, the preset has 5 words and a calm word effect (entry below).


## 2026-11-28 — Awdjo (Video → Awdjo): speech cleaned by NVIDIA RE-USE into a new file
Decision (user): a third Video part that gives, for each dropped video, a new file next to the original with the speech cleaned, ready for DaVinci Resolve. Nothing else (no Resolve integration, relink or plugin).
- **Why RE-USE.** A small (9.6 M parameters, 38.6 MB) speech-restoration model that handles noise, reverb and band-limiting in one pass, takes 8–48 kHz mono, and has a working Apple-Silicon port, so the cleaning runs locally and offline on the Mac's GPU. Its output rights are unrestricted.
- **Which checkpoint and licence.** `nvidia/NVIDIA-NemotronLabs-RE-USE` (OpenMDW-1.1, ready for commercial use). The older `nvidia/RE-USE` is NSCLv1, non-commercial: not used. Weights are not in the repo or the app; they are downloaded on first use (`curl` from Hugging Face, size-checked, `config.json` parsed) into `<app data>/models/nemotron-reuse/` with NVIDIA's `LICENSE` beside them, and can be removed in Settings → Components. A separate folder, so `build:local` and in-app updates never touch them. Licences are listed in README → Configuration → Awdjo model and licences, `sidecar/reuse_mlx/NOTICE-NVIDIA.txt`, and the file headers.
- **MLX path: vendored, not `pip install mlx-audio`.** mlx-audio (MIT) has the model (`mlx_audio/sts/models/nemotron_reuse`, verified against the 9.6 M parameter count), but its core dependencies include `scipy`, `transformers`, `sentencepiece`, `sounddevice`, `miniaudio`…; the release engine excludes `scipy`/`transformers` on purpose (size; AGENTS.md) and the build script fails if they appear. Options not taken: SpeechLens / the Swift packages (a second runtime to build and ship), and the upstream CUDA `mamba_ssm` code (does not run on macOS). So `sidecar/reuse_mlx/` holds only config, the Mamba block (with its Metal selective-scan kernel), the conv network and the model's `enhance_chunk`, plus `stft`/`istft` from mlx-audio's `dsp.py` (commit `93cfb9ff82c1`); `generate()`, the audio I/O and the resampler were left out (ffmpeg does those). It needs only `mlx` and `numpy`, so the engine grows by tens of KB. Attribution: NVIDIA's SPDX headers kept, mlx-audio's MIT licence text bundled.
- **Runs in the existing sidecar** as the one-shot `--awdjo` mode (like Murtali's), with its own Rust state and event, so it never starts or waits for the one long-lived Whisper worker. One file at a time, a model load per file (38 MB, a second or two).
- **Chunking.** RE-USE was trained on clips under 10 s, so long audio is cut into 5 s chunks with 50 % overlap and cross-faded with a Hann window — the same defaults as mlx-audio's `generate()` — and the last chunk is aligned to the end. Channels are enhanced separately (stereo = two passes; the stereo image can drift slightly because each side is cleaned on its own, which was the brief). Cost: about 2× the model work of non-overlapping chunks.
- **Output choices.** New file `<name> (nadif).<ext>` (` 2`, ` 3`… if taken), never overwriting, written as `.partial` and renamed. The picture is `-c:v copy`; metadata, chapters and the video's timecode are carried (`-map_metadata 0`, `use_metadata_tags`). Sound: **MOV/MXF → PCM 24-bit** (what Resolve edits best, no generation loss), **MP4/M4V → AAC 320 kbps** (PCM in MP4 is unreliable), other containers → MOV with PCM, sound-only files → WAV 24-bit. The source's rate is kept when the model supports it, else 48 kHz (MXF always 48 kHz). The sound is fitted to the original's sample count. Only the first audio stream is processed; other audio streams, subtitles and data tracks are dropped (a clean, predictable file beats a half-copied one; revisit if a camera needs more).
- **Qawwa** (wet/dry, default 100 %) is the only setting: enough to take the edge off an over-processed result without exposing model internals. Bandwidth extension (`target_sample_rate`) is not offered: it changes the rate and Resolve timelines are 48 kHz anyway.
- **What was not verified.** The real weights could not be downloaded in the build environment (Hugging Face blocked), so the network was checked structurally (9.6 M parameters, NVIDIA-layout checkpoints load strictly, outputs finite and the same length, the scan matches a NumPy recurrence) and the pipeline end to end with a stand-in model, but the cleaning quality and a chunked-vs-whole comparison on real speech still need a listen on the Mac. The Rust (`awdjo.rs`) was written without a compiler available.

## 2026-11-28 — Captions: behind the speaker (matte)
- A caption can sit *behind* the person (key `Y`, "Wara l-ispeaker"). The person is cut out with `u2net_human_seg` (onnxruntime, CPU; ~176 MB, downloaded once into `<app_data>/models`, hash-checked).
- Only the frames under those captions (+0.15 s) are cut out, on a fixed 12 fps grid, cached per video under `<app_data>/matte/<key>/` (`<i>.png` alpha masks for the preview, `matte.mp4` for the export). Cache is pruned after 30 days.
- Export (MP4): `video → ass(behind cues) → overlay speaker (video × matte) → end card → ass(normal cues)`. Alpha MOV ignores it (all captions in front, with a warning).
- Preview: a canvas over the captions redraws the video through the mask PNG. If the webview refuses cross-origin pixels, the preview skips it and only the export shows the effect.
- Not verified on a real build: Rust compile, onnxruntime inside PyInstaller, webview CORS for the PNGs.

## 2026-11-28 — Self-healing Python environment (3.10–3.13)
- **Why 3.10–3.13.** A Mac whose `python3` was 3.15 could not build the venv: `onnxruntime>=1.18` (captions behind the speaker) has no wheel there, and PyInstaller was never installed, so the engine build failed. mlx/mlx-whisper, onnxruntime and PyInstaller all publish arm64 macOS wheels for 3.10–3.13 only; 3.13 is preferred. The upper bound is deliberate and is raised by editing `PY_MAX` once the wheels exist.
- **Recreate, not patch.** A venv is tied to the Python it was made with (compiled wheels, `pyvenv.cfg`), so an unsupported one is replaced rather than repaired. The new one is created at the final `venv` path (its scripts embed the path, so a `venv.new` could not be renamed) after moving the old one to `venv.old`; any failure puts the old one back. Only missing packages or changed requirements are fixed in place with `venv/bin/python -m pip`.
- **Checked on every update.** `build:local` decides later whether the engine is rebuilt, and a broken venv should not wait for that; the check is a few seconds. `build:local` runs the same step only when it is about to build the engine. `.build-cache/deps.json` records the venv's Python so a different minor version reinstalls.
- **PyInstaller separately.** It is installed together with the requirements but not listed in `requirements.txt`: it only builds the engine, and changing that file would trigger a reinstall everywhere.
- **Homebrew auto-install trade-off.** With no usable Python and Homebrew present, `brew install python@3.13` runs unattended (no auto-update, non-interactive). It can take minutes and changes the Mac outside the repository, but the alternative is a failed update on a Mac nobody sits at. Without Homebrew it fails with a plain message; nothing else is installed (no downloaded Python builds).

## 2026-11-28 — Captions editor: one tabbed panel, everyday controls first
- **Why.** The editor had grown a toolbar of eight buttons, a pill row over the list, and a Style drawer with three tabs that covered the list when the window was narrow. Most edits touch five controls (size, place, colours, spoken-word effect, keywords); everything else was one scroll away from them.
- **One panel, three tabs.** Test (the list), Stil, Iċċekkja (unsure words, hard-to-read captions, names, articles, find & replace) sit in one right-hand panel that never overlays the video or the list. The top bar keeps only back, the file and Export; the edit buttons and zoom live with the timeline they act on. `S` opens Stil, so the old shortcut still means "styling".
- **Folded sections.** *Aktar test*, *Pożizzjoni*, *End card u logo* and *Aqsam mill-ġdid* are closed `<details>` in Stil; the tab and the open sections are remembered (`banditur_sub_tab`, `banditur_sub_sections`). Every id and shortcut stayed, so nothing else had to change. The Iċċekkja sections start open, as the old Ismijiet tab showed them all.
- **Hint sentences** that were reminders moved into tooltips and the shortcuts sheet; only text that warns about a consequence (re-splitting resets manual timings) stays on screen.
- **Speaker cut-out preview: a hidden twin video (bug fix).** With captions behind the speaker the preview showed only the person on black. The visible `<video>` had `crossorigin="anonymous"` so the canvas could read its frames; WKWebView can decode such a video for a canvas without painting it. Cause not reproducible outside WKWebView (Chrome paints it). Trade-off: the visible video is now plain again, and a muted second `<video crossorigin>` (not `display:none`, which can stop decoding) follows its time and feeds the canvas; the cost is a second decoder while a matte is loaded, and the cut-out can lag a frame behind during playback. If the twin cannot load, the preview just skips the cut-out (the export is unaffected).

## 2026-11-28 — Captions: Deheb removed, Dinamiku reworked to a calm "rise" style with 5 words
- **Why.** Dinamiku was "too bouncy" (every word popped with an overshoot, each caption jumped to a new place, 3 words) and the user wanted motion-graphics captions that handle 5 words on screen. Deheb (one line, white with the spoken word in gold) is no longer wanted. Decision (user, from an animated comparison, option "B · Jitla'").
- **Dinamiku now.** `word: 'rise'` (new effect *Jitla'*, id `rise`): each word is invisible until spoken, then fades in while rising 0.5 em (220 ms, ease-out cubic); the keyword line grows 0.90 → 1.00 (250 ms); the block stays put and fades out over 180 ms; no overshoot anywhere. Up to 5 words (`words: 5`), laid out as small words / keyword / small words (empty lines skipped), always in one place: new position `lowmid` (middle of the caption at 64 % of the height, below the face on a reel, inside the safe area), `rotate: false`. `pop` and `bounce` stay for people who pick them by hand; rotation stays as an option. The preset id `dinamiku` and its name are unchanged.
- **Keyword line fits the frame.** The big line shrinks (down to 0.6) instead of wrapping when the keyword is long; the cue splitter and the *lines* check use `fitLimits()` (3 lines) for this layout, so 5 words are not cut into 2-line captions.
- **Export = preview, one event per word.** libass cannot animate one word's position inside a line, and measuring text in JS would not match libass. So every word gets its own ASS event with the whole caption in it (libass lays it out) and all other words transparent; the event is moved (`\move`) and faded (`\t` on the alphas) and the keyword line scaled (`\t` on `\fscx\fscy`), in short linear pieces because libass has no easing. Cost: about 5–9 events per word. A zero-width invisible run keeps the keyword line's height fixed while it is scaled, otherwise the lines around it drifted by about 5 % of the keyword's size. Checked against real libass renders: words rise about 0.5 em and fade in, the keyword grows, no jumps between events, and the preview's text lands within about 4 px (of 1920) of the render. Not identical: glyph rasterisation, and `-webkit-text-stroke`/shadow rendering differ a little; the keyword scale of a second keyword word that is spoken later follows the line's scale (it is a line-level scale, starting when the first keyword word is spoken).
- **Existing data keeps its look.** A stored look, saved style (`saved:`), session look or `.bstyle` import whose preset is `deheb` keeps every value and becomes `custom` (never snaps to Dinamiku); a caption whose own preset (`cue.style`) is `deheb` gets Deheb's animation layers (`active` word effect) as its own look on load (`migrateCueStyles`), and `effectiveLook` applies the same values for anything not yet migrated. Other unknown preset ids still start from the default, which is now Dinamiku.

## 2026-11-29 — The transcription model unloads after 1 unused minute
Decision (user: "1 min unused unload").
- Before, opening Traskrittura warmed the model (~1 GB) and only a finished transcription started the 10-minute
  idle timer, so a model warmed but never used stayed in memory until the app quit. Now `preload_transcribe`
  starts the same timer (`stop_when_idle`), and `IDLE_STOP` is 60 s for both cases.
- **Trade-off:** coming back to transcribe after more than a minute (e.g. after editing captions) loads the model
  again, a few seconds' wait.

## 2026-11-29 — Awdjo: 2.5 s chunks and a small MLX cache
Supersedes the 5 s chunk size above (user: the engine used 5.12 GB while cleaning).
- Memory is set by the dense encoder, which runs on the full-resolution spectrogram (at 48 kHz a 5 s chunk is
  ~1000 frames × 961 bins × up to 320 channels, over 1 GB per intermediate), not by the 9.6M weights. It grows with
  the chunk length, so chunks are now 2.5 s with 1.25 s overlap (still well inside the < 10 s training clips).
- MLX keeps freed GPU buffers cached for reuse, which held the peak for the whole job: `MlxEnhancer` sets a
  256 MB cache limit and clears the cache after every chunk.
- **Trade-off:** shorter context per chunk (a possible small quality change, to be listened for) and more chunk
  boundaries; the total model work is the same.


## 2026-11-29 — UX pass: brand red accent, danger moved to orange, Għodda menu removed, Video tabs inline
Decision (the plan was a temporary file, mockups in one artboard per screen). Features and ids stay; labels and layout change.
- **Accent = the icon's red** (`#830026`, dark `#E5728E`; filled buttons use `--accent-fill`, `#9E1239` in dark, with white text). The old blue is gone from tokens and from the hard-coded colours (Kalendarju label default, toast dot, post-maker handles, Murtali timeline fallback).
- **Danger moved to orange** (`#C2410C`, dark `#F08A5D`) so errors, overdue dates, the Iċċekkja badge and the Gantt today line do not read as the brand. Destructive confirms are an orange outline, not a filled button.
- **Għodda removed.** *Verifika qabel export* duplicated the Iċċekkja tab (Export already runs the checks); *Erġa' traskrivi passaġġ* is now ↻ on the selected subtitle row. `editor.review()` stays in the editor module, unused. The cue row has a fixed 88 px right column (duration, or A / ↻ / ✕ on hover); the ✎, ⇤ and ⇥ buttons left the row (Enter / double-click, `1` and `2` still do their work).
- **Video tabs inline.** The separate 54 px bar is gone; the segmented control is the first item of each part's header row (and of the captions editor's top bar).
- **One field on YouTube.** A link downloads, any other text searches with yt-dlp `ytsearch5:` (no API key, top 5, no upload date because flat search has none). Trade-off: a search needs the network and yt-dlp, and a very new yt-dlp break shows as a search error like a download error.
- **Esc closes, ⌘↵ saves** in the Kalendarju side panels; required fields show their error under the field and focus it (toasts are for results and failures). One menu open at a time; menus keep inside the window.
- Not done from the plan: tasks are not listed on Home (Home has never shown them); the Murtali *Żid clip* button stays a disabled placeholder as before.


## 2026-11-29 — Profiles removed from the interface
Decision: no profile switcher, no Settings → Profili, no "Agħżel il-profil" setup step, no profile name in the toolbar
(it shows *Banditur*). The app opens the profile that was last in use and stays on it.
- **Data kept, not merged.** Xogħol, Kalendarju, projects and the Posts brand are still stored per profile id; other
  profiles' data stays on this Mac, hidden. Chosen over merging everything into one set so nothing is mixed by
  accident; adding a switcher back would show it again.
- `lib/profiles.js` stays (start-up seeding decides `app.profileId`), the profile CRUD in `app.svelte.js` is gone.

## 2026-11-30 — Ritratti culling: harsher filters, manual culling, non-destructive brightness
- **Decision (user):** harsher out-of-focus and duplicate filters, manual culling inside Ritratti, and next to it a brightness slider that never changes the originals. The preview/review modal removed on 2026-11-24 cost a whole extra pass over the folder; this does not: **the scan is the only analysis pass** (one shrunk decode per photo, which also cuts the thumbnail), and the run reuses its decisions (`includeFiles`, no duplicate/blur checks of its own) instead of looking at every photo again. Without a finished scan the run decides by itself, as before.
- **Rust measures, JS decides.** Fingerprints (two: horizontal and vertical dHash), sharpness, median brightness, size, capture time go up once; `cull.js` groups and flags, so the switches and the blur level re-decide instantly without a rescan and every threshold is testable in one place.
- **Harsher numbers (starting values, tune on real folders):** duplicates need both hashes within 10 / 12 bits (was one hash at ≤ 5), or a burst (≤ 2 s apart, ≤ 14 bits); the **best** of a group is kept (sharpest, then median nearest 112), not the first; blur limits 20 / 45 / 90 (were 10 / 25 / 50) and, inside a group, anything under 40 % of the best is blurry. Rust's own `DUP_MAX_DISTANCE` is 10 for the no-scan path. Trade-off: chained groups (A≈B≈C) can merge photos that are not all alike; manual *Żomm* always wins.
- **Brightness is one curve, shown and written identically.** (Curve superseded the same day, see below.) The slider maps to `gamma = 2^(−v/100)`; the grid and loupe apply it with an SVG `feComponentTransfer` gamma on R, G and B in sRGB, and `finish_one` applies the same curve (`apply_gamma`, shared with auto-brightness). A manual gamma replaces auto-brightness for that photo, is part of its manifest key (moving one slider re-makes one photo) and is sent by file name. The automatic value is a port of `bright_gamma`, pinned by tests on both sides.
- **Where things are saved:** thumbnails in the app cache, choices in the app data folder (keyed by folder), nothing in the photographer's folder. The cache name is an FNV-1a hash of path, size and mtime, because no sha crate is in the app. `CORE_API` is 9.
- **Not done / limits:** no virtual scrolling (the grid uses `content-visibility: auto` and lazy images, to be checked with a 2 000-photo folder); the loupe preview for RAW is the embedded JPEG; manual choices are keyed by file name, so a renamed file loses its choice.

## 2026-11-30 — Ritratti brightness is an exposure change, not a gamma curve
- **Why:** a gamma curve in sRGB lifts the shadows hardest and flattens contrast and colour, so a brightened photo looked
  washed out. Now brightness is a camera-style exposure in linear light: each channel is multiplied (blacks stay black,
  channel ratios — saturation — are kept), with an extended-Reinhard shoulder whose white point is the gain, so
  highlights roll into white instead of clipping. Gain 1 is exactly the identity; darkening keeps white white.
- **Same in preview and export:** the whole curve (sRGB → linear → exposure → sRGB) is sampled into one 65-point
  table on sRGB values (`exposureTable` in cull.js, `exposure_table` in Rust); the grid uses it as an SVG
  `feComponentTransfer type="table"` in sRGB and Rust interpolates the same points. (Doing the conversion with
  `linearRGB` in the filter instead was tried: the browser's 8-bit linear conversion was off by up to 15 levels in the shadows.)
- The stored number keeps its name and meaning-direction (`gamma` = k = 2^−EV, below 1 brighter), so saved choices,
  the manifest key and the run plumbing did not change. Slider range widened to ±3 EV (an exposure lift needs more
  stops than a gamma for the same effect); auto-brightness now aims the median at 112 by exposure, capped at +2.5 EV.
  The *already made* key changed with it (`b2` for auto-brightness, `|e…` for a manual value), so photos made with the
  old curve are re-made on the next run.

## 2026-12-01 — Ritratti warmth/contrast and album cover
- **Warmth and contrast join brightness as one look.** Sħana and Kuntrast (−100…+100, step 5, per photo, non-destructive) sit under Dawl and are three
  curves (R, G, B) sampled at the same 65 sRGB points as before. Warmth is a white-balance-like shift: red exposure × 2^(+0.25 w), blue × 2^(−0.25 w) with each
  channel's white point at its own gain (white stays white, the shift shows in shadows and mid-tones, green is untouched); contrast is
  `x^p / (x^p + (1−x)^p)`, p = 2^(1.2 c), applied after exposure on the sRGB value (0, 0.5 and 1 stay fixed, smooth S-curve). One table per channel keeps
  the *preview = export* rule: SVG filters in the grid, pixel LUTs on the cover canvas, 256-entry LUTs in Rust, and a JS-generated table pinned in a Rust test.
  A photo with warmth or contrast uses its own brightness, else the automatic one for a dark photo with auto-brightness on, else none; the manifest key gets
  `|w…` / `|c…`, so moving one slider re-makes one photo.
- **Why a canvas LUT and not a CSS filter on the cover.** The cover is exported from a canvas, and an SVG/CSS filter on the preview would not be in the
  exported pixels, nor guaranteed to match them (the earlier linearRGB filter was off by up to 15 levels in the shadows). The cover draws the photo, runs the same
  65-point tables through `ImageData`, then the overlay, then the text, in one function (`drawCover`) used by the preview and the JPEG.
- **Why a fixed PNG overlay and fixed text spots.** The cover is meant to look the same every time, made in a few seconds by someone who is not a designer:
  one overlay chosen once in Settings (not per cover, not per folder), the title and date at Fuq / Nofs / Isfel with one colour and S/M/L size, the bundled
  Montserrat, a soft shadow so it reads on any photo. No free text boxes, no fonts or overlays to manage. The overlay must be a square PNG; Rust copies it to
  `<app data>/album-cover/` so the original can move, and the commands write only there.
- **Defaults from the calendar, not typed again.** The title and date start from the Kalendarju event on the photo's capture day (the camera's wall time; several → the
  first by start time, selectable; none → the folder's name and the photo's day) and stay editable. Trade-off: a photo with no EXIF time uses its file date, which
  can be a day off near midnight.
- **Kept separate from the run.** The cover is saved by hand (`Album cover.jpg` in the output folder, or a save dialog when that folder does not exist yet) and its settings
  live in the folder's cull file (`edits.cover`, one cover per folder); choosing it never changes keep/reject and the run never makes it. `CORE_API` is 10.
- **Also fixed:** `parseEdits` still dropped saved brightness outside 0.25–4 although the slider has gone ±3 EV (0.125–8) since the exposure change; it now accepts 0.125–8.

## 2026-12-01 — Updates are built by GitHub Actions and downloaded; models come from a GitHub release
- **Decision (user):** an update is no longer `git pull` + `build:local` on one Mac. Pushing a tag `vX.Y.Z` makes `.github/workflows/release.yml` build the interface, the engine and the app on a macOS runner and publish them as a GitHub release (`ui.zip`, `engine.zip`, `Banditur.app.zip`, `manifest.json`). The app downloads only the pieces whose fingerprint changed and, for a new app, swaps itself in through a small helper script. The two models (Maltese Whisper 837 MB, NVIDIA RE-USE 39 MB) are downloaded on demand from a separate release, `models-v1`, instead of being copied by `build:local` or fetched from Hugging Face. Supersedes the 2026-11-24 and 2026-11-26 update entries above.
- **Why:** any Mac can update with no toolchain, clone or GitHub token (the shared Mac no longer needs Homebrew, Rust, cmake or Python at all to stay current); the build is reproducible on one clean runner instead of on whichever Mac; a core update takes seconds of downtime instead of up to 15 minutes; the update no longer touches the working tree (no stash, no `npm install`, no diverged-branch refusal). Models are large and rarely change, so they ship once, not with every release, and the Awdjo model no longer depends on Hugging Face being reachable or unchanged.
- **How:** `release-pack.mjs` writes a manifest with per-piece fingerprints (the same `fingerprintAll()` as `build:local`), sizes and SHA-256; `release_update.rs` compares them with `<components>/pieces.json` (which `build:local` also writes, so the shared Mac's 2.4.0 local build counts); `models.rs` downloads (the system `curl` until 2.5.0, then `ureq` through `platform::download`) into a `.partial` folder and renames it into place after size and SHA-256 checks (README → Build internals). `CORE_API` is 11.
- **Trade-offs:** the app is only **ad-hoc signed** (no Apple Developer account), and updates are fetched by the app itself so they are not quarantined; a first install by hand from the Releases page needs Control-click → Open. Trust is **integrity, not authenticity**: the SHA-256 in the manifest catches damaged downloads, but whoever can publish a release on the repository (or edit the manifest) can ship code to every Mac, and the repository must stay **public** so no token is needed. Every release costs macOS runner minutes (about an hour, which is paid on a private repository but free on a public one) and the models release is public (NVIDIA's weights are redistributable under OpenMDW-1.1 with their LICENSE; the Maltese model is published by the project). The version number is hashed out of the fingerprints, so a screens-only release downloads only the interface and the app core keeps showing its older number in Settings → Components (the engine only when it changed, and the engine's fingerprint includes the build Python's version, so a CI vs local Python mismatch re-downloads it once). The shared Mac reaches 2.4.0 by the old pull-and-build once (RELEASE.md → The move to 2.4.0); it goes through GitHub releases from 2.4.1.
- **Also:** `source_update.rs`, `scripts/update.mjs`, `scripts/lib/update.mjs` and `<components>/source.json` are removed; `build:local` keeps installing the model into `components/model/` for offline and development use, and the app uses it when nothing was downloaded (shown as "installat (kopja lokali)").

## 2026-12-01 — Windows port
- **Decision (user):** Banditur 2.5.0 also runs on **Windows 11 x64 with an NVIDIA GPU**, with the same features and the same GitHub-release updater. Plan and handoffs were done by six agents; nothing has run on real Windows hardware yet (README → Current limitations). Details of how it works: README and AGENTS.md; this entry is only the why.
- **Transcription: CTranslate2 through faster-whisper, not MLX.** MLX is Apple-only. faster-whisper runs the same Whisper family on CUDA (float16) with the same segments and word times, so the interface and the Maltese rules do not change; CPU int8 is the fallback. **Beam 5, VAD off** (`BANDITUR_VAD=1` turns it on): the VAD filter can cut quiet Maltese speech and our captions need every word; beam 5 is faster-whisper's usual quality setting. A backend split (`asr_backend.py`) keeps the Mac code as it was.
- **CUDA DLLs come from pip wheels** (`nvidia-cublas-cu12`, `nvidia-cudnn-cu12`, …), bundled in the onedir engine and registered at start-up (`os.add_dll_directory`), so a user installs only the GPU driver, not the CUDA toolkit or cuDNN. Cost: the engine zip is about 1+ GB and must stay under GitHub's 2 GiB asset limit (checked). The engine warms up with 1 s of silence so a missing DLL fails before `ready` and falls back to CPU.
- **Model provenance.** The Mac's Maltese model (4-bit MLX, a Whisper large v1/v2 shape) has no recorded source. Converting from the original Hugging Face checkpoint beats de-quantising 4-bit weights, so `verify-model-source.py` checks whether a candidate (`…-whisper-large-maltese-8k-steps-64h`) is the same model; if yes `convert-model-ct2.py --from-hf`, else it de-quantises the MLX weights (`--from-mlx`), which works but is not the same numbers as the Mac. Until `maltese-whisper-ct2` is published (models-v2), Windows has only the non-Maltese `large-v3` and Traskrittura refuses Maltese.
- **Windows Maltese model: the ready CT2 conversion, split in parts (updates the provenance bullet).** `carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h-ct2` (CC-BY-4.0) is used as is: no conversion step to get wrong, the same author and data as the MASRI aligner, and likely the Mac model's source. It stays float16 (no int8 quantisation, which would change the quality) and its `model.bin` (3.09 GB) exceeds GitHub's 2 GiB asset limit, so the catalogue gives a file `parts` that the upload script cuts and `models.rs` joins and verifies. `tokenizer.json` is taken from `openai/whisper-tiny`, so faster-whisper never fetches it at run time.
- **Awdjo on Windows: ONNX Runtime, not PyTorch or MLX.** The engine has no torch (size, licence, build time) and MLX does not exist there. `export-reuse-onnx.py` builds the graph straight from NVIDIA's safetensors with `onnx.helper` (opset 17, dynamic F and T, one ONNX `Scan` per bidirectional Mamba, 60 of them), so no torch is needed even to export. **Gate** (set before the spike: max abs difference below 1e-3 after the real chunking, and the exact sample count): 6.99e-4 and 61.6 dB on a 10 s synthetic clip, 1.8e-3 and 58.9 dB on a harder 3 s clip, identical sample count. The margin is thin (float32 noise through 60 scans, differences at onsets). **Risks:** GPU speed is unknown (sequential Scan may be launch-bound; CPU ran ~20 s per audio second on 2 cores) and real speech was not compared by ear. The capability flag lets Awdjo be switched off on Windows without a code change if it disappoints. `model.onnx` is a derived file of the OpenMDW-1.1 weights; NVIDIA's LICENSE travels with it.
- **Updater: NSIS installer run with `/S`, driven by a PowerShell helper.** A Windows app cannot swap itself while running and a `.app`-style bundle does not exist; the per-user NSIS installer needs no admin and does the swap and shortcuts correctly. The app stages the installer (size, SHA-256 and a leading `MZ` checked, the record in its own file so `pieces*.json` match the Mac's), quits, and the helper (`update-helper.ps1`, UTF-8 BOM, every value an argument) waits for the process, re-checks the hash, runs the installer, writes the same `update-result.json` and relaunches. The helper starts with `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`, **not** `DETACHED_PROCESS`: DETACHED ignores `CREATE_NO_WINDOW` and would show a console. Unsigned: SmartScreen warns on a manual install (no certificate bought yet).
- **One `ui.zip` for both platforms.** The interface has no platform code and one fingerprint; the Mac's `ditto` zip and a Windows zip would differ in bytes, so the Windows manifest points at the Mac's copy and the publish job rewrites its size and hash. A CRLF checkout would change the fingerprint, hence `core.autocrlf false` in CI.
- **Per-platform manifests; the Mac's `manifest.json` is untouched** (same schema, same name, same asset names), so 2.4.x Macs keep updating. Windows reads `manifest-windows-x86_64.json`. Fingerprints are per platform (core and engine hashes include the platform id and that OS's inputs), so Mac fingerprints changed once at 2.5.0 and a change to one platform's files downloads nothing on the other. The publish job makes a **draft**, uploads, then publishes, so `releases/latest` never shows half a release; a failed publish leaves a draft to delete.
- **Build entry in Node (`build-engine.mjs`), the Mac bash script kept.** One command on both OSes; the Mac script and its codesign/rpath work are unchanged and still what CI runs on the Mac. Windows runs PyInstaller itself and checks the bundle (per-platform forbidden packages). Windows `build:local` has no model piece and installs the NSIS installer only with `--install`.
- **Windows data in `%LOCALAPPDATA%`** (components, models, yt-dlp/Deno), never Roaming: they are gigabytes and Roaming profiles can sync. Projects, packs and cull files stay in `app_data_dir` as on the Mac. `BANDITUR_COMPONENTS_DIR` still overrides.
- **Runtime asset scope.** Photo folders can be on any drive, so `allow_folder` / `allow_file` widen the asset scope when a folder is chosen; no static `D:\**` scope (a static wildcard would expose every drive to the webview). The Rust side allows paths itself where it opens them.
- **Reveal keeps `open -R` on the Mac** (it selects the file in Finder, which the opener plugin's reveal also does but was not worth re-testing there); other platforms use `reveal_item_in_dir`.
- **`archive_*`, `get_config`, md-5, chrono and the `banditur-config.json` `include_str!` removed** (dead since 2.2.0, and Rust could now be compiled). `curl`, `unzip` and `which` processes are replaced by `ureq`, the `zip` crate and a PATH search, so no OS tool is assumed; the Mac updater keeps `ditto` for `.app` bundles with symlinks. `CORE_API` is 12.
- **Interface:** Mac symbols stay in the source and `keys()` / `modKey` swap them for Ctrl on Windows (one place, no per-handler branches); words that name the OS are getters in `strings.js`; Awdjo and behind-speaker captions are gated by the engine's own `--capabilities`, not by OS checks, so a future engine on another platform needs no interface change.
- **Not decided here:** a code-signing certificate; Linux (the code identifies it but it is not built or tested).

## 2026-12-03 — YouTube runs inside the engine; Murtali has one built-in LUT

- **yt-dlp runs in the engine, not as `yt-dlp.exe`.** On Windows the standalone yt-dlp unpacks itself into `%TEMP%` and Windows blocked it (ucrtbase.dll error). The app now downloads yt-dlp's plain-Python file daily and the Python engine imports it (`transcribe-bundle --ytdlp`, `sidecar/ytdlp_run.py`); same on the Mac, one code path. Rejected: a portable Python (extra download), moving the temp folder (only helps if antivirus is not the cause), bundling yt-dlp in the installer (stale within weeks), a Rust YouTube library (breaks often). Cost: YouTube needs the engine installed, and the bundle lists the standard-library modules yt-dlp imports (`transcribe-bundle.spec`). Not run on Windows hardware yet.
- **One built-in Murtali LUT, always applied.** Decided with Jacques: no picker, no choice, no strength. `sidecar/murtali.cube` (Sony S-Log3/S-Gamut3.Cine → Rec.709 Type A) ships in the engine; the old picker, WebGL preview and `read_lut` are removed (`CORE_API` 13). No preview in the interface for now.



## 2026-12-04 — Reduce repeated app work and bound media buffers

- Ritratti indexes exact duplicate candidates in a worker and caches native measurements alongside thumbnails. The existing final duplicate predicates, connected groups, and scan event contract still apply. The cache uses path, size, and nanosecond modification time so a replacement that preserves all three requires a fresh fingerprint to be detected.
- Murtali and standalone waveforms keep bounded PCM working buffers. Matte inference carries its smoothing state between batches. Awdjo decodes once into disk-backed working files to reduce repeated FFmpeg work and bound the enhancement buffers.
- Hidden Studio previews pause while native jobs continue. Planning screens are the only idle prefetches. Subtitle saves defer snapshot creation until flush time, and job stores coalesce progress writes while flushing state transitions immediately.
- The builder fingerprints production inputs and reuses an equivalent engine slot in local builds and in-app updates. Multipart model downloads verify and append one part at a time so temporary disk use grows with the result plus at most one part.


## 2026-12-04 — Share portable checks and engine setup

CI and release each call one Ubuntu JavaScript test job. The native CI jobs keep their own Vite, Rust, and Python checks on both platforms. CI builds each Windows trial artifact when that piece's inputs change and offers both on manual dispatch. Release still builds both platform packages and verifies the Windows ONNX Runtime CUDA provider before packaging. CI and release use the local builder's Python environment installer so Windows repairs use the same wheel pin.

## 2026-12-07 — Traskrittura undo stores changes, not copies of the transcript

Decided with Jacques (backlog item "Traskrittura editing").
- Before, every edit cloned all cues for the undo stack (up to 200 steps) and redrew the whole cue list and timeline. On a 3,000-cue transcript one split cost about 17 ms in the model and 200 undo steps held about 570 MB; in the browser a delete took about 470 ms and the heap grew to about 220 MB.
- Now an undo step is a delta of the cues that changed (`SubtitleDoc`, README → Frontend modules). Ordinary edits pass the range they may change (`EDIT_RANGE`); bulk edits (find & replace, names, articles) pass none and the document is compared before and after, keeping only the span that differs; operations that replace the whole document (re-split, SRT import, passage replacement) keep a full snapshot. Trade-off: a wrong range would corrupt undo silently, so a `verify` mode and a randomised test pin every range, and `moveFirstWordToPrev` now repairs overlaps only next to the edit (it used to touch every cue).
- The transcript rows and timeline blocks of an edit are patched in place instead of rebuilt, rows use `content-visibility: auto` (rows off screen skip layout; the scrollbar length is an estimate until they are seen), and the capital-letter badge is computed after a 150 ms pause instead of after every edit.
- The front and behind `.ass` files of the behind-the-speaker export share one prepared caption layout (`prepareAss`); the output is byte-identical to before (tested).

## 2026-12-06 — Kalendarju is for posts; Xogħol becomes its To-do tab; posts get a caption, a file and a scheduling check

Decided with Jacques.
- **Posts are the main layer.** A planned post is a deliverable, not an event: solid chip in its campaign's colour, a poster/video icon and shape, events drawn quieter, *Post* the primary button. Poster or video is stored in the existing type text (`category`) instead of a new column, so old data and the content mix keep working; Story is not a suggested type.
- **No separate to-do list: Xogħol moves into Kalendarju as the To-do tab**, Gantt included (Board / Gantt switch kept). The toolbar's Xogħol tab and key `2` are gone; the stored data (`banditur_xoghol`) is untouched. Trade-off: one place for non-post tasks, but Xogħol is one click deeper.
- **Notes for the maker vs caption.** `notes` (renamed *Noti għall-maker*) is the brief; the new `caption` is what is published.
- **Prepared for the server, not scheduling anything.** A post links its finished file as a pasted Drive link (`media_url`; the app has no Drive access until the own server returns). `scheduling.js` says when a post is ready (caption + file + platform), builds the request the scheduler will get, and defaults the time to 07:30. *Skedat* is a new status between *Lest* and *Ippubblikat*, still set by hand. This refines 2026-11-27 ("nothing is scheduled automatically"): still true today.
- The reference backend's `event-rules.js`, `events.js` and schema got the same fields (`20261206_slot_caption_media.sql`); it is not deployed.

## 2026-12-07 — The toolbar groups pages into sideways sections

Decided with Jacques.
- **Soċjali · Studio.** Home stays a button; the rest are section names (no arrows) whose pages slide out sideways, inline in the same pill, on hover (150 ms) or click. One section is open at a time. Soċjali = Kalendarju + Posts, Studio = Traskrittura, Murtali, Awdjo, Ritratti, YouTube.
- **Backend lives on its own branch.** A third section, Backend (Website, Screen), is developed on the long-lived `backend` branch until it is fleshed out; `main` only gets the bar's new style and animation.
- **Shortcuts unchanged except ⌘3**, which now opens Traskrittura (it opened the Video part used last when Video was one button). ⌘1, ⌘4, ⌘5, ⌘6 and ⌘K keep their meaning; Murtali and Awdjo have no digit.
- **Trade-off:** the pages are one hover away instead of always visible, and the bar's width fit is measured with Studio open, so a narrow window drops to icons a little sooner.

## 2026-12-07 — Ritratti is called Album

Decided with Jacques. Only what the user sees changed: the toolbar page, ⌘K (still found by typing *ritratti*), Home, Settings help, the drop hint, the job title and the docs. The internal id `ritratti`, the file and folder names, the saved cull and cover data and the Rust commands keep the old name, so nothing stored is affected. Older entries above still say Ritratti.

## 2026-12-07 — The open page's section stays out; the pressed name stays put

Decided with Jacques after trying the bar. The section holding the current page stays expanded (hovering another one swaps it, and it comes back when the pointer leaves). The name that was hovered or pressed stays under the pointer while the others slide around it; the cost is a small drift when the widest section (Studio) opens near the right-hand buttons, where the bar has no room to keep it exactly still.


## 2026-12-06 — Colour labels removed from Kalendarju

Decided with Jacques: "remove labels, they are kampanja now".
- **A campaign gives the colour.** Events take their campaign's colour (neutral grey without one); the label list, its colour and show/hide toggles, the label picker on events and the Labels section of the side panel are gone, as are `cleanLabels`, `DEFAULT_LABELS` and the server's `PUT ?type=labels`, `calendar_settings` and `calendar_events.label` (migration `20261206_drop_labels.sql`, reference only).
- **Lossy, on purpose.** The label list (names, colours, visibility) is dropped from the saved calendar the next time anything is saved. An event's old `label` text may stay in the stored row but nothing reads or shows it; no label was turned into a campaign, because a campaign needs a date range a label does not have. Events that were coloured only by a label turn grey until they are added to a campaign.
- Xogħol's card colours (`TASK_LABELS`) are a different feature and stay.

## 2026-12-07 — No auto-schedule switch: a complete post queues itself

Decided with Jacques ("remove auto-schedule, if all fields full, schedule").
- The `auto` switch and field are gone (and `calendar_slots.auto`, migration `20261207_drop_slot_auto.sql`, reference only). Filling caption, Drive file and platform (a post always has a day) is the trigger: `isQueued()` in `kalendarju/scheduling.js`.
- **Still frontend only.** With no server nothing is sent, so a complete post shows as *Fil-kju* but its status stays whatever it was (not *Skedat*): marking it scheduled would claim something that did not happen. When the server exists, `submitSchedule()` is called for queued posts and moves them to *Skedat*. Trade-off: a complete post can no longer be held back by leaving a switch off; to hold one, leave a field empty or keep it out of the day's platforms.

## 2026-12-07 — Brand guide in Soċjali; its files are pasted Drive links

Decided with Jacques (asked for a brand guide with logos, colours, fonts, formats, tone, do/don't and a LUT folder, everything hosted on Google Drive).
- **A Soċjali page, editable in the app.** Colours, fonts, sizes, tone and do/don't are text kept per profile on this computer (`banditur_brand:<profile>`); placeholders ship as the defaults until the real brand is entered. It is a view (`brand`), no shortcut digit.
- **Drive by pasted share links, not by integration.** The app has no Drive access until the own server returns (2026-12-06, post files), so each logo, template, font file and the LUT folder holds an https `drive.google.com` / `docs.google.com` link that the app only opens (*Niżżel*). For a file shared as "anyone with the link" it also tries Drive's thumbnail and falls back to a plain card. Replacing a file in Drive needs no release. Links to other hosts are dropped on save.
- **Not done:** browsing or syncing a Drive folder, downloading into the app, and any link to Murtali (it keeps its one built-in LUT; the LUT pack here is only a folder download). When the server exists the same fields can hold Drive file ids.
- **Campaign colours are read from Kalendarju**, not copied: they change there.

## 2026-12-07 — YouTube search: no waiting for tools, cached yt-dlp code, warm-up

Decided with Jacques (search was very slow).
- **A search never waits for the daily yt-dlp update or for Deno.** It uses the app's existing yt-dlp file as is, needs no JavaScript runtime (a flat search is one request), and the due update runs in the background after the search (`update_in_background`). Downloads are unchanged (they still update first and look for Deno).
- **yt-dlp is unpacked, not imported from the zip.** Python cannot cache bytecode for zip imports, so the whole package was recompiled on every run. `ytdlp_run.py` unpacks the file into `<file>.unpacked` (marker with the file's size and time; a re-downloaded file is unpacked again; unsafe zip paths refused; falls back to the zip). Not measured on the build machine: check one search on the Mac.
- **Warm-up and cache.** Opening YouTube calls `yt_warm` once per launch (fetch, unpack and load yt-dlp), and searches are remembered per text while the app is open (30). Nothing from this is shown: the screen only says *Qed infittex…*, and the preparing messages of the search are ignored. `CORE_API` 14.
- Rejected for now: a long-running yt-dlp worker and a direct YouTube request from Rust (bigger, and the Rust option goes against 2026-12-03).

## 2026-12-07 — Media tools: stream the light analysis, reuse the matte video, measure before keeping Awdjo loaded

Decided with Jacques (backlog item "Remaining media work").
- **Murtali's light curve is streamed.** The picture pass no longer collects every decoded frame (the whole clip's 32×18 frames) before measuring; `LightStream` keeps one piece, the previous frame and one float per frame, and finishes with the same 99th-percentile scaling. Output is identical to the all-at-once calculation, so saved projects and detection do not change.
- **The matte video is reused when nothing changed.** `matte.json` beside `matte.mp4` records the source key (path, size, mtime), frame count and a digest of the cut-out frames. Equal means reuse, anything else rebuilds. Cheaper than always re-encoding; the cost is one small file per source, and it is dropped with the cache folder.
- **Awdjo keep-loaded is measured, not shipped.** `ModelCache` (load once, release after an idle time) and `scripts/bench-awdjo-queue.py` exist, but the app still starts one process per file. The MLX and ONNX weights are 39 MB, so the saving may be small next to a long file; it also would need a long-lived Awdjo worker, a changed `awdjo_run` and a `CORE_API` bump, and a held model keeps GPU memory. Revisit with real numbers from a Mac and a Windows GPU. The synthetic clips and the stand-in model say nothing about the real load time.

## 2026-12-07 — Home reads project summaries; Posts drafts keep images as files

- **Home and the lists read summaries, whole records on demand.** `list_projects` returns each project without `data` plus a small `summary` (profile, cue or item count, source path), read from a `<id>.meta.json` cache beside the record; the cache is only a copy and is rebuilt when missing or older than the record. Opening a project calls `read_project`. Trade-off: Traskrittura's saved-session lookup became asynchronous.
- **A Posts draft's images are files, not data URLs.** The overlay revision is pinned per draft (`overlay-<sha16>.png`, content-named so it verifies itself), so a template edit never changes an existing draft; a photo with no file on disk is copied once as `photo-<sha16>.jpg`; a photo that is a file keeps a reference with size and modification time, checked when the draft is opened. Old drafts open unchanged and convert on their next save.
- **Portable export follows the option.** The pinned overlay always travels (appearance is not media); a copied photo travels only with *Esporta bil-media*, like any other source file. Before this change a photo without a source file was always inside the JSON, so a no-media export of such a draft now opens without its photo.
- Unreferenced assets are removed only when a minute old, so a pin written just before its record is saved is never taken away.

## 2026-12-07 — Shared code: one job runner, one list per format, `shared/` for the pure rules

- **One-shot jobs share one runner.** Murtali, Awdjo and the subtitle export had three copies of the same spawn-and-forward loop (`one_shot.rs`). Each tool keeps its own request checks, state and `cancel_*` command and passes a `Contract` for what really differs: the event name, whether events carry the request id, the old-engine text and whether a non-zero exit is reported after `done` (the export always did; the other two never). A job folder is now also removed when the engine fails to start or the export's own files cannot be written. Rejected: one generic job state shared by all tools (Tauri finds state by type, and Murtali, Awdjo and the export must stay independent, so each keeps its own `child` slot).
- **Format lists exist once.** The RAW extensions are `shared/raw-extensions.json` (interface, Rust converter, folder listing), the Awdjo output containers and sound codecs `sidecar/awdjo-formats.json` (interface, native check, sidecar; bundled by the spec). Both are also fingerprint inputs of the pieces that read them. Rejected: generating Rust or Python source from them (a build step for eight words).
- **`shared/` holds the pure planning rules.** `malta-time.js`, `event-rules.js` and `task-rules.js` moved out of `backend/api/_lib/`, so the desktop no longer imports from a directory called backend and the reference backend can be left alone or removed without touching the app. The backend now owns `@supabase/supabase-js` (it was a desktop dev dependency only for the backend's tests) and its tests (`npm run test:backend`, a separate CI job). Trade-off: a deployment of `backend/` alone no longer contains these three files; it must ship `shared/` too (README → Cloud API). It is not deployed today.
- **Saves put in what was saved.** Kalendarju and Xogħol used to re-read and re-copy their whole lists after every save (and Xogħol cloned the whole board before each change). A save now puts the store's answer into the lists; the stores parse their document once per distinct stored text and hand out copies; Xogħol snapshots only the rows a change edits in place and re-reads only after a failed save (Kalendarju re-reads after a removal, which unlinks other rows). Undo still puts the saved localStorage value back and reloads; revision checks and their 409 answers are unchanged (Kalendarju now shows the newer row the error carries). Nothing is polled, so nothing changes behind the screens' backs; an own server that does need a re-read adds it in `refresh()`.

## 2026-12-07 — Update prompt at launch, once per launch, with the release notes

Opening the app now shows a dialog when the launch check finds a newer release (or a staged one): version, the tag's message as bullets, download size, *Aġġorna* / *Aktar tard*. It reuses the existing manifest `notes`, so no new asset and no `CORE_API` change. Asked **once per launch** (the first check that finds something); the 3-hourly checks only light the dot, so a long session is never interrupted. "Aktar tard" is not remembered across launches: the user asked to be told on opening the app. The cost is that every release should have a useful tag message (RELEASE.md).

## 2026-12-07 — Ritratti: a windowed grid, a bounded cache, packs streamed to staging

Requested by Jacques (backlog item "Ritratti large folders and watermark packs").
- **Window the grid instead of letting the browser skip work.** `content-visibility: auto` still kept one DOM node tree, one image and one SVG-filter definition per photo, which is slow at 10,000. Only the visible rows plus 3 rows of overscan are rendered; columns and a fixed row height come from `gridLayout(width)`, so the same numbers size the spacers and drive keyboard scrolling to rows that are not in the DOM. Trade-off: browser find-in-page does not see unrendered cells, and the cell height is fixed (the name line is one line, truncated). Selection, ranges, culling and undo stay on the full list.
- **A soft 1 GiB limit, least recently used first.** Thumbnails, previews and measurements are rebuildable, so evicting is safe; the folder on screen is protected, so a single enormous folder may exceed the limit until another is opened. A hard limit would have blanked the grid. A manual *Naddaf* in Settings is the explicit regeneration path.
- **Packs are streamed to a hidden staging folder, validated there, then swapped in whole.** This replaces holding every PNG of a pack (up to 1 GiB) in memory; the validation, replacement confirmation and atomic installation are unchanged, and the old pack stays untouched until the new one is complete. A preview of a pack costs a temporary copy on disk, removed straight away.
- Not measured on real hardware: frame times of the windowed grid in the Mac webview, and a real 10,000-RAW scan, were not run (the fixture is the mock scan, `?mock&photos=10000`, and unit tests with 10,000 states).


## 2026-12-07 — The Mac engine has no numba, and its onnxruntime is trimmed

- **Audit of v2.6.0's `engine.zip` (205 MB download, 589 MB unpacked).** By download size: `mlx` 80 MB (`mlx.metallib` 215 MB unpacked + `libmlx`; needed), `llvmlite` 40 MB (129 MB unpacked), the bootloader's PYZ 24.6 MB, `imageio_ffmpeg` 22 MB (one ffmpeg), `onnxruntime` 21 MB (matte only), the rest (Python, numpy, pydantic, tiktoken, OpenSSL) about 15 MB. The PYZ held about 10 MB of code nothing runs: sympy (6.1 MB), pygments, mpmath and numba's Python, all pulled in because `collect_all('onnxruntime')` compiles its `transformers`, `tools` and `quantization` sub-packages.
- **numba goes; a stand-in does its one job.** mlx-whisper imports numba for the word-timing alignment only (`dtw_cpu` and `backtrace`). `sidecar/numba_shim.py` installs a `numba` whose `jit` returns the function and swaps `dtw_cpu` for the same recurrence over anti-diagonals in numpy. Same float32 comparisons in the same order, so the same path and the same word times; `test_numba_shim.py` pins it to the upstream loop and to numba itself on random, tied and all-zero matrices, and a frozen engine built without numba / llvmlite produced identical alignments. Cost: about 50 ms per 100-token × 1,500-frame window (an hour of speech is about 120 windows: about 6 s); numba's own call is 1 ms but compiles on every start. Saves about 40 MB of the download and 129 MB on disk. **Trade-off:** a new mlx-whisper release that uses numba elsewhere would fail at import in the release engine only; the AGENTS.md gotcha says to read `timing.py` first, and the forbidden-package check keeps numba out of the bundle.
- **onnxruntime keeps its session API only** on the Mac (`add_onnxruntime()` in the spec): sub-packages and data under `transformers`, `tools`, `quantization`, `datasets` are left out, which removes sympy and friends from the PYZ and about 4 MB of files. Windows keeps `collect_all` until it is run on real hardware.
- **Not done, with the reason.** `mlx/include` and `mlx/share` (3.6 MB unpacked, 0.6 MB zipped) are headers for building extensions, but whether MLX's Metal JIT reads them was not verified, and the gain is below the noise. The pybind `.so` and `libonnxruntime` (76 MB unpacked, 21 MB zipped) are the one real remaining onnxruntime cost: see the next entry.

## 2026-12-07 — Engine files are 95% identical between releases: share them on disk first, deltas later

- **Measured.** v2.4.0 → v2.5.0 → v2.6.0 `engine.zip`: 561 of 589 MB (95%) of the unpacked bytes are byte-identical between consecutive releases (and between 2.4 and 2.6). What changes is `transcribe-bundle` (the 24.8 MB executable holding all Python code), `base_library.zip` (1.4 MB) and a few small files. The engine fingerprint changes with any `sidecar/` edit, so a one-line fix re-downloads 205 MB and keeps two 589 MB trees on disk (the previous one is the rollback).
- **Cheapest step, Mac only: clone unchanged files on install.** After unpacking `engine/<n>.partial`, replace every file whose size and SHA-256 equal the same path in the previous version with an APFS `clonefile` of it. Each version stays a complete, independent tree (a rollback is still just `installed.json` pointing at `<n-1>`; deleting either never harms the other), and the second tree costs about 28 MB instead of 589. It does not reduce the download. Windows (NTFS) has no clone; hardlinks would also work for read-only engine files but a file touched by antivirus or by a user edit would change both versions, so Windows stays as it is until it can be tested on hardware.
- **Bigger step: download only the changed files.** Publish `engine-files.json` (path, size, SHA-256) with each release and a per-file asset for the files that differ from the previous release's list (or the whole engine zip as the fallback). The updater would build `<n>.partial` from the previous tree plus the downloaded files, then run the existing `treeHash` check against the manifest, so a mistake can only fall back to the full zip. With the numbers above a typical update would download about 26 MB instead of 205 MB. It needs a manifest schema bump, a release-job change and `CORE_API` agreement, and a per-file asset naming scheme within GitHub's asset-count limits; not started, because it changes the release format and should be its own reviewed change.
- **Decision for now:** record the numbers; implement neither. Order when picked up: the Mac clone-on-install (small, local, testable), then the delta download. *(Superseded the same day: the delta download was built, see the next entry.)*
## 2026-12-07 — Mock-only icons stay out of the production build; Montserrat keeps its two copies for now

- `public/icon.png` (used only by the `?mock` photo picker) moved to `src/lib/mock-assets/` and is imported by `lib/mock.js`, which production never loads; the unused `public/icon_invert.png` was deleted. `dist/` and `ui.zip` lose about 170 KB and `public/` holds only the fonts.
- **Montserrat is still in two places** (`public/fonts` served to the webview, and the Tauri resource `fonts/` that libass reads: 1.5 MB each, about 1 MB zipped). Serving it from one copy means either loading it through the asset protocol (needs `font-src` to allow `asset:`, a `CORE_API` bump so an older core never loads such an interface, and a check that WKWebView accepts the CORS headers of that scheme) or copying it out of the embedded assets for libass at export time. Both need the app run on a Mac and the gain is about 1 MB, so it is left until it can be tested there.
## 2026-12-07 — To-do is the calendar's task list; Xogħol boards become Pjana

Decided with Jacques ("tasks tied to what is in the Kalendarju; take the board and Gantt somewhere else", "keep to-do, to-do and rename Xogħol to Pjana"). Supersedes the 2026-12-06 move of the Xogħol boards into a Kalendarju To-do tab.
- **To-do = tasks tied to the calendar.** A small task (title, done, due day, owner, note) with at most one link to a post, event or campaign, or none (*Ġenerali*), stored with the calendar data and validated by `cleanTodo`. It is added inside the post, event and campaign it belongs to and listed together in the Kalendarju To-do tab, grouped by due day; chips and Home show what is open or due. Deleting the target keeps the task, unlinked. Trade-off: two task systems (To-do for calendar work, Pjana boards for everything else); the old "Kard fit-To-do" copy from a post is gone.
- **Pjana is the old Xogħol, its own page** in Soċjali (`⌘2`), Board and Gantt unchanged. Only the label changed: the view id `xoghol`, `views/xoghol/` and the `banditur_xoghol*` keys stay, so no saved board moves.
- The reference backend has no to-dos yet (the rules in `shared/event-rules.js` are ready for it).

## 2026-12-07 — The bar follows where you are; a section name opens a home page; no Video tab strip

Decided with Jacques, after using the hover version (the animation stuttered, and what was open depended on timers and earlier pointer moves). **Supersedes** the hover (150 ms), pinned and folded states and the per-frame anchoring in the two entries above.
- **Deterministic bar.** The section holding the current page (or whose home page is open) shows its pages next to its name; the others are folded. Nothing opens on hover. The layout changes at once and only a short fade and slide is animated.
- **A section name is a button.** Soċjali and Studio open a home page with a card per page (name, one line, shortcut), so pressing a name never does nothing. ⌘K lists the sections too.
- **Anchored name, best effort.** The pressed name stays under the pointer by shifting the centred pill once, as far as the bar has room; Studio is wide, so from Home it cannot always be held exactly still.
- **The Traskrittura | Murtali | Awdjo strip inside the Video screens is gone**: the Studio section does that job. `openTool('video')` and the saved last part stay for old saved state.

## 2026-12-07 — To-do set apart from the calendar views; Post and Poste issa buttons

Decided with Jacques ("a small divider" between To-do and the other views; "creating a post, but then posting. It's only just a button for now").
- **To-do** is its own button after a divider, not one of the calendar views. **Post** and **Poste issa** sit at the right of the header on every tab; *Avveniment* moved to the filter row.
- **Poste issa = create and publish now.** It opens a new post (today); once caption, file and platform are set, its *Poste issa* action saves the post and sends a `when: 'now'` request. No server yet, so `submitSchedule` refuses and the post stays saved (unpublished). Trade-off: a visible button that cannot yet publish, kept so the flow and the request shape are ready.

## 2026-12-07 — A kampanja is a category, not a bar across the calendar

Decided with Jacques ("I don't want a kampanja bar to show up across the kalendar, it's a way to categorise"). **Supersedes** the campaign bands in the month view from the 2026-10 campaign work.
- The month view no longer draws campaign bands. A campaign still colours its posts and events, the header filter still narrows to it, and its page, side-panel list and the *Kampanji* tab are unchanged. The run's *Mill-* / *Sa* dates stay (they drive the weekly target, the orange empty-day dot and the *Kampanji* tab); nothing was dropped from the data.
- Open question for Jacques: whether the *Kampanji* tab should also lose its bars (it is the planning view, so it was left).

## 2026-12-07 — Delta engine updates: fetch changed files by byte range out of the one engine zip

Decided with Jacques ("I want it in the app").
- **What.** `release-pack.mjs` publishes `engine-files.json` (per platform) listing every engine file with size, SHA-256, mode and its position inside `engine.zip`. The app hashes its installed engine, reuses every file that matches, reads the rest out of the published zip with HTTP `Range` requests and checks the finished folder against the list. A typical update downloads about 26 MB instead of 205 MB (Mac).
- **Why ranges into the existing zip, not per-file assets.** Per-file assets would mean thousands of uploads per release and a naming scheme for GitHub's asset-count limit; a delta zip per previous version would only help one starting version. The zip is already published and older apps need it, so the list just says where each file sits in it: no second copy of the engine, and any installed version can update from any other.
- **Decided from the installed files, not from a previous list.** A file is reused only if its size and SHA-256 match, so a damaged or edited installed file heals itself and no history of earlier lists is needed.
- **Fallback is the old path.** No list, no installed engine, a server that answers a range with 200, a checksum or network failure, a list that does not parse, or a delta that would still fetch 70% of the zip: the partial folder is removed and the whole zip is downloaded and installed exactly as before. A list that cannot be built at release time is a warning, not a failed release.
- **Rollback unchanged.** The new folder is complete and independent (files are copied, never hard-linked: antivirus or an edit in one version could otherwise change both), installed through the same `<n>.partial` → `<n>` and prune steps, and the previous version stays. On the Mac a copied file over 1 MB uses `cp -c` (an APFS clone), which is the "clone unchanged files" step of the entry above, so the second tree costs little disk; Windows copies plainly (about 1 GB per tree, as before).
- **Format.** Schema stays 1 and the field is optional, so Macs on older versions ignore it. The list is a separate asset, not part of `manifest.json`, so the manifest older apps read keeps its size.
- **Trade-offs.** The release publishes one extra small asset per platform and the pack step reads the zip's central directory (plain zips only; zip64 is refused, which is below GitHub's 2 GiB limit anyway). Hashing the installed engine costs a second or two on first check (cached afterwards). Many small range requests are slower than one big download on a poor connection, which is why nearby entries are merged and a delta close to the zip's size is skipped. The Windows path has not run on real hardware (README → Current limitations); the Rust parts are tested on Linux with the real zip format, and the Mac `cp -c` and Windows paths are covered by CI only.


## 2026-12-07 — Ordna: footage sorted into Main, Secondary and B-roll for DaVinci (2.7.1)

Decided with Jacques ("a page where I can dump a lot of footage and have it match the secondary camera (detached clips) to the main continuous camera and put other b-roll on another timeline … separate the footage into 3 timelines … import this into DaVinci"). The choices below are mine where Jacques did not say; change them if they are wrong.
- **A Studio page of its own, named Ordna** (Maltese "sort"), the fourth Video screen. It needs the new engine (`--footage`) but no model.
- **Roles are guessed, then editable.** Main = the camera with the longest run of back-to-back clips (gap ≤ 4 s); Secondary = another camera's clips shot during that run; B-roll = the rest (also the main camera's loose clips, which cannot be told from b-roll by anything but time). A camera is a signature of file-name letters, size, frame rate, codec and model. Rejected: asking the user to name the main camera first (the point is to dump and go) and sorting by resolution alone (a phone and a camera often share one).
- **Time stamps place clips, sound corrects them** (the ±90 s window is superseded by 2026-12-14). Cameras' clocks drift by seconds to minutes, so a Secondary clip is lined up with Main's sound (GCC-PHAT, 8 kHz, 150–3500 Hz, ±90 s; accepted only above 7 standard deviations, else it stays on its time stamp and the screen says so). Timecode and jam-sync are not read: most cameras here do not have them. Rejected: waveform fingerprints or a generic aligner dependency (numpy already ships in the engine).
- **Three FCPXML 1.9 files, not one file with three projects, not OTIO or AAF.** FCPXML is what Resolve imports without a plugin; one project per file is the form every Resolve version is known to import as a timeline, and the files are named `Ordna <date> - Main/Secondary/B-roll`. 1.9 keeps `asset src=` so older Resolve versions also read it. **Not tried in a real Resolve here**; if a version rejects a file the XML is plain text to adjust (`fcpxml()` in `views/ordna/ordna.js`).
- **Main and Secondary share a start**, so importing both lines them up; B-roll is cut back to back in shooting order. Clips are referenced where they are, never copied; the files go to a folder the user picks and never over an existing file.
- **Measure in Python, decide in JavaScript.** The sidecar only reads (`ffmpeg -i` report, decoded sound); the rules, placement and XML are pure and tested without ffmpeg, and a role change needs no engine call except a new sync.
- **Trade-offs.** The sorting is heuristic (the selector is the safety net); only a clip's first 90 s and its middle are matched; the whole main sound of a long shoot is decoded once per run (kept up to four hours in memory as 16-bit); no ffprobe, so metadata comes from parsing ffmpeg's text. Unchanged: no version bump here (RELEASE.md).
## 2026-12-07 — Warm Charcoal palette (dark and light neutrals)

Decided with Jacques, who disliked the cool grey-black dark mode; he picked option A of three (warm charcoal, midnight navy, wine) from a side-by-side of Home and Kalendarju.
- **Neutrals warmed in both themes.** Dark is warm brown-grey (`--bg` `#1B1917`, cards `#211F1C`); light gets a faint warm paper tint (`--bg` `#FFFDFB`). Dark accent text is a softer rose (`#F0899F`, filled buttons `#A3173F`).
- **Unchanged:** the brand red in light (`#830026`), the white-on-accent button text, campaign colours (fixed picker, same on every background) and the status hues, which were only retuned per background. Dark contrast stays WCAG AA (body 14.5:1, muted 6.9:1, accent text 7.3:1, white on filled buttons 7.6:1).
- **Supersedes** the dark values in the 2026-11-29 entry (`#E5728E`, `#9E1239`). Everything is in `src/styles/tokens.css`; the Settings theme swatches follow it. The Murtali video stage stays neutral black on purpose.
- **App-wide.** Dark-only hard-coded greys were warmed to match (active tab and segmented control `#3A3631`, subtitle timeline ticks and wave, Gantt bar, the neutral colour of items without a campaign `#8A8379`); toast dots and the video stage use the tokens (`--ok`, `--warn`, `--danger`, `--stage`). Colours on video overlays, subtitle previews and white-on-colour chips stay as they were.

## 2026-12-07 — Anything server-related ships in 3.0.0; 2.x stays local-only

Decided with Jacques while closing 2.7.0.
- **What.** Every feature that needs a server, including the `backend` branch's Website and Screen pages and anything built on `backend/`, is held for **3.0.0**. The 2.x line stays fully local (no account, no hosted service), as since 2.2.0.
- **Why.** A server changes what the app is (hosting, accounts, privacy, running costs), so it gets a major version rather than arriving piecemeal in a minor release.
- **Consequence.** `backend/` stays a reference folder and is not released (2026-11-27); 2.7.0 contains no server-related UI.

## 2026-12-08 — Hover peeks again; the name still opens the home page

Decided with Jacques, who wanted the bar to expand on hover as well. A name hovered for 120 ms opens its section (the one you are in folds), the layout changes at once like every other change, and the bar goes back to where you are 250 ms after the pointer leaves it. Pressing a name opens the section home page as before. This brings back hover, but not the pinned and folded states or the per-frame anchoring that made the first version unpredictable: one `peek` value, two short timers.

## 2026-12-08 — The bar's slide is slower and runs in the browser

Decided with Jacques, who found the hover animation too fast, clipping and jolting. The layout used to change at once with only a 160 ms fade, so names jumped; now the section that opens grows and the one that folds shrinks over 380 ms on one easing, and the pill's shift is animated on the same clock, which keeps the hovered name exactly still (checked frame by frame). One font weight for all names, shadow room around the pages and `prefers-reduced-motion` (no animation) remove the other jolts. Supersedes the "layout changes at once" part of the 2026-12-07 entry above.

## 2026-12-09 — Isfond: remove the backdrop but keep the dust (ISNet + a colour pass)

Asked by Jacques for product shots of cannoli on red, where a normal background remover deletes the sugar and specks around the pastry.
- **Two passes combined with `max`.** ISNet gives the subject; a colour pass against the backdrop colour keeps everything else that differs from it. The colour pass measures the backdrop as a field (median per cell of what the network calls background) rather than one colour, so vignettes and cast shadows count as backdrop and only specks stand out. Dust alpha is the share of white mixed into the backdrop (colour white), so faint specks are semi-transparent and dark backdrop texture is never kept. (First version used distance from the backdrop in any direction and a median field; on Jacques's real cannoli photo that kept dark-red halos and a dark-red patch under the floor sugar, so the field became the dark end of each cell and dust became white-share only; the subject also gets a gate so backdrop-coloured gaps stay clear.) *Trab* (0–100) moves the threshold; 0 is the subject only.
- **Model: `isnet-general-use`** (Apache-2.0, 179 MB, 1024²), through the onnxruntime the engine already bundles. Why not others: `u2net_human_seg` (already bundled) finds people only; BiRefNet and RMBG-2.0 cut finer edges but are four to five times larger and much slower on CPU, and RMBG's licence is non-commercial. The model is downloaded on first use by the engine (like the person cut-out) rather than through `models.json`; revisit with a published `models-vN` copy if the rembg release URL ever goes away.
- **Preview and save are separate.** The preview is small and disposable (app cache, named by Rust); saving writes a full-size new PNG next to the original and never overwrites. The network's answer is cached per photo so the slider only redoes the colour pass.
- **No Pillow or OpenCV.** ffmpeg (already bundled) decodes and writes the PNG and numpy does the rest, so the engine does not grow. EXIF orientation is read by a small parser.
- **Limits accepted.** One plain backdrop only; dust bigger than about 1/60 of the photo's width counts as backdrop; thresholds are starting values chosen on synthetic pictures and need tuning on real shots. A backdrop colour picker was left out until the automatic estimate proves insufficient.


## 2026-12-14 — An installed interface older than the app no longer shadows the app's own

Found when a second Mac, which already had Banditur, got 2.7.1 by downloading `Banditur.app.zip`: Settings said 2.7.1 but the screens were the old ones.
- **Cause.** The app serves the newest interface installed in `<components>/ui/` instead of the one embedded in it, and the update check compares versions against the *app's* number, so a hand-installed newer app was "up to date" while an older installed interface kept being served. The release itself was right: all 45 interface files embedded in 2.7.1's `Banditur.app.zip` match `ui.zip`.
- **Fix.** At launch, an installed interface is skipped when the release recorded in `pieces.json` is older than the running app (or unknown): the embedded one is served. An interface-only update newer than the app core still wins, and `build:local` and updates keep `pieces.json` current.
- **Workaround for an affected Mac (before the fix ships).** Quit Banditur, delete the folder `~/Library/Application Support/app.banditur.desktop/components/ui/`, reopen: the embedded interface of the installed app shows.

## 2026-12-14 — The same release also brings an engine that is not its own

After the stale-interface fix, the second Mac opened Ordna and was told to update the engine, but Settings → Aġġornamenti said it was up to date: for the app's own version it only offered a *missing* engine, never an older one left in the components folder.
- **Change.** With the same version, the engine alone is offered when it is missing or when its fingerprint differs from the release's (or was never recorded). An engine already recorded as this release's brings nothing.
- **Wording.** Every "Aġġorna l-engine" message (Isfond, Awdjo, Ordna, Murtali, in the app and the interface) now points to Settings → Aġġornamenti (the Komponenti list only shows status; there is no "Components" section), the Awdjo model message to Komponenti, and Home's first-run item no longer tells users to run `npm run build:local`. The same wording still inside the engine's Python (`matte.py`, `cutout.py`, `awdjo.py`) is left for the next engine change, so this release does not make every install download a new engine.

## 2026-12-14 — Ordna: sound matching searches the whole recording and learns each camera's clock error

Asked by Jacques after trying Ordna on real footage in 2.7.3, where no Secondary clip matched ("does the camera keep track of time? maybe match sound + time").
- **Cameras do keep time, but not the same time.** The file's `creation_time` comes from the camera's own clock. Cameras differ by seconds to minutes (never synchronised) and often by whole hours (one writes local time, another UTC, or a clock was never set). The old match looked only ±90 s around the time stamp, so any larger error found nothing.
- **Time first, then sound.** Unchanged: the time stamp gives the first guess. New: a clip is tried near its time stamp (shifted by the clock error already found for its camera), then, if nothing is there, over the **whole Main recording** (blocks of 5 min, a stricter threshold of 8 against chance peaks), for up to 3 clips per camera. A clear match gives the camera's clock error, which becomes the starting guess for its other clips; a weak match (4 or more) that agrees within 2 s with that error is accepted. The start, middle and end of each clip are tried.
- **Visible when it fails.** A clip left on its time stamp shows the best match found and the 8 needed, so a near miss can be told from silence.
- **Trade-off.** A search over the whole recording costs time per clip (decoding Main once, a few FFTs per 5 minutes), and Secondary is still chosen by time stamp first, so a clip from a camera hours off is B-roll until moved by the selector (it is then synced over the whole recording).
- **Match the loudness pattern, not the waveform (same day, for a tripod camera against a gimbal camera in a concert hall).** The waveform correlation (GCC-PHAT) needs the two recordings to be the same signal to within a fraction of a millisecond for a minute. A camera that walks changes its delay by milliseconds every second, and a hall adds echo, so the peak collapses (in a simulation the match fell from z 30 to 5, the level of chance, at a delay change of 1 ms a second). The match now correlates each clip's **band envelopes** (24 log bands, 20 ms frames, slow level taken out so distance and gain do not matter) over 60 s parts (start, middle, end), which held at z 15–27 against about 3 for unrelated music in the same simulation. Thresholds: 8 near the time stamp, 10 over the whole recording, 5.5 if two parts of the clip find the same place or it agrees with the camera's other clips. A 4 s waveform match then sharpens the result to milliseconds when it still agrees (within 0.4 s), else the envelope's result (a frame or two) stays.
- **Limits.** A moving camera's delay keeps changing, so one offset per clip is right to a few frames at best (the clip is not stretched); a clip that is mostly speech over loud music, or a very repetitive song, may find a wrong repeat, which the selector and the agreement rule limit but do not remove. Thresholds are set on simulations (no real footage yet).

## 2026-12-14 — Ordna: other cameras' B-roll is searched in Main's sound; Main files are placed back to back (2.7.4)

Checked against a concert shot with a tripod camera and a gimbal camera.
- **A camera hours off is found by its sound.** Secondary was chosen by time stamp alone, so a camera set to another time zone ended up as B-roll and was never synced. Now the B-roll clips of any camera other than Main's are also searched for in Main's sound (a few clips per camera over the whole recording, the clock error found is reused for the rest); a clip that matches becomes Secondary and stays so when more footage is added. A clip that does not match stays B-roll and is not searched again. Cost: some seconds per other-camera clip on a big drop.
- **Hand choices stay.** A role chosen with the selector is no longer reset when more footage is dropped (classify used to start over); a clip the user moved is never searched or moved by the engine.
- **Main files follow each other.** Time stamps are whole seconds, so two files of one continuous recording could overlap or leave a gap of a second; the second would then land on a lane above the first in DaVinci. A Main file that starts within 1.5 s of the end of the one before is placed exactly after it (the sound match uses the same placement, so Secondary stays aligned). A real gap stays.
- **Memory.** Main's decoded sound is kept as 16-bit and up to four hours (230 MB), so a long concert does not decode again for every clip.
- **Not handled (known).** Cameras that give every chapter of one recording the same `creation_time` (some action cameras) place their chapters at one moment; the selector and, if their sound is found, the match fix the Secondary ones but not a Main made of such chapters. A DaVinci import was not tried.
- **Sony FX3 and A7R IV (asked by Jacques, same day).** Both name clips `Cnnnn.MP4`, both can shoot 4K 25p H.264, and ffmpeg shows no model for them, so by name, size, frame rate and codec the two cameras looked like one and Main would have been a mix. The camera is now also told by its stream details (profile, pixel format, sound format) and, when `Cnnnn M01.XML` sits next to the clip, by its model and serial number; that sidecar's `CreationDate` (with the time zone) also replaces the MP4's `creation_time`. Files split at 4 GB only on FAT32 (SDHC) cards, with consecutive numbers and no gap; exFAT cards keep one file up to the camera's limit, so the 4 s gap and 1.5 s snap handle the splits. Not verified on real Sony files: the XML layout is from Sony's NonRealTimeMeta format as described, read leniently (a missing or different file changes nothing).

## 2026-12-14 — Ordna: skip Sony proxy files, and a report to copy (2.7.5)

Jacques said Ordna was "not finding the clips" on 2.7.4 with an FX3 and an A7R IV, and nothing in the tests could say why.
- **Proxies are not footage.** A Sony card holds `PRIVATE/M4ROOT/SUB/Cnnnn Snn.MP4`, a small copy of each clip; dropping a whole card made every clip appear twice, the copies as a second camera. They are skipped by folder (`M4ROOT/SUB`) and by name (`C0001S03`).
- **A report on the screen.** *Ikkopja rapport* copies one line per clip (role, whether set by hand or found by sound, start and where it came from, format, model and stream details, the sync answer with the best match found), so a failure can be read without the footage. Names only, no contents.
- **Start timecode in the DaVinci file (2.7.5, same day; Jacques: "it does not find the clips when I import").** The paths in the file were checked and are right (`file:///` absolute, percent-encoded UTF-8: spaces, `#`, Maltese letters). What the file got wrong was the clips' start: every asset said it starts at `0s`, but a camera's file starts at its own timecode (the time of day for many), and Resolve matches a file by it. The engine now reads the file's `timecode` from ffmpeg's report and writes it as the asset's and the clip's `start`. A file with no timecode stays at `0s`. **Not confirmed in Resolve**: if clips are still offline, the next suspect is the sequence's own start timecode (`tcStart` stays 0).
- **FCPXML checked as a whole (2.7.5, same day).** No FCPXML 1.9 DTD could be fetched here (only the project's repository is reachable), so the file is checked in a test against the attributes the DTD allows per element (from memory of it), that every time is rational seconds, and that it is well formed. Fixed: an anchored (lane) clip's offset is in its parent's own time, which starts at the parent's source timecode (it was relative to 0, wrong for any parent with a timecode); drop-frame timecode (`;`) is counted back to real frames and the clip says `tcFormat="DF"`; asset lengths are whole frames of the file's own rate, not milliseconds; audio channels come from the file (4 for the FX3's); format names carry the rate (`FFVideoFormat2160p25`). Left as they were: one plain `.fcpxml` per timeline (Resolve imports it as a timeline; a bundle gains nothing), the sequence's `tcStart` at 0 (Resolve sets its own), audio rate 48 kHz, no audio roles. **Still not tried in a real Resolve.** macOS may ask Resolve for access to an external drive the first time it opens media there.

## 2026-12-14 — Ordna writes two timelines: Main + Secondary on tracks 1 and 2, and B-roll (2.7.6)

Asked by Jacques ("1 timeline with the main footage on track 1 and the secondary on track 2; timeline 2 with the broll"). Supersedes the three files of the first entry (2026-12-07).
- **Why it was three files.** Main and Secondary started at the same moment so that importing both lined them up. Importing two timelines and stacking them by hand is the step Jacques did not want.
- **How.** Main is the spine (track 1). Each Secondary clip is anchored (lane 1) to the Main clip it starts under, or to a gap when Main is not there, at the offset the sound match gave; the timeline is lengthened to the end of the last Secondary clip. Secondary clips that overlap each other take the next lane (3 short clips under one long one all stay on lane 1). With no Main clips, Secondary alone is written as its own timeline.
- **Not changed.** The matching, the placement and the B-roll timeline. **Still not tried in Resolve:** anchored clips are the form FCPXML uses for tracks above the spine; if Resolve puts them on the wrong track the lane numbers are the place to look.

## 2026-12-14 — A sidebar replaces the top bar

Jacques asked whether a collapsible side bar would be better, then said it could "totally collapse like in the Claude app", to forget Soċjali and Studio, and to group as Admin, Video, Photo and anything remaining. This supersedes the top-bar entries (2026-11-22, 2026-12-07 sections, section home pages, hover peek and the slide animation).
- **Sidebar, not sections.** Home and Kalendarju on top; **Admin** = Pjana, Brand guide; **Video** = Traskrittura, Murtali, Awdjo, Ordna, YouTube; **Photo** = Album, Isfond, Posts. A long list of named pages scales better down a side than along a bar, and every page is one click away with no hover or sliding.
- **Hides completely.** ⌘B or the panel button collapses it to nothing; a floating button brings it back. Groups fold and the folds are remembered.
- **Dropped with it:** the Soċjali/Studio sections, their home pages, the hover peek and the anchoring animation (no longer needed).
- **Later (not built):** an *ams* page in Admin. Website and Screen on the `backend` branch will go into Admin when that branch is synced.
- Also fixed: `lib/mock.js` (dev mock) was missing a closing brace after a merge, so `?mock` did not load.

## 2026-12-14 — Faster releases: a release button, one CI run per commit, Rust tests beside the builds

Measured on 2.7.4: the Release workflow took about 20 minutes (Windows build 16.5, of which `cargo test` 4; Mac 6.5; publish 4), but the waits around it were larger: GitHub's Mac runner queue (up to 30 minutes) and the Mac tag handoff (minutes to hours, with a typed approval, and two mistakes: a tag before the bump, a push the Mac refused).
- **Prepare release workflow.** One button sets the version, commits, tags and starts *Release* from GitHub (`scripts/bump-version.mjs` does the file edits, tested). It uses the workflow token with `contents: write` and `actions: write`; no extra secret.
- **CI once per commit.** CI ran on `push` to every branch and on `pull_request`, so each PR commit ran twice; it now runs on `pull_request` and on pushes to `main`. A branch with no PR is not checked (run the workflow by hand when needed).
- **Rust tests in their own job.** In the release they run beside the builds, not in front of the Windows build; *publish* still needs them. (The first idea, skipping them and checking that CI was green, was dropped: releases are tagged before CI finishes when the Mac runner queue is long, so a gate would either wait or trust an unfinished run.)
- **Engine Python environment cached** (`venv`, keyed by the requirements and setup scripts; the setup script still repairs a bad one).
- **Not done:** uploading the Mac files early (the merge step needs both packs, so publishing cannot start sooner without restructuring it), and a self-hosted Mac runner (declined: a public repo plus a personal Mac, and the Mac must be awake).

## 2026-12-14 — Ordna: short clips follow their camera's clock error; a failed sound match is no longer silent

Jacques's real run (A7R V Main, FX3 Secondary, 110 Secondary clips) came back with every clip at `sync -`: no sound result had been applied, so every Secondary clip sat by its camera's time stamp, which is wrong when the clocks differ. A test at that scale (5450 s Main with PCM sound, 80 clips, a camera one hour off) matched all 40 real clips, so the matching itself works; what was missing was visibility. Clips of 3–5 s (many in his run) are too short to match at all.
- **Clock error for clips that cannot match.** After the run, a clip with no sound match gets its camera's clock error (method `clock`) when at least two clips of that camera matched and most of them agree within 2 s. Without it these clips stayed on the wrong clock.
- **No silent failure.** If the sound match ends in an error or is stopped, a warning stays on the page with a retry button (a toast alone is easy to miss), and Export asks first when any Secondary clip still has no result.
- Not done: results are only applied when the whole run ends, so a cancelled long run loses its matches.

## 2026-12-14 — Ordna camera bins and reference changes

This supersedes automatic role selection as the default. Cameras can have identical file names and metadata. Editors now choose a bin for imports and a reference before syncing. The bin ID groups clock estimates and keeps each camera on a consistent XML lane. Automatic grouping remains available for mixed folders.

Silence outside Main previously inflated confidence for unrelated sound. Restrict scoring to available audio and reject ambiguous peaks even when this leaves more clips for review. A majority of at least two agreeing audio matches is required for a clock estimate. Reference edits invalidate placements. A cancelled retry preserves the prior result.

## 2026-12-14 — Ordna searches the whole reference by sound

This supersedes camera clock estimates and the three full searches per camera. Earlier clips may predate Main and use up that allowance. The audio-index-1 engine reuses indexed Main spectra across clips in each job, compares competing peaks across blocks and searches without Secondary timestamps. The index trades memory for fewer repeated transforms. Main file layout and B-roll ordering still use metadata.

The interface requires the engine marker because the two components can be installed independently. Only audio matches get timeline positions. Pending or unresolved clips stay in a review group with an explicit export warning. Sequential filename conflicts flag positions for review without changing the match.

## 2026-12-14 — A failed capabilities check is "unknown", not "cannot"

Found when Jacques saw "Isfond is not available on Windows". `engine_capabilities` used to turn an engine that did not answer `--capabilities` within 30 s into the platform default and cache it; on Windows that default is "no Awdjo, no matte", so one slow first start (a large engine folder being scanned, CUDA libraries loading) switched Isfond, Awdjo and the behind-speaker captions off until the engine changed. Now an installed engine that does not answer makes the command fail, nothing is cached, and the interface (which already treats a failed command as unknown) offers every tool; the wait is 90 s. The engine also reports why `onnxruntime` cannot be imported (`onnx_error`), which the Isfond screen shows with a retry button, so a missing Visual C++ runtime or a broken DLL is visible. Trade-off: with an engine too old for `--capabilities` the tools are offered and fail with their own "update the engine" text instead of being hidden.


## 2026-12-14 — Ordna: clips the sound could not place go to the end of B-roll on export

The sound-only sync worked on Jacques's footage; he wants what does not sync to go to B-roll by itself. Unmatched clips were left out of the export. Now the B-roll file ends with them, in the order shot. They stay listed under *Mhux imqabbla* with their retry button, and a retry that matches moves them to Secondary. The export warning now only counts clips whose sound was never searched (sync not run or stopped). Not changed: a clip still never gets a position from its camera time.

## 2026-12-15 — The app connects to the own server: staff sign-in and the signed-in surfaces

The first step of returning scheduling, publishing and sharing to an own server (DECISIONS.md, 2026-11-27). The app signs in to the kazin API (`src/lib/server/`) from Settings → **Server**, and this round's surfaces — calendar, boards, brand guide, watermark packs, media uploads, publish status, site settings — all keep their local behaviour when signed out, unchanged.
- **Two modes, one client and one error path.** Signed out the app is exactly the local app it was (every server path is gated on the sign-in state; `?mock` renders every screen signed-out). Signed in, every surface talks to the server through the one client (`lib/server/client.js`) and the one error path (`serverError()`); there is no second client and no second formatter.
- **Fresh start on the server.** No migration of local data this round (calendar, boards, brand guide); the idempotent import routes are not used yet. The signed-in views begin empty against the server; the local documents stay on this computer, untouched.
- **One profile while signed in.** The server has a single fixed profile (`default`); the local profile switcher (`lib/profiles.js`) remains an offline-only concept.
- **Pure state machine beside the runes wrapper.** `session.js` holds the sign-in logic (injectable, so `*.test.mjs` runs under `node:test` with a mocked fetch and no server); `session.svelte.js` holds the `$state` and the toasts. Runes cannot run in a plain node import, so the testable logic lives in the pure module.
- **Session in localStorage.** The token is `banditur_server_session`, the API base `banditur_server_url` (default `http://127.0.0.1:3000` at first; now `https://api.stcatherineband.org.mt`, see 2026-12-15 below). Sign-in handles two-factor (`two_factor_required` → a code field), the account states (`pending_approval` / `account_rejected` / `account_disabled`), lockout (423) and rate-limit (429); idempotent POSTs carry an `Idempotency-Key` and retry once on `request_in_progress`.
- **What the server cannot express stays local and is said.** Boards: start dates, card/step amounts and step dates have no server field (on screen while signed in, lost on reload, one notice per launch) and boards cannot be reordered there; calendar: the campaign goal/target, the poster, recurrence exceptions and a slot's owner/ready-by/type/media have no server field. Each feature entry below lists its own mapping.
- **Degrades gracefully.** Signed out, or the API unreachable, every server feature stays quiet (a Maltese sentence through `friendlyError()` / `serverError()`, a toast), and no screen crashes; `?mock` still renders Settings signed-out.

## 2026-12-15 — Server surfaces: brand guide, watermark packs, publish status, site settings

The second batch of screens wired to the own server through the sign-in foundation (`src/lib/server/`). Signed out, every one of them keeps its local behaviour unchanged.
- **Brand guide.** While signed in the Brand view reads `GET /v1/admin/brand-guide` and saves with `PUT` (partial + revision). The server document (colours, fonts, logos keyed by a media-library id, one `notes` text) does not carry the local guide's sizes, templates, LUT folder, tone/examples/do-don't, so while signed in those sections are replaced by a notes card and a logo cannot be added from the view (it needs the media library). A 409 reloads the server copy, drops the draft and lets the user re-apply. Mapping is pure in `brand/server-brand.js`.
- **Watermark packs: the signed-in list is the server's; local packs stay on disk untouched.** The two formats are different (the server zip manifest lists every file with its size; the local `.bwpack` manifest lists watermarks), so the server list never installs locally and the local list is never pushed. Upload is multipart with a fresh `Idempotency-Key` per upload (a version conflict answers 409 with `current`, shown in Maltese); download goes through `/:id/download` as a blob the browser downloads; delete keeps the existing confirmation.
- **Publish status is display-only.** Settings → Server shows a card with the state (`idle|building|failed`), pending changes, the last publish and the last error. There is no rebuild button this round: rebuilding the website is asked for later.
- ~~**Site settings.** Settings → Server edited the public website settings with a partial `PUT` + revision.~~ **Superseded 2026-12-16:** the card was removed from Settings → Server (`settings/site.js` and its tests are gone); the website settings are not edited from the app.
- **Watch-out:** the pack download relies on the webview's blob download (wry on macOS, WebView2 on Windows); if the save never appears on a Mac, a Rust save command would be needed (out of this round's scope).

## 2026-12-15 — Posts upload finished files to the server media library

The next step after the sign-in foundation: while signed in, a finished post file is uploaded to the kazin media library instead of being pasted as a Drive link; the returned URL becomes the post's `media_url` (`data.mediaUrl` on the project record).
- **Resumable chunked upload.** `src/lib/server/uploads.js`: limits → start (fresh `Idempotency-Key`, the `uploadId` is stored) → parts → complete; an interrupted upload resumes after a restart through the state endpoint, sending only the parts the server lacks. Cancel aborts the upload and stores nothing. A size/sha mismatch on complete also clears the stored state (the server discards the upload).
- **Trade-off: the pending upload survives a restart.** `banditur_posts_upload` (localStorage) holds the uploadId, the file's path, size and sha256; the resume runs when the Posts screen opens while signed in, and a file that is gone or changed drops the stored state and starts fresh.
- **Images come back as WebP.** The server converts every uploaded image (shrunk to `MEDIA_MAX_EDGE`, metadata dropped), so the stored link points at a `.webp`; its `url` is a path unless `PUBLIC_API_URL` is set. Video/PDF/zip would come back as a stored file with a staff download address; the Posts picker offers images only.
- **The pasted link stays.** The manual link field is always available (signed out: unchanged); the upload only fills it with the server's address. Failures toast through `serverError()`. Strings in `POSTS_UPLOAD`.

## 2026-12-15 — Kalendarju reads and writes the own server while signed in

The next step after the sign-in foundation: while signed in, the Kalendarju view uses the server's calendar (`/v1/admin/calendar/*` through `lib/server/client.js`, the single profile `default`); signed out it is the local document on this computer, unchanged (`kalendarju/local-store.js`). The signed-in view begins empty against the server (the fresh start of the foundation entry above; the idempotent import route stays unused).
- **Server-backed store beside the local one.** `kalendarju/server-store.js` answers the same surface as the local store but async, and maps server DTOs to the app's local row shape, so every view keeps reading `cal.events / campaigns / slots / todos` as before. Saves are validated first with the shared rules (`cleanEvent` / `cleanCampaign` / `cleanSlot` / `cleanTodo`), so a bad body answers the same Maltese 400 as locally; a PATCH carries the revision, a stale 409 reloads the list and retries once, a drag without a revision reads the row first, and a failed save reloads the server list and toasts. A 401 says the session expired (sign in again); every sentence goes through `serverError()` (`maltese()` in `calendar.svelte.js`). Strings in `KALENDARJU_SERVER`.
- **Mapping trade-offs — what the server cannot express.** Events: status, colour, poster, recurrence `byWeekday`/`byMonthDay`/`count` and `exceptions` have no local place (cancelled events and campaigns are left out of the list). Campaigns: the goal and the weekly target stay local-only concepts (they read as empty / 0 while signed in, so the gap marks and target weeks go quiet). Slots ↔ server posts: a post has one channel (the slot's first platform names it), caption ↔ body, status *done* ↔ *posted* (*scheduled* has no server status and goes as *ready*); the owner, ready-by day, type, maker notes, the Drive file and `post_id` are not stored on the server, and a post without a scheduled day is not shown as a slot. To-dos ↔ server to-dos: the link to a planned post and the owner are not representable (a task for a post stays general while signed in).
- **Local data stays untouched.** The local calendar (`banditur_calendar`) and the local profile switcher keep working offline; `eventsFor` / `slotsFor` / `todosForProfile` answer with the server's lists while signed in, the local store when signed out. Undo of a server removal is not offered (it would mean recreating the row).

## 2026-12-15 — Accounts are created from the app and approved on the server

Settings → Server gets a *Kont ġdid* tab next to the sign-in (spec 2.1): username, display name and a password typed twice, checked in the app first (username 3–40 of lowercase letters, digits, `.` `_` `-`; password 12–256), then `POST /v1/admin/auth/register`. The answer is `202 pending` with no key, so nobody is signed in: the app shows the *waiting for approval* notice (with a way back to the sign-in), and an administrator approves or rejects the account on the server side. Until then login answers `403 pending_approval` (a wrong password stays 401); unapproved sign-ups expire after 30 days, and rejected ones 30 days after the rejection, when a login becomes a plain 401. Admins approve or reject under *Kontijiet* on admin.stcatherineband.org.mt (confirmed by the server side, 2026-12-15). Register takes only `username`, `displayName`, `password` and `device` (any other field is a 400) and is limited to 5 attempts an hour. No invite code. The app has no approval screen of its own. Server refusals (`username_taken`, `signup_disabled`, `signup_full`, `rate_limited`, `400` with `fields`) are shown as Maltese sentences; the sentences are a first draft awaiting a native check.

The built-in server address is now `https://api.stcatherineband.org.mt` (it was `http://127.0.0.1:3000`), still editable in Settings → Server, so a staff member needs no setup. The app stays the offline app it was until an approved sign-in: with no stored session nothing is sent at start-up (`/v1/meta` is now read only once signed in, so launching never contacts the server by itself); server features switch on at the first successful sign-in.

## 2026-12-21 — Album finishing: straighten, crop and shadows are per photo, like brightness

- **Same shape as brightness.** Straighten is an *Ukoll* option (`straighten`, remembered in `banditur_straighten`); the loupe has the manual values: *Angolu* (±10°, replaces the estimate), *Qtugħ* (insets 0–40 

## 2026-12-21 — Album finishing: straighten, crop and shadows are per photo, like brightness

- **Same shape as brightness.** Straighten is an *Ukoll* option (`straighten`, remembered in `banditur_straighten`). The loupe has the manual values: *Angolu* (±10°, replaces the estimate), *Qtugħ* (insets 0–40 %) and *Ombri* (−100…+100, part of the one look). Everything is saved in the folder cull file, and keyed into the "already made" key only when set, so old outputs are reused.
- **Estimate on the export, not in the grid.** The straighten angle is measured from a 480 px copy during the run, not stored, so the export and the grid cannot drift apart over it. Cost: the grid and the cover editor do not show the turn yet.
- **Crop follows the turn.** A turned picture is cropped to the largest same-aspect rectangle with no black corner; manual insets apply after that. The estimate and the crop limits are starting values, untuned.
- **Shadows join the look.** Shadows are one more curve in the look (`look_tables_tone` / `lookTables`), so the grid, the export and the cover LUTs keep the same maths.

## 2026-12-22 — The interface is shadcn-svelte, neutral, with red as the only brand colour

The whole app moved to Tailwind 4 and shadcn-svelte components used as documented, with their neutral theme; only `--primary` is Banditur red (light and dark). One global stylesheet (`src/styles/app.css`) replaces the old control classes and colour variables. **Supersedes** the 2026-12-07 palette ("Kwiet Toolbar", warm charcoal) and `tokens.css`.
- **Hand-built where shadcn has nothing**: month, week and campaign views, Gantt, photo cull grid and cover, Posts canvas, video timelines, Isfond preview, colour picker, and the captions editor, which builds its own markup and so takes the tokens and metrics but not the Svelte components.
- **Follows the component where it differs**: confirm dialogs no longer close on an outside click.

## 2026-12-22 — Brand guide sub-brands

Soċjetà is the main brand and can have seasonal sub-brands; each committee has a sub-brand of its own (Żgħażagħ and Armar to start; both lists are editable). A season shows Soċjetà's content wherever it has none, so it only holds what changes; a committee borrows nothing. Sub-brands are stored on the computer, apart from the main guide, because the server holds one guide per profile; syncing them needs a server change.
