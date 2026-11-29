// YouTube: what the one field means (a link to download, or a song name to search) and how a search
// result is shown. Pure, so it can be tested. The link rule mirrors the host check in ytmp3.rs.

const HOSTS = ['youtube.com', 'youtu.be', 'music.youtube.com'];

/** A plain http(s) link whose host is YouTube (or a subdomain of it). Not a substring check: youtube.com.evil.example fails. */
export function isYouTubeUrl(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  return HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** What the button does for the text in the field: 'download', 'search', or 'empty'. */
export function fieldAction(text) {
  const t = String(text ?? '').trim();
  if (!t) return 'empty';
  return isYouTubeUrl(t) ? 'download' : 'search';
}

/** 212 → "3:32", 3725 → "1:02:05", unknown (0 or less) → "". */
export function durationLabel(s) {
  const n = Math.round(Number(s));
  if (!Number.isFinite(n) || n <= 0) return '';
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = n % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** A result from yt_search made safe to show: strings, a number, only a YouTube link. Others are dropped. */
export function cleanResults(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => r && typeof r === 'object' && r.id && isYouTubeUrl(r.url))
    .map((r) => ({
      id: String(r.id),
      title: String(r.title || r.url),
      channel: String(r.channel || ''),
      duration_s: Number(r.duration_s) > 0 ? Math.round(Number(r.duration_s)) : 0,
      thumbnail: typeof r.thumbnail === 'string' && /^https:\/\//.test(r.thumbnail) ? r.thumbnail : '',
      url: String(r.url),
    }));
}
