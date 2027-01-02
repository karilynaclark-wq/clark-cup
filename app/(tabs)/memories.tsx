// Family memories: one box you can either ask or tell.
//
// Typing a question sends it to the `memories` Edge Function, which asks
// Claude over everything the family has recorded -- their own written
// memories plus every weekly photo contest entry -- and answers with the
// records it leaned on. Typing something that happened instead saves it
// as a new memory, with the date and the people pulled out of the
// sentence so it can be found again later.
//
// The conversation is not kept. It is a way into the memories, not a
// chat log, so leaving the screen clears it and nothing is stored.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert,
  ActivityIndicator, RefreshControl, TextInput, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Image } from 'react-native';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { householdOf, weeklyAsk } from '@/supabase/functions/_shared/weeklyAsk';
import HintCard from '@/components/HintCard';
import MemoryPhotos, { type MemoryPhoto } from '@/components/MemoryPhotos';
import EditMemory, { type EditableMemory } from '@/components/EditMemory';
import FamilyLogo from '@/components/FamilyLogo';
import ProfileButton from '@/components/ProfileButton';

const C = {
  bg:       '#f5f0e8',
  card:     '#ffffff',
  ink:      '#1c1a16',
  inkMid:   'rgba(28,26,22,0.5)',
  inkDim:   'rgba(28,26,22,0.3)',
  border:   'rgba(28,26,22,0.08)',
  accent:   '#d45f2e',
  green:    '#3a6b4a',
  greenBg:  'rgba(58,107,74,0.08)',
};

type Memory = {
  id: string;
  body: string;
  happened_on: string | null;
  happened_text: string | null;
  people: string[];
  source: string;
  created_by: string | null;
  created_at: string;
  family_id: string;
  memory_photos?: MemoryPhoto[];
  profiles?: { username: string } | null;
  // Set once somebody has corrected this entry, whoever first wrote it.
  edited_by: string | null;
  edited_at: string | null;
  editor?: { username: string } | null;
};

type Shot = {
  id: string;
  photo_url: string;
  caption: string | null;
  kind: 'image' | 'video';
  week_start: string;
  profiles?: { username: string } | null;
};

// "March 2026" for the week a photo was entered.
function shotWhen(week: string): string {
  const m = week.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3])
    .toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// How old a contest photo has to be before it counts as a flashback.
const FLASHBACK_DAYS = 14;
const FLASHBACK_SHOWN = 6;

// A handful of older photos, the same handful for everyone in the family
// today and a different handful tomorrow. Seeded on the date rather than
// shuffled, so it holds still while someone is looking at it.
function flashback(all: Shot[], today: string): Shot[] {
  // FNV-1a with a final mix. A plainer h * 31 hash left the order barely
  // scrambled -- ids share a long prefix, so the early characters swamped
  // the rest and the same six photos came up three days out of five.
  const score = (id: string) => {
    let h = 2166136261;
    for (const ch of `${today}:${id}`) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    return h >>> 0;
  };
  return [...all]
    .sort((a, b) => score(a.id) - score(b.id))
    .slice(0, FLASHBACK_SHOWN);
}

type Turn =
  | { role: 'you'; text: string }
  // A turn that kept something carries the memory it made, so a photo
  // can go on it right there rather than hunting for it later.
  | { role: 'app'; text: string; saved?: boolean; memoryId?: string; familyId?: string };

