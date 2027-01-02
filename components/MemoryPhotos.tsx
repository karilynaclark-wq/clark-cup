// The strip of pictures under an entry in the family record.
//
// Takes the photos it was given rather than fetching its own: the page
// already loads them with the entries, and one query per row would be
// dozens on a long timeline. It calls onChanged when something is added
// or removed so the page can reload.

import React, { useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Modal, ActivityIndicator, Alert,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { pickAndUploadPhotos, removeMemoryPhoto } from '@/lib/memoryPhotos';

import { Image } from 'expo-image';

export type MemoryPhoto = {
  id: string;
  url: string;
  // The 400px copy. Null for photos added before thumbnails existed.
  thumb_url?: string | null;
  kind: 'image' | 'video';
  created_by: string | null;
};

const C = {
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.6)',
  inkDim: 'rgba(28,26,22,0.3)',
  green:  '#3a6b4a',
  tile:   '#e8e2d8',
};

export default function MemoryPhotos({
  memoryId, familyId, profileId, photos, onChanged,
}: {
  memoryId: string;
  familyId: string;
  profileId: string;
  photos: MemoryPhoto[];
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [viewing, setViewing] = useState<MemoryPhoto | null>(null);
  const picking = useRef(false);              // guards the double tap
  const seen = useRef<Set<string>>(new Set());

  const add = async () => {
    if (picking.current) return;
    picking.current = true;
    try {
      setBusy(true);
      const r = await pickAndUploadPhotos({
        memoryId, familyId, profileId,
        folder: `memories/${memoryId}`,
        seen: seen.current,
        onStatus: setStatus,
      });
      if (r.added > 0) await onChanged();
    } catch (err: any) {
      Alert.alert('Could not add those', String(err?.message ?? 'Something went wrong.'));
    } finally {
      picking.current = false;
      setBusy(false);
      setStatus('');
    }
  };

  const remove = (p: MemoryPhoto) => {
    Alert.alert('Remove this photo?', 'It will go for everyone.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          if (!(await removeMemoryPhoto(p.id))) return;
          setViewing(null);
          await onChanged();
        },
      },
    ]);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {photos.map((p) => (
          <TouchableOpacity
            key={p.id}
            activeOpacity={0.8}
            onPress={() => (p.kind === 'video' ? WebBrowser.openBrowserAsync(p.url) : setViewing(p))}>
            {p.kind === 'video' ? (
              <View style={[styles.thumb, styles.video]}><Text style={styles.play}>▶︎</Text></View>
            ) : (
              <Image
                source={{ uri: p.thumb_url ?? p.url }}
                style={styles.thumb}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={100}
              />
            )}
          </TouchableOpacity>
        ))}

        <TouchableOpacity style={styles.add} activeOpacity={0.7} onPress={add} disabled={busy}>
          {busy
            ? <ActivityIndicator size="small" color={C.green} />
            : <Text style={styles.addText}>{photos.length === 0 ? '＋ Photo' : '＋'}</Text>}
        </TouchableOpacity>
      </View>

      {!!status && <Text style={styles.status}>{status}</Text>}

      <Modal visible={!!viewing} animationType="fade" transparent onRequestClose={() => setViewing(null)}>
        <View style={styles.backdrop}>
          <TouchableOpacity style={styles.close} onPress={() => setViewing(null)} hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}>
            <Text style={styles.closeText}>✕</Text>
          </TouchableOpacity>
          {!!viewing && (
            <Image
              source={{ uri: viewing.url }}
              placeholder={viewing.thumb_url ? { uri: viewing.thumb_url } : undefined}
              style={styles.full}
              contentFit="contain"
              cachePolicy="memory-disk"
              transition={120}
            />
          )}
          {viewing?.created_by === profileId && (
            <TouchableOpacity onPress={() => viewing && remove(viewing)} style={styles.removeBtn}>
              <Text style={styles.removeText}>Remove this photo</Text>
            </TouchableOpacity>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap:       { marginTop: 10 },
  row:        { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  thumb:      { width: 62, height: 62, borderRadius: 10, backgroundColor: C.tile },
  video:      { alignItems: 'center', justifyContent: 'center' },
  play:       { fontSize: 18, color: C.inkMid },
  add:        { minWidth: 62, height: 62, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(58,107,74,0.45)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  addText:    { fontSize: 12, fontWeight: '700', color: C.green },
  status:     { fontSize: 11, color: C.inkMid, marginTop: 6 },

  backdrop:   { flex: 1, backgroundColor: 'rgba(12,11,9,0.94)', alignItems: 'center', justifyContent: 'center' },
  close:      { position: 'absolute', top: 54, right: 24, zIndex: 2 },
  closeText:  { fontSize: 22, color: '#fff' },
  full:       { width: '100%', height: '76%' },
  removeBtn:  { position: 'absolute', bottom: 48 },
  removeText: { fontSize: 14, color: 'rgba(255,255,255,0.65)', fontWeight: '600' },
});
