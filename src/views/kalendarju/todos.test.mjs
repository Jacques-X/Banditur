import test from 'node:test';
import assert from 'node:assert/strict';
import { linkOfTodo, linkFields, todosFor, counts, groupTodos, dueTodos, isLate, dueForSlot } from './todos.js';
import { cleanTodo } from '../../../shared/event-rules.js';
import { createCalendarStore, STORAGE_KEY } from './local-store.js';

const t = (o) => ({ id: o.title, title: 'x', done: false, due: '', slot: '', event: '', campaign: '', owner: '', notes: '', ...o });

test('a task is tied to a post, an event, a campaign or nothing', () => {
  assert.deepEqual(linkOfTodo(t({ slot: 's1' })), { kind: 'slot', id: 's1' });
  assert.deepEqual(linkOfTodo(t({ event: 'e1' })), { kind: 'event', id: 'e1' });
  assert.deepEqual(linkOfTodo(t({})), { kind: '', id: '' });
  assert.deepEqual(linkFields('campaign', 'c1'), { slot: '', event: '', campaign: 'c1' });
});

test('tasks for one post: open first, then by due day; counts say how many are open', () => {
  const list = [t({ title: 'b', slot: 's1', due: '2027-01-05' }), t({ title: 'a', slot: 's1', done: true }), t({ title: 'c', slot: 's1', due: '2027-01-02' }), t({ title: 'other', slot: 's2' })];
  assert.deepEqual(todosFor(list, 'slot', 's1').map((x) => x.title), ['c', 'b', 'a']);
  assert.deepEqual(counts(list, 'slot', 's1'), { open: 2, total: 3 });
  assert.deepEqual(counts(list, 'slot', 'none'), { open: 0, total: 0 });
});

test('groups: late, today, this week, later (no due day too), done', () => {
  const list = [t({ title: 'late', due: '2027-01-09' }), t({ title: 'today', due: '2027-01-10' }), t({ title: 'soon', due: '2027-01-14' }), t({ title: 'far', due: '2027-02-01' }), t({ title: 'nodate' }), t({ title: 'ok', done: true, due: '2027-01-01' })];
  const g = groupTodos(list, '2027-01-10');
  assert.deepEqual(g.map((x) => [x.id, x.items.map((i) => i.title)]), [['late', ['late']], ['today', ['today']], ['week', ['soon']], ['later', ['far', 'nodate']], ['done', ['ok']]]);
  assert.deepEqual(groupTodos([], '2027-01-10'), []);
});

test('late and due-now helpers', () => {
  assert.equal(isLate(t({ due: '2027-01-09' }), '2027-01-10'), true);
  assert.equal(isLate(t({ due: '2027-01-09', done: true }), '2027-01-10'), false);
  const d = dueTodos([t({ title: 'a', due: '2027-01-10' }), t({ title: 'b', due: '2027-01-08' }), t({ title: 'c', due: '2027-01-11' }), t({ title: 'd' })], '2027-01-10');
  assert.deepEqual(d.map((x) => [x.todo.title, x.late]), [['b', true], ['a', false]]);
  assert.equal(dueForSlot({ day: '2027-01-10', due: '2027-01-08' }), '2027-01-08');
  assert.equal(dueForSlot({ day: '2027-01-10', due: '' }), '2027-01-10');
});

test('task rules: title, due day, one link at most', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  assert.deepEqual(cleanTodo({ title: ' Ritratti ', slot: id, due: '2027-01-02', owner: ' Marija ' }).todo, { title: 'Ritratti', done: false, due: '2027-01-02', slot: id, event: '', campaign: '', owner: 'Marija', notes: '' });
  assert.ok(cleanTodo({ title: '' }).error);
  assert.ok(cleanTodo({ title: 'x', due: 'tomorrow' }).error);
  assert.ok(cleanTodo({ title: 'x', slot: 'nope' }).error);
  assert.ok(cleanTodo({ title: 'x', slot: id, event: id }).error);
  assert.equal(cleanTodo({ title: 'x', done: true }).todo.done, true);
});

test('the store keeps tasks per profile; deleting what they point at leaves a general task', () => {
  const mem = {};
  const store = createCalendarStore({ getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } });
  const slot = store.createSlot('p1', { title: 'Post', day: '2027-01-10' });
  const camp = store.createCampaign('p1', { name: 'C', from: '2027-01-01', to: '2027-01-31' });
  const a = store.createTodo('p1', { title: 'Ritratti', slot: slot.id });
  const b = store.createTodo('p1', { title: 'Bajd', campaign: camp.id });
  store.createTodo('p2', { title: 'Oħra' });
  assert.equal(store.list('p1').todos.length, 2);
  assert.equal(store.updateTodo(a.id, { done: true, revision: 0 }).done, true);
  assert.throws(() => store.updateTodo(a.id, { done: false, revision: 0 }), (e) => e.status === 409);
  store.removeSlot(slot.id);
  store.removeCampaign(camp.id);
  const left = store.list('p1').todos;
  assert.deepEqual(left.map((x) => [x.slot, x.campaign]), [['', ''], ['', '']]);
  store.removeTodo(b.id); store.removeTodo(b.id);
  assert.equal(store.list('p1').todos.length, 1);
  assert.ok(JSON.parse(mem[STORAGE_KEY]).todos);
});

test('an old saved calendar without tasks still opens', () => {
  const store = createCalendarStore({ getItem: () => JSON.stringify({ version: 1, events: [] }), setItem() {} });
  assert.deepEqual(store.list('p1').todos, []);
});
