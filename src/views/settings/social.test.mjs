// node:test for social.js, driven with a fake request that records calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountRow, splitAccounts, linkView, listAccounts, startLink, readLink, chooseLink, removeAccount, waitForLink, POLL_MS, stepParts, validatePaste, pasteAccount, META_LINKS } from './social.js';

function fake(answers = {}) {
  const calls = [];
  return {
    calls,
    async request(method, path, opts) {
      calls.push({ method, path, opts });
      const a = answers[`${method} ${path}`];
      const v = typeof a === 'function' ? a(calls.filter((c) => c.path === path).length) : a;
      if (v instanceof Error) throw v;
      return v ?? null;
    },
  };
}
const acc = (o = {}) => ({ id: 'a1', platform: 'facebook', name: 'Soċjetà', handle: '', scope: 'shared', status: 'ok', canRemove: false, linkedBy: { userId: 'u', displayName: 'Admin' }, ...o });

test('accountRow keeps what the screen needs and drops a damaged row', () => {
  assert.deepEqual(accountRow(acc()), { id: 'a1', platform: 'facebook', name: 'Soċjetà', handle: '', shared: true, needsReauth: false, canRemove: false, linkedBy: 'Admin' });
  assert.equal(accountRow(acc({ platform: 'myspace' })), null);
  assert.equal(accountRow(null), null);
  assert.equal(accountRow(acc({ status: 'needs_reauth' })).needsReauth, true);
  assert.equal(accountRow(acc({ linkedBy: null })).linkedBy, '');
});

test('splitAccounts: shared first as the server sends them, mine apart; garbage gives empty lists', () => {
  const r = splitAccounts({ accounts: [acc(), acc({ id: 'a2', scope: 'personal', platform: 'tiktok', canRemove: true }), { nope: 1 }] });
  assert.deepEqual(r.shared.map((x) => x.id), ['a1']);
  assert.deepEqual(r.mine.map((x) => x.id), ['a2']);
  assert.deepEqual(splitAccounts(undefined), { shared: [], mine: [] });
});

test('linkView: states, pages without tokens, damaged answers', () => {
  const v = linkView({ linkId: 'l1', state: 'choose', pages: [{ id: 'p1', name: 'Żgħażagħ', instagram: { id: 'i', username: 'zghazagh' } }, { id: 'p2', name: 'B', instagram: null }, { bad: 1 }], accounts: [], error: null });
  assert.equal(v.step, 'choose');
  assert.deepEqual(v.pages, [{ id: 'p1', name: 'Żgħażagħ', instagram: 'zghazagh' }, { id: 'p2', name: 'B', instagram: null }]);
  assert.equal(linkView({ linkId: 'l1', state: 'weird' }), null);
  assert.equal(linkView(null), null);
  assert.equal(linkView({ linkId: 'l1', state: 'failed', error: 'No pages' }).error, 'No pages');
});

test('startLink asks for a personal link and refuses anything but an https address', async () => {
  const f = fake({ 'POST /v1/admin/social/link': { linkId: 'l1', url: 'https://www.facebook.com/dialog', expiresAt: 'x' } });
  assert.deepEqual(await startLink(f.request, 'meta'), { linkId: 'l1', url: 'https://www.facebook.com/dialog' });
  assert.deepEqual(f.calls[0].opts, { body: { provider: 'meta', shared: false } });
  await assert.rejects(startLink(f.request, 'myspace'));
  const bad = fake({ 'POST /v1/admin/social/link': { linkId: 'l1', url: 'javascript:alert(1)' } });
  await assert.rejects(startLink(bad.request, 'tiktok'));
  const http = fake({ 'POST /v1/admin/social/link': { linkId: 'l1', url: 'http://example.com' } });
  await assert.rejects(startLink(http.request, 'tiktok'));
});

