// One person's page in the family record.
//
// Everything the family has written down about them, oldest first, so
// it reads as a life rather than a feed. The box at the top adds to it:
// type what happened and it is filed under this person as family
// knowledge, with the date pulled out of the sentence.
//
// This is deliberately not the Memories screen. Nothing here is ever
// featured on the home page -- a page that contains "Dad passed away at
// 7:40pm" is a record to consult, not a thing to be shown unasked.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator,
  RefreshControl, TextInput, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import MemoryPhotos, { type MemoryPhoto } from '@/components/MemoryPhotos';
import EditMemory, { type EditableMemory } from '@/components/EditMemory';

const C = {
  bg:     '#f5f0e8',
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.5)',
  inkDim: 'rgba(28,26,22,0.3)',
  border: 'rgba(28,26,22,0.08)',
  accent: '#d45f2e',
  green:  '#3a6b4a',
};

type Entry = {
  id: string;
  body: string;
  happened_on: string | null;
  happened_text: string | null;
  people: string[];
  created_by: string | null;
  kind: 'memory' | 'knowledge';
  // Set when this entry is a trip or occasion somebody put on the
  // calendar. Those can be opened to add photos.
  event_id: string | null;
  family_id: string;
  memory_photos?: MemoryPhoto[];
  // Set once somebody has corrected this entry, whoever first wrote it.
  edited_by: string | null;
  edited_at: string | null;
  editor?: { username: string } | null;
};

// The page can also be opened for the whole record rather than one
// person. Everything else on it works the same.
const EVERYONE = 'Everyone';

// Most of the record is worded rather than dated -- "August 1983",
// "September 1974 to June 1975" -- so sorting on happened_on alone sent
// every schooling and job entry to the bottom whatever year it was.
// This reads a year, and a month where there is one, out of either, and
// sorts on that. Oldest first.
const MONTHS = ['january','february','march','april','may','june',
                'july','august','september','october','november','december'];
// Seasons carry a month too: "Autumn 1973" belongs after the summer,
// not with the entries that gave no month at all.
const SEASONS: [string, number][] = [
  ['spring', 3], ['summer', 6], ['autumn', 9], ['fall', 9], ['winter', 12],
];

function yearOf(e: Entry): string {
  if (e.happened_on) return e.happened_on.slice(0, 4);
  const m = (e.happened_text ?? '').match(/\b(18|19|20)\d{2}\b/);
  return m ? m[0] : '';
}

function sortKey(e: Entry): string {
  if (e.happened_on) return e.happened_on;
  const year = yearOf(e);
  if (!year) return '9999-99-99';          // no year at all: last
  const text = (e.happened_text ?? '').toLowerCase();
  const mi = MONTHS.findIndex((name) => text.includes(name));
  if (mi >= 0) return `${year}-${String(mi + 1).padStart(2, '0')}-00`;
  const season = SEASONS.find(([name]) => text.includes(name));
  if (season) return `${year}-${String(season[1]).padStart(2, '0')}-00`;
  return `${year}-00-00`;
}

