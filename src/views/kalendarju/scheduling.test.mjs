import test from 'node:test';
import assert from 'node:assert/strict';
import { missingForSchedule, isScheduleReady, isQueued, scheduleRequest, DEFAULT_POST_TIME, submitSchedule, isDirectMediaUrl, accountsForSlot, socialPostBody, postToAccounts } from './scheduling.js';
import { formatOf, typeOfFormat, isPrepared, comingDue, CONTENT_TYPES } from './campaigns.js';
import { cleanSlot } from '../../../shared/event-rules.js';

const base = { id: 's1', title: 'T', day: '2027-01-10', time: '', platforms: ['ig'], category: 'Video', caption: ' Bonġu ', media_url: 'https://drive.google.com/file/d/x/view', media_name: 'a.mp4' };

test('a post is ready to schedule with a caption, a file and a platform', () => {
  assert.deepEqual(missingForSchedule({ platforms: [] }), ['caption', 'file', 'platform']);
  assert.deepEqual(missingForSchedule({ ...base, caption: '  ' }), ['caption']);
  assert.equal(isScheduleReady(base), true);
});

test('the schedule request uses 07:30 when the post has no time, and the media kind from the format', () => {
  assert.equal(DEFAULT_POST_TIME, '07:30');
  const r = scheduleRequest(base);
  assert.deepEqual(r, { slotId: 's1', when: '2027-01-10T07:30', platforms: ['ig'], caption: 'Bonġu', media: { url: base.media_url, name: 'a.mp4', kind: 'video' } });
  assert.equal(scheduleRequest({ ...base, time: '18:00', category: 'Poster' }).when, '2027-01-10T18:00');
  assert.equal(scheduleRequest({ ...base, category: 'Poster' }).media.kind, 'image');
  assert.equal(scheduleRequest({ ...base, caption: '' }), null);
});

test('nothing is sent until the server exists', async () => {
  await assert.rejects(() => submitSchedule(scheduleRequest(base)));
});

test('format comes from the type text; stories are gone from the suggestions', () => {
  assert.equal(formatOf('Reel'), 'video');
  assert.equal(formatOf(' video '), 'video');
  assert.equal(formatOf('POSTER'), 'poster');
  assert.equal(formatOf('Countdown'), 'poster');
  assert.equal(formatOf('Story'), '');
  assert.equal(formatOf(''), '');
  assert.equal(typeOfFormat('video'), 'Video');
  assert.equal(typeOfFormat('poster'), 'Poster');
  assert.equal(CONTENT_TYPES.includes('Story'), false);
});

test('Skedat counts as prepared: it is not late and not "coming due"', () => {
  assert.equal(isPrepared({ status: 'scheduled' }), true);
  assert.equal(isPrepared({ status: 'draft' }), false);
  const s = (status) => ({ status, day: '2027-01-01', due: '', time: '' });
  assert.equal(comingDue([s('scheduled'), s('draft')], '2027-01-02', 3).length, 1);
});

test('slot rules: caption, file link and the Skedat status', () => {
  const ok = cleanSlot({ title: 'X', day: '2027-01-10', status: 'scheduled', caption: ' hi ', media_url: 'https://drive.google.com/x', media_name: 'a.mp4' });
  assert.deepEqual([ok.slot.status, ok.slot.caption, ok.slot.media_url], ['scheduled', 'hi', 'https://drive.google.com/x']);
  const plain = cleanSlot({ title: 'X', day: '2027-01-10' });
  assert.deepEqual([plain.slot.caption, plain.slot.media_url], ['', '']);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', media_url: 'javascript:alert(1)' }).error);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', media_url: 'http://x.example/a' }).error);
  assert.ok(cleanSlot({ title: 'X', day: '2027-01-10', caption: 'a'.repeat(2201) }).error);
});

test('filling every field queues the post by itself; there is no switch', () => {
  assert.equal(isQueued({ ...base, status: 'draft' }), true);
  assert.equal(isQueued({ ...base, status: 'ready' }), true);
  assert.equal(isQueued({ ...base, status: 'scheduled' }), false, 'already handed over');
  assert.equal(isQueued({ ...base, status: 'done' }), false);
  assert.equal(isQueued({ ...base, status: 'draft', media_url: '' }), false, 'a missing field keeps it out');
  assert.equal('auto' in cleanSlot({ title: 'X', day: '2027-01-10', auto: true }).slot, false);
});

test('post now is the schedule request with when "now", and is refused until the server exists', async () => {
  const { postNowRequest } = await import('./scheduling.js');
  assert.equal(postNowRequest({ ...base, caption: '' }), null);
  assert.deepEqual(postNowRequest(base), { ...scheduleRequest(base), when: 'now' });
  await assert.rejects(() => submitSchedule(postNowRequest(base)));
});

test('only a direct https media address can be posted; sharing pages cannot', () => {
  assert.equal(isDirectMediaUrl('https://api.example.org/media/a.mp4'), true);
  for (const bad of ['http://x.org/a.mp4', 'https://drive.google.com/file/d/x/view', 'https://www.dropbox.com/s/x/a.mp4', 'https://x.sharepoint.com/a', 'nope', '']) assert.equal(isDirectMediaUrl(bad), false, bad);
});

test('accountsForSlot lists accounts per named platform, skipping the website and accounts that need linking again', () => {
  const a = (id, platform, o = {}) => ({ id, platform, needsReauth: false, ...o });
  const accs = { shared: [a('f1', 'facebook'), a('i1', 'instagram', { needsReauth: true })], mine: [a('f2', 'facebook'), a('t1', 'tiktok')] };
  const r = accountsForSlot({ platforms: ['fb', 'ig', 'web'] }, accs);
  assert.deepEqual(Object.keys(r), ['fb', 'ig']);
  assert.deepEqual(r.fb.map((x) => x.id), ['f1', 'f2']);
  assert.deepEqual(r.ig, []);
});

const direct = { ...base, media_url: 'https://api.example.org/media/a.mp4' };

test('socialPostBody builds the server body and refuses a sharing link', () => {
  assert.deepEqual(socialPostBody(direct, 'acc-1'), { accountId: 'acc-1', text: 'Bonġu', mediaUrl: 'https://api.example.org/media/a.mp4', mediaKind: 'video' });
  assert.equal(socialPostBody(base, 'acc-1'), null);
  assert.equal(socialPostBody({ ...direct, caption: '' }, 'acc-1'), null);
});

test('postToAccounts posts to each account and one failure does not stop the others', async () => {
  const calls = [];
  const request = async (method, path, opts) => {
    calls.push(opts.body.accountId);
    if (opts.body.accountId === 'bad') throw Object.assign(new Error('x'), { status: 502 });
    return { url: `https://p/${opts.body.accountId}`, sentToDrafts: opts.body.accountId === 'tt' };
  };
  const r = await postToAccounts(request, direct, ['a', 'bad', 'tt']);
  assert.deepEqual(calls, ['a', 'bad', 'tt']);
  assert.deepEqual(r.map((x) => x.ok), [true, false, true]);
  assert.equal(r[2].sentToDrafts, true);
  assert.equal(r[1].error.status, 502);
});
