// Picking photos off the phone and hanging them on a memory.
//
// Shared by the event screen, where a trip's photos are kept together,
// and by the family record, where anything written down can have a
// picture with it. Both were going to need the same retry, the same
// duplicate guard and the same careful failure message, so it lives
// here rather than twice.

import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';
import { supabase } from './supabase';
import { uploadPhoto, uploadVideo, PICKER_QUALITY } from './images';

// The picker re-encodes as it hands the file over, and without a native
// build that is the only compression available. See lib/images.
export const PHOTO_QUALITY = PICKER_QUALITY;

export type UploadOutcome = {
  canceled: boolean;
  added: number;
  failures: { index: number; why: string }[];
};

export async function pickAndUploadPhotos(opts: {
  // The memory to hang them on. A function, so a screen that only
  // creates the memory when the first photo arrives can do that here.
  memoryId: string | (() => Promise<string>);
  // Where they go in the bucket, e.g. 'events/<id>' or 'memories/<id>'.
  folder: string;
  profileId: string;
  familyId: string;
  // Assets already uploaded this session, so a double tap on the same
  // photo doesn't add it twice.
  seen?: Set<string>;
  onStatus?: (status: string) => void;
}): Promise<UploadOutcome> {
  const { memoryId, folder, profileId, familyId, seen, onStatus } = opts;
  const none: UploadOutcome = { canceled: true, added: 0, failures: [] };

  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (perm.status !== 'granted') {
    Alert.alert('Permission needed', 'Please allow photo access.');
    return none;
  }

  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    quality: PHOTO_QUALITY,
  });
  if (picked.canceled || picked.assets.length === 0) return none;

  const id = typeof memoryId === 'function' ? await memoryId() : memoryId;
  const stamp = Date.now();
  const failures: { index: number; why: string }[] = [];
  let added = 0;

  for (let i = 0; i < picked.assets.length; i++) {
    const asset = picked.assets[i];
    if (asset.assetId && seen?.has(asset.assetId)) continue;
    onStatus?.(`Adding ${i + 1} of ${picked.assets.length}…`);

    const attempt = async () => {
      const isVideo = asset.type === 'video';
      const ext = (asset.uri.split('.').pop() ?? 'mov').toLowerCase();
      // Each file gets its own path, so these are never replaced and the
      // long cache header needs no version marker.
      let url: string;
      let thumbUrl: string | null = null;
      if (isVideo) {
        const path = `${folder}/${profileId}-${stamp}-${i}.${ext}`;
        url = await uploadVideo(asset.uri, path, `video/${ext === 'mov' ? 'quicktime' : ext}`);
      } else {
        const path = `${folder}/${profileId}-${stamp}-${i}.jpg`;
        const up = await uploadPhoto(asset.uri, path);
        url = up.url;
        thumbUrl = up.thumbUrl;
      }
      const { error } = await supabase.from('memory_photos').insert({
        memory_id: id,
        family_id: familyId,
        url,
        thumb_url: thumbUrl,
        kind: isVideo ? 'video' : 'image',
        created_by: profileId,
      });
      if (error) throw error;
      if (asset.assetId) seen?.add(asset.assetId);
      added += 1;
    };

    try {
      await attempt();
    } catch {
      // One retry: most failures here are a flaky upload, not a bad file.
      try {
        onStatus?.(`Retrying ${i + 1} of ${picked.assets.length}…`);
        await attempt();
      } catch (err: any) {
        failures.push({ index: i + 1, why: String(err?.message ?? 'unknown') });
      }
    }
  }

  onStatus?.('');
  if (failures.length > 0) {
    Alert.alert(
      `${failures.length} of ${picked.assets.length} did not upload`,
      `Number${failures.length > 1 ? 's' : ''} ${failures.map((f) => f.index).join(', ')} ` +
      `in the order you picked them.\n\n${failures[0].why}`,
    );
  }
  return { canceled: false, added, failures };
}

export async function removeMemoryPhoto(photoId: string): Promise<boolean> {
  const { error } = await supabase.from('memory_photos').delete().eq('id', photoId);
  if (error) { Alert.alert('Could not remove that.'); return false; }
  return true;
}
