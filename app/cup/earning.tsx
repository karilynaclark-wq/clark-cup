// Points & How to Earn: the standing ways to score, what each is
// worth, and a way to change the numbers.
//
// The rates are real -- they are what the database triggers award, via
// point_value() in supabase/point_values.sql. Editing here writes
// families.point_values (and families.contest_points for the contest),
// so a change applies to everything earned from then on. It does not
// re-rate what people have already banked.

import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { EARN_RULES, rateOf, type EarnRule } from '@/lib/earnRules';

const C = {
  bg:     '#f5f0e8',
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.6)',
  inkDim: 'rgba(28,26,22,0.3)',
  accent: '#d45f2e',
  green:  '#3a6b4a',
};

export default function EarningScreen() {
  const router = useRouter();
  const { profile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  const [editing, setEditing] = useState(false);
  // What the family pays now, by rule key.
  const [rates, setRates] = useState<Record<string, number>>({});
  // What is in the boxes while editing, as typed.
  const [draft, setDraft] = useState<Record<string, string>>({});

  const load = async () => {
    if (!profile?.family_id) { setLoading(false); return; }
    const { data } = await supabase
      .from('families')
      .select('point_values, contest_points')
      .eq('id', profile.family_id)
      .maybeSingle();
    const saved = (data as any)?.point_values ?? null;
    const contest = (data as any)?.contest_points ?? null;
    const next: Record<string, number> = {};
    for (const r of EARN_RULES) next[r.key] = rateOf(r, saved, contest);
    setRates(next);
    setLoading(false);
  };

  useEffect(() => { load(); }, [profile?.family_id]);

  const startEdit = () => {
    setDraft(Object.fromEntries(EARN_RULES.map((r) => [r.key, String(rates[r.key] ?? r.fallback)])));
    setEditing(true);
  };

  const save = async () => {
    if (!profile?.family_id) return;

    // Anything that is not a plain number goes back to the default
    // rather than being saved as junk or as zero by accident.
    const cleaned: Record<string, number> = {};
    for (const r of EARN_RULES) {
      const typed = (draft[r.key] ?? '').trim();
      const n = Number(typed);
      cleaned[r.key] = typed === '' || !Number.isFinite(n)
        ? r.fallback
        : Math.max(0, Math.min(1000, Math.round(n)));
    }

    setSaving(true);
    // The contest keeps its own column; everything else is one blob.
    const values: Record<string, string> = {};
    for (const r of EARN_RULES) {
      if (r.key !== 'contest') values[r.key] = String(cleaned[r.key]);
    }
    const { error } = await supabase
      .from('families')
      .update({ point_values: values, contest_points: cleaned.contest })
      .eq('id', profile.family_id);
    setSaving(false);

    if (error) { Alert.alert('Could not save', 'Those amounts did not stick. Try again.'); return; }
    setRates(cleaned);
    setEditing(false);
  };

  const row = (r: EarnRule) => (
    <View key={r.key} style={styles.row}>
      <Text style={styles.rowEmoji}>{r.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{r.label}</Text>
        <Text style={styles.rowDetail}>{r.detail}</Text>
      </View>
      {editing ? (
        <TextInput
          style={styles.input}
          value={draft[r.key] ?? ''}
          onChangeText={(t) => setDraft((d) => ({ ...d, [r.key]: t.replace(/[^0-9]/g, '') }))}
          keyboardType="number-pad"
          maxLength={4}
          selectTextOnFocus
          accessibilityLabel={`Points for ${r.label}`}
        />
      ) : (
        <View style={styles.amount}>
          <Text style={styles.amountN}>+{rates[r.key] ?? r.fallback}</Text>
          <Text style={styles.amountUnit}>{r.unit === 'win' ? 'a win' : 'each'}</Text>
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="dark" />

      <View style={styles.navBar}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/my-points' as never))}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={{ width: 70 }}>
          <Text style={styles.back}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>How to Earn</Text>
        {editing ? (
          <TouchableOpacity onPress={save} disabled={saving} style={{ width: 70, alignItems: 'flex-end' }}>
            <Text style={styles.action}>{saving ? 'Saving…' : 'Save'}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={startEdit} style={{ width: 70, alignItems: 'flex-end' }}>
            <Text style={styles.action}>Edit</Text>
          </TouchableOpacity>
        )}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {loading ? (
            <ActivityIndicator style={{ marginTop: 40 }} color={C.inkDim} />
          ) : (
            <>
              <Text style={styles.intro}>
                {editing
                  ? 'Set what each one is worth for your family. A change applies to everything earned from now on — nobody loses what they have already banked.'
                  : 'These are always open to everyone. Your family sets what each is worth.'}
              </Text>

              <View style={styles.card}>{EARN_RULES.map(row)}</View>

              {/* ── One-off cases ─────────────────────────────── */}
              <Text style={styles.oneOffLabel}>One-off cases</Text>
              <TouchableOpacity
                style={styles.oneOff}
                activeOpacity={0.8}
                onPress={() => router.push('/(tabs)/my-points?request=1' as never)}>
                <Text style={styles.rowEmoji}>🙋</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowLabel}>Petition your family for points</Text>
                  <Text style={styles.rowDetail}>
                    Something that fits none of the above. Say what you did and what you think it is
                    worth — the family votes, and it settles in 48 hours.
                  </Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>

              <Text style={styles.foot}>
                Your family's Quick Add cards are separate — edit those on The Cup, where they are.
              </Text>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: C.bg },
  navBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.08)' },
  back:        { fontSize: 15, color: C.accent, fontWeight: '500' },
  navTitle:    { fontSize: 15, fontWeight: '600', color: C.ink },
  action:      { fontSize: 15, color: C.accent, fontWeight: '700' },

  scroll:      { padding: 20, paddingBottom: 60 },
  intro:       { fontSize: 14, color: C.ink, lineHeight: 21, marginBottom: 18, paddingHorizontal: 2 },

  card:        { backgroundColor: C.card, borderRadius: 18, overflow: 'hidden' },
  row:         { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.06)' },
  rowEmoji:    { fontSize: 20 },
  rowLabel:    { fontSize: 15, fontWeight: '700', color: C.ink },
  rowDetail:   { fontSize: 12.5, color: C.inkMid, lineHeight: 18, marginTop: 3 },
  amount:      { alignItems: 'flex-end', minWidth: 54 },
  amountN:     { fontSize: 17, fontWeight: '800', color: C.green },
  amountUnit:  { fontSize: 10.5, color: C.inkDim, marginTop: 1 },
  input:       { minWidth: 62, textAlign: 'center', fontSize: 17, fontWeight: '800', color: C.green, backgroundColor: 'rgba(58,107,74,0.10)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },

  oneOffLabel: { fontSize: 11, fontWeight: '700', color: C.inkDim, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 26, marginBottom: 8, paddingHorizontal: 2 },
  oneOff:      { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 18, paddingVertical: 15, paddingHorizontal: 16, borderLeftWidth: 3, borderLeftColor: C.accent },
  chevron:     { fontSize: 22, color: C.inkDim },

  foot:        { fontSize: 12.5, color: C.inkMid, lineHeight: 19, marginTop: 22, paddingHorizontal: 2 },
});
