// The one-line explanation that appears at the top of a tab the first
// time somebody opens it, and never again once they dismiss it.
//
// Shown only to people who joined after HINTS_SINCE. The family who have
// been using this for months already know what the tabs do, and an
// account's own created_at says which side of that they are on -- no
// migration, no backfill, nothing to remember to switch off.

import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '@/context/AuthContext';
import { guideFor } from '@/lib/guide';

// The release that introduced the hints. Anyone whose account predates
// it has already learned the app the hard way.
const HINTS_SINCE = '2026-12-25';

const C = {
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.6)',
  inkDim: 'rgba(28,26,22,0.3)',
  green:  '#3a6b4a',
};

// `inset` is the card's own side padding. Tabs whose scroll view is
// already padded (Knowledge) pass false, or the card sits 40px in.
export default function HintCard({
  hintKey,
  inset = true,
}: { hintKey: string; inset?: boolean }) {
  const { profile } = useAuth();
  const entry = guideFor(hintKey);

  // Null until we know, so the card never flashes up and vanish again
  // for someone who dismissed it.
  const [show, setShow] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    if (!profile) return;
    const joined = (profile.created_at ?? '').slice(0, 10);
    if (joined && joined < HINTS_SINCE) { setShow(false); return; }
    AsyncStorage.getItem(`hint:${hintKey}`).then((seen) => {
      if (alive) setShow(!seen);
    });
    return () => { alive = false; };
  }, [profile, hintKey]);

  if (!entry || show !== true) return null;

  const dismiss = () => {
    setShow(false);
    AsyncStorage.setItem(`hint:${hintKey}`, '1');
  };

  return (
    <View style={inset ? styles.wrap : styles.wrapFlush}>
      <View style={styles.card}>
        <View style={{ flex: 1 }}>
          <Text style={styles.body}>{entry.body}</Text>
          <Text style={styles.more}>Find this again under How it works, in your profile.</Text>
        </View>
        <TouchableOpacity
          onPress={dismiss}
          hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
          accessibilityLabel="Dismiss"
          style={styles.close}>
          <Text style={styles.closeText}>×</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap:      { paddingHorizontal: 20, marginBottom: 18 },
  wrapFlush: { marginBottom: 8 },
  card:      {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: C.card, borderRadius: 20,
    paddingVertical: 16, paddingHorizontal: 18,
    borderLeftWidth: 4, borderLeftColor: C.green,
  },
  body:      { fontSize: 14, lineHeight: 21, color: C.ink },
  more:      { fontSize: 12, color: C.inkMid, marginTop: 8 },
  close:     { marginLeft: 12, marginTop: -2 },
  closeText: { fontSize: 22, lineHeight: 22, color: C.inkDim, fontWeight: '500' },
});
