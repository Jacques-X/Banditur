// Shared bits of the Backend mock stores: a JSON document in storage, request-shaped errors, a tiny router.
// The stores answer the same paths and shapes the real website / screen APIs will (DECISIONS 2026-12-07).

/** An API refusal: `status`, `code` (the real API's error code), `fields` and any extra body (e.g. `current` on a 409). */
export const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
export const clone = (x) => JSON.parse(JSON.stringify(x));

/** A document kept in `storage` under `key`; `seed()` makes the first one and replaces unreadable data. */
export function createDoc(storage, key, seed, valid) {
  return {
    read() {
      try {
        const d = JSON.parse(storage.getItem(key) || 'null');
        if (d && valid(d)) return d;
      } catch { /* unreadable: start from the sample data */ }
      return seed();
    },
    write(d) {
      try { storage.setItem(key, JSON.stringify(d)); }
      catch { throw fail(507, 'Ma stajtx nissejvja fuq dan il-kompjuter (spazju jew permess).'); }
    },
  };
}

/** Match '/screens/:id/views' against a path → params or null. */
export function match(pattern, path) {
  const a = pattern.split('/'), b = path.replace(/\/+$/, '').split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** Keep only `fields` of `body`, trimming strings and cutting them to `max` characters. */
export function pick(body, fields, max = 4000) {
  const out = {};
  for (const f of fields) {
    if (body?.[f] === undefined) continue;
    out[f] = typeof body[f] === 'string' ? body[f].trim().slice(0, max) : body[f];
  }
  return out;
}

export const slugify = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/ċ/g, 'c').replace(/ġ/g, 'g').replace(/ħ/g, 'h').replace(/ż/g, 'z')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