test('listAccounts, readLink, chooseLink and removeAccount use the server paths', async () => {
  const f = fake({
    'GET /v1/admin/social/accounts': { accounts: [acc()] },
    'GET /v1/admin/social/link/l%201': { linkId: 'l 1', state: 'pending' },
    'POST /v1/admin/social/link/l1/choose': { linkId: 'l1', state: 'done', accounts: [acc({ id: 'n1', scope: 'personal' })] },
  });
  assert.equal((await listAccounts(f.request)).shared.length, 1);
  assert.equal((await readLink(f.request, 'l 1')).step, 'pending');
  const done = await chooseLink(f.request, 'l1', ['p1']);
  assert.equal(done.step, 'done');
  assert.deepEqual(f.calls.at(-1).opts, { body: { pageIds: ['p1'] } });
  await removeAccount(f.request, 'a/1');
  assert.deepEqual(f.calls.at(-1), { method: 'DELETE', path: '/v1/admin/social/accounts/a%2F1', opts: undefined });
});

test('waitForLink polls until the link leaves pending', async () => {
  const f = fake({ 'GET /v1/admin/social/link/l1': (n) => (n < 3 ? { linkId: 'l1', state: 'pending' } : { linkId: 'l1', state: 'choose', pages: [] }) });
  const slept = [];
  const v = await waitForLink(f.request, 'l1', { sleep: async (ms) => { slept.push(ms); } });
  assert.equal(v.step, 'choose');
  assert.deepEqual(slept, [POLL_MS, POLL_MS]);
});

test('waitForLink stops when cancelled, when time runs out and after repeated failures', async () => {
  const pending = fake({ 'GET /v1/admin/social/link/l1': { linkId: 'l1', state: 'pending' } });
  let n = 0;
  assert.equal(await waitForLink(pending.request, 'l1', { sleep: async () => {}, cancelled: () => ++n > 2 }), null);
  let t = 0;
  assert.equal(await waitForLink(pending.request, 'l1', { sleep: async () => {}, now: () => (t += 400_000) }), null);
  const boom = Object.assign(new Error('x'), { status: 500 });
  const failing = fake({ 'GET /v1/admin/social/link/l1': boom });
  await assert.rejects(waitForLink(failing.request, 'l1', { sleep: async () => {} }), boom);
  assert.equal(failing.calls.length, 3);
  const gone = Object.assign(new Error('x'), { status: 410 });
  const expired = fake({ 'GET /v1/admin/social/link/l1': gone });
  await assert.rejects(waitForLink(expired.request, 'l1', { sleep: async () => {} }), gone);
  assert.equal(expired.calls.length, 1);
});

test('stepParts splits the link placeholders and keeps the rest', () => {
  assert.deepEqual(stepParts('Mur fuq {apps} u ħu {explorer}.'), [{ text: 'Mur fuq ' }, { link: 'apps' }, { text: ' u ħu ' }, { link: 'explorer' }, { text: '.' }]);
  assert.deepEqual(stepParts('{page-id}?fields=x'), [{ text: '{page-id}?fields=x' }]);
  assert.ok(Object.values(META_LINKS).every((u) => u.startsWith('https://developers.facebook.com/')));
});

test('validatePaste wants a numeric page id, an optional numeric Instagram id and a long token', () => {
  assert.deepEqual(validatePaste({ pageId: '100200300400', token: 'x'.repeat(30) }), {});
  assert.deepEqual(validatePaste({ pageId: 'abc', instagramId: '12', token: 'short' }), { pageId: true, instagramId: true, token: true });
  assert.deepEqual(validatePaste({ pageId: ' 100200300400 ', instagramId: ' ', token: ' ' + 'x'.repeat(25) }), {});
});

test('pasteAccount posts a personal account, leaves the Instagram id out when empty, and returns rows', async () => {
  const f = fake({ 'POST /v1/admin/social/accounts/paste': { accounts: [acc({ id: 'n1', scope: 'personal', canRemove: true }), { bad: 1 }] } });
  const rows = await pasteAccount(f.request, { pageId: ' 100200300400 ', instagramId: '', token: ' ' + 'T'.repeat(25) + ' ' });
  assert.deepEqual(f.calls[0].opts.body, { provider: 'meta', pageId: '100200300400', token: 'T'.repeat(25), shared: false });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].shared, false);
});
