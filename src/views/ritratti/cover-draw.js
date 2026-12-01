// Ritratti album cover: drawing it on a canvas. The preview and the saved JPEG both come from drawCover(), so what you
// see is what is written: the photo with its own Dawl / Sħana / Kuntrast (pixel LUTs from the same 65-point tables the grid
// and the export use, not a CSS filter), then the fixed overlay, then the title and the date.
import { photoRect } from '../../postmaker/model.js';
import { lookTables, lutsFromTables, applyLuts, isNeutralLook } from './cull.js';
import { COVER_SIZE, TITLE_FONT, DATE_FONT, layoutCover } from './cover.js';
import { ensureFonts } from '../../subtitles/preview.js';

const fontCss = (family, size) => `${size}px "${family}", "Helvetica Neue", Arial, sans-serif`;

/** Make sure the two bundled fonts are ready before measuring or drawing text. */
export async function loadCoverFonts() {
  if (typeof document === 'undefined' || !document.fonts) return;
  ensureFonts(); // the @font-face rules may not be on the page yet (they are added by the captions editor / Posts)
  await Promise.all([TITLE_FONT, DATE_FONT].map((f) => document.fonts.load(fontCss(f, 40)).catch(() => {})));
}

/**
 * ctx: a 1080 × 1080 canvas context.
 * photo: { bitmap, w, h, state: { zoom, cx, cy } } or null; look: { k, warm, contrast };
 * overlay: an image or null; text: { title, date, style }.
 * Returns the text layout (so the screen can say when the title had to shrink).
 */
export function drawCover(ctx, { photo = null, look = {}, overlay = null, text = {} }) {
  const S = COVER_SIZE;
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = '#16141a';
  ctx.fillRect(0, 0, S, S);
  if (photo) {
    const r = photoRect(photo.w, photo.h, photo.state, S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo.bitmap, r.left, r.top, r.w, r.h);
    // The photo always covers the whole square, so the whole canvas is photo at this point.
    if (!isNeutralLook(look)) {
      const px = ctx.getImageData(0, 0, S, S);
      applyLuts(px.data, lutsFromTables(lookTables(look)));
      ctx.putImageData(px, 0, 0);
    }
  }
  if (overlay) ctx.drawImage(overlay, 0, 0, S, S);
  const measure = (s, size, font) => { ctx.font = fontCss(font, size); return ctx.measureText(s).width; };
  const layout = layoutCover({ title: text.title, date: text.date, style: text.style, measure });
  ctx.save();
  ctx.fillStyle = text.style?.color || '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const it of layout.items) {
    ctx.font = fontCss(it.font, it.size);
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = it.size * 0.16;
    ctx.shadowOffsetY = it.size * 0.04;
    ctx.fillText(it.text, it.x, it.y);
  }
  ctx.restore();
  return layout;
}

