# Ritratti 2.4.0 extras: warmth + contrast sliders, album cover (temporary plan, delete when done)

Builds on the culling work already in the tree (uncommitted): `views/ritratti/cull.js`, `CullGrid.svelte`,
`scan.svelte.js`, `photo_scan.rs`, `image_processor.rs` (`exposure_table`, `apply_gamma`, `bright_gamma`).
Read the two DECISIONS entries dated 2026-11-30 first. No new menus; Maltese UI with English technical terms.

## A. Warmth + contrast (non-destructive, per photo, next to Dawl)
- Loupe side panel: under **Dawl**, two more sliders **Sħana** (warmth, −100 … +100, − cooler / + warmer) and
  **Kuntrast** (−100 … +100). Step 5. Each has its own small "0" reset link. They apply to the selection like Dawl.
  Hold-to-compare shows the original for all three. A photo with any own value shows the ☀ badge (rename tooltip
  to list the values, e.g. "Dawl +20 · Sħana +10").
- **One curve per channel, shared by preview and export** (extend what exists, keep the 65-point sRGB table idea):
  - Exposure per channel: gain_R = gain · 2^(+0.25·w), gain_G = gain, gain_B = gain · 2^(−0.25·w), where gain = 1/k
    (k = the existing "gamma" value) and w = warmth/100. Same extended-Reinhard shoulder per channel with white
    point = that channel's gain (so white stays white; warmth shows in shadows/mids, like a white-balance shift).
  - Then contrast on the sRGB value: `y = x^p / (x^p + (1−x)^p)` with `p = 2^(1.2·c)`, c = contrast/100
    (0 → identity; keeps 0, 0.5 and 1 fixed; smooth S-curve).
  - Sampled at 65 points on sRGB 0..1 → three tables (R, G, B). JS: `lookTables({ k, warm, contrast })` in
    cull.js (replaces/extends `exposureTable`; keep `exposureTable(k)` = the G table at w=0, c=0 for the tests).
    Rust: `look_tables(k, warm, contrast) -> [[f32; 65]; 3]`, and `apply_look(img, k, warm, contrast)` building
    one 256-entry LUT per channel (`apply_gamma(k)` = `apply_look(k, 0, 0)`).
  - Preview: SVG filter with `feFuncR/G/B type="table"` each with its own table, `color-interpolation-filters="sRGB"`.
    Filter ids keyed by the rounded triple.
- **Data**: `edits.warm` and `edits.contrast` maps (file name → −100..100), next to `edits.gamma`; `applyEdit`
  accepts `{ warm }`, `{ contrast }`; undo covers them. `runSelection` returns `warm` and `contrast` maps (only
  non-zero, only kept photos).
- **Run**: `process_images` gains optional `warm` and `contrast` (HashMap<String, f32>, clamped −100..100). In
  `finish_one`, a photo with any manual value uses `apply_look(k_manual_or_auto?, warm, contrast)`: k = its manual
  k if set, else the auto-brightness k if auto is on and the photo is dark, else 1. Manifest key per photo gets
  `|w{w}|c{c}` when non-zero. Retry keeps them; plan.js passes them through (rename-safe like `gamma`).
- Tests: JS — identity at (1,0,0), white/black fixed on all channels at any warmth, warm → R > B on a grey,
  contrast fixes 0/0.5/1 and steepens at 0.5, tables monotonic. Rust — same, plus preview≈export by comparing
  `look_tables` with a hard-coded JS-generated table for one setting.

## B. Album cover (1:1, photo under a fixed PNG overlay, title + date)
### Settings (one card, in Settings → Watermarks, under the packs)
- **Album cover**: *Agħżel overlay…* (PNG, ideally 1080×1080 with transparency; any square size is scaled) →
  copied to `app_data_dir()/album-cover/overlay.png` (new small Rust commands `album_overlay_get() -> Option<String>`
  path, `album_overlay_set(src) -> String`, `album_overlay_clear()`); a thumbnail of it; *Neħħi*.
- Text style for the cover, kept in localStorage `banditur_album_text`: position **Fuq / Nofs / Isfel** (default
  Isfel), colour (default white), size of the title (S/M/L, default M). Font: the bundled Montserrat (ExtraBold
  title, SemiBold date), centred, max width 90 %, title fitted with `fitText` from postmaker/model.js
  (shrinks to fit, max 2 lines), date on the line under it. A soft shadow so it reads on any photo.
### In the culling grid
- Loupe side panel: button **Album cover** (key **C** in grid and loupe). Disabled with a tooltip linking to
  Settings → Watermarks when no overlay is set.
- It opens the **cover editor in the same right pane** (like the loupe replaces the grid; Esc goes back):
  - A square canvas preview (fit to the pane): the photo with its own Dawl/Sħana/Kuntrast applied (pixel LUTs from
    `lookTables` on the ImageData — not a CSS filter — so the export equals the preview), then the overlay, then
    the text.
  - **Move the photo under the overlay**: drag to pan, wheel / pinch / a Zoom slider to zoom; reuse postmaker
    `initialPhoto`, `clampPhoto`, `panPhoto`, `zoomPhotoAt`, `photoRect` with frame 1080×1080 (photo always covers
    the frame). *Ċentra* resets.
  - **Titlu** and **Data** fields, editable. Defaults from Kalendarju: events (via `eventsFor(app.profileId)` +
    `occurrences`, views/kalendarju/model.js) on the photo's `taken` day (Malta date). One event → its title and
    date; several → a small select of them (first by start time preselected); none → title = folder name, date =
    the photo's day. Date format Maltese long: "29 ta' Novembru 2026" (`MONTHS` from lib/format.js).
  - Image source: `photo_preview` (2048 px) — enough for 1080; load it so the canvas is not tainted (follow how
    PostMaker loads photos for export).
  - **Salva l-cover** → JPEG quality 0.92, 1080×1080, saved with the existing `save_post_image` (raw body + `path`
    header) to the run's output folder as `Album cover.jpg` (`Album cover (2).jpg` if it exists — check with
    `list_media_files` or a tiny exists helper); if no output folder is chosen yet, a save dialog defaulting to the
    photo folder's parent. Toast with *Uri fil-Finder* (existing `reveal_in_finder`).
  - The cover settings (photo name, pan/zoom, title, date) are saved in the folder's cull file (`edits.cover`), so
    reopening the folder restores them; the chosen photo shows a small "Cover" badge in the grid.
- The cover is separate from the run: choosing a cover does not change keep/reject, and the run does not make it.

## C. Tests, docs, checks
- `cull.test.mjs` (look tables, edits for warm/contrast/cover), a new `views/ritratti/cover.js` + `cover.test.mjs`
  (default title/date picking from events, date formatting, text layout maths), Rust tests (look tables, overlay
  commands reject non-PNG and paths outside app data).
- README (Ritratti: sliders, album cover; Settings card; native commands), DECISIONS entry "2026-12-01 — Ritratti
  warmth/contrast and album cover" (why a fixed PNG overlay and fixed text spots; why canvas LUT not CSS filter),
  RELEASE verification bullets. `CORE_API` → 10 (new commands + new process_images args). Mock: overlay commands,
  an event on the mock photos' day.
- Check at `?mock`: sliders preview, C opens the editor, drag/zoom, title/date defaults, Salva.
