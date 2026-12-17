// Resumable chunked uploads to the kazin server media library (Uploads tag:
// /v1/admin/media/uploads). Plain JS, injectable fetch, no runes, so the node tests
// can drive it with a mocked fetch. Flow: start (fresh Idempotency-Key and requestId,
// the uploadId is stored so an interrupted upload resumes through the state endpoint)
// → send the parts (numbered from 0) → complete → abort on cancel (nothing stays stored).
// Small non-video files (≤ ONE_SHOT_MAX_BYTES) skip the parts protocol and go up in one
// multipart request to /v1/admin/media (uploadOneShot). Images come back as a media item
// (public `url`); video/PDF/zip come back as a stored file (`downloadUrl`).
// See README → Technical reference and DECISIONS.md.

import { request, baseUrl, token, ApiError, reportUnauthorized } from './client.js';

/** The types a chunked upload accepts and the kind each one is (mirror of the server's schema). */
export const UPLOAD_CONTENT_KINDS = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
};

export const kindOf = (contentType) => UPLOAD_CONTENT_KINDS[String(contentType || '')] || null;

// The whole file is read into memory and hashed in one piece, so the app refuses larger files until the upload streams.
export const MAX_IN_MEMORY_BYTES = 512 * 1024 * 1024;

// The server takes a single multipart request up to this size (spec 2.8 "In one go"); videos and
// anything bigger go through the resumable parts protocol ("In parts").
export const ONE_SHOT_MAX_BYTES = 90 * 1024 * 1024;

/** True when a file exceeds MAX_IN_MEMORY_BYTES. */
export const uploadTooLarge = (size) => size > MAX_IN_MEMORY_BYTES;

/** The server's defaults (apps/api reads MEDIA_MAX_BYTES, UPLOAD_CHUNK_BYTES, …). */
export const DEFAULT_LIMITS = {
  chunkSize: 50 * 1024 * 1024,
  imageMaxBytes: 10 * 1024 * 1024,
  videoMaxBytes: 2 * 1024 * 1024 * 1024,
  fileMaxBytes: 200 * 1024 * 1024,   // PDFs and watermark packs
};

/** Number of parts a size needs at a chunk size, and the exact size part `n` (0-based,
 *  the last is totalParts - 1) must have. */
export const totalParts = (size, chunkSize) => Math.ceil(size / chunkSize);
export const partSize = (n, size, chunkSize) =>
  n < totalParts(size, chunkSize) - 1 ? chunkSize : size - (totalParts(size, chunkSize) - 1) * chunkSize;

/** Lowercase hex sha256 of the whole file (the server requires it on start). */
export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const urlFor = (path) => `${baseUrl().replace(/\/+$/, '')}${String(path).startsWith('/') ? path : `/${path}`}`;

/** A non-2xx answer becomes an ApiError from the {error:{code,message,fields}} envelope. */
async function asApiError(res) {
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  const err = (data && data.error) || {};
  const raw = res.headers?.get?.('retry-after');
  const retryAfter = raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
  return new ApiError(res.status, err.code, err.message, err.fields, retryAfter);
}

/** GET the upload limits. Best-effort: a failure falls back to DEFAULT_LIMITS. uploadFile does
 *  not call this — it checks sizes against DEFAULT_LIMITS directly. */
export async function readLimits(opts = {}) {
  try {
    const res = await request('GET', '/v1/admin/media/uploads/limits', opts);
    return { ...DEFAULT_LIMITS, ...(res && typeof res === 'object' ? res : {}) };
  } catch {
    return { ...DEFAULT_LIMITS };
  }
}

/** A fresh uuid string (crypto.randomUUID when available, the manual fallback otherwise). */
function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** POST /v1/admin/media/uploads — announce a file. A fresh Idempotency-Key and requestId per call. */
export async function startUpload({ filename, contentType, size, sha256 }, opts = {}) {
  return request('POST', '/v1/admin/media/uploads', {
    body: { filename, contentType, size, sha256, requestId: newRequestId() }, idempotent: true, ...opts,
  });
}

