// ─────────────────────────────────────────────────────────────────
// Photos: what gets uploaded, and how big.
//
// Every photo used to go up exactly as the camera took it. A phone
// photo is two and a half megabytes, and the Photos tab showed the
// whole history at full size, so opening it pulled down the entire
// album -- 178 MB of it -- over and over.
//
// So each upload now produces two files instead of one:
//
//   the display copy  1600px on its longest edge, which is more than a
//                     phone screen can show and about a tenth the size
//   the thumbnail      400px, for anything that appears in a list
//
// The original is never sent. What the camera produced stays on the
// phone, where it is already backed up by whatever the person uses.
//
// Both go up with a year-long cache header. Storage defaulted to an
// hour, which is why the same photos were fetched again every time
// somebody opened the tab the following afternoon.
// ─────────────────────────────────────────────────────────────────

import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from '@/lib/supabase';

/** Longest edge of the copy people actually look at. */
export const DISPLAY_EDGE = 1600;
/** Longest edge of the copy that appears in a list. */
export const THUMB_EDGE = 400;

/** A year. Paths are versioned when a file is replaced, so this is safe. */
export const CACHE_FOREVER = '31536000';

/**
 * JPEG at a sensible size. Returns a local file uri.
 *
 * resize with only one dimension keeps the aspect ratio, so asking for
 * a width of 1600 on a portrait photo would make it 1600 wide and far
 * taller. Measuring first and constraining the longer edge keeps both
 * orientations under the limit.
 */
async function shrink(uri: string, edge: number, quality: number) {
  const probe = await ImageManipulator.manipulateAsync(uri, [], {});
  const landscape = probe.width >= probe.height;
  const longest = landscape ? probe.width : probe.height;

  // Already smaller than we would make it: only re-encode.
  const resize = longest <= edge
    ? []
    : [{ resize: landscape ? { width: edge } : { height: edge } }];

  return ImageManipulator.manipulateAsync(uri, resize, {
    compress: quality,
    format: ImageManipulator.SaveFormat.JPEG,
  });
}

export type Uploaded = { url: string; thumbUrl: string | null };

/**
 * Shrink a picked photo and put both sizes in the bucket.
 *
 * `path` is the display copy's path; the thumbnail goes beside it under
 * thumbs/. A failed thumbnail is not fatal -- the display copy is what
 * the app needs, and a list can fall back to it.
 */
export async function uploadPhoto(
  uri: string,
  path: string,
  opts: { thumb?: boolean; quality?: number } = {},
): Promise<Uploaded> {
  const { thumb = true, quality = 0.7 } = opts;

  const display = await shrink(uri, DISPLAY_EDGE, quality);
  const bytes = await (await fetch(display.uri)).arrayBuffer();
  const { error } = await supabase.storage.from('photos').upload(path, bytes, {
    contentType: 'image/jpeg',
    upsert: true,
    cacheControl: CACHE_FOREVER,
  });
  if (error) throw error;

  let thumbUrl: string | null = null;
  if (thumb) {
    try {
      const small = await shrink(uri, THUMB_EDGE, 0.6);
      const thumbBytes = await (await fetch(small.uri)).arrayBuffer();
      const thumbPath = thumbPathFor(path);
      const { error: thumbErr } = await supabase.storage
        .from('photos')
        .upload(thumbPath, thumbBytes, {
          contentType: 'image/jpeg',
          upsert: true,
          cacheControl: CACHE_FOREVER,
        });
      if (!thumbErr) thumbUrl = publicUrl(thumbPath);
    } catch {
      // A missing thumbnail costs a little bandwidth, not a photo.
    }
  }

  return { url: publicUrl(path), thumbUrl };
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
 * A path that changes when the file does.
 *
 * Contest entries and avatars are written to a fixed path and replaced
 * in place, so a year-long cache would otherwise keep showing the old
 * picture. The marker makes the URL new without making the file new.
 */
export function versioned(url: string) {
  return `${url}${url.includes('?') ? '&' : '?'}v=${Date.now()}`;
}

/** Upload a video unchanged -- Expo cannot transcode -- but cache it properly. */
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
