// Sending a file to the server's media library (2026-12-08, backend's protocol):
//  · one go — `POST /v1/admin/media` (multipart `file`) for images (≤ 10 MB) and anything else under 90 MB that is not a video;
//  · in parts — videos and any file over 90 MB: `POST /v1/admin/media/uploads {filename, contentType, size, sha256, requestId}`
//    → `{uploadId, chunkSize}` (50 MB); `PUT …/uploads/{id}/parts/{n}` raw bytes, n from 0; `GET …/uploads/{id}` → the parts
//    received (so an interrupted upload resumes); `POST …/uploads/{id}/complete` checks the sha256 and returns the media
//    record; `DELETE …/uploads/{id}` cancels (unfinished uploads expire after 24 h).
// The requestId is made from the file's sha256, name and size, so picking the same file again after a crash or restart
// finds the same upload and sends only what is missing. Limits (settings on the server): image 10 MB, PDF 200 MB, video 2 GB.
import { sha256Blob } from './sha256.js';

export const ONE_GO_MAX = 90 * 1024 * 1024;
export const LIMITS = { image: 10 * 1024 * 1024, pdf: 200 * 1024 * 1024, video: 2 * 1024 ** 3 };
const M = '/v1/admin/media';

export const kindOf = (type = '') => (type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type === 'application/pdf' ? 'pdf' : 'other');
/** Does this file go up in parts? Videos always; anything else only over 90 MB. */
export const needsParts = (file) => kindOf(file.type) === 'video' || file.size > ONE_GO_MAX;
/** A problem with the file before anything is sent ('' when fine). */
export function fileProblem(file) {
  const kind = kindOf(file.type);
  if (kind === 'other') return 'Biss stampi, videos u PDFs.';
  if (file.size > (LIMITS[kind] ?? 0)) return kind === 'image' ? 'L-istampa hija kbira wisq (massimu 10 MB).' : kind === 'video' ? 'Il-video huwa kbir wisq (massimu 2 GB).' : 'Il-PDF huwa kbir wisq (massimu 200 MB).';
  return '';
}
const requestIdOf = (sha, file) => `${sha.slice(0, 32)}-${file.size}-${file.name}`.slice(0, 120);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Upload `file` through `client` (api.js createClient) and resolve to the media record.
 * onProgress(0..1); `signal` (AbortSignal) cancels and deletes the unfinished upload.
 */
export async function uploadFile(client, file, { onProgress, signal, retries = 3, wait = sleep } = {}) {
  const problem = fileProblem(file);
  if (problem) throw Object.assign(new Error(problem), { status: file.size ? 413 : 400, code: 'too_large' });
  if (!needsParts(file)) {
    const fd = new FormData();
    fd.append('file', file);
    const rec = await client.request({ method: 'POST', path: M, body: fd });
    onProgress?.(1);
    return rec;
  }
  const sha256 = await sha256Blob(file, { onProgress: (p) => onProgress?.(p * 0.1) });      // hashing is the first tenth
  const up = await client.request({ method: 'POST', path: `${M}/uploads`, body: { filename: file.name, contentType: file.type, size: file.size, sha256, requestId: requestIdOf(sha256, file) } });
  const { uploadId, chunkSize } = up;
  const base = `${M}/uploads/${encodeURIComponent(uploadId)}`;
  try {
    const status = await client.request({ path: base });
    const have = new Set(status.parts ?? []);
    const count = Math.ceil(file.size / chunkSize);
    for (let n = 0; n < count; n++) {
      if (signal?.aborted) throw Object.assign(new Error('Ikkanċellat.'), { code: 'aborted' });
      if (!have.has(n)) {
        const bytes = file.slice(n * chunkSize, Math.min(file.size, (n + 1) * chunkSize));
        for (let attempt = 0; ; attempt++) {
          try { await client.request({ method: 'PUT', path: `${base}/parts/${n}`, body: bytes }); break; }
          catch (e) { if (attempt >= retries || (e.status && e.status < 500 && e.status !== 429)) throw e; await wait(500 * 2 ** attempt); }
        }
      }
      onProgress?.(0.1 + 0.9 * ((n + 1) / count));
    }
    return await client.request({ method: 'POST', path: `${base}/complete` });
  } catch (e) {
    if (e.code === 'aborted') { try { await client.request({ method: 'DELETE', path: base }); } catch { /* it expires in 24 h */ } }
    throw e;
  }
}
