// Ritratti album cover: the pure parts (default title and date from the calendar, the Maltese date, the text layout
// maths, the output file name). The canvas drawing is cover-draw.js and the screen is CoverEditor.svelte.
// The cover is a square 1080 × 1080 picture: the photo (with its own Dawl / Sħana / Kuntrast) under a fixed PNG overlay,
// then a title and a date at one of three fixed spots.

import { MONTHS } from '../../lib/format.js';
import { occurrences, addDays, dayOf } from '../kalendarju/model.js';
import { fitText } from '../../postmaker/model.js';

export const COVER_SIZE = 1080;
/** Text keeps 90 % of the width, and 6 % away from the top or bottom edge. */
export const TEXT_WIDTH = 972;
export const TEXT_MARGIN = 65;
export const TITLE_FONT = 'Montserrat ExtraBold';
export const DATE_FONT = 'Montserrat SemiBold';
export const POSITIONS = [['top', 'Fuq'], ['middle', 'Nofs'], ['bottom', 'Isfel']];
/** Largest title size (px on the 1080 cover) for S / M / L; the title shrinks to fit two lines. */
export const TITLE_SIZES = { S: 64, M: 88, L: 120 };
export const TITLE_MIN = 28;
export const DEFAULT_TEXT_STYLE = { pos: 'bottom', color: '#ffffff', size: 'M' };
export const TEXT_STYLE_KEY = 'banditur_album_text';
export const COVER_NAME = 'Album cover';

/** The saved text style, repaired: unknown values fall back to the defaults. */
export function cleanTextStyle(o) {
  const x = o && typeof o === 'object' ? o : {};
  return {
    pos: POSITIONS.some(([p]) => p === x.pos) ? x.pos : DEFAULT_TEXT_STYLE.pos,
    color: /^#[0-9a-fA-F]{6}$/.test(x.color || '') ? x.color.toLowerCase() : DEFAULT_TEXT_STYLE.color,
    size: x.size in TITLE_SIZES ? x.size : DEFAULT_TEXT_STYLE.size,
  };
}

/** The day a photo was taken, 'YYYY-MM-DD'. `taken` is the camera's clock in seconds (EXIF is the wall time, read as UTC),
 *  or the file's modified time when the photo has no EXIF time; '' when unknown. */
export function dayFromTaken(taken) {
  const t = Number(taken);
  return Number.isFinite(t) && t > 0 ? new Date(t * 1000).toISOString().slice(0, 10) : '';
}

/** "2026-11-29" → "29 ta' Novembru 2026" ('' when it is not a day). */
export function coverDate(day) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(day || ''));
  if (!m || +m[2] < 1 || +m[2] > 12) return '';
  return `${+m[3]} ta' ${MONTHS[+m[2] - 1]} ${m[1]}`;
}

/** The calendar's events on `day` (including repeats): [{ key, title, date }] with `date` already in Maltese long form. */
export function eventChoices(events, day) {
  if (!day || !Array.isArray(events) || !events.length) return [];
  return occurrences(events, day, addDays(day, 1)).map((o) => ({ key: o.key, title: o.event.title, date: coverDate(dayOf(o.start)) }));
}

/** The folder's own name, for a cover without an event. */
export function folderName(dir) {
  return String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
}

/**
 * The title and date a new cover starts with.
 * → { choices, index (the preselected choice, -1 when none), title, date }
 * One event → its title and date; several → the first by start time (the others stay selectable); none → the folder's
 * name and the photo's day.
 */
export function defaultCover({ events = [], day = '', folder = '' } = {}) {
  const choices = eventChoices(events, day);
  if (choices.length) return { choices, index: 0, title: choices[0].title, date: choices[0].date };
  return { choices: [], index: -1, title: folderName(folder), date: coverDate(day) };
}

/**
 * Where the text goes. `measure(text, sizePx, font)` → width in px. The title is fitted in at most two lines (shrinks
 * from the chosen size down to TITLE_MIN), the date sits on the line under it, the block stays centred and is placed
 * at the top, the middle or the bottom.
 * → { title: { lines, size, font }, date: { text, size, font } | null, items: [{ text, x, y (line centre), size, font }] }
 */
export function layoutCover({ title = '', date = '', style = DEFAULT_TEXT_STYLE, measure }) {
  const st = cleanTextStyle(style);
  const maxSize = TITLE_SIZES[st.size];
  const zone = { w: TEXT_WIDTH, h: COVER_SIZE * 0.4, minSize: TITLE_MIN, maxSize, maxLines: 2, lineHeight: 1.12, case: 'none' };
  const fit = fitText(title, zone, (s, size) => measure(s, size, TITLE_FONT));
  const lines = fit.lines || [];
  const tSize = lines.length ? fit.size : 0;
  const text = String(date ?? '').replace(/\s+/g, ' ').trim();
  let dSize = text ? Math.max(18, Math.round(maxSize * 0.4)) : 0;
  while (dSize > 16 && measure(text, dSize, DATE_FONT) > TEXT_WIDTH) dSize--;
  const lineH = tSize * 1.12;
  const titleH = lines.length * lineH;
  const dateH = dSize * 1.2;
  const gap = lines.length && text ? Math.round(dSize * 0.5) : 0;
  const block = titleH + gap + dateH;
  const top = st.pos === 'top' ? TEXT_MARGIN : st.pos === 'middle' ? (COVER_SIZE - block) / 2 : COVER_SIZE - TEXT_MARGIN - block;
  const x = COVER_SIZE / 2;
  const items = lines.map((l, i) => ({ text: l, x, y: top + lineH * (i + 0.5), size: tSize, font: TITLE_FONT }));
  if (text) items.push({ text, x, y: top + titleH + gap + dateH / 2, size: dSize, font: DATE_FONT });
  return { title: { lines, size: tSize, font: TITLE_FONT, fits: fit.fits !== false }, date: text ? { text, size: dSize, font: DATE_FONT } : null, items };
}

/** "Album cover.jpg", or "Album cover (2).jpg" … when a file of that name (any case) is already in `existing` (names or paths). */
export function nextCoverName(existing = []) {
  const taken = new Set(existing.map((p) => String(p).split(/[\\/]/).pop().toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `${COVER_NAME}${n > 1 ? ` (${n})` : ''}.jpg`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
