import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Modal,
  TextInput,
  RefreshControl,
  Image,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase, PointSubmission, Profile } from '@/lib/supabase';
import {
  type QuickAdd, MAX_QUICK_ADDS, DEFAULT_QUICK_ADDS,
  blankQuickAdd, normalizeQuickAdds,
} from '@/lib/quickAdds';
import { EARN_RULES, rateOf, type EarnRule } from '@/lib/earnRules';
import { pointLabel } from '@/lib/points';
import { useAuth } from '@/context/AuthContext';
import FamilyLogo from '@/components/FamilyLogo';
import ProfileButton from '@/components/ProfileButton';
import HintCard from '@/components/HintCard';

// ── Design tokens ──────────────────────────────────────────────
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
  greenLt:  '#5a9b6e',
};

// Colours chosen for particular people. Keyed on username, which is what
// the chart and the activity dots are drawn from -- this family goes by
// their house names, so the old keys (Kris, Kari, Mom...) matched nobody
// and every bar fell through to a hash of the first letter. That hash
// collided on G and S, so Gryffindor and Slytherin drew the same colour.
// Anyone not named here is given a free colour by position instead.
const PERSON_COLORS: Record<string, string> = {
  Gryffindor: '#d45f2e',   // Kris
  Hufflepuff: '#3a6b4a',   // Kari
  Professor:  '#7a6abf',   // Mom
  Ravenclaw:  '#c4860a',   // Kelly
  Slytherin:  '#2a7fa5',   // Kyle
};
const PALETTE = ['#d45f2e','#3a6b4a','#7a6abf','#c4860a','#2a7fa5','#b45a7a','#4a7c8c','#9b6b3a'];

// Hands out a distinct colour per member, taking them in name order so
// the same person keeps the same colour, and skipping any colour this
// family's own names already claim.
function makePersonColor(members: string[]) {
  const taken = new Set(members.filter((n) => PERSON_COLORS[n]).map((n) => PERSON_COLORS[n]));
  const free  = PALETTE.filter((c) => !taken.has(c));
  const given = new Map<string, string>();
  let next = 0;
  for (const name of members) {
    if (PERSON_COLORS[name]) continue;
    given.set(name, free[next % free.length] ?? PALETTE[next % PALETTE.length]);
    next += 1;
  }
  return (name: string) =>
    PERSON_COLORS[name] ?? given.get(name) ?? PALETTE[name.length % PALETTE.length];
}

type ActivityItem = PointSubmission & { profiles?: { username: string; avatar_url: string | null } };

type FlatRow =
  | { type: 'dateHeader'; label: string; id: string }
  | { type: 'row'; item: ActivityItem; isLast: boolean; isFirst: boolean };

function buildFlatList(items: ActivityItem[]): FlatRow[] {
  const rows: FlatRow[] = [];
  let lastDate = '';
  let groupItems: ActivityItem[] = [];

  const flush = () => {
    groupItems.forEach((it, idx) => {
      rows.push({ type: 'row', item: it, isFirst: idx === 0, isLast: idx === groupItems.length - 1 });
    });
    groupItems = [];
  };

  for (const item of items) {
    const label = new Date(item.submitted_at).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
    });
    if (label !== lastDate) {
      flush();
      rows.push({ type: 'dateHeader', label, id: `header-${label}` });
      lastDate = label;
    }
    groupItems.push(item);
  }
  flush();
  return rows;
}

// A Quick Add card. `category` is fixed when the card is created and
// never edited, so renaming a card does not rewrite the history of the
// points already filed under it.
const CHART_H = 140;

