// The app-wide account: one server and one staff sign-in shared by every server-backed page (Website now; Screen
// and Kalendarju later). The server owns the accounts; the app only keeps the address and the key it hands out.
// Optional: the local tools never need it, and everything keeps working signed out or offline.
import { createClient, readServerUrl, writeServerUrl, readSession, writeSession, onSessionEnd } from '../views/backend/api.js';

const client = createClient('website', localStorage);

export const account = $state({
  url: readServerUrl(localStorage),   // '' = sample data on this computer
  user: readSession(localStorage)?.user ?? null,
});
onSessionEnd(() => { account.user = null; });

/** A client for a server-backed page: `accountClient('screen')`. All of them share the address and the key. */
export const accountClient = (name) => createClient(name, localStorage);

export function setServer(url) {
  writeServerUrl(localStorage, url);
  account.url = readServerUrl(localStorage);
  account.user = null;   // a key belongs to one server
  writeSession(localStorage, null);
}
export async function signIn(username, password) { account.user = await client.login(username, password, 'Banditur'); }
export async function signOut() { await client.logout(); account.user = null; }
/** First-time sign-up; signs in at once. Returns false when the account waits for an administrator's approval. */
export async function signUp(details) {
  const user = await client.register({ ...details, device: 'Banditur' });
  account.user = user;
  return !!user;
}
export const changePassword = (current, next) => client.changePassword(current, next);