function whenLabel(e: Entry): string {
  if (e.happened_on) {
    const [y, mo, d] = e.happened_on.split('-').map(Number);
    return new Date(y, mo - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  }
  return e.happened_text ?? '';
}

export default function KnowledgePerson() {
  const router = useRouter();
  const { who, ask } = useLocalSearchParams<{ who: string; ask?: string }>();
  const person = String(who ?? '');
  const { profile } = useAuth();

  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(false);
  const [draft,   setDraft]   = useState('');
  const [busy,    setBusy]    = useState(false);
  const [note,    setNote]    = useState<string | null>(null);
  const [editing, setEditing] = useState<EditableMemory | null>(null);
  const scroller = useRef<ScrollView>(null);
  const input = useRef<TextInput>(null);

  // Arrived from this week's nudge: open the keyboard so answering is
  // one tap, not two.
  useEffect(() => {
    if (!ask) return;
    const t = setTimeout(() => input.current?.focus(), 400);
    return () => clearTimeout(t);
  }, [ask]);

  const fetchData = useCallback(async () => {
    const all = person === EVERYONE;
    let q = supabase
      .from('memories')
      .select('id, body, happened_on, happened_text, people, created_by, kind, event_id, family_id, edited_by, edited_at, memory_photos(id, url, kind, created_by), editor:profiles!edited_by(username)')
      .order('happened_on', { ascending: true, nullsFirst: false });
    if (!all) q = q.contains('people', [person]);
    const { data } = await q;
    const rows = ((data ?? []) as any as Entry[])
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.body.localeCompare(b.body));
    setEntries(rows);
    setLoading(false);
  }, [person]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    setBusy(true);
    setNote(null);
    try {
      const { data, error } = await supabase.functions.invoke('memories', {
        body: { text, ...(person === EVERYONE ? {} : { person }), ...(ask ? { ask: String(ask) } : {}) },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      setNote((data as any).reply);
      if ((data as any).intent === 'memory') await fetchData();
    } catch (err: any) {
      const why = String(err?.message ?? '');
      setNote(why && !why.startsWith('Edge Function')
        ? why
        : 'Something went wrong. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const remove = (en: Entry) => {
    Alert.alert('Remove this?', en.body, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('memories').delete().eq('id', en.id);
          if (error) { Alert.alert('Could not remove that.'); return; }
          await fetchData();
        },
      },
    ]);
  };

  // Walk the list once, dropping a year heading in whenever it changes.
  const blocks: { year: string; items: Entry[] }[] = [];
  for (const en of entries) {
    const y = yearOf(en);
    const last = blocks[blocks.length - 1];
    if (last && last.year === y) last.items.push(en);
    else blocks.push({ year: y, items: [en] });
  }
  const undated = blocks.filter((b) => b.year === '');
  const dated   = blocks.filter((b) => b.year !== '');

  const render = (b: { year: string; items: Entry[] }) => (
    <View key={b.year || 'undated'} style={styles.block}>
      <Text style={styles.year}>{b.year || 'No year recorded'}</Text>
      <View style={styles.card}>
        {b.items.map((en, i) => {
          // An entry that came from the calendar keeps its event, so the
          // trip it records can be opened and photographed.
          const shots = en.memory_photos ?? [];
          return (
            <View key={en.id} style={[styles.row, i < b.items.length - 1 && styles.rowBorder]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowBody}>{en.body}</Text>
                {!!whenLabel(en) && <Text style={styles.rowWhen}>{whenLabel(en)}</Text>}
                {!!en.edited_by && (
                  <Text style={styles.rowEdited}>
                    Corrected by {en.editor?.username ?? 'someone in the family'}
                  </Text>
                )}
                {en.event_id ? (
                  // A trip keeps its photos on its own page, where they
                  // are shown big and all together.
                  <TouchableOpacity
                    style={styles.photoBtn}
                    activeOpacity={0.7}
                    onPress={() => router.push(`/event/${en.event_id}` as never)}>
                    <Text style={styles.photoBtnText}>
                      {shots.length === 0 ? 'Add photos' : `${shots.length} ${shots.length === 1 ? 'photo' : 'photos'}`}
                    </Text>
                  </TouchableOpacity>
                ) : profile && (
                  <MemoryPhotos
                    memoryId={en.id}
                    familyId={en.family_id}
                    profileId={profile.id}
                    photos={shots}
                    onChanged={fetchData}
                  />
                )}
              </View>
              <View style={styles.rowTools}>
                {/* Anybody in the family may fix the record. Only the
                    person who wrote an entry may take it away. */}
                <TouchableOpacity
                  onPress={() => setEditing(en)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityLabel="Correct this entry">
                  <Text style={styles.rowEdit}>Edit</Text>
                </TouchableOpacity>
                {en.created_by === profile?.id && (
                  <TouchableOpacity
                    onPress={() => remove(en)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel="Remove this">
                    <Text style={styles.rowX}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/memories' as never))} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Text style={styles.back}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>{person}</Text>
        <View style={{ width: 18 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={8}>

        {!!ask && (
          <View style={styles.askBanner}>
            <Text style={styles.askQ}>{ask}</Text>
            <Text style={styles.askHint}>
              Include roughly when — even just the year — so it lands in the right place
              {person === EVERYONE ? ' on the timeline' : ` on ${person}'s timeline`}.
            </Text>
          </View>
        )}

        <View style={styles.composer}>
          <TextInput
            ref={input}
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder={ask ? 'Type your answer…' : person === EVERYONE ? 'Add something to the family record…' : `Add something about ${person}…`}
            placeholderTextColor={C.inkDim}
            multiline
            maxLength={2000}
            editable={!busy}
          />
          <TouchableOpacity
            style={[styles.go, (!draft.trim() || busy) && styles.goOff]}
            onPress={send}
            disabled={!draft.trim() || busy}
            accessibilityLabel="Add">
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.goText}>↑</Text>}
          </TouchableOpacity>
        </View>

        <ScrollView
          ref={scroller}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refresh} onRefresh={async () => { setRefresh(true); await fetchData(); setRefresh(false); }} tintColor={C.inkMid} />}>

          {note && (
            <View style={styles.note}>
              <Text style={styles.noteText}>{note}</Text>
            </View>
          )}

          <Text style={styles.count}>
            {loading
              ? 'Loading…'
              : entries.length === 0
                ? `Nothing recorded about ${person} yet`
                : `${entries.length} entries`}
          </Text>

          {dated.map(render)}
          {undated.map(render)}
        </ScrollView>
      </KeyboardAvoidingView>

      <EditMemory
        memory={editing}
        onClose={() => setEditing(null)}
        onSaved={fetchData}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  back:      { fontSize: 32, color: C.ink, lineHeight: 34 },
  title:     { flex: 1, fontSize: 20, fontWeight: '700', color: C.ink, textAlign: 'center' },

  askBanner: { backgroundColor: 'rgba(212,95,46,0.08)', borderRadius: 16, padding: 16, marginHorizontal: 20, marginBottom: 12 },
  askQ:      { fontSize: 16, fontWeight: '700', color: C.ink, lineHeight: 22 },
  askHint:   { fontSize: 12, color: C.inkMid, lineHeight: 18, marginTop: 6 },

  composer:  { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 20, paddingBottom: 14 },
  input:     { flex: 1, minHeight: 44, maxHeight: 120, backgroundColor: C.card, borderRadius: 22, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.border },
  go:        { width: 44, height: 44, borderRadius: 22, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  goOff:     { opacity: 0.3 },
  goText:    { fontSize: 20, color: '#fff', fontWeight: '700' },

  body:      { paddingHorizontal: 20, paddingBottom: 30 },
  note:      { backgroundColor: 'rgba(58,107,74,0.09)', borderRadius: 14, padding: 14, marginBottom: 14 },
  noteText:  { fontSize: 14, color: C.ink, lineHeight: 20 },
  count:     { fontSize: 12, fontWeight: '700', color: C.inkDim, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 12 },

  block:     { marginBottom: 18 },
  year:      { fontSize: 13, fontWeight: '800', color: C.accent, marginBottom: 8, letterSpacing: 0.4 },
  card:      { backgroundColor: C.card, borderRadius: 16, overflow: 'hidden' },
  row:       { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.07)' },
  rowBody:   { fontSize: 15, color: C.ink, lineHeight: 21 },
  rowWhen:   { fontSize: 12, color: C.inkMid, marginTop: 4 },
  photoBtn:    { alignSelf: 'flex-start', marginTop: 8, backgroundColor: 'rgba(58,107,74,0.10)', borderRadius: 13, paddingVertical: 5, paddingHorizontal: 11 },
  photoBtnText:{ fontSize: 12, fontWeight: '700', color: '#3a6b4a' },
  rowX:      { fontSize: 14, color: C.inkDim, paddingTop: 2 },
  rowTools:  { alignItems: 'flex-end', gap: 10 },
  rowEdit:   { fontSize: 12, fontWeight: '700', color: C.green },
  rowEdited: { fontSize: 11, color: C.inkDim, marginTop: 3, fontStyle: 'italic' },
});