export default function PointsScreen() {
  const router = useRouter();
  const { profile: myProfile, user, refreshProfile, familyName } = useAuth();
  const [flatRows,   setFlatRows]   = useState<FlatRow[]>([]);
  const [profiles,   setProfiles]   = useState<Profile[]>([]);
  // Bar and dot colours, settled once per family rather than per name.
  const personColor = useMemo(
    () => makePersonColor(profiles.map((p) => p.username)),
    [profiles],
  );
  // Set while the family has chosen not to see where anyone stands.
  const [hideUntil,  setHideUntil]  = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [submitModal, setSubmitModal] = useState(false);

  // Whichever Quick Add card is open, and who is ticked in it.
  const [activeAdd,     setActiveAdd]     = useState<number | null>(null);
  const [pickedUsers,   setPickedUsers]   = useState<Set<string>>(new Set());
  // Whether the rest of the family is on show, or just you.
  const [pickingOthers, setPickingOthers] = useState(false);
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // The family's Quick Add cards: two to start with, up to four.
  const [quickAdds,     setQuickAdds]     = useState<QuickAdd[]>(DEFAULT_QUICK_ADDS);
  const [editModal,     setEditModal]     = useState(false);
  const [draftAdds,     setDraftAdds]     = useState<QuickAdd[]>(DEFAULT_QUICK_ADDS);
  const [savingAdds,    setSavingAdds]    = useState(false);
  const [addsLoaded,    setAddsLoaded]    = useState(false);
  // The four that are the same for every family. The amounts are the
  // ones the database awards, so they are editable here too.
  const [rates,      setRates]      = useState<Record<string, number>>(
    Object.fromEntries(EARN_RULES.map((r) => [r.key, r.fallback])));
  const [draftRates, setDraftRates] = useState<Record<string, string>>({});

  // Custom submit state
  const [customName,   setCustomName]   = useState('');
  const [customPoints, setCustomPoints] = useState('');
  const [notes,        setNotes]        = useState('');
  const [photoUri,     setPhotoUri]     = useState<string | null>(null);
  const [submitting,   setSubmitting]   = useState(false);
  const [asking,       setAsking]       = useState(false);  // Request, not Add
  // A request can name someone else and can offer a choice of amounts.
  // The first amount is always the Points field, so the asker's own
  // suggestion is what stands if nobody votes.
  const [askFor,       setAskFor]       = useState<string | null>(null);
  const [poll,         setPoll]         = useState(false);
  // The extra amounts only. The Points field is always the first option,
  // so this holds at most four.
  const [pollOpts,     setPollOpts]     = useState<string[]>([]);

  useEffect(() => {
    if (!myProfile?.family_id) return;
    supabase
      .from('families')
      .select('quick_adds, point_values, contest_points')
      .eq('id', myProfile.family_id)
      .maybeSingle()
      .then(({ data }) => {
        setAddsLoaded(true);
        const restored = normalizeQuickAdds((data as any)?.quick_adds);
        if (restored) setQuickAdds(restored);
        const saved = (data as any)?.point_values ?? null;
        const contest = (data as any)?.contest_points ?? null;
        setRates(Object.fromEntries(EARN_RULES.map((r) => [r.key, rateOf(r, saved, contest)])));
      });
  }, [myProfile?.family_id]);

  const saveQuickAdds = async () => {
    // The four evergreen amounts ride along with the cards: one Save
    // for everything in the sheet. Anything not a plain number goes
    // back to the default rather than being stored as zero.
    const cleanRates: Record<string, number> = {};
    for (const r of EARN_RULES) {
      const typed = (draftRates[r.key] ?? '').trim();
      const n = Number(typed);
      cleanRates[r.key] = typed === '' || !Number.isFinite(n)
        ? r.fallback
        : Math.max(0, Math.min(1000, Math.round(n)));
    }
    // The contest keeps its own column; the rest are one blob.
    const values: Record<string, string> = {};
    for (const r of EARN_RULES) {
      if (r.key !== 'contest') values[r.key] = String(cleanRates[r.key]);
    }

    // A card with no name is one the family cleared out, so drop it.
    const cleaned = draftAdds
      .filter((q) => q.label.trim() !== '')
      .slice(0, MAX_QUICK_ADDS)
      .map((q) => ({
        emoji:    q.emoji.trim() || '⭐️',
        label:    q.label.trim(),
        points:   Math.max(1, parseInt(String(q.points), 10) || 10),
        category: q.category || 'miscellaneous',
      }));
    setSavingAdds(true);
    const { error } = await supabase
      .from('families')
      .update({ quick_adds: cleaned, point_values: values, contest_points: cleanRates.contest })
      .eq('id', myProfile!.family_id);
    setSavingAdds(false);
    if (error) { Alert.alert('Error', 'Could not save your Quick Add cards.'); return; }
    setQuickAdds(cleaned);
    setRates(cleanRates);
    setEditModal(false);
  };

  const fetchData = useCallback(async () => {
    const [{ data: acts }, { data: profs }, { data: fam }] = await Promise.all([
      supabase
        .from('point_submissions')
        .select('*, profiles(username, avatar_url)')
        .order('submitted_at', { ascending: false }),
      supabase.from('profiles').select('*').order('username'),
      supabase.from('families').select('hide_rankings_until').eq('id', myProfile?.family_id ?? '').maybeSingle(),
    ]);
    if (acts)  setFlatRows(buildFlatList(acts as ActivityItem[]));
    if (profs) setProfiles(profs as Profile[]);
    setHideUntil((fam as any)?.hide_rankings_until ?? null);
  }, [myProfile?.family_id]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([fetchData(), refreshProfile()]);
    setRefreshing(false);
  };

  const getInitials = (name: string) =>
    name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);

  // ── Photo helpers ─────────────────────────────────────────────
  const pickPhoto = async (setter: (uri: string) => void) => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow photo access.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true, aspect: [4, 3], quality: 0.7,
    });
    if (!result.canceled) setter(result.assets[0].uri);
  };

  const uploadPhoto = async (uri: string, folder = 'submissions'): Promise<string | null> => {
    try {
      const ext = uri.split('.').pop() ?? 'jpg';
      const fileName = `${folder}/${Date.now()}.${ext}`;
      const arrayBuffer = await (await fetch(uri)).arrayBuffer();
      const { error } = await supabase.storage
        .from('photos').upload(fileName, arrayBuffer, { contentType: `image/${ext}` });
      if (error) throw error;
      return supabase.storage.from('photos').getPublicUrl(fileName).data.publicUrl;
    } catch { return null; }
  };

  // ── Confirmation ──────────────────────────────────────────────
  // Shown after points land, naming who got them so it is clear it worked.
  const confirmAdded = (userIds: string[], points: number, what: string) => {
    const names = userIds
      .map((id) => (id === myProfile?.id ? 'You' : profiles.find((p) => p.id === id)?.username))
      .filter(Boolean) as string[];
    const who = names.length <= 1
      ? (names[0] ?? 'Someone')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    const each = names.length > 1 ? ' each' : '';
    Alert.alert('Points added 🏆', `${who}${each} got ${points} points for ${what}.`);
  };

  // ── Quick Add ─────────────────────────────────
  // One flow for every card. The points keep the card's name as it was
  // that day, so everywhere they show up says what the card said.
  // Every way to earn, cheapest first. The family's cards keep their
  // saved position in `index`, so tapping one still opens the right
  // card however the grid is sorted.
  const earnTiles = useMemo(() => {
    const tiles = [
      ...EARN_RULES.map((r: EarnRule) => ({
        key: `e-${r.key}`,
        emoji: r.emoji,
        label: r.short,
        full: r.label,
        points: rates[r.key] ?? r.fallback,
        auto: true,
        unit: r.unit,
        index: undefined as number | undefined,
      })),
      ...quickAdds.map((q, i) => ({
        key: `q-${i}`,
        emoji: q.emoji,
        label: q.label,
        full: q.label,
        points: q.points,
        auto: false,
        unit: 'each' as const,
        index: i,
      })),
    ];
    return tiles.sort((a, b) => a.points - b.points);
  }, [rates, quickAdds]);

  const openCard = activeAdd === null ? null : quickAdds[activeAdd];
  // Opens on you: claiming something you did is the ordinary case, and
  // it was asking everybody to pick their own name first. The others
  // are a tap away for the times it was somebody else too.
  const openQuickAdd = (i: number) => {
    setActiveAdd(i);
    setPickedUsers(new Set(myProfile ? [myProfile.id] : []));
    setPickingOthers(false);
  };
  const closeQuickAdd = () => { setActiveAdd(null); setPickedUsers(new Set()); setPickingOthers(false); };

  const handleQuickSubmit = async () => {
    const card = activeAdd === null ? null : quickAdds[activeAdd];
    if (!card) return;
    if (pickedUsers.size === 0) { Alert.alert('Select at least one person'); return; }
    setSubmittingAdd(true);
    const rows = Array.from(pickedUsers).map((uid) => ({
      user_id: uid,
      family_id: myProfile?.family_id,
      category: card.category,
      custom_name: card.label,
      points: card.points,
    }));
    const { error } = await supabase.from('point_submissions').insert(rows);
    setSubmittingAdd(false);
    if (error) { Alert.alert('Error', error.message); return; }
    closeQuickAdd();
    await Promise.all([fetchData(), refreshProfile()]);
    confirmAdded(rows.map((r) => r.user_id), card.points, card.label);
  };

  // ── Custom submit ─────────────────────────────────────────────
  const resetForm = () => {
    setCustomName(''); setCustomPoints(''); setNotes(''); setPhotoUri(null);
    setAskFor(null); setPoll(false); setPollOpts([]);
  };

  const handleSubmit = async () => {
    if (!myProfile) return;
    const pts = parseInt(customPoints, 10);
    if (!customName.trim()) { Alert.alert('Missing info', 'Please enter an activity name.'); return; }
    if (isNaN(pts) || pts <= 0) { Alert.alert('Invalid points', 'Enter a valid point amount > 0.'); return; }
    if (asking && poll) {
      const extra = pollOpts
        .map((v) => parseInt(v, 10))
        .filter((n) => !isNaN(n) && n > 0 && n !== pts);
      if (extra.length === 0) {
        Alert.alert('Add another amount', 'A poll needs at least two different amounts to choose between.');
        return;
      }
    }
    setSubmitting(true);
    let photoUrl: string | null = null;
    if (photoUri) photoUrl = await uploadPhoto(photoUri);
    // A poll carries its amounts in `options`, the Points field first.
    // Fewer than two amounts is just an ordinary request.
    const extras = pollOpts
      .map((v) => parseInt(v, 10))
      .filter((n) => !isNaN(n) && n > 0);
    const options = poll ? [...new Set([pts, ...extras])] : [];

    const { error } = asking
      ? await supabase.from('point_requests').insert({
          family_id: myProfile.family_id, requester_id: myProfile.id,
          beneficiary_id: askFor ?? myProfile.id,
          custom_name: customName.trim(), points: pts,
          options: options.length >= 2 ? options.slice(0, 5) : null,
          photo_url: photoUrl, notes: notes.trim() || null,
        })
      : await supabase.from('point_submissions').insert({
          user_id: myProfile.id, category: 'miscellaneous', family_id: myProfile?.family_id,
          custom_name: customName.trim(), points: pts,
          photo_url: photoUrl, notes: notes.trim() || null,
        });
    setSubmitting(false);
    if (error) { Alert.alert('Error', asking ? 'Could not send that request.' : 'Could not submit points.'); return; }
    const added = customName.trim();
    const wasAsking = asking;
    setSubmitModal(false); resetForm();
    await Promise.all([fetchData(), refreshProfile()]);
    if (wasAsking) {
      const forName = askFor && askFor !== myProfile.id
        ? (profiles.find((p) => p.id === askFor)?.username ?? 'them')
        : null;
      const amounts = poll ? [pts, ...pollOpts.map((v) => parseInt(v, 10))]
        .filter((n) => !isNaN(n) && n > 0) : [];
      Alert.alert(
        'Request sent 🙋',
        amounts.length >= 2
          ? `Your family will pick between ${[...new Set(amounts)].join(', ')} points for ${forName ?? 'you'}, for ${added}. It is settled in 48 hours — with no votes, the first amount stands.`
          : `Your family has been asked about ${pts} points for ${forName ? `${forName}, for ${added}` : added}. It is settled in 48 hours — approved unless more of them decline than approve.`,
      );
    } else {
      confirmAdded([myProfile.id], pts, added);
    }
  };

  // ── Render ────────────────────────────────────────────────────
  const renderRow = ({ item: row }: { item: FlatRow }) => {
    if (row.type === 'dateHeader') {
      return (
        <View style={styles.dateHeader}>
          <Text style={styles.dateHeaderText}>{row.label}</Text>
        </View>
      );
    }
    const { item, isLast } = row;
    const name  = item.profiles?.username ?? 'Someone';
    const label = pointLabel(item);
    return (
      <View style={[styles.actRow, !isLast && styles.actBorder]}>
        <View style={[styles.actDot, { backgroundColor: personColor(name) }]} />
        <View style={styles.actInfo}>
          <Text style={styles.actName} numberOfLines={1}>{name}</Text>
          <Text style={styles.actReason}>{label}</Text>
          {item.photo_url
            ? <Image source={{ uri: item.photo_url }} style={styles.actPhoto} resizeMode="cover" />
            : null}
        </View>
        <Text style={styles.actPts}>+{item.points}</Text>
      </View>
    );
  };

  // The chart wants them tallest first; the rest of this screen wants
  // them by name, so sort a copy.
  // Hidden while today is on or before the date, so it lifts by itself.
  const rankingsHidden = !!hideUntil && new Date().toISOString().slice(0, 10) <= hideUntil;
  const hiddenUntilLabel = hideUntil
    ? new Date(hideUntil + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
    : '';

  const ranked = [...profiles].sort((a, b) => (b.total_points ?? 0) - (a.total_points ?? 0));
  const topPts = ranked[0]?.total_points ?? 0;
  const lowPts = ranked.length ? (ranked[ranked.length - 1].total_points ?? 0) : 0;
  // Half the spread again below the lowest score, so the last bar still
  // has real height while the gaps between everyone are visible.
  const floor  = topPts > lowPts ? Math.max(0, lowPts - (topPts - lowPts) * 0.55) : 0;
  const barFrac = (pts: number) =>
    topPts > floor ? Math.min(1, Math.max(0, (pts - floor) / (topPts - floor))) : 1;

  const ListHeader = (
    <View>
      {/* Page header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.logoRow}>
            <FamilyLogo />
            <Text style={styles.logoText} numberOfLines={1}>{familyName ?? 'Family Cup'}</Text>
          </View>
          <ProfileButton />
        </View>
        <Text style={styles.pageLabel}>Standings</Text>
        <Text style={styles.pageTitle}>The Cup.</Text>
      </View>

      <HintCard hintKey="cup" />

      {/* ── WHERE EVERYONE STANDS ──────────────────────── */}
      {rankingsHidden && (
        <View style={styles.chartCard}>
          <View style={styles.hiddenBox}>
            <Text style={styles.hiddenEmoji}>🤫</Text>
            <Text style={styles.hiddenTitle}>Standings are hidden</Text>
            <Text style={styles.hiddenBody}>
              Nobody can see what place they are in until {hiddenUntilLabel}. Points are still
              being counted, and everything below shows who scored what.
            </Text>
          </View>
          <TouchableOpacity
            style={styles.historyLink}
            onPress={() => router.push('/cup/history' as never)}
            activeOpacity={0.6}>
            <Text style={styles.historyIcon}>🏆</Text>
            <Text style={styles.historyLabel}>Family Cup History</Text>
            <Text style={styles.historyChevron}>›</Text>
          </TouchableOpacity>
        </View>
      )}

      {!rankingsHidden && ranked.length > 0 && (
        <View style={styles.chartCard}>
          <View style={styles.barsArea}>
            {ranked.map((p, i) => {
              const isMe = p.id === myProfile?.id;
              const barH = Math.max(CHART_H * barFrac(p.total_points ?? 0), 14);
              return (
                <TouchableOpacity
                  key={p.id}
                  style={styles.barCol}
                  onPress={() => router.push(`/cup/${p.id}` as never)}
                  activeOpacity={0.75}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}>
                  <View style={[styles.barClip, { height: barH }]}>
                    <View style={[styles.bar, { height: barH, backgroundColor: personColor(p.username) }]}>
                      <Text style={styles.barPtsInner}>{(p.total_points ?? 0).toLocaleString()}</Text>
                      {isMe && <View style={styles.barDot} />}
                    </View>
                  </View>
                  <Text
                    style={[styles.barName, isMe && styles.barNameMe]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                    ellipsizeMode="tail">
                    {p.username}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            style={styles.historyLink}
            onPress={() => router.push('/cup/history' as never)}
            activeOpacity={0.6}>
            <Text style={styles.historyIcon}>🏆</Text>
            <Text style={styles.historyLabel}>Family Cup History</Text>
            <Text style={styles.historyChevron}>›</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Add or Set Points: every way to earn, in one place */}
      <View style={styles.section}>
        <View style={styles.quickHeader}>
          <Text style={styles.sectionLabel}>Add or Set Points</Text>
          <TouchableOpacity
            onPress={() => {
              setDraftAdds(quickAdds);
              setDraftRates(Object.fromEntries(EARN_RULES.map((r) => [r.key, String(rates[r.key] ?? r.fallback)])));
              setEditModal(true);
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={styles.editLink}>Edit</Text>
          </TouchableOpacity>
        </View>
        {/* Request comes first and stays first: it is the way in
            for anything the other cards do not cover, so it should not
            move about as amounts change. The rest are sorted by what
            they are worth. */}
        <View style={styles.quickGrid}>
          <TouchableOpacity
            style={[styles.quickCard, styles.quickAsk]}
            activeOpacity={0.8}
            onPress={() => { setAsking(true); setSubmitModal(true); }}>
            <Text style={styles.quickEmoji} numberOfLines={1}>🙋</Text>
            <Text style={[styles.quickName, styles.quickAskName]}>Request One-Off Points</Text>
          </TouchableOpacity>

          {earnTiles.map((t) => (
            <TouchableOpacity
              key={t.key}
              style={[styles.quickCard, t.auto && styles.quickAuto]}
              activeOpacity={0.75}
              onPress={() => {
                if (t.auto) {
                  Alert.alert(
                    t.full,
                    `Worth ${t.points} ${t.points === 1 ? 'point' : 'points'} ` +
                    `${t.unit === 'win' ? 'a win' : 'each time'}, given automatically when you do it. ` +
                    `There is nothing to claim.`,
                  );
                  return;
                }
                if (t.index !== undefined) openQuickAdd(t.index);
              }}>
              <Text style={styles.quickEmoji} numberOfLines={1}>{t.emoji}</Text>
              <Text style={styles.quickName}>{t.label}</Text>
              <Text style={styles.quickPts}>+{t.points}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {quickAdds.length === 0 && (
          <Text style={styles.quickEmpty}>
            {addsLoaded ? 'Tap Edit to add what else your family counts.' : ' '}
          </Text>
        )}
      </View>

      {/* Activity header */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>All Activity</Text>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar style="dark" />

      <ScrollView
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} />}
      >
        {ListHeader}
        <View style={styles.activityCard}>
          {flatRows.length === 0 ? (
            <View style={styles.actRow}>
              <Text style={styles.emptyText}>No activity yet — be the first to score!</Text>
            </View>
          ) : (
            flatRows.map((row) => {
              const key = row.type === 'dateHeader' ? row.id : row.item.id;
              return <View key={key}>{renderRow({ item: row })}</View>;
            })
          )}
        </View>
        <View style={{ height: 20 }} />
      </ScrollView>

      {/* ── Edit Quick Add Modal ──────────────────────────── */}
      <Modal visible={editModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setEditModal(false)}>
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={() => setEditModal(false)}>
              <Text style={styles.modalCancel}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Add or Set Points</Text>
            <TouchableOpacity onPress={saveQuickAdds} disabled={savingAdds}>
              <Text style={[styles.modalDone, savingAdds && { opacity: 0.4 }]}>Save</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
            {/* One row shape for everything in here: icon, name,
                amount. The four the app awards itself have a fixed
                icon and name, so those two are plain text rather than
                fields -- but the row, the amount box and the "points
                each" after it are the same as the family's own. */}
            <Text style={styles.editIntro}>
              Set what each is worth for your family. The first four are always
              open to everyone and the app awards them on its own; the rest are
              yours to name, and are the ones you tap on The Cup to claim.
            </Text>

            <View style={styles.earnList}>
              {EARN_RULES.map((r: EarnRule) => (
                <View key={r.key} style={[styles.editRow, styles.earnBorder]}>
                  <View style={styles.editEmojiFixed}>
                    <Text style={styles.editEmojiText}>{r.emoji}</Text>
                  </View>
                  <View style={styles.editFields}>
                    <Text style={styles.editNameFixed} numberOfLines={2}>{r.label}</Text>
                    <View style={styles.editPtsRow}>
                      <TextInput
                        style={[styles.input, styles.editPtsInput]}
                        value={draftRates[r.key] ?? ''}
                        onChangeText={(t) => setDraftRates((d) => ({ ...d, [r.key]: t.replace(/[^0-9]/g, '') }))}
                        keyboardType="number-pad"
                        maxLength={4}
                        selectTextOnFocus
                        accessibilityLabel={`Points for ${r.label}`}
                      />
                      <Text style={styles.editPtsSuffix}>
                        {r.unit === 'win' ? 'points a win' : 'points each'}
                      </Text>
                    </View>
                  </View>
                  {/* Nothing to remove: these exist for every family. */}
                  <View style={styles.editRemoveGap} />
                </View>
              ))}

              {draftAdds.map((q, i) => (
                <View key={i} style={[styles.editRow, i < draftAdds.length - 1 && styles.earnBorder]}>
                  {/* An ordinary text field: tap it and use the emoji key. */}
                  <TextInput
                    style={styles.editEmojiInput}
                    value={q.emoji}
                    onChangeText={(t) => setDraftAdds((d) => d.map((x, j) => j === i ? { ...x, emoji: t.slice(0, 8) } : x))}
                    maxLength={8}
                    placeholder="⭐️"
                    placeholderTextColor={C.inkDim}
                    accessibilityLabel={`Icon for ${q.label || 'this one'}`}
                  />
                  <View style={styles.editFields}>
                    <TextInput
                      style={styles.input}
                      value={q.label}
                      onChangeText={(t) => setDraftAdds((d) => d.map((x, j) => j === i ? { ...x, label: t } : x))}
                      placeholder="What it is called"
                      placeholderTextColor={C.inkDim}
                    />
                    <View style={styles.editPtsRow}>
                      <TextInput
                        style={[styles.input, styles.editPtsInput]}
                        value={String(q.points)}
                        onChangeText={(t) => setDraftAdds((d) => d.map((x, j) => j === i ? { ...x, points: t.replace(/[^0-9]/g, '') as any } : x))}
                        keyboardType="number-pad"
                        placeholder="10"
                        placeholderTextColor={C.inkDim}
                      />
                      <Text style={styles.editPtsSuffix}>points each</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    onPress={() => setDraftAdds((d) => d.filter((_, j) => j !== i))}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel={`Remove ${q.label || 'this one'}`}>
                    <Text style={styles.editRemove}>✕</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>

            <Text style={styles.editNote}>
              A change applies to everything earned from now on — nobody loses what
              they have already banked. Up to {MAX_QUICK_ADDS} of your own.
            </Text>

            {draftAdds.length < MAX_QUICK_ADDS && (
              <TouchableOpacity
                style={styles.editAddBtn}
                onPress={() => setDraftAdds((d) => [...d, blankQuickAdd()])}
                activeOpacity={0.75}>
                <Text style={styles.editAddText}>+ Add a card</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ── Quick Add Modal ───────────────────── */}
      <Modal
        visible={activeAdd !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeQuickAdd}>
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={closeQuickAdd} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <Text style={styles.modalCancel}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {openCard ? `${openCard.emoji} ${openCard.label}` : ''}
            </Text>
            <TouchableOpacity onPress={handleQuickSubmit} disabled={submittingAdd}>
              {submittingAdd
                ? <ActivityIndicator color={C.accent} />
                : <Text style={styles.modalDone}>Add +{openCard?.points ?? 0}</Text>}
            </TouchableOpacity>
          </View>
          <Text style={styles.modalSubtitle}>
            {pickingOthers
              ? `Who gets ${openCard?.label.toLowerCase() ?? 'these points'}?`
              : `Adding ${openCard?.label.toLowerCase() ?? 'these points'} for you.`}
          </Text>
          <ScrollView contentContainerStyle={styles.modalScroll} keyboardDismissMode="on-drag">
            {!pickingOthers && (
              <TouchableOpacity
                style={styles.othersLink}
                activeOpacity={0.7}
                onPress={() => setPickingOthers(true)}>
                <Text style={styles.othersLinkText}>Add points for someone else</Text>
              </TouchableOpacity>
            )}

            {(pickingOthers ? profiles : profiles.filter((p) => p.id === myProfile?.id)).map((p) => {
              const selected = pickedUsers.has(p.id);
              return (
                <TouchableOpacity key={p.id} style={[styles.personRow, selected && styles.personRowSelected]}
                  onPress={() => { const next = new Set(pickedUsers); selected ? next.delete(p.id) : next.add(p.id); setPickedUsers(next); }}>
                  <View style={[styles.personDot, { backgroundColor: personColor(p.username) }]} />
                  <Text style={[styles.personName, selected && styles.personNameSelected]}>{p.username}</Text>
                  <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                    {selected && <Text style={styles.checkmark}>✓</Text>}
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </Modal>

      {/* ── Photo Contest Modal ───────────────────────────── */}
      <Modal visible={submitModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSubmitModal(false)}>
        <KeyboardAvoidingView style={styles.modalContainer} behavior={Platform.OS === 'ios' ? undefined : 'height'}>
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={() => { setSubmitModal(false); resetForm(); }} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <Text style={styles.modalCancel}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.modalTitle}>{asking ? 'Request Points' : 'Submit Points'}</Text>
            <TouchableOpacity onPress={handleSubmit} disabled={submitting}>
              {submitting ? <ActivityIndicator color={C.accent} /> : <Text style={styles.modalDone}>Submit</Text>}
            </TouchableOpacity>
          </View>
          <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {asking && (
              <>
                <Text style={styles.formLabel}>Who are these points for?</Text>
                <View style={styles.forRow}>
                  {profiles.map((p) => {
                    const on = (askFor ?? myProfile?.id) === p.id;
                    const me = p.id === myProfile?.id;
                    return (
                      <TouchableOpacity
                        key={p.id}
                        style={[styles.forChip, on && styles.forChipOn]}
                        onPress={() => setAskFor(p.id)}
                        activeOpacity={0.8}>
                        <Text style={[styles.forChipText, on && styles.forChipTextOn]}>
                          {me ? 'Me' : p.username}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}
            <Text style={styles.formLabel}>Activity Name</Text>
            <TextInput style={styles.input} value={customName} onChangeText={setCustomName}
              placeholder="e.g. Cooked a family recipe" placeholderTextColor={C.inkDim} />
            <Text style={styles.formLabel}>Points</Text>
            <TextInput style={styles.input} value={customPoints} onChangeText={setCustomPoints}
              placeholder="e.g. 25" placeholderTextColor={C.inkDim} keyboardType="number-pad" />
            {/* The Points field above is the first option on a poll, so
                turning one on only ever adds the alternatives. */}
            {asking && !poll && (
              <TouchableOpacity
                style={styles.pollToggle}
                onPress={() => { setPoll(true); setPollOpts(['']); }}
                activeOpacity={0.7}>
                <Text style={styles.pollToggleText}>+  Create a poll</Text>
              </TouchableOpacity>
            )}
            {asking && poll && (
              <>
                {pollOpts.map((v, i) => (
                  <View key={i} style={styles.pollOptRow}>
                    <TextInput
                      style={[styles.input, styles.pollOptInput]}
                      value={v}
                      onChangeText={(t) => setPollOpts((o) => o.map((x, j) => (j === i ? t : x)))}
                      placeholder="Another amount"
                      placeholderTextColor={C.inkDim}
                      keyboardType="number-pad" />
                    <TouchableOpacity
                      onPress={() => setPollOpts((o) => {
                        const next = o.filter((_, j) => j !== i);
                        // Removing the last alternative is the way back
                        // out of poll mode -- no second button needed.
                        if (next.length === 0) setPoll(false);
                        return next;
                      })}
                      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                      <Text style={styles.pollOptRemove}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}
                {pollOpts.length < 4 && (
                  <TouchableOpacity
                    style={styles.pollToggle}
                    onPress={() => setPollOpts((o) => [...o, ''])}
                    activeOpacity={0.7}>
                    <Text style={styles.pollToggleText}>+  Add another option</Text>
                  </TouchableOpacity>
                )}
                <Text style={styles.pollHint}>
                  The family picks one amount. If nobody votes, the Points amount stands.
                </Text>
              </>
            )}
            <Text style={styles.formLabel}>Notes (optional)</Text>
            <TextInput style={[styles.input, styles.inputMulti]} value={notes} onChangeText={setNotes}
              placeholder="Add a note..." placeholderTextColor={C.inkDim} multiline numberOfLines={3} />
            <Text style={styles.formLabel}>Photo (optional)</Text>
            <TouchableOpacity style={styles.photoButton} onPress={() => pickPhoto(setPhotoUri)}>
              {photoUri
                ? <Image source={{ uri: photoUri }} style={styles.photoPreview} />
                : <View style={styles.photoPlaceholder}><Text style={styles.photoIcon}>📷</Text><Text style={styles.photoText}>Tap to attach a photo</Text></View>}
            </TouchableOpacity>
            {photoUri && <TouchableOpacity onPress={() => setPhotoUri(null)} style={styles.removePhotoBtn}><Text style={styles.removePhoto}>Remove photo</Text></TouchableOpacity>}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  chartCard:   { marginHorizontal: 20, marginBottom: 4, backgroundColor: C.card, borderRadius: 22, paddingHorizontal: 20, paddingTop: 24, paddingBottom: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 3 },
  barsArea:    { flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: CHART_H, marginBottom: 10 },
  barCol:      { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 6, height: '100%' },
  barClip:     { width: '100%', overflow: 'hidden', borderRadius: 8 },
  bar:         { width: '100%', borderRadius: 8, position: 'relative', minHeight: 4 },
  barPtsInner: { position: 'absolute', top: 8, alignSelf: 'center', fontSize: 10, fontStyle: 'italic', color: 'rgba(255,255,255,0.85)', letterSpacing: -0.2 },
  barDot:      { position: 'absolute', top: 22, alignSelf: 'center', width: 6, height: 6, backgroundColor: 'rgba(255,255,255,0.7)', borderRadius: 3 },
  barName:     { fontSize: 11, fontWeight: '600', color: C.inkMid, textAlign: 'center' },
  barNameMe:   { color: C.ink, fontWeight: '800' },
  hiddenBox:    { alignItems: 'center', paddingVertical: 14, paddingHorizontal: 6, marginBottom: 14 },
  hiddenEmoji:  { fontSize: 30 },
  hiddenTitle:  { fontSize: 17, fontWeight: '700', color: C.ink, marginTop: 10 },
  hiddenBody:   { fontSize: 13, color: C.inkMid, lineHeight: 19, textAlign: 'center', marginTop: 6 },
  historyLink: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(28,26,22,0.07)' },
  historyIcon:    { fontSize: 14 },
  historyLabel:   { flex: 1, fontSize: 12, fontWeight: '600', color: C.ink, letterSpacing: 0.2 },
  historyChevron: { fontSize: 14, color: C.inkDim },
  list:      { paddingBottom: 48 },

  // Header
  header:      { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 20 },
  headerTop:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  logoRow:     { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoIcon:    { width: 30, height: 30, backgroundColor: C.ink, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  logoEmoji:   { fontSize: 15 },
  logoText:    { fontSize: 15, fontWeight: '600', color: C.ink },
  headerRight:  { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerYear:  { fontSize: 13, fontWeight: '500', color: C.inkMid },
  pageLabel:   { fontSize: 13, fontWeight: '500', color: C.inkMid, marginBottom: 2 },
  pageTitle:   { fontSize: 52, fontWeight: '400', lineHeight: 48, letterSpacing: -1.5, color: C.ink, fontStyle: 'italic' },

  // Sections
  section:      { paddingHorizontal: 20, paddingTop: 20 },
  sectionLabel: { fontSize: 11, fontWeight: '600', letterSpacing: 1, textTransform: 'uppercase', color: C.inkDim, marginBottom: 10 },

  // Quick Add
  quickHeader:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  editLink:      { fontSize: 14, fontWeight: '600', color: C.accent },
  editIntro:     { fontSize: 13, color: C.inkMid, lineHeight: 19, marginBottom: 20 },
  editRow:       { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 14, paddingVertical: 16 },
  // The four the app awards itself: a fixed icon and name, sitting in
  // the same places as the editable ones so the rows line up.
  editEmojiFixed:{ width: 54, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  editEmojiText: { fontSize: 24 },
  editNameFixed: { fontSize: 16, fontWeight: '700', color: C.ink, paddingVertical: 14, lineHeight: 21 },
  // Keeps the amount boxes in line with the rows that have an ✕.
  editRemoveGap: { width: 17, paddingLeft: 2 },
  editEmojiInput:{ width: 54, height: 50, borderRadius: 12, backgroundColor: C.bg, borderWidth: 1, borderColor: 'rgba(28,26,22,0.10)', textAlign: 'center', fontSize: 24 },
  editRemove:    { fontSize: 17, color: C.inkDim, marginTop: 15, paddingLeft: 2 },
  editAddBtn:    { borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(28,26,22,0.20)', paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  editAddText:   { fontSize: 15, fontWeight: '600', color: C.accent },
  editNote:    { fontSize: 12, color: C.inkMid, lineHeight: 18, marginTop: -4, marginBottom: 20 },

  earnList:    { backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  earnRow:     { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 13, paddingHorizontal: 14 },
  earnBorder:  { borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.06)' },
  earnEmoji:   { fontSize: 18 },
  earnName:    { fontSize: 14.5, color: C.ink, fontWeight: '700' },

  // Three across, so twelve of them stay a glance rather than a scroll.
  quickGrid:   { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // No line cap and a minimum height rather than a fixed one: a long
  // name wraps and the row grows, instead of being cut off.
  quickCard:   { width: '31.5%', flexShrink: 0, minHeight: 104, backgroundColor: C.card, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 10, alignItems: 'flex-start', gap: 3, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  // The four the app awards itself: a shade back, since there is
  // nothing to claim on them.
  quickAuto:   { backgroundColor: '#ece6dc', shadowOpacity: 0 },
  // The way in for anything the others do not cover, so it reads as
  // the odd one out.
  // Darker than the automatic four without going to full ink: enough
  // to read as the odd one out, not enough to shout.
  quickAsk:    { backgroundColor: '#cfc2ac', shadowOpacity: 0 },
  quickAskName:{ color: C.ink },
  quickEmoji:  { fontSize: 17 },
  quickName:   { fontSize: 11.5, fontWeight: '700', color: C.ink, lineHeight: 15, flexGrow: 1 },
  quickPts:    { fontSize: 13.5, fontWeight: '800', color: '#3a6b4a', marginTop: 2 },

  quickEmpty:    { fontSize: 14, color: C.inkMid, paddingVertical: 8 },
  editFields:    { flex: 1, gap: 8 },
  editPtsRow:    { flexDirection: 'row', alignItems: 'center', gap: 10 },
  editPtsInput:  { width: 90 },
  editPtsSuffix: { fontSize: 14, color: C.inkMid },

  // Request: who for, and the poll amounts
  forRow:        { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  forChip:       { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: C.bg, borderWidth: 1, borderColor: 'rgba(28,26,22,0.12)' },
  forChipOn:     { backgroundColor: C.ink, borderColor: C.ink },
  forChipText:   { fontSize: 14, fontWeight: '600', color: C.ink },
  forChipTextOn: { color: '#fff' },
  pollToggle:    { paddingVertical: 10, marginTop: 2 },
  pollToggleText:{ fontSize: 14, fontWeight: '600', color: C.accent },
  pollHint:      { fontSize: 12, color: C.inkMid, lineHeight: 17, marginTop: 6 },
  pollOptRow:    { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  pollOptInput:  { flex: 1 },
  pollOptRemove: { fontSize: 15, color: C.inkDim, paddingHorizontal: 2 },

  // Submit button

  // Activity list
  activityCard: { backgroundColor: C.card, borderRadius: 22, overflow: 'hidden', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 3, marginHorizontal: 20 },
  dateHeader:   { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6, backgroundColor: 'rgba(28,26,22,0.02)', borderBottomWidth: 1, borderBottomColor: C.border },
  dateHeaderText:{ fontSize: 10, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: C.inkDim },
  actRow:       { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 13, backgroundColor: C.card },
  actBorder:    { borderBottomWidth: 1, borderBottomColor: C.border },
  actDot:       { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  actInfo:      { flex: 1 },
  actName:      { fontSize: 14, fontWeight: '600', color: C.ink },
  actReason:    { fontSize: 12, color: C.inkMid, marginTop: 1, fontStyle: 'italic' },
  actPhoto:     { width: '100%', height: 140, borderRadius: 8, marginTop: 8 },
  actPts:       { fontSize: 18, color: C.greenLt, letterSpacing: -0.3, fontStyle: 'italic' },
  emptyText:    { flex: 1, fontSize: 13, color: C.inkMid, textAlign: 'center', paddingVertical: 4 },

  // Modals
  modalContainer: { flex: 1, backgroundColor: C.card },
  modalHeader:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: C.border },
  modalCancel:    { fontSize: 16, color: C.inkMid },
  modalTitle:     { fontSize: 17, fontWeight: '700', color: C.ink },
  modalDone:      { fontSize: 16, fontWeight: '700', color: C.accent },
  modalSubtitle:  { fontSize: 14, color: C.inkMid, paddingHorizontal: 20, paddingTop: 12 },
  modalScroll:    { padding: 20, paddingBottom: 40 },
  formLabel:      { fontSize: 11, fontWeight: '600', color: C.inkDim, marginBottom: 8, marginTop: 20, textTransform: 'uppercase', letterSpacing: 0.8 },

  // Person picker
  othersLink:     { alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 2, marginBottom: 6 },
  othersLinkText: { fontSize: 14, fontWeight: '700', color: C.accent },

  personRow:         { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.bg, borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1.5, borderColor: 'transparent' },
  personRowSelected: { borderColor: C.green, backgroundColor: C.greenBg },
  personDot:         { width: 10, height: 10, borderRadius: 5 },
  personName:        { flex: 1, fontSize: 16, fontWeight: '600', color: C.ink },
  personNameSelected:{ color: C.green },
  checkbox:          { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: 'rgba(28,26,22,0.2)', alignItems: 'center', justifyContent: 'center' },
  checkboxSelected:  { backgroundColor: C.green, borderColor: C.green },
  checkmark:         { color: '#fff', fontSize: 13, fontWeight: '700' },

  // Form inputs
  input:          { backgroundColor: C.bg, borderRadius: 12, padding: 14, fontSize: 16, color: C.ink, borderWidth: 1, borderColor: 'rgba(28,26,22,0.1)' },
  inputMulti:     { height: 80, textAlignVertical: 'top' },
  photoButton:    { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(28,26,22,0.15)', borderStyle: 'dashed' },
  photoPlaceholder:{ height: 100, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, gap: 8 },
  photoIcon:      { fontSize: 28 },
  photoText:      { color: C.inkMid, fontSize: 13 },
  photoPreview:   { width: '100%', height: 180 },
  removePhotoBtn: { paddingVertical: 12, alignItems: 'center' },
  removePhoto:    { color: '#EF4444', fontSize: 13 },
});
