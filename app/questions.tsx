// Other questions to answer, for when the one the app asked this week
// isn't one you have an answer to.
//
// The questions themselves live in lib/questionBank.ts -- that is the
// file to edit. This page just renders what is there and routes an
// answer to the same two places the weekly question does: a person's
// own page, or the Knowledge tab's box for a family memory.

import React, { useEffect, useState } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity, Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { householdOf } from '@/supabase/functions/_shared/weeklyAsk';
import {
  type BankQuestion, filledThemes, questionText,
} from '@/lib/questionBank';

const C = {
  bg:     '#f5f0e8',
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.6)',
  inkDim: 'rgba(28,26,22,0.3)',
  accent: '#d45f2e',
  green:  '#3a6b4a',
};

export default function QuestionsScreen() {
  const router = useRouter();
  const { profile } = useAuth();

  // Who a person question may be asked about: the family's own list.
  const [people, setPeople] = useState<string[]>([]);
  // The person question waiting on a name.
  const [picking, setPicking] = useState<BankQuestion | null>(null);

  useEffect(() => {
    if (!profile?.family_id) return;
    (async () => {
      const [{ data: fam }, { data: members }] = await Promise.all([
        supabase.from('families').select('household').maybeSingle(),
        supabase.from('profiles').select('username, first_name').order('created_at'),
      ]);
      setPeople(householdOf(
        (fam as any)?.household,
        ((members ?? []) as any[]).map((m) => (m.first_name ?? '').trim() || m.username),
      ));
    })();
  }, [profile?.family_id]);

  const themes = filledThemes();

  // A family question is answered in the Knowledge tab's box; one about
  // a person goes to their page, the same as the weekly question does.
  const answerAbout = (q: BankQuestion, name: string) => {
    setPicking(null);
    router.push({
      pathname: '/knowledge/[who]',
      params: { who: name, ask: questionText(q, name) },
    } as never);
  };

  const choose = (q: BankQuestion) => {
    if (q.about === 'family') {
      router.push({
        pathname: '/(tabs)/memories',
        params: { answer: questionText(q) },
      } as never);
      return;
    }
    if (people.length === 1) { answerAbout(q, people[0]); return; }
    setPicking(q);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      <View style={styles.navBar}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/memories' as never))}
          style={styles.backBtn}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>Questions</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.intro}>
          Pick any of these instead. Each one is worth 50 points, the same as the week's
          question — answer as many as you like.
        </Text>

        {themes.length === 0 && (
          <Text style={styles.empty}>No questions here yet.</Text>
        )}

        {themes.map((t) => (
          <View key={t.key} style={styles.theme}>
            <Text style={styles.themeTitle}>{t.title}</Text>
            <Text style={styles.themeBlurb}>{t.blurb}</Text>
            <View style={styles.card}>
              {t.questions.map((q, i) => (
                <TouchableOpacity
                  key={q.id}
                  style={[styles.row, i < t.questions.length - 1 && styles.rowBorder]}
                  activeOpacity={0.7}
                  onPress={() => choose(q)}>
                  <Text style={styles.rowText}>
                    {q.about === 'person' ? questionText(q, '…') : questionText(q)}
                  </Text>
                  <Text style={styles.rowChevron}>›</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Who is it about? */}
      <Modal visible={!!picking} animationType="fade" transparent onRequestClose={() => setPicking(null)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setPicking(null)}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Who is this about?</Text>
            {people.length === 0 ? (
              <Text style={styles.empty}>
                Nobody on record yet. Add something about someone first.
              </Text>
            ) : (
              <View style={styles.nameRow}>
                {people.map((n) => (
                  <TouchableOpacity
                    key={n}
                    style={styles.name}
                    activeOpacity={0.8}
                    onPress={() => picking && answerAbout(picking, n)}>
                    <Text style={styles.nameText}>{n}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <TouchableOpacity onPress={() => setPicking(null)} style={styles.cancel}>
              <Text style={styles.cancelText}>Not now</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: C.bg },
  navBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.08)' },
  backBtn:     { width: 60 },
  backText:    { fontSize: 15, color: C.accent, fontWeight: '500' },
  navTitle:    { fontSize: 15, fontWeight: '600', color: C.ink },
  scroll:      { padding: 20, paddingBottom: 48 },
  intro:       { fontSize: 14, color: C.ink, lineHeight: 21, marginBottom: 22, paddingHorizontal: 2 },
  empty:       { fontSize: 13, color: C.inkMid, lineHeight: 20 },

  theme:       { marginBottom: 22 },
  themeTitle:  { fontSize: 11, fontWeight: '700', color: C.accent, textTransform: 'uppercase', letterSpacing: 0.8 },
  themeBlurb:  { fontSize: 13, color: C.inkMid, marginTop: 4, marginBottom: 10 },
  card:        { backgroundColor: C.card, borderRadius: 18, overflow: 'hidden' },
  row:         { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, paddingHorizontal: 16 },
  rowBorder:   { borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.06)' },
  rowText:     { flex: 1, fontSize: 15, color: C.ink, lineHeight: 21 },
  rowChevron:  { fontSize: 22, color: C.inkDim },

  backdrop:    { flex: 1, backgroundColor: 'rgba(20,18,15,0.5)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  sheet:       { width: '100%', backgroundColor: C.card, borderRadius: 24, padding: 22 },
  sheetTitle:  { fontSize: 17, fontWeight: '700', color: C.ink, marginBottom: 14 },
  nameRow:     { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  name:        { backgroundColor: 'rgba(58,107,74,0.10)', borderRadius: 18, paddingVertical: 10, paddingHorizontal: 15 },
  nameText:    { fontSize: 14, fontWeight: '700', color: C.ink },
  cancel:      { alignSelf: 'center', paddingTop: 18, paddingBottom: 2 },
  cancelText:  { fontSize: 14, color: C.inkMid, fontWeight: '600' },
});
