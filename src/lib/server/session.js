// The server sign-in state machine, pure and dependency-free so the node tests can drive it
// with a mocked fetch. The reactive wrapper (runes `$state`, toasts, the Settings card) is in
// session.svelte.js. `request` here is the client's request function; every answer is turned
// into one outcome the wrapper maps onto `server.status`.

/** Outcomes of a sign-in attempt. `error` carries the ApiError (or a network failure). */
export const OUTCOME = {
  SIGNED_IN: 'signed-in',
  TOTP: 'totp',               // 401 two_factor_required: ask for the code, then re-submit
  PENDING: 'pending',         // 403 pending_approval
  REJECTED: 'rejected',       // 403 account_rejected
  DISABLED: 'disabled',       // 403 account_disabled
  LOCKED: 'locked',           // 423
  RATE_LIMITED: 'rate-limited', // 429
  UNAUTHORIZED: 'unauthorized', // 401 unauthorized (wrong username/password)
  ERROR: 'error',             // network or anything else
};

/** Run one sign-in. `creds = {username, password, totp?, device}`. → { outcome, user?, key?, retryAfter?, error? } */
export async function attemptLogin(request, creds) {
  const { username, password, totp, device } = creds || {};
  const body = { username, password, device };
  if (totp) body.totp = String(totp);
  try {
    const res = await request('POST', '/v1/admin/auth/login', { body });
    return { outcome: OUTCOME.SIGNED_IN, user: res?.user ?? null, key: res?.key ?? null };
  } catch (e) {
    const code = e?.code ?? '';
    switch (code) {
      case 'two_factor_required': return { outcome: OUTCOME.TOTP, error: e };
      case 'pending_approval': return { outcome: OUTCOME.PENDING, error: e };
      case 'account_rejected': return { outcome: OUTCOME.REJECTED, error: e };
      case 'account_disabled': return { outcome: OUTCOME.DISABLED, error: e };
      case 'locked': return { outcome: OUTCOME.LOCKED, retryAfter: e?.retryAfter ?? null, error: e };
      case 'rate_limited': return { outcome: OUTCOME.RATE_LIMITED, retryAfter: e?.retryAfter ?? null, error: e };
      case 'unauthorized': return { outcome: OUTCOME.UNAUTHORIZED, error: e };
      default: return { outcome: OUTCOME.ERROR, error: e };
    }
  }
}

/** Sign-up rules the server confirmed (spec 2.1): checked in the app first, the server decides. */
export const SIGNUP_RULES = { usernameMin: 3, usernameMax: 40, usernameChars: /^[a-z0-9._-]+$/, passwordMin: 12, passwordMax: 256 };

/** Field problems for a sign-up form → { username?, displayName?, password?, confirm? } ('bad' / 'mismatch'); empty = fine. */
export function validateSignup({ username, displayName, password, confirm }) {
  const out = {};
  const u = String(username ?? '').trim();
  if (u.length < SIGNUP_RULES.usernameMin || u.length > SIGNUP_RULES.usernameMax || !SIGNUP_RULES.usernameChars.test(u)) out.username = 'bad';
  if (!String(displayName ?? '').trim()) out.displayName = 'bad';
  const pw = String(password ?? '');
  if (pw.length < SIGNUP_RULES.passwordMin || pw.length > SIGNUP_RULES.passwordMax) out.password = 'bad';
  else if (pw !== String(confirm ?? '')) out.confirm = 'mismatch';
  return out;
}

/** Outcomes of a sign-up. The account never gets a key here: it waits for an administrator. */
export const SIGNUP = { PENDING: 'pending', INVALID: 'invalid', ERROR: 'error' };

/** POST /v1/admin/auth/register → { outcome, fields?, error? }. 202 {status:'pending'} is the only success. */
export async function attemptRegister(request, { username, displayName, password, device }) {
  try {
    await request('POST', '/v1/admin/auth/register', {
      body: { username: String(username).trim(), displayName: String(displayName).trim(), password, device },
    });
    return { outcome: SIGNUP.PENDING };
  } catch (e) {
    if (e?.status === 400) return { outcome: SIGNUP.INVALID, fields: e.fields || {}, error: e };
    return { outcome: SIGNUP.ERROR, error: e };
  }
}

/**
 * Restore a stored session. With a token, GET /v1/admin/auth/me; a 401 clears the token.
 * `token` is the stored session token (null → nothing to restore). → { signedIn, user?, cleared? }
 */
export async function restoreState(request, token) {
  if (!token) return { signedIn: false };
  try {
    const me = await request('GET', '/v1/admin/auth/me');
    return { signedIn: true, user: me ?? null };
  } catch (e) {
    if (e?.status === 401) return { signedIn: false, cleared: true };
    return { signedIn: false, error: e };
  }
}

/** Sign out best-effort: POST /v1/admin/auth/logout, ignoring any failure. */
export async function signOutState(request) {
  try { await request('POST', '/v1/admin/auth/logout', {}); } catch { /* best effort */ }
}

/** Semver compare on the numeric parts (pre-release/build suffixes ignored). a<b → -1, a>b → 1. */
export function compareSemver(a, b) {
  const pa = String(a ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0, db = pb[i] || 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

/** True when the server needs a newer app than we have (`minimumAppVersion` > app version). */
export function needsUpdate(meta, appVersion) {
  const min = meta?.minimumAppVersion;
  if (!min) return false;
  return compareSemver(min, appVersion ?? '') > 0;
}
