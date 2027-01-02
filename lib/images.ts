// ─────────────────────────────────────────────────────────────────
// Photos: what gets uploaded, and how it is cached.
//
// Every photo used to go up exactly as the camera took it, and the
// Photos tab showed the family's whole history at full size, so opening
// it pulled down 178 MB. Worse, storage stamped every file with a
// one-hour cache header, so the same photos came down again every
// afternoon.
//
// Two things happen here. Uploads are stamped with a year-long cache
// header, which is what stops the same bytes being fetched over and
// over. And the picker is asked for a smaller image in the first place.
//
// What is NOT here yet: resizing and thumbnail generation on the
// device. Both need expo-image-manipulator, which is a native module,
// and native code cannot be added over the air -- it needs a new build
// through the App Store. That work is on the expo-image-upgrade branch,
// ready for the next one. Until then, thumbnails for everything already
// in the bucket are made by scripts/backfill-thumbnails.mjs, which runs
// on a computer where there is no such limit.
// ─────────────────────────────────────────────────────────────────

import { supabase } from '@/lib/supabase';

/** A year. Paths that get replaced carry a version marker, so this is safe. */
export const CACHE_FOREVER = '31536000';

/**
 * What to ask the picker for.
 *
 * This is the only compression available without a native build: the
 * picker re-encodes as it hands the file over. 0.5 takes a typical
 * iPhone photo from about 2.5 MB to around 600 KB with no visible
 * difference at the size a phone screen shows it.
 */
export const PICKER_QUALITY = 0.5;

export type Uploaded = { url: string; thumbUrl: string | null };

/**
 * Put a photo in the bucket with a cache header that means something.
 *
 * thumbUrl is always null for now -- see the note at the top. Callers
 * already store it, so when the native build lands and this starts
 * producing one, nothing else has to change.
 */
export async function uploadPhoto(
  uri: string,
  path: string,
  _opts: { thumb?: boolean; quality?: number } = {},
): Promise<Uploaded> {
  const bytes = await (await fetch(uri)).arrayBuffer();
  const ext = path.split('.').pop()?.toLowerCase() ?? 'jpg';
  const { error } = await supabase.storage.from('photos').upload(path, bytes, {
    contentType: `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    upsert: true,
    cacheControl: CACHE_FOREVER,
  });
  if (error) throw error;
  return { url: publicUrl(path), thumbUrl: null };
}

/** contest/abc.jpg -> contest/thumbs/abc.jpg */
export function thumbPathFor(path: string) {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? `thumbs/${path}` : `${path.slice(0, cut)}/thumbs/${path.slice(cut + 1)}`;
}

export function publicUrl(path: string) {
  return supabase.storage.from('photos').getPublicUrl(path).data.publicUrl;
}

/**
 * A URL that changes when the file does.
 *
 * Contest entries and avatars are written to a fixed path and replaced
 * in place, so a year-long cache would otherwise keep showing the old
 * picture. The marker makes the URL new without making the file new.
 */
export function versioned(url: string) {
  return `${url}${url.includes('?') ? '&' : '?'}v=${Date.now()}`;
}

/** Videos cannot be re-encoded on the device, but they can be cached properly. */
export async function uploadVideo(uri: string, path: string, contentType: string) {
  const bytes = await (await fetch(uri)).arrayBuffer();
  const { error } = await supabase.storage.from('photos').upload(path, bytes, {
    contentType,
    upsert: true,
    cacheControl: CACHE_FOREVER,
  });
  if (error) throw error;
  return publicUrl(path);
}
