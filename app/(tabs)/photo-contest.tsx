import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import { Image as ExpoImage } from 'expo-image';
import NaturalImage from '@/components/NaturalImage';
import HintCard from '@/components/HintCard';
import FamilyLogo from '@/components/FamilyLogo';
import ProfileButton from '@/components/ProfileButton';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { uploadPhoto, uploadVideo, versioned } from '@/lib/images';

const C = {
  bg:       '#f5f0e8',
  card:     '#ffffff',
  ink:      '#1c1a16',
  inkMid:   'rgba(28,26,22,0.5)',
  inkDim:   'rgba(28,26,22,0.3)',
  border:   'rgba(28,26,22,0.08)',
  borderMd: 'rgba(28,26,22,0.13)',
  accent:   '#d45f2e',
  green:    '#3a6b4a',
  greenBg:  'rgba(58,107,74,0.08)',
};

const { width: SCREEN_W } = Dimensions.get('window');
// One photo fills the view at a time, with a sliver of the next
// showing so it is obvious the week scrolls sideways.
const CARD_W = SCREEN_W - 56;

// Long enough for a real sentence, short enough that a card stays a card.
const CAPTION_MAX = 140;

type Entry = {
  id: string;
  profile_id: string;
  week_start: string;
  photo_url: string;
  // The 400px copy. Null for anything posted before thumbnails existed,
  // in which case the list falls back to the full photo.
  thumb_url: string | null;
  kind: 'image' | 'video';
  caption: string | null;
  profiles?: { username: string } | null;
};
type Vote = { entry_id: string; voter_id: string; profiles?: { username: string } | null };

// How many weeks of photos to hold at once. This screen used to fetch
// every entry ever posted and render all of them at full size, so
// opening the tab pulled the family's whole album down the wire. Five
// weeks is a month of looking back; older ones load when asked for.
const WEEKS_AT_A_TIME = 5;

