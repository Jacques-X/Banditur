// A rough size of one output JPEG, shown next to the quality slider. Starting values, not measured: a 3:2 picture
// at `maxDim` px on its long side (0 = the original, taken as 6000 px), and bytes per pixel rising steeply with quality.
export const ORIGINAL_LONG_SIDE = 6000;

/** Bytes per pixel of a JPEG at this quality (60–95). */
export function bytesPerPixel(quality) {
  const q = Math.min(100, Math.max(1, Number(quality) || 85)) / 100;
  return 0.05 + 0.4 * q ** 3;
}

/** Megabytes of one output photo (decimal MB, one decimal), or null when the inputs are not numbers. */
export function estimateMB(quality, maxDim) {
  const m = Number(maxDim);
  if (!Number.isFinite(m)) return null;
  const long = m > 0 ? m : ORIGINAL_LONG_SIDE;
  const pixels = long * (long * 2) / 3; // 3:2
  return Math.round((pixels * bytesPerPixel(quality)) / 1e5) / 10;
}
