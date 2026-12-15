// Banditur has no committee profiles on the server: calendar, boards and brand data are shared
// by every account, so there is one fixed profile. While signed in we always use it; the local
// profile switcher (lib/profiles.js) stays an offline-only concept.

export const DEFAULT_PROFILE_ID = 'default';

/** The single server profile id. */
export function defaultProfileId() {
  return DEFAULT_PROFILE_ID;
}