// A contest week is named for the Monday its submissions are due, so the
// live week is the upcoming Monday (or today, if today is Monday). Voting
// then runs through the Tuesday after.
function contestWeek(d: Date): string {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const ahead = (8 - copy.getDay()) % 7; // Mon = 0 days ahead
  copy.setDate(copy.getDate() + ahead);
  return `${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
}

function weekLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `Week of ${new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`;
}

// Submissions are due Monday (the day the week is named for) and voting
// closes at the end of Tuesday, so a week is open for hearts through
// week_start + 1 day.
function votingOpen(weekStart: string): boolean {
  const [y, m, d] = weekStart.split('-').map(Number);
  const closes = new Date(y, m - 1, d + 1, 23, 59, 59, 999);
  return new Date() <= closes;
}

export default function PhotoContestScreen() {
  const router = useRouter();
  // Home sends the week a photo belongs to, so tapping it lands on that
  // week rather than the top of the page.
  const { week: jumpTo } = useLocalSearchParams<{ week?: string }>();
  const scroller = useRef<ScrollView>(null);
  const weekTops = useRef<Record<string, number>>({});
  const jumped = useRef(false);
  const { profile, familyName } = useAuth();
  const [entries, setEntries]   = useState<Entry[]>([]);
  const [votes, setVotes]       = useState<Vote[]>([]);
  const [loading, setLoading]   = useState(true);
  const [refreshing, setRefresh]= useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing]     = useState<Entry | null>(null);
  // A Modal renders in its own native hierarchy with no SafeAreaProvider
  // above it, so a SafeAreaView inside one measures a zero inset and the
  // close button lands under the status bar, where iOS eats the taps.
  // Read the insets here, where the provider is in scope, and pad by hand.
  const insets = useSafeAreaInsets();
  // How far back we are currently showing. Raised by "See older weeks".
  const [weeksBack, setWeeksBack] = useState(WEEKS_AT_A_TIME);
  // Whether there is anything older still to come.
  const [more, setMore] = useState(false);

  const thisWeek = contestWeek(new Date());

  // The oldest week currently loaded. Weeks are Mondays, so stepping
  // back seven days at a time lands on one every time.
  const cutoffWeek = (() => {
    const [y, m, d] = thisWeek.split('-').map(Number);
    const back = new Date(y, m - 1, d);
    back.setDate(back.getDate() - weeksBack * 7);
    return `${back.getFullYear()}-${String(back.getMonth() + 1).padStart(2, '0')}-${String(back.getDate()).padStart(2, '0')}`;
  })();

  const fetchData = useCallback(async () => {
    const [{ data: e }, { data: v }, { count: older }] = await Promise.all([
      supabase
        .from('photo_entries')
        .select('id, profile_id, week_start, photo_url, thumb_url, kind, caption, profiles(username)')
        .eq('hidden', false)
        // Only the recent weeks. Everything ever posted used to come
        // down here, and every one of them was then rendered full size.
        .gte('week_start', cutoffWeek)
        .order('week_start', { ascending: false })
        .order('created_at', { ascending: true }),
      supabase
        .from('photo_votes')
        .select('entry_id, voter_id, profiles!voter_id(username)'),
      // Is there anything behind the cutoff? A count costs no rows.
      supabase
        .from('photo_entries')
        .select('id', { count: 'exact', head: true })
        .eq('hidden', false)
        .lt('week_start', cutoffWeek),
    ]);
    if (e) setEntries(e as unknown as Entry[]);
    if (v) setVotes(v as unknown as Vote[]);
    setMore((older ?? 0) > 0);
    setLoading(false);
  }, [cutoffWeek]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const onRefresh = async () => { setRefresh(true); await fetchData(); setRefresh(false); };

  // ── Uploading your photo ────────────────────────────────────────
  const addPhoto = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow photo access.'); return; }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      // No forced crop: a photo keeps its own shape, so a portrait shot
      // fills the screen in the viewer. The feed card stays square and
      // centre-crops it, so the grid is unchanged.
      allowsEditing: false, quality: 0.7,
    });
    if (picked.canceled) return;

    const asset   = picked.assets[0];
    const isVideo = asset.type === 'video';

    // A long video is the one upload that reliably fails on a phone
    // connection, so stop it here with something readable rather than
    // letting it time out halfway up.
    if (isVideo && (asset.duration ?? 0) > 60_000) {
      Alert.alert(
        'That video is a bit long',
        'Videos need to be under a minute. Trim it in Photos and try again.',
      );
      return;
    }

    // Optional one-liner. Cancel skips the photo entirely; Skip posts it bare.
    const caption = await new Promise<string | null>((resolve) => {
      Alert.prompt(
        'Add a description?',
        `Optional — a few words about this ${isVideo ? 'video' : 'photo'} (up to ${CAPTION_MAX} characters).`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
          { text: 'Skip', onPress: () => resolve('') },
          { text: 'Add', onPress: (text?: string) => resolve((text ?? '').trim().slice(0, CAPTION_MAX)) },
        ],
        'plain-text',
        '',
      );
    });
    if (caption === null) return;

    setUploading(true);
    try {
      const ext = (asset.uri.split('.').pop() ?? (isVideo ? 'mov' : 'jpg')).toLowerCase();
      // Everyone writes to the same path each week, so replacing an
      // entry has to change the URL or a year-long cache would keep
      // showing the old one.
      let url: string;
      let thumbUrl: string | null = null;
      if (isVideo) {
        const path = `contest/${profile!.id}-${thisWeek}.${ext}`;
        url = versioned(await uploadVideo(
          asset.uri, path, `video/${ext === 'mov' ? 'quicktime' : ext}`));
      } else {
        // Always .jpg: the photo is re-encoded on the way out, whatever
        // the camera called it.
        const path = `contest/${profile!.id}-${thisWeek}.jpg`;
        const up = await uploadPhoto(asset.uri, path);
        url = versioned(up.url);
        thumbUrl = up.thumbUrl ? versioned(up.thumbUrl) : null;
      }

      const { error } = await supabase.from('photo_entries').insert({
        family_id: profile!.family_id,
        profile_id: profile!.id,
        week_start: thisWeek,
        photo_url: url,
        thumb_url: thumbUrl,
        kind: isVideo ? 'video' : 'image',
        caption: caption || null,
      });
      if (error) throw error;
      await fetchData();
    } catch (err: any) {
      const already = String(err?.message ?? '').includes('one_entry_per_week');
      Alert.alert(
        already ? 'Already entered' : 'Could not upload',
        already
          ? 'You have already submitted an entry this week.'
          : `Something went wrong uploading that ${isVideo ? 'video' : 'photo'}.`,
      );
    } finally {
      setUploading(false);
    }
  };

  // ── Your own photo ──────────────────────────────────────────────
  const removeMine = (entry: Entry) => {
    Alert.alert('Remove your photo?', 'It will be taken out of this week\u2019s contest.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('photo_entries').delete().eq('id', entry.id);
          if (error) { Alert.alert('Error', 'Could not remove that photo.'); return; }
          await fetchData();
        },
      },
    ]);
  };

  // ── Reporting ───────────────────────────────────────────────────
  // Reporting hides the photo for everyone immediately (a database trigger
  // sets hidden), so nothing objectionable stays up waiting on review.
  const report = (entry: Entry) => {
    Alert.alert(
      'Report this photo?',
      'It will be hidden from everyone straight away and sent to the app owner for review.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Report',
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase.from('photo_reports').insert({
              entry_id: entry.id,
              reporter_id: profile!.id,
              family_id: profile!.family_id,
            });
            if (error) { Alert.alert('Error', 'Could not report that photo.'); return; }
            await fetchData();
            Alert.alert('Reported', 'Thanks — it has been hidden and flagged for review.');
          },
        },
      ],
    );
  };

  // Tapping a photo offers the two things you can do with it. Keeping both
  // behind one tap means the flag is always reachable without putting a
  // report button permanently on top of family photos.
  // Full screen: the whole photo, the whole caption, and the two things
  // you can do with it. The card can then stay small and truncated.
  const openPhoto = (entry: Entry) => setViewing(entry);

  // ── Hearting ────────────────────────────────────────────────────
  // One heart per person per week: tapping another photo moves it.
  const toggleVote = async (entry: Entry) => {
    if (!profile) return;
    if (!votingOpen(entry.week_start)) {
      Alert.alert('Voting closed', 'Hearts for that week closed at the end of Tuesday.');
      return;
    }
    const mine = votes.find((v) => v.voter_id === profile.id && entryWeek(v) === entry.week_start);

    if (mine?.entry_id === entry.id) {
      await supabase.from('photo_votes').delete()
        .eq('voter_id', profile.id).eq('week_start', entry.week_start);
    } else if (mine) {
      await supabase.from('photo_votes').update({ entry_id: entry.id })
        .eq('voter_id', profile.id).eq('week_start', entry.week_start);
    } else {
      await supabase.from('photo_votes').insert({
        family_id: profile.family_id,
        week_start: entry.week_start,
        entry_id: entry.id,
        voter_id: profile.id,
      });
    }
    await fetchData();
  };

  const entryWeek = (v: Vote) => entries.find((e) => e.id === v.entry_id)?.week_start;
  const votersFor = (entryId: string) =>
    votes.filter((v) => v.entry_id === entryId).map((v) => v.profiles?.username).filter(Boolean) as string[];

  // ── Group by week, newest first ─────────────────────────────────
  const weeks = [...new Set([thisWeek, ...entries.map((e) => e.week_start)])]
    .sort((a, b) => (a < b ? 1 : -1));

  const iEnteredThisWeek = entries.some(
    (e) => e.week_start === thisWeek && e.profile_id === profile?.id,
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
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
        <Text style={styles.pageLabel}>Every week</Text>
        <Text style={styles.pageTitle}>Photos.</Text>
      </View>

      <ScrollView
        ref={scroller}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.inkDim} />}
      >
        <HintCard hintKey="photos" />

        <Text style={styles.rules}>
          Submit your photo by EOD Monday, then vote by EOD Tuesday.
        </Text>

        {loading && <ActivityIndicator style={{ marginTop: 32 }} color={C.green} />}

        {!loading && weeks.map((week) => {
          const onWeekLayout = (ev: any) => {
            weekTops.current[week] = ev.nativeEvent.layout.y;
            // Only once, and only after the week we want has measured.
            if (jumped.current || !jumpTo || week !== jumpTo) return;
            jumped.current = true;
            // A beat, so the photos either side have taken their height
            // before we decide where that week begins.
            setTimeout(() => {
              const y = weekTops.current[String(jumpTo)];
              if (y !== undefined) scroller.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
            }, 400);
          };
          const weekEntries = entries.filter((e) => e.week_start === week);
          const counts = weekEntries.map((e) => votersFor(e.id).length);
          const most   = Math.max(0, ...counts);
          const open   = votingOpen(week);
          const mine   = weekEntries.some((e) => e.profile_id === profile?.id);

          return (
            <View key={week} style={styles.weekBlock} onLayout={onWeekLayout}>
              <View style={styles.weekHeader}>
                <Text style={styles.weekTitle}>{weekLabel(week)}</Text>
                {open ? (
                  <View style={styles.thisWeekPill}><Text style={styles.thisWeekText}>THIS WEEK</Text></View>
                ) : (
                  <Text style={styles.closedText}>Voting closed</Text>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.row}
                snapToInterval={CARD_W + 14}
                snapToAlignment="start"
                decelerationRate="fast"
              >
                {/* Only while you still owe a photo for an open week. */}
                {open && !mine && (
                  <TouchableOpacity style={styles.addCard} onPress={addPhoto} disabled={uploading} activeOpacity={0.8}>
                    <View style={styles.addCircle}>
                      {uploading
                        ? <ActivityIndicator color={C.ink} />
                        : <Text style={styles.addPlus}>+</Text>}
                    </View>
                    <Text style={styles.addLabel}>{uploading ? 'Adding…' : 'Add a photo or video'}</Text>
                  </TouchableOpacity>
                )}

                {weekEntries.map((entry) => {
                  const count   = votersFor(entry.id).length;
                  const iVoted  = votes.some((v) => v.entry_id === entry.id && v.voter_id === profile?.id);
                  const won     = !open && most > 0 && count === most;
                  return (
                    <View key={entry.id} style={styles.card}>
                      <TouchableOpacity
                        activeOpacity={0.9}
                        onPress={() => openPhoto(entry)}
                        accessibilityLabel={`Options for ${entry.profiles?.username ?? 'this'} photo`}>
                        {entry.kind === 'video' ? (
                          <View style={[styles.photo, styles.videoTile]}>
                            <Text style={styles.videoPlay}>▶︎</Text>
                            <Text style={styles.videoLabel}>Video</Text>
                          </View>
                        ) : (
                          <NaturalImage uri={entry.thumb_url ?? entry.photo_url} thumb={entry.thumb_url} />
                        )}
                      </TouchableOpacity>
                      <View style={styles.cardFooter}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardName} numberOfLines={1}>
                            {entry.profiles?.username ?? 'Someone'}
                          </Text>
                          {!!entry.caption && (
                            <Text style={styles.cardCaption} numberOfLines={2}>{entry.caption}</Text>
                          )}
                          <Text style={[styles.cardMeta, won && styles.cardMetaWin]} numberOfLines={1}>
                            {won
                              ? 'Winner · +100 pts'
                              : count === 0
                                ? (open ? 'No votes yet' : 'No votes')
                                : `${count} ${count === 1 ? 'vote' : 'votes'}`}
                          </Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => toggleVote(entry)}
                          disabled={!open}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          style={styles.voteWrap}
                          accessibilityLabel={iVoted ? 'Remove your vote' : 'Vote for this photo'}>
                          {count > 0 && <Text style={styles.voteCount}>{count}</Text>}
                          <Text style={[styles.heart, !open && !won && { opacity: 0.3 }]}>
                            {iVoted || won ? '❤️' : '🤍'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}

                {weekEntries.length === 0 && !open && (
                  <View style={styles.emptyCard}><Text style={styles.emptyText}>Nothing that week.</Text></View>
                )}
              </ScrollView>
            </View>
          );
        })}

        {/* Older weeks are fetched only when asked for. Loading the lot
            on open is what made this tab so expensive. */}
        {!loading && more && (
          <TouchableOpacity
            style={styles.olderBtn}
            activeOpacity={0.7}
            onPress={() => setWeeksBack((w) => w + WEEKS_AT_A_TIME)}>
            <Text style={styles.olderText}>See older weeks</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* ── Full screen photo ──────────────────────────────── */}
      <Modal visible={!!viewing} animationType="fade" onRequestClose={() => setViewing(null)}>
        {viewing && (() => {
          const mine   = viewing.profile_id === profile?.id;
          const open   = votingOpen(viewing.week_start);
          const iVoted = votes.some((v) => v.entry_id === viewing.id && v.voter_id === profile?.id);
          const count  = votersFor(viewing.id).length;
          return (
            <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
              <View style={{ flex: 1 }}>
                <View style={styles.viewerBar}>
                  <TouchableOpacity onPress={() => setViewing(null)} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                    <Text style={styles.viewerClose}>✕</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => { const e = viewing; setViewing(null); mine ? removeMine(e) : report(e); }}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    accessibilityLabel={mine ? 'Remove your photo' : 'Report this photo'}>
                    <Text style={styles.viewerFlag}>{mine ? '🗑' : '⚑'}</Text>
                  </TouchableOpacity>
                </View>

                {viewing.kind === 'video' ? (
                  <TouchableOpacity
                    style={[styles.viewerPhoto, styles.videoTile]}
                    activeOpacity={0.8}
                    onPress={() => WebBrowser.openBrowserAsync(viewing.photo_url)}
                    accessibilityLabel="Play this video">
                    <Text style={styles.viewerPlay}>▶︎</Text>
                    <Text style={styles.videoLabel}>Tap to play</Text>
                  </TouchableOpacity>
                ) : (
                  <ExpoImage
                    source={{ uri: viewing.photo_url }}
                    placeholder={viewing.thumb_url ? { uri: viewing.thumb_url } : undefined}
                    style={styles.viewerPhoto}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                    transition={120}
                  />
                )}

                <View style={styles.viewerFooter}>
                  <View style={{ flex: 1, paddingRight: 14 }}>
                    <Text style={styles.viewerName} numberOfLines={1}>{viewing.profiles?.username ?? 'Someone'}</Text>
                    {!!viewing.caption && <Text style={styles.viewerCaption}>{viewing.caption}</Text>}
                    <Text style={styles.viewerVotes}>
                      {count === 0 ? 'No votes yet' : `${count} ${count === 1 ? 'vote' : 'votes'}`}
                      {!open && ' · voting closed'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => toggleVote(viewing)}
                    disabled={!open}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                    <Text style={[styles.viewerHeart, !open && { opacity: 0.3 }]}>{iVoted ? '❤️' : '🤍'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        })()}
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  viewer:        { flex: 1, backgroundColor: '#000' },
  viewerBar:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 },
  viewerClose:   { color: '#fff', fontSize: 22, fontWeight: '600' },
  viewerFlag:    { color: '#fff', fontSize: 20 },
  viewerPhoto:   { flex: 1, width: '100%' },
  viewerFooter:  { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
  viewerName:    { color: '#fff', fontSize: 17, fontWeight: '700' },
  viewerCaption: { color: 'rgba(255,255,255,0.85)', fontSize: 15, lineHeight: 21, marginTop: 4 },
  viewerVotes:   { color: 'rgba(255,255,255,0.5)', fontSize: 13, marginTop: 6 },
  viewerHeart:   { fontSize: 30 },

  container: { flex: 1, backgroundColor: C.bg },
  header:     { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 20 },
  headerTop:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  logoRow:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoText:   { fontSize: 15, fontWeight: '600', color: C.ink },
  pageLabel:  { fontSize: 13, fontWeight: '500', color: C.inkMid, marginBottom: 2 },
  pageTitle:  { fontSize: 52, fontWeight: '400', lineHeight: 48, letterSpacing: -1.5, color: C.ink, fontStyle: 'italic' },
  scroll:   { paddingBottom: 40 },

  rules: { fontSize: 14, color: C.inkMid, lineHeight: 20, paddingHorizontal: 20, marginBottom: 24 },

  weekBlock:  { marginBottom: 28 },
  weekHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, marginBottom: 12,
  },
  weekTitle:  { fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.4 },
  olderBtn:  { marginTop: 18, marginHorizontal: 20, paddingVertical: 13, borderRadius: 99, borderWidth: 1, borderColor: C.borderMd, alignItems: 'center' },
  olderText: { fontSize: 14, fontWeight: '600', color: C.ink },

  thisWeekPill: { backgroundColor: C.greenBg, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  thisWeekText: { fontSize: 11, fontWeight: '700', color: C.green, letterSpacing: 0.6 },
  closedText:   { fontSize: 13, color: C.inkMid },

  // alignItems start: a short card sits at the top rather than being
  // stretched to the height of the tallest photo in the week.
  row: { paddingHorizontal: 20, gap: 14, alignItems: 'flex-start' },

  addCard: {
    width: CARD_W, borderRadius: 18, paddingVertical: 46,
    backgroundColor: 'rgba(28,26,22,0.06)',
    alignItems: 'center', justifyContent: 'center', gap: 12,
  },
  addCircle: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: C.card,
    alignItems: 'center', justifyContent: 'center',
  },
  addPlus:  { fontSize: 26, color: C.ink, marginTop: -2 },
  addLabel: { fontSize: 14, fontWeight: '500', color: C.ink },

  card: {
    width: CARD_W, borderRadius: 18, overflow: 'hidden', backgroundColor: C.card,
  },
  photo:      { width: '100%', aspectRatio: 4 / 3, backgroundColor: '#e8e2d8' },
  videoTile:  { backgroundColor: '#1c1a16', alignItems: 'center', justifyContent: 'center', gap: 6 },
  videoPlay:  { fontSize: 44, color: '#fff' },
  viewerPlay: { fontSize: 60, color: '#fff' },
  videoLabel: { fontSize: 13, color: 'rgba(255,255,255,0.7)', fontWeight: '600' },
  cardFooter: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 8 },
  cardName:   { fontSize: 15, fontWeight: '700', color: C.ink },
  cardCaption:{ fontSize: 13, color: C.ink, marginTop: 2 },
  cardMeta:   { fontSize: 13, color: C.inkMid, marginTop: 2 },
  cardMetaWin:{ color: C.green, fontWeight: '600' },
  voteWrap:   { flexDirection: 'row', alignItems: 'center', gap: 4 },
  voteCount:  { fontSize: 14, fontWeight: '700', color: C.accent },
  heart:      { fontSize: 20 },

  emptyCard: {
    width: CARD_W, paddingVertical: 54, borderRadius: 18, backgroundColor: C.card,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.border,
  },
  emptyText: { fontSize: 13, color: C.inkMid },
});
