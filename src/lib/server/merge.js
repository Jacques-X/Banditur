// Two people saving the same row (pure; tested in merge.test.mjs). A form is opened on `base`, the user's
// version is `mine`, and meanwhile somebody else saved `theirs`. Fields only one side changed are both kept;
// a field both changed to different values is a clash, which the caller refuses or settles in `mine`'s favour.
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** `mine` holds only the fields being saved. `groups`: fields that only make sense together (an event's
 *  start and end) and are taken from one side as a whole. → { row, clashes: [field, …] } */
export function merge3(base, mine, theirs, groups = []) {
  const row = { ...theirs };
  const clashes = [];
  const grouped = new Set(groups.flat());
  const units = [...groups.map((g) => g.filter((k) => k in mine)), ...Object.keys(mine).filter((k) => !grouped.has(k)).map((k) => [k])];
  for (const unit of units) {
    if (unit.every((k) => same(mine[k], base[k]))) continue; // untouched here: theirs stands
    if (!unit.every((k) => same(theirs[k], base[k])) && !unit.every((k) => same(mine[k], theirs[k]))) clashes.push(...unit);
    for (const k of unit) row[k] = mine[k];
  }
  return { row, clashes };
}

/** The fields of `next` that differ from `prev`, both request bodies; one that is gone is sent as null. */
export function changedFields(prev, next) {
  const out = {};
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) if (!same(prev[k], next[k])) out[k] = next[k] ?? null;
  return out;
}

/** A checklist edited on both sides, step by step ({ id, text, done }). Steps added by either side stay, a step
 *  either side removed goes (unless the other one edited it), and the order is mine only if I reordered.
 *  → { list, clashes: [step id, …] } (both renamed the same step differently; `list` has mine). */
export function mergeChecklist(base, mine, theirs) {
  const byId = (list) => new Map(list.map((x) => [String(x.id), x]));
  const [b, m, t] = [byId(base), byId(mine), byId(theirs)];
  const text = (x) => String(x.text ?? '').trim();
  const edited = (x, was) => text(x) !== text(was) || (x.done === true) !== (was.done === true);
  const kept = new Map();
  const clashes = [];
  for (const [id, x] of m) {
    const was = b.get(id), now = t.get(id);
    if (!was) kept.set(id, x); // added here
    else if (!now) { if (edited(x, was)) kept.set(id, x); } // removed there
    else {
      const renamed = text(x) !== text(was);
      if (renamed && text(now) !== text(was) && text(now) !== text(x)) clashes.push(id);
      const ticked = (x.done === true) !== (was.done === true);
      kept.set(id, { ...x, text: renamed ? x.text : now.text, done: ticked ? x.done === true : now.done === true });
    }
  }
  for (const [id, x] of t) {
    if (m.has(id)) continue;
    const was = b.get(id);
    if (!was || edited(x, was)) kept.set(id, x); // added there, or removed here but edited there
  }
  const shared = (list, other) => [...list.keys()].filter((id) => other.has(id)).join('\n');
  const [first, second] = shared(m, b) === shared(b, m) ? [t, m] : [m, t];
  const order = [...first.keys()].filter((id) => kept.has(id));
  // The other side's own steps go after the step they followed there.
  let after = -1;
  for (const id of second.keys()) {
    if (!kept.has(id)) continue;
    const at = order.indexOf(id);
    if (at >= 0) after = at;
    else order.splice(++after, 0, id);
  }
  return { list: order.map((id) => kept.get(id)), clashes };
}
