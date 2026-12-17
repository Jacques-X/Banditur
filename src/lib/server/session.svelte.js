// Reactive sign-in state for the server (Svelte 5 runes). The pure state machine is in
// session.js; this wires it to `server` ($state), the client (localStorage token) and toasts.
// Settings reads `server`; App.svelte calls restore() and meta() at start-up. Every failure
// degrades gracefully (a Maltese message in `server.error`, never a crash).

import { request, token, setToken, setOnUnauthorized } from './client.js';
import { attemptLogin, attemptRegister, validateSignup, SIGNUP, restoreState, signOutState, needsUpdate as semverNeedsUpdate, OUTCOME } from './session.js';
import { app, toast } from '../app.svelte.js';
import { getVersion } from '../tauri.js';
import { SERVER, serverError } from '../../strings.js';
import { isWindows } from '../platform.js';

export const server = $state({
  signedIn: false,
  user: null,                       // GET /v1/admin/auth/me: { id, username, displayName, access, mustChangePassword }
  status: 'signed-out',             // 'signed-out' | 'signed-in' | 'pending' | 'rejected' | 'disabled' | 'error'
  totpPrompt: false,                // show the 6-digit code field (401 two_factor_required)
  error: '',                        // last Maltese failure message (locked, rate-limit, unauthorized, network)
  meta: null,                       // GET /v1/meta: { apiVersion, minimumAppVersion }
  needsUpdate: false,               // minimumAppVersion > app version
  busy: false,
});

/** The device label the key list shows (the API requires a non-empty `device`). */
function deviceLabel() {
  return `Banditur · ${isWindows() ? 'Windows' : 'Mac'}`;
}

function clearSignIn() {
  server.signedIn = false;
  server.user = null;
  server.totpPrompt = false;
}

function fail(message) {
  clearSignIn();
  server.status = 'error';
  server.error = message;
}

function applyOutcome(res) {
  switch (res.outcome) {
    case OUTCOME.SIGNED_IN:
      setToken(res.key);
      server.signedIn = true;
      server.user = res.user;
      server.status = 'signed-in';
      server.totpPrompt = false;
      server.error = '';
      break;
    case OUTCOME.TOTP:
      server.totpPrompt = true;
      server.status = 'error';
      server.error = serverError(res.error);
      break;
    case OUTCOME.PENDING:
      clearSignIn();
      server.status = 'pending';
      server.error = SERVER.pending;
      break;
    case OUTCOME.REJECTED:
      clearSignIn();
      server.status = 'rejected';
      server.error = SERVER.rejected;
      break;
    case OUTCOME.DISABLED:
      clearSignIn();
      server.status = 'disabled';
      server.error = SERVER.disabled;
      break;
    default: // locked, rate-limited, unauthorized, network, anything else
      fail(serverError(res.error));
      break;
  }
}

// A 401 outside the auth routes: the session is gone; clear it locally (the server logout
// is best-effort here, the request itself already failed).
setOnUnauthorized(() => {
  if (!server.signedIn) return;
  setToken(null);
  clearSignIn();
  server.status = 'error';
  server.error = SERVER.session_expired;
});

/** Sign in. `totp` is the 6-digit code when the account has two-factor on. */
export async function signIn(username, password, totp) {
  if (server.busy) return null;
  server.busy = true;
  server.error = '';
  try {
    const res = await attemptLogin(request, { username, password, totp, device: deviceLabel() });
    applyOutcome(res);
    if (res.outcome === OUTCOME.SIGNED_IN) meta().catch(() => {});   // the server's meta is read only once signed in
    return res;
  } finally {
    server.busy = false;
  }
}

/** Create an account from the app. Success leaves it waiting for an administrator (status 'pending',
 *  no key, nobody signed in). → { ok, fields } (`fields`: the problem inputs, client or server side). */
export async function signUp({ username, displayName, password, confirm }) {
  if (server.busy) return { ok: false, fields: {} };
  const local = validateSignup({ username, displayName, password, confirm });
  if (Object.keys(local).length) { server.error = SERVER.signup_check; return { ok: false, fields: local }; }
  server.busy = true;
  server.error = '';
  try {
    const res = await attemptRegister(request, { username, displayName, password, device: deviceLabel() });
    if (res.outcome === SIGNUP.PENDING) {
      clearSignIn();
      server.status = 'pending';
      server.error = '';
      return { ok: true, fields: {} };
    }
    server.error = res.outcome === SIGNUP.INVALID ? SERVER.signup_check
      : res.error?.code === 'rate_limited' ? SERVER.signup_rate : serverError(res.error);
    return { ok: false, fields: res.fields || {} };
  } finally {
    server.busy = false;
  }
}

/** From the "waiting for approval" notice back to the sign-in form. */
export function backToSignIn() {
  server.status = 'signed-out';
  server.error = '';
}

/** Sign out (best-effort logout), then clear the local token. */
export async function signOut() {
  await signOutState(request);
  setToken(null);
  clearSignIn();
  server.status = 'signed-out';
  server.error = '';
}

/** On start-up: with a stored token, GET /v1/admin/auth/me; a 401 clears it. */
export async function restore() {
  const res = await restoreState(request, token());
  if (res.cleared) setToken(null);
  if (res.signedIn) {
    server.signedIn = true;
    server.user = res.user;
    server.status = 'signed-in';
    server.error = '';
  } else {
    clearSignIn();
    server.status = 'signed-out';
    if (res.error) server.error = serverError(res.error);
  }
  return res;
}

let needsUpdateToasted = false; // the "app too old" notice is shown once per launch

/** GET /v1/meta; expose needsUpdate and show the notice once (never auto-download). */
export async function meta() {
  try {
    const m = await request('GET', '/v1/meta');
    server.meta = m;
    const v = app.version || (await getVersion().catch(() => ''));
    server.needsUpdate = semverNeedsUpdate(m, v);
    if (server.needsUpdate && !needsUpdateToasted) {
      needsUpdateToasted = true;
      toast(SERVER.needs_update(m?.minimumAppVersion), 'warn');
    }
    return m;
  } catch {
    server.meta = null;
    server.needsUpdate = false;
    return null;
  }
}
