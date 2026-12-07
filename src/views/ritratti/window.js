// Ritratti grid windowing, in pure code: with thousands of photos only the rows near the viewport are in the DOM.
// The columns come from the grid's width (not from the browser's layout), so the same numbers place the cells, size the
// spacers and let the keyboard scroll to a cell that is not rendered. CullGrid.svelte sets exactly these columns and heights.

export const CELL_MIN = 140;   // narrowest cell, as the old `minmax(140px, 1fr)`
export const GAP = 10;
export const PAD = 2;          // padding of the scroll area
export const CELL_PAD = 4;     // padding inside a cell
export const NAME_H = 16;      // the file-name line
export const OVERSCAN_ROWS = 3; // rows kept above and below the viewport, so a fast scroll does not show blanks

/**
 * Columns and sizes for a scroll area `width` px wide (its content box, without the scrollbar).
 * → { cols, cellW, boxH, rowH }; the thumbnail box keeps the 3:2 shape.
 */
export function gridLayout(width, { min = CELL_MIN, gap = GAP, pad = PAD } = {}) {
  const inner = Math.max(0, width - pad * 2);
  const cols = Math.max(1, Math.floor((inner + gap) / (min + gap)));
  const cellW = Math.max(1, (inner - gap * (cols - 1)) / cols);
  const boxH = Math.max(1, ((cellW - CELL_PAD * 2) * 2) / 3);
  const rowH = Math.ceil(CELL_PAD * 2 + boxH + CELL_PAD + NAME_H);
  return { cols, cellW, boxH, rowH };
}

/**
 * The slice of `count` cells to render for a scroll position.
 * → { first, last (exclusive), padTop, padBottom }: spacer heights stand in for the rows left out.
 */
export function windowRange(count, { cols, rowH }, scrollTop, viewH, { gap = GAP, pad = PAD, overscan = OVERSCAN_ROWS } = {}) {
  if (count <= 0) return { first: 0, last: 0, padTop: 0, padBottom: 0 };
  const stride = rowH + gap;
  const rows = Math.ceil(count / cols);
  const top = Math.max(0, scrollTop - pad);
  const firstRow = Math.min(rows - 1, Math.max(0, Math.floor(top / stride) - overscan));
  const lastRow = Math.min(rows, Math.ceil((top + Math.max(0, viewH)) / stride) + overscan); // exclusive
  const endRow = Math.max(firstRow + 1, lastRow);
  return {
    first: firstRow * cols,
    last: Math.min(count, endRow * cols),
    padTop: firstRow * stride,
    padBottom: Math.max(0, (rows - endRow) * stride),
  };
}

/** The scrollTop that brings the cell at position `pos` fully into view, or `null` when it already is. */
export function scrollToCell(pos, { cols, rowH }, scrollTop, viewH, { gap = GAP, pad = PAD } = {}) {
  if (pos < 0) return null;
  const stride = rowH + gap;
  const top = pad + Math.floor(pos / cols) * stride;
  const bottom = top + rowH;
  if (top < scrollTop) return top - pad;
  if (bottom > scrollTop + viewH) return bottom + pad - viewH;
  return null;
}

/** Looks (keyed by `keyOf`) used by the cells in [first, last) plus `extra` positions: one SVG filter per distinct one. */
export function distinctLooks(order, first, last, lookOf, keyOf, isNeutral, extra = []) {
  const m = new Map();
  const add = (i) => { if (i == null || i < 0) return; const l = lookOf(i); if (!isNeutral(l)) m.set(keyOf(l), l); };
  for (let p = first; p < last; p++) add(order[p]);
  for (const i of extra) add(i);
  return m;
}