// The Monday this week began on, which is how both the photo contest
// and the weekly picks name a week.
function mondayOf(d: Date): string {
  const dow = (d.getDay() + 6) % 7;
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}-${String(m.getDate()).padStart(2, '0')}`;
}

// "12 March 2019" / "summer 2019" / "" -- whatever we actually know.
function whenLabel(m: Memory): string {
  if (m.happened_on) {
    const [y, mo, d] = m.happened_on.split('-').map(Number);
    return new Date(y, mo - 1, d).toLocaleDateString(undefined, {
      day: 'numeric', month: 'long', year: 'numeric',
    });
  }
  return m.happened_text ?? '';
}

export default function Memories() {
  const router = useRouter();
  const { q, add, answer } = useLocalSearchParams<{ q?: string; add?: string; answer?: string }>();
  const { profile, familyName } = useAuth();
  const input = useRef<TextInput>(null);

  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [refresh,  setRefresh]  = useState(false);
  const [draft,    setDraft]    = useState('');
  const [asking,   setAsking]   = useState(false);
  const [turns,    setTurns]    = useState<Turn[]>([]);
  const [featured, setFeatured] = useState<Memory | null>(null);
  const [editing, setEditing] = useState<EditableMemory | null>(null);
  // A few older contest photos, re-picked each day.
  const [shots, setShots] = useState<Shot[]>([]);
  const [people,   setPeople]   = useState<{ name: string; n: number }[]>([]);
  // Who this week's question may be about. Null until it has loaded, so
  // the question does not change under anyone's finger.
  const [askable,  setAskable]  = useState<string[] | null>(null);
  // The question being answered in the box above, when it is one about
  // the whole family. One about a person is answered on their page.
  const [answering, setAnswering] = useState<string | null>(null);
  const scroller = useRef<ScrollView>(null);

  const fetchData = useCallback(async () => {
    const thisWeek = mondayOf(new Date());
    // Anything entered more than a fortnight ago, so nothing still fresh
    // in everyone's mind turns up. The cutoff is the plain date, not its
    // Monday: rounding back to the Monday would quietly hold a photo
    // back for an extra week.
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const back = new Date();
    back.setDate(back.getDate() - FLASHBACK_DAYS);
    const oldEnough = iso(back);
    const todayISO = iso(new Date());

    const [{ data: mems }, { data: shotRows }, { data: fam }, { data: members }] = await Promise.all([
      supabase.from('memories')
        .select('id, body, happened_on, happened_text, people, source, created_by, created_at, family_id, edited_by, edited_at, memory_photos(id, url, kind, created_by), profiles:created_by(username), editor:profiles!edited_by(username)')
        .order('created_at', { ascending: false }),
      supabase.from('photo_entries')
        .select('id, photo_url, caption, kind, week_start, profiles(username)')
        .lt('week_start', oldEnough),
      // Who this family asks about. Set for the Clarks, because Dad is in
      // the rotation and has no account; null for everyone else, who get
      // their own members instead.
      supabase.from('families').select('household').maybeSingle(),
      supabase.from('profiles').select('username, first_name').order('created_at'),
    ]);
    const household = householdOf(
      (fam as any)?.household,
      ((members ?? []) as any[]).map((m) => (m.first_name ?? '').trim() || m.username),
    );

    const all = (mems ?? []) as any as Memory[];
    setMemories(all);

    // The family record names a lot of people. Only those with a page
    // worth opening get a button, and the household comes first.
    const { data: known } = await supabase
      .from('memories').select('people').eq('kind', 'knowledge');
    const tally = new Map<string, number>();
    for (const row of (known ?? []) as any[]) {
      for (const name of row.people ?? []) tally.set(name, (tally.get(name) ?? 0) + 1);
    }
    // Dad and Art are the same man, Mom and Kathy the same woman; show
    // one button each rather than two that go to the same life. Partners
    // and pets belong to whoever they came with -- Lance is part of
    // Kelly's life, Eve and Brittany of Kris's, Duke of Kari's -- so they
    // are still tagged and searchable, just not given a page of their own.
    for (const alias of ['Art', 'Kathy']) tally.delete(alias);
    for (const attached of ['Lance', 'Eve', 'Brittany', 'Duke']) tally.delete(attached);
    setPeople(
      [...tally.entries()]
        .filter(([name, n]) => n >= 5 || household.includes(name))
        .sort((a, b) => {
          const ia = household.indexOf(a[0]), ib = household.indexOf(b[0]);
          if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          return b[1] - a[1];
        })
        .map(([name, n]) => ({ name, n })),
    );

    // This week's nudge. The household first, so it asks about family
    // rather than about Grammy's neighbour.
    setAskable(household.filter((n) => tally.has(n)));

    setShots(flashback((shotRows ?? []) as any as Shot[], todayISO));
    setLoading(false);

    // This week's featured memory, picked once a week and stored, so
    // it cannot shuffle mid-week.
    if (all.length > 0) {
      const { data: wk } = await supabase.functions.invoke('memories', { body: { action: 'week' } });
      if (wk && (wk as any).week === thisWeek) {
        setFeatured(all.find((m) => m.id === (wk as any).memory_id) ?? null);
      }
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Handed a question by the home page: ask it without making them type
  // it twice. The ref guard stops a re-render sending it again.
  const handed = useRef(false);
  useEffect(() => {
    if (handed.current) return;
    if (q) { handed.current = true; setDraft(String(q)); setTimeout(() => sendText(String(q)), 60); }
    // Picked off the questions page: put it up to be answered rather
    // than sent, and open the keyboard.
    else if (answer) {
      handed.current = true;
      setAnswering(String(answer));
      setTimeout(() => input.current?.focus(), 350);
    }
    else if (add) { handed.current = true; setTimeout(() => input.current?.focus(), 350); }
  }, [q, add, answer]);

  const ask = askable && weeklyAsk(
    askable,
    new Date(),
    profile?.first_name?.trim() || profile?.username || '',
  );

  const startAnswer = () => {
    if (!ask) return;
    if (ask.who) {
      router.push({
        pathname: '/knowledge/[who]',
        params: { who: ask.who, ask: ask.question },
      } as never);
      return;
    }
    setAnswering(ask.question);
    setTimeout(() => input.current?.focus(), 50);
  };

  const onRefresh = async () => { setRefresh(true); await fetchData(); setRefresh(false); };

  // ── The one box ─────────────────────────────────────────────────
  const send = (intent?: 'memory' | 'question') => sendText(draft, answering, intent);

  const sendText = async (
    raw: string,
    answerTo: string | null = null,
    intent?: 'memory' | 'question',
  ) => {
    const text = raw.trim();
    if (!text || asking) return;

    setDraft('');
    setAnswering(null);
    setTurns((t) => [...t, { role: 'you', text }]);
    setAsking(true);
    setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 50);

    try {
      const { data, error } = await supabase.functions.invoke('memories', {
        body: { text, ...(answerTo ? { ask: answerTo } : {}), ...(intent ? { intent } : {}) },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);

      const saved = (data as any).intent === 'memory';
      const made = (data as any).saved;
      setTurns((t) => [...t, {
        role: 'app',
        text: (data as any).reply,
        saved,
        memoryId: saved ? made?.id : undefined,
        familyId: saved ? made?.family_id : undefined,
      }]);
      if (saved) await fetchData();
    } catch (err: any) {
      // Leave the question up so they can answer it again.
      setAnswering(answerTo);
      // The function sends a readable reason for the cases we expect
      // (no API key yet, Claude unreachable); anything else gets a plain
      // line rather than a stack trace.
      const why = String(err?.message ?? '');
      setTurns((t) => [...t, {
        role: 'app',
        text: why && !why.startsWith('Edge Function')
          ? why
          : 'Something went wrong reaching the memories. Try again in a moment.',
      }]);
    } finally {
      setAsking(false);
      setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 50);
    }
  };

  // Only your own, and only with a confirm -- a tap away from deleting a
  // family memory is too close.
  const remove = (m: Memory) => {
    Alert.alert('Remove this memory?', m.body, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('memories').delete().eq('id', m.id);
          if (error) { Alert.alert('Could not remove that.'); return; }
          await fetchData();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />

      {/* The same header every tab has. This was a page of its own
          before it became a tab, and kept the back arrow with it. */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.logoRow}>
            <FamilyLogo />
            <Text style={styles.logoText} numberOfLines={1}>{familyName ?? 'Family Cup'}</Text>
          </View>
          <ProfileButton />
        </View>
        <Text style={styles.pageLabel}>Memories and family knowledge</Text>
        <Text style={styles.pageTitle}>Knowledge.</Text>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={8}>

        {answering && (
          <View style={styles.answering}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.askQ, { marginTop: 0 }]}>{answering}</Text>
              <Text style={styles.askHint}>Say roughly when it happened, even just the year.</Text>
            </View>
            <TouchableOpacity
              onPress={() => setAnswering(null)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Skip this question">
              <Text style={styles.answeringX}>✕</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.composer}>
          <TextInput
            ref={input}
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder={answering ? 'Type your answer…' : 'Ask about the family, or add a memory'}
            placeholderTextColor={C.inkDim}
            multiline
            maxLength={2000}
            editable={!asking}
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!draft.trim() || asking) && styles.sendOff]}
            onPress={() => send()}
            disabled={!draft.trim() || asking}
            accessibilityLabel="Send">
            <Text style={styles.sendText}>↑</Text>
          </TouchableOpacity>
        </View>

        {/* Once there is something in the box, say which you meant. The
            arrow still works and still lets Claude decide. Answering a
            question is always a memory, so it is not asked then. */}
        {!!draft.trim() && !asking && !answering && (
          <View style={styles.intentRow}>
            <TouchableOpacity
              style={styles.intentBtn}
              activeOpacity={0.8}
              onPress={() => send('question')}>
              <Text style={styles.intentText}>🔍  Search knowledge</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.intentBtn, styles.intentKeep]}
              activeOpacity={0.8}
              onPress={() => send('memory')}>
              <Text style={[styles.intentText, styles.intentKeepText]}>＋  Add memory</Text>
            </TouchableOpacity>
          </View>
        )}

        <ScrollView
          ref={scroller}
          style={{ flex: 1 }}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refresh} onRefresh={onRefresh} tintColor={C.inkMid} />}>

          <HintCard hintKey="knowledge" inset={false} />

          {turns.map((t, i) => (
            <View
              key={i}
              style={[styles.turn, t.role === 'you' ? styles.turnYou : styles.turnApp]}>
              <Text style={[styles.turnText, t.role === 'you' && styles.turnTextYou]}>{t.text}</Text>
              {t.role === 'app' && t.saved && <Text style={styles.savedTag}>Added to memories · 50 points</Text>}
              {t.role === 'app' && t.memoryId && t.familyId && profile && (
                <MemoryPhotos
                  memoryId={t.memoryId}
                  familyId={t.familyId}
                  profileId={profile.id}
                  photos={[]}
                  onChanged={fetchData}
                />
              )}
              {/* Reading a date out of a sentence is the part that gets
                  it wrong, and this is the moment somebody notices. */}
              {t.role === 'app' && t.memoryId && (
                <TouchableOpacity
                  onPress={() => {
                    const m = memories.find((x) => x.id === t.memoryId);
                    if (m) setEditing(m);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.turnEdit}>Fix the wording or the date</Text>
                </TouchableOpacity>
              )}
            </View>
          ))}

          {asking && (
            <View style={[styles.turn, styles.turnApp, styles.thinking]}>
              <ActivityIndicator size="small" color={C.inkMid} />
              <Text style={styles.thinkingText}>Looking back…</Text>
            </View>
          )}

          {/* ── Something worth writing down ─────────────────── */}
          {ask && !answering && turns.length === 0 && (
            <View style={styles.askBox}>
              <TouchableOpacity activeOpacity={0.85} onPress={startAnswer}>
                <Text style={styles.askLabel}>Weekly Memory Addition</Text>
                <Text style={styles.askQ}>{ask.question}</Text>
                <Text style={styles.askHint}>
                  Worth 50 points. Say roughly when it happened — even just the year — and it
                  files itself{ask.who ? ` under ${ask.who}` : ' with the family memories'}.
                </Text>
              </TouchableOpacity>
              {/* No answer to this one? There are others. */}
              <TouchableOpacity
                style={styles.askSkip}
                activeOpacity={0.7}
                onPress={() => router.push('/questions' as never)}>
                <Text style={styles.askSkipText}>Skip — show me other questions ›</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ── Flashbacks ───────────────────────────────────── */}
          {/* Photos first, then the memory of the week: two ways of
              looking back, so they sit in one box rather than two. */}
          <View style={styles.box}>
            <Text style={styles.boxLabel}>Flashbacks</Text>

            <Text style={styles.subLabel}>Photos</Text>
            {shots.length === 0 ? (
              <Text style={styles.emptyNote}>
                Nothing yet — contest photos turn up here once they are a couple of weeks old.
              </Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shotRow}>
                {shots.map((sh) => (
                  <View key={sh.id} style={styles.shot}>
                    {sh.kind === 'video' ? (
                      <View style={[styles.shotImg, styles.shotVideo]}><Text style={styles.shotPlay}>▶︎</Text></View>
                    ) : (
                      <Image source={{ uri: sh.photo_url }} style={styles.shotImg} resizeMode="cover" />
                    )}
                    <Text style={styles.shotWho} numberOfLines={1}>{sh.profiles?.username ?? 'Someone'}</Text>
                    <Text style={styles.shotWhen}>{shotWhen(sh.week_start)}</Text>
                    {!!sh.caption && <Text style={styles.shotCap} numberOfLines={2}>{sh.caption}</Text>}
                  </View>
                ))}
              </ScrollView>
            )}

            <Text style={[styles.subLabel, styles.subLabelGap]}>Memories</Text>
            {featured ? (
              <>
                <Text style={styles.featuredBody}>{featured.body}</Text>
                <Text style={styles.featuredMeta}>
                  {whenLabel(featured) || 'date unknown'}
                  {featured.people.length > 0 && ` · ${featured.people.join(', ')}`}
                </Text>
                {!!featured.edited_by && (
                  <Text style={styles.featuredEdited}>
                    Corrected by {featured.editor?.username ?? 'someone in the family'}
                  </Text>
                )}
                {profile && (
                  <MemoryPhotos
                    memoryId={featured.id}
                    familyId={featured.family_id}
                    profileId={profile.id}
                    photos={featured.memory_photos ?? []}
                    onChanged={fetchData}
                  />
                )}
                <View style={styles.featuredTools}>
                  {/* Anybody in the family may fix the record. Only the
                      person who wrote an entry may take it away. */}
                  <TouchableOpacity onPress={() => setEditing(featured)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={styles.featuredEdit}>Edit this memory</Text>
                  </TouchableOpacity>
                  {featured.created_by === profile?.id && (
                    <TouchableOpacity onPress={() => remove(featured)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Text style={styles.featuredX}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            ) : (
              <Text style={styles.emptyNote}>
                Nothing picked out this week yet.
              </Text>
            )}
          </View>

          {/* ── Family knowledge ─────────────────────────────── */}
          {memories.length > 0 && (
            <View style={styles.box}>
              <Text style={styles.boxLabel}>Family Knowledge</Text>
              <Text style={styles.emptyNote}>
                The written record — where everyone lived, went to school, worked and travelled.
                Open a person to read theirs, or to add to it.
              </Text>
              <View style={styles.peopleRow}>
                {/* Everything, whoever it is about -- the family record
                    read end to end rather than one life at a time. */}
                <TouchableOpacity
                  style={[styles.person, styles.personAll]}
                  activeOpacity={0.8}
                  onPress={() => router.push('/knowledge/Everyone' as never)}>
                  <Text style={styles.personName}>Everyone</Text>
                  <Text style={styles.personN}>{memories.length}</Text>
                </TouchableOpacity>
                {people.map((p) => (
                  <TouchableOpacity
                    key={p.name}
                    style={styles.person}
                    activeOpacity={0.8}
                    onPress={() => router.push(`/knowledge/${encodeURIComponent(p.name)}` as never)}>
                    <Text style={styles.personName}>{p.name}</Text>
                    <Text style={styles.personN}>{p.n}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {loading && <Text style={styles.emptyNote}>Loading…</Text>}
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
  container:   { flex: 1, backgroundColor: C.bg },
  header:      { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 20 },
  headerTop:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  logoRow:     { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoText:    { fontSize: 15, fontWeight: '600', color: C.ink },
  pageLabel:   { fontSize: 13, fontWeight: '500', color: C.inkMid, marginBottom: 2 },
  pageTitle:   { fontSize: 52, fontWeight: '400', lineHeight: 48, letterSpacing: -1.5, color: C.ink, fontStyle: 'italic' },

  intentRow:   { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingBottom: 12 },
  intentBtn:   { flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 14, backgroundColor: 'rgba(28,26,22,0.06)' },
  intentKeep:  { backgroundColor: 'rgba(58,107,74,0.14)' },
  intentText:  { fontSize: 13, fontWeight: '700', color: C.inkMid },
  intentKeepText: { color: C.green },
  body:        { paddingHorizontal: 20, paddingBottom: 20, gap: 10 },


  turn:        { borderRadius: 18, paddingVertical: 12, paddingHorizontal: 16, maxWidth: '88%' },
  turnYou:     { alignSelf: 'flex-end', backgroundColor: C.ink },
  turnApp:     { alignSelf: 'flex-start', backgroundColor: C.card },
  turnText:    { fontSize: 15, color: C.ink, lineHeight: 21 },
  turnTextYou: { color: '#fff' },
  savedTag:    { fontSize: 12, fontWeight: '700', color: C.green, marginTop: 6 },

  thinking:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thinkingText:{ fontSize: 14, color: C.inkMid },
  askBox:       { backgroundColor: 'rgba(212,95,46,0.07)', borderRadius: 18, padding: 18, marginTop: 12, borderWidth: 1, borderColor: 'rgba(212,95,46,0.18)' },
  askLabel:     { fontSize: 11, fontWeight: '800', color: C.accent, textTransform: 'uppercase', letterSpacing: 0.8 },
  askQ:         { fontSize: 17, fontWeight: '700', color: C.ink, lineHeight: 23, marginTop: 10 },
  askSkip:      { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(28,26,22,0.08)' },
  askSkipText:  { fontSize: 13, fontWeight: '700', color: C.accent },
  askHint:      { fontSize: 12, color: C.inkMid, lineHeight: 18, marginTop: 8 },

  answering:    { flexDirection: 'row', gap: 12, backgroundColor: 'rgba(212,95,46,0.07)', borderRadius: 18, padding: 16, marginHorizontal: 20, marginBottom: 10, borderWidth: 1, borderColor: 'rgba(212,95,46,0.18)' },
  answeringX:   { fontSize: 15, color: C.inkMid },

  box:          { backgroundColor: C.card, borderRadius: 18, padding: 18, marginTop: 12 },
  boxLabel:     { fontSize: 11, fontWeight: '700', color: C.accent, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10 },
  subLabel:     { fontSize: 12, fontWeight: '700', color: C.inkMid, marginBottom: 8 },
  subLabelGap:  { marginTop: 18 },
  featuredBody: { fontSize: 15, color: C.ink, lineHeight: 22 },
  featuredMeta: { fontSize: 12, color: C.inkMid, marginTop: 8 },
  featuredX:    { fontSize: 12, color: C.inkDim },
  featuredTools:  { flexDirection: 'row', gap: 16, marginTop: 12 },
  featuredEdit:   { fontSize: 12, fontWeight: '700', color: C.green },
  turnEdit:       { fontSize: 12, fontWeight: '700', color: C.green, marginTop: 10 },
  featuredEdited: { fontSize: 11, color: C.inkDim, marginTop: 4, fontStyle: 'italic' },
  emptyNote:    { fontSize: 13, color: C.inkMid, lineHeight: 19 },

  peopleRow:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  person:       { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(58,107,74,0.09)', borderRadius: 18, paddingVertical: 10, paddingHorizontal: 14 },
  personAll:    { backgroundColor: 'rgba(58,107,74,0.18)', borderWidth: 1, borderColor: 'rgba(58,107,74,0.3)' },
  personName:   { fontSize: 14, fontWeight: '700', color: C.ink },
  personN:      { fontSize: 11, fontWeight: '700', color: C.inkMid },

  shotRow:      { gap: 12, paddingRight: 4 },
  shot:         { width: 120 },
  shotImg:      { width: 120, height: 120, borderRadius: 12, backgroundColor: '#e8e2d8' },
  shotVideo:    { backgroundColor: '#1c1a16', alignItems: 'center', justifyContent: 'center' },
  shotPlay:     { fontSize: 30, color: '#fff' },
  shotWho:      { fontSize: 13, fontWeight: '700', color: C.ink, marginTop: 6 },
  shotWhen:     { fontSize: 11, color: C.inkDim, marginTop: 1 },
  shotCap:      { fontSize: 12, color: C.inkMid, marginTop: 2, lineHeight: 16 },

  composer:    { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 20, paddingTop: 2, paddingBottom: 14, backgroundColor: C.bg },
  input:       { flex: 1, minHeight: 44, maxHeight: 120, backgroundColor: C.card, borderRadius: 22, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, fontSize: 15, color: C.ink },
  sendBtn:     { width: 44, height: 44, borderRadius: 22, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  sendOff:     { opacity: 0.3 },
  sendText:    { fontSize: 22, color: '#fff', fontWeight: '700', lineHeight: 24 },
});
