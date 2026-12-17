// import.js: build the server import body from the local calendar document and push it once.
// Every row keeps its local id as `externalId` (rows whose id is empty or over 80 characters
// are skipped), and links between rows become campaignExternalId / eventExternalId — kept only
// when the linked row is in this import, dropped otherwise (a missing link is not an error).
// importCalendarLocal reads the local document (missing storage or bad JSON reads as empty) and
// posts to /v1/admin/calendar/import; an empty document sends nothing. It never writes local data.
// Tested in import.test.mjs.
import { STORAGE_KEY } from './local-store.js';
import { eventToServer, campaignToServer, slotToServer, todoToServer } from './server-store.js';

const MAX_ITEMS = 1000; // the server's import limit
const MAX_ID = 80; // a local id the server accepts as an external id

/** The row's id as the external id, or null when it is empty or too long (such a row is skipped). */
function externalIdOf(row) {
  if (row == null || row.id == null) return null;
  const id = String(row.id);
  if (!id.trim() || id.length > MAX_ID) return null;
  return id;
}

/** The local document under STORAGE_KEY; missing storage, absent key or bad JSON read as empty. */
function readLocal() {
  let raw = null;
  try {
    const ls = globalThis.localStorage;
    if (ls) raw = ls.getItem(STORAGE_KEY);
  } catch { /* no storage (plain node): start empty */ }
  if (!raw) return {};
  try {
    const d = JSON.parse(raw);
    return d && typeof d === 'object' ? d : {};
  } catch { return {}; }
}

/**
 * The import body and its item count from a local document ({ events, campaigns, slots, todos };
 * missing arrays count as empty). Slots go under `posts`, mapped with slotToServer. Does not
 * mutate the input. Throws Error('too-many') above 1000 items.
 */
export function buildCalendarImport(doc, { profileId = 'default' } = {}) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const list = (rows) => (Array.isArray(rows) ? rows : []);

  // Map each kind first (skipping rows without a usable id), so the link check sees exactly
  // the rows this import carries.
  const map = (rows, mapper) => {
    const out = [];
    for (const row of list(rows)) {
      const externalId = externalIdOf(row);
      if (externalId !== null) out.push({ item: mapper(row), externalId });
    }
    return out;
  };
  const campaigns = map(d.campaigns, campaignToServer);
  const events = map(d.events, eventToServer);
  const posts = map(d.slots, slotToServer);
  const todos = map(d.todos, todoToServer);

  const count = campaigns.length + events.length + posts.length + todos.length;
  if (count > MAX_ITEMS) throw new Error('too-many');

  const campaignIds = new Set(campaigns.map((x) => x.externalId));
  const eventIds = new Set(events.map((x) => x.externalId));

  // The plain link fields go from every item; the external ones stay only when the linked row
  // is in this import. The mapper's outputs are fresh objects, so the input stays untouched.
  const finish = (mapped) => mapped.map(({ item, externalId }) => {
    const campaign = item.campaignId;
    const event = item.eventId;
    delete item.campaignId;
    delete item.eventId;
    if (campaign && campaignIds.has(String(campaign))) item.campaignExternalId = String(campaign);
    if (event && eventIds.has(String(event))) item.eventExternalId = String(event);
    item.externalId = externalId;
    return item;
  });

  return {
    body: {
      profile_id: profileId,
      campaigns: finish(campaigns),
      events: finish(events),
      posts: finish(posts),
      todos: finish(todos),
    },
    count,
  };
}

/** Import the locally stored calendar: reads STORAGE_KEY, builds the body, and POSTs it once.
 *  An empty document (no storage, no key, bad JSON, or no rows) returns the zero result without
 *  calling request. Never writes local data. */
export async function importCalendarLocal(request, { profileId = 'default' } = {}) {
  const { body, count } = buildCalendarImport(readLocal(), { profileId });
  if (count === 0) return { created: 0, updated: 0, unchanged: 0, items: [] };
  return await request('POST', '/v1/admin/calendar/import', { body });
}