/** GET /v1/admin/media/uploads/:uploadId — the resume state (parts the server already has). */
export async function uploadState(uploadId, opts = {}) {
  return request('GET', `/v1/admin/media/uploads/${encodeURIComponent(uploadId)}`, opts);
}

/**
 * PUT one part: the raw bytes as application/octet-stream (the client's request() only
 * sends JSON, so this route gets its own fetch; auth and the base URL come from client.js).
 */
export async function sendPart(uploadId, n, bytes, opts = {}) {
  const { fetchImpl, signal } = opts;
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') throw new ApiError(0, 'network', 'fetch mhux disponibbli');
  const headers = { 'Content-Type': 'application/octet-stream' };
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await doFetch(urlFor(`/v1/admin/media/uploads/${encodeURIComponent(uploadId)}/parts/${n}`),
    { method: 'PUT', headers, body: bytes, signal });
  if (!res.ok) reportUnauthorized(res.status, '/v1/admin/media/uploads');
  if (!res.ok) throw await asApiError(res);
  return res.json().catch(() => null);
}

/** POST /v1/admin/media/uploads/:uploadId/complete — assemble and store; returns the media item or stored file. */
export async function completeUpload(uploadId, opts = {}) {
  return request('POST', `/v1/admin/media/uploads/${encodeURIComponent(uploadId)}/complete`, opts);
}

/** DELETE /v1/admin/media/uploads/:uploadId — abort; the parts received so far go away. */
export async function abortUpload(uploadId, opts = {}) {
  return request('DELETE', `/v1/admin/media/uploads/${encodeURIComponent(uploadId)}`, opts);
}

/**
 * POST /v1/admin/media in ONE multipart request (spec 2.8 "In one go"): no start/parts/complete.
 * The multipart boundary is set by fetch, never by hand. A non-2xx answer throws an ApiError.
 * → the same result shape as the chunked uploadFile ({ uploadId: '', kind, url, id, filename,
 *   contentType, bytes, width, height }), taking the media record from `response.media` when present.
 */
export async function uploadOneShot({ name, contentType, bytes, fetchImpl, signal }) {
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') throw new ApiError(0, 'network', 'fetch mhux disponibbli');
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: contentType }), name);
  const headers = {};
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await doFetch(urlFor('/v1/admin/media'), { method: 'POST', headers, body: fd, signal });
  if (!res.ok) reportUnauthorized(res.status, '/v1/admin/media');
  if (!res.ok) throw await asApiError(res);
  const data = await res.json().catch(() => null);
  const media = data?.media ?? data ?? {};
  return {
    uploadId: '',
    kind: kindOf(contentType),
    url: media?.url ?? '',
    id: media?.id ?? '',
    filename: name,
    contentType,
    bytes: bytes.byteLength,
    width: media?.width ?? null,
    height: media?.height ?? null,
  };
}

/**
 * The whole upload, resumable:
 *   uploadFile({ name, contentType, bytes, path = '', onProgress, signal, fetchImpl, persist })
 * `persist` is { load(), save(state), clear() } (or null); the stored state lets an interrupted
 * upload resume after a restart — the state endpoint says which parts the server already has.
 * `path` is only remembered for the UI to re-read the file on resume. On abort (signal) the
 * server upload is deleted and the stored state cleared, so nothing stays. On completion the
 * state is cleared. → { uploadId, kind, url, id, filename, contentType, bytes, width, height }
 * (`url` is the media's public address for images, the stored file's downloadUrl otherwise).
 */
