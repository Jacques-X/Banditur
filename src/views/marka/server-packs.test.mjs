import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDismissed, offers, pushable } from './server-packs.js';

const P = (id, version) => ({ id, name: id, version, watermarks: [] });

test('offers: new and newer packs only, not what is installed or dismissed', () => {
  const server = [P('kumitat', 3), P('zghazagh', 1), P('qadim', 1), { id: 5 }, null];
  const installed = [{ id: 'kumitat', version: 2 }, { id: 'qadim', version: 1 }];
  const got = offers(server, installed);
  assert.deepEqual(got.map((o) => [o.pack.id, o.kind, o.installedVersion]), [['kumitat', 'update', 2], ['zghazagh', 'new', null]]);
  assert.deepEqual(offers(server, installed, { kumitat: 3, zghazagh: 1 }), []);
  assert.deepEqual(offers(server, installed, { kumitat: 2 }).map((o) => o.pack.id), ['kumitat', 'zghazagh']);   // a newer version is offered again
});

test('readDismissed ignores damaged data', () => {
  assert.deepEqual(readDismissed('{"a":2,"b":"x"}'), { a: 2 });
  for (const bad of [null, '', '{', '[1]']) assert.deepEqual(readDismissed(bad), {});
});

test('pushable: installed packs the server lacks or has only older', () => {
  assert.deepEqual(pushable([{ id: 'a', version: 2 }, { id: 'b', version: 1 }, { id: 'c', version: 1 }], [P('a', 1), P('b', 1)]), ['a', 'c']);
});
