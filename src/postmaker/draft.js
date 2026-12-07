// Posts drafts: what a saved draft holds and how it is brought back. Pure, so it is tested.
//
// A draft record (`kind: 'post'`) keeps no image bytes in its JSON any more:
//   data.overlayRef  { template, file, sha256 }  the overlay revision the draft was made with, a
//                    file pinned in the project's own folder (`overlay-<sha16>.png`)
//   data.photoAsset  { file, sha256 }            a copy of a photo that has no file on disk (`photo-<sha16>.jpg`)
//   mediaPath + data.photoSource { size, mtimeMs }  a photo that is a file on disk: the reference is verified on open
// Older drafts hold `data.overlay` / `data.photo` as data URLs; they still open, and the
// next save moves the images into files (`data.overlay` and `data.photo` are then empty).

/** The fields of a post record. `overlayRef` / `photoAsset` / `photoSource` are null when not in use. */
export function postRecord({ id, status, eventId, mediaPath, template, texts, placement, caption, profileId, overlayRef, photoAsset, photoSource, inlineOverlay = '', inlinePhoto = '' }) {
  return {
    id, version: 1, kind: 'post', status, name: texts[template.zones[0].id] || template.name, mediaPath, eventId,
    data: {
      template, texts, placement, caption, profileId,
      overlay: inlineOverlay, photo: inlinePhoto,
      ...(overlayRef ? { overlayRef } : {}),
      ...(photoAsset ? { photoAsset } : {}),
      ...(photoSource ? { photoSource } : {}),
    },
  };
}

/** Where the overlay of an opened draft comes from: its pinned file, an old inline copy, or the template. */
export function overlaySource(data) {
  if (data?.overlayRef?.file) return 'pinned';
  if (data?.overlay) return 'inline';
  return 'template';
}

/** Where the photo comes from: the source file (verified), a managed copy, an old inline copy, or nothing. */
export function photoSource(project) {
  if (project?.mediaPath) return 'file';
  if (project?.data?.photoAsset?.file) return 'asset';
  if (project?.data?.photo) return 'inline';
  return 'none';
}

/** Is the file the draft used still the same one? `now` is a fingerprint or null (file gone). */
export function sourceState(saved, now) {
  if (!now) return 'missing';
  if (!saved) return 'unknown';   // saved before the reference was recorded: nothing to compare with
  return saved.size === now.size && saved.mtimeMs === now.mtimeMs ? 'same' : 'changed';
}