export async function uploadFile({ name, contentType, bytes, path = '', onProgress = null, signal, fetchImpl, persist = null }) {
  const filename = String(name || '').trim();
  if (!filename) throw new ApiError(400, 'bad_request', 'filename huwa meħtieġ', { filename: 'required' });
  const kind = kindOf(contentType);
  if (!kind) throw new ApiError(400, 'bad_request', `contentType mhux accettat: ${contentType}`, { contentType: 'unsupported' });
  const size = bytes.byteLength;
  if (uploadTooLarge(size)) throw new ApiError(413, 'too_large', 'too large', { size: 'too_large', max: MAX_IN_MEMORY_BYTES });
  if (size < 1) throw new ApiError(400, 'bad_request', 'fajl vojt', { size: 'empty' });

  const max = DEFAULT_LIMITS[`${kind}MaxBytes`] ?? DEFAULT_LIMITS.fileMaxBytes;
  if (size > max) throw new ApiError(413, 'too_large', 'too large', { size: 'too_large', max });

  const sha256 = await sha256Hex(bytes);

  // Spec 2.8: a non-video file up to ONE_SHOT_MAX_BYTES goes up in one multipart request
  // (images are already capped at DEFAULT_LIMITS.imageMaxBytes); videos and anything bigger
  // keep the resumable parts protocol below.
  if (kind !== 'video' && size <= ONE_SHOT_MAX_BYTES) {
    return uploadOneShot({ name: filename, contentType, bytes, fetchImpl, signal });
  }

  // A stored state resumes only when it describes this exact file.
  let state = persist?.load?.() ?? null;
  if (state && !(state.filename === filename && state.contentType === contentType && state.size === size && state.sha256 === sha256)) {
    state = null;
    persist?.clear?.();
  }
  if (state) {
    try {
      const st = await uploadState(state.uploadId, { fetchImpl, signal });
      if (st?.status === 'completed') { state = null; persist?.clear?.(); }   // finished before the result was kept: start over (the server dedupes)
      else {
        state.chunkSize = st.chunkSize || state.chunkSize;
        state.totalParts = st.totalParts || state.totalParts;
        state.sent = Array.isArray(st.parts) ? st.parts.map(Number).filter(Number.isInteger) : [];
      }
    } catch (e) {
      if (e?.status === 404) { state = null; persist?.clear?.(); }   // expired or aborted: start fresh
      else throw e;
    }
  }

  if (!state) {
    const started = await startUpload({ filename, contentType, size, sha256 }, { fetchImpl, signal });
    state = {
      uploadId: started.uploadId, filename, contentType, size, sha256, path,
      chunkSize: started.chunkSize || DEFAULT_LIMITS.chunkSize,
      totalParts: started.totalParts || totalParts(size, started.chunkSize || DEFAULT_LIMITS.chunkSize),
      sent: [],
    };
    persist?.save?.({ ...state });
  }

  const { uploadId, chunkSize, totalParts: parts } = state;
  let done = 0;
  for (const n of state.sent) done += partSize(n, size, chunkSize);
  onProgress?.(done, size);

  try {
    for (let n = 0; n < parts; n++) {
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      if (state.sent.includes(n)) continue;
      const ps = partSize(n, size, chunkSize);
      await sendPart(uploadId, n, bytes.subarray(n * chunkSize, n * chunkSize + ps), { fetchImpl, signal });
      state.sent.push(n);
      persist?.save?.({ ...state });
      done += ps;
      onProgress?.(done, size);
    }
    const result = await completeUpload(uploadId, { fetchImpl, signal });
    persist?.clear?.();
    const stored = result?.kind === 'file' ? result.file : result?.media;
    return {
      uploadId, kind: result?.kind ?? kind,
      url: stored?.url ?? stored?.downloadUrl ?? '',
      id: stored?.id ?? '',
      filename, contentType, bytes: size,
      width: result?.media?.width ?? null, height: result?.media?.height ?? null,
    };
  } catch (e) {
    if (signal?.aborted || e?.name === 'AbortError') {
      // Cancelled: the server upload goes away and nothing stays stored.
      await abortUpload(uploadId, { fetchImpl }).catch(() => {});
      persist?.clear?.();
      throw e;
    }
    if (e?.status === 400 || e?.status === 413) {
      // A size/sha mismatch or a too-large part: the server discarded the upload — clear the stored state too.
      await abortUpload(uploadId, { fetchImpl }).catch(() => {});
      persist?.clear?.();
    }
    throw e;
  }
}
