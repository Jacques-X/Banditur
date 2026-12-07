// To-dos of the calendar: tasks tied to a post (slot), an event or a campaign, or general ones.
// Pure (date strings only); tested in todos.test.mjs. The rules for what is stored are cleanTodo()
// in shared/event-rules.js.
import { addDays } from './model.js';
import { dueOf } from './campaigns.js';

/** What a task is tied to: { kind: 'slot' | 'event' | 'campaign' | '', id }. */
export function linkOfTodo(t) {
  if (t.slot) return { kind: 'slot', id: t.slot };
  if (t.event) return { kind: 'event', id: t.event };
  if (t.campaign) return { kind: 'campaign', id: t.campaign };
  return { kind: '', id: '' };
}
/** The link fields for a new task tied to `kind`/`id` (the other two are empty). */
export const linkFields = (kind, id) => ({ slot: kind === 'slot' ? id : '', event: kind === 'event' ? id : '', campaign: kind === 'campaign' ? id : '' });

/** The tasks tied to one post, event or campaign, open first, then by due day. */
export function todosFor(todos, kind, id) {
  return sortTodos(todos.filter((t) => linkOfTodo(t).kind === kind && linkOfTodo(t).id === id));
}
/** How many of those are still open: { open, total }. */
export function counts(todos, kind, id) {
  const mine = todos.filter((t) => linkOfTodo(t).kind === kind && linkOfTodo(t).id === id);
  return { open: mine.filter((t) => !t.done).length, total: mine.length };
}
/** The due day a new task for a post starts with: the post's ready-by day (else its day). */
export const dueForSlot = (slot) => dueOf(slot);

/** Open ones first, then by due day (no due day last), then by title. */
export function sortTodos(list) {
  return [...list].sort((a, b) =>
    (a.done - b.done) || ((a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : 0) || a.title.localeCompare(b.title));
}
export const isLate = (t, today) => !t.done && !!t.due && t.due < today;

export const GROUPS = [['late', 'Tard'], ['today', 'Illum'], ['week', 'Din il-ġimgħa'], ['later', 'Aktar tard'], ['done', 'Lesti']];
/**
 * The To-do list's groups: late (due before today), today, week (the next 7 days), later (after that,
 * or no due day), done. → [{ id, label, items }] without the empty ones.
 */
export function groupTodos(todos, today) {
  const weekEnd = addDays(today, 7);
  const g = { late: [], today: [], week: [], later: [], done: [] };
  for (const t of sortTodos(todos)) {
    if (t.done) g.done.push(t);
    else if (!t.due || t.due > weekEnd) g.later.push(t);
    else if (t.due < today) g.late.push(t);
    else if (t.due === today) g.today.push(t);
    else g.week.push(t);
  }
  return GROUPS.map(([id, label]) => ({ id, label, items: g[id] })).filter((x) => x.items.length);
}
/** Open tasks due today or earlier (Home's *Issa*): [{ todo, late }] soonest first. */
export function dueTodos(todos, today) {
  return sortTodos(todos.filter((t) => !t.done && t.due && t.due <= today)).map((t) => ({ todo: t, late: t.due < today }));
}
