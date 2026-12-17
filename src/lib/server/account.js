// Staff account surface: password change, API keys, and a server health probe. Pure functions
// taking the client's `request` as the first argument (see client.js), so the node tests drive
// them with a fake. `request(method, path, opts)` → parsed JSON or throws ApiError.

import { SIGNUP_RULES } from './session.js';

/** POST /v1/admin/auth/password with the current and the new password. → the server's answer. */
export async function changePassword(request, { current, next }) {
  return request('POST', '/v1/admin/auth/password', { body: { current, new: next } });
}

/** Field problems for the change-password form → { current?, next?, confirm? }; empty = fine.
 *  Same length limits as SIGNUP_RULES (12–256). */
export function validatePasswordChange({ current, next, confirm }) {
  const out = {};
  if (!String(current ?? '').trim()) out.current = 'required';
  const pw = String(next ?? '');
  if (pw.length < SIGNUP_RULES.passwordMin || pw.length > SIGNUP_RULES.passwordMax) out.next = 'bad';
  else if (pw === String(current ?? '')) out.next = 'same';
  else if (pw !== String(confirm ?? '')) out.confirm = 'mismatch';
  return out;
}

/** GET /v1/admin/keys → an array of key entries. The shape is undocumented: an array answer is
 *  used as is, `{keys: [...]}` gives its list, anything else is []. Entries pass through unchanged. */
export async function listKeys(request) {
  const res = await request('GET', '/v1/admin/keys');
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.keys)) return res.keys;
  return [];
}

/** DELETE /v1/admin/keys/:id (the id URL-encoded). → the server's answer. */
export async function revokeKey(request, id) {
  return request('DELETE', `/v1/admin/keys/${encodeURIComponent(String(id))}`);
}

/** GET /health then GET /ready, in turn. → { ok: true, version } when both answer (version from
 *  /health, '' when absent); { ok: false, version: '' } when either throws. Never throws. */
export async function checkServer(request) {
  try {
    const health = await request('GET', '/health');
    await request('GET', '/ready');
    return { ok: true, version: health?.version ? String(health.version) : '' };
  } catch {
    return { ok: false, version: '' };
  }
}
