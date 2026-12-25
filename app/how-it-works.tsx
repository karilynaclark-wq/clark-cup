// Everything the hint cards say, in one place that nothing can dismiss.
//
// Built like privacy.tsx -- same nav bar, same back-button fallback. The
// copy comes from lib/guide.ts so this page and the hints can never drift
// apart.

import React from 'react';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GUIDE, GUIDE_EXTRA } from '@/lib/guide';

export default function HowItWorksScreen() {
  const router = useRouter();

  const sections = [
    ...GUIDE.map((g) => ({ emoji: g.emoji, title: g.title, body: g.body })),
    ...GUIDE_EXTRA,
  ];

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      <View style={styles.navBar}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)' as never))}
          style={styles.backBtn}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>How it works</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.intro}>
          Family Cup is one long competition between the people in your family. You score
          points for the things your family has decided are worth doing, and whoever is
          ahead at the end of the year takes the cup.
        </Text>

        {sections.map((s) => (
          <View key={s.title} style={styles.card}>
            <Text style={styles.emoji}>{s.emoji}</Text>
            <Text style={styles.heading}>{s.title}</Text>
            <Text style={styles.body}>{s.body}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f0e8' },
  navBar:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(28,26,22,0.08)' },
  backBtn:   { width: 60 },
  backText:  { fontSize: 15, color: '#d45f2e', fontWeight: '500' },
  navTitle:  { fontSize: 15, fontWeight: '600', color: '#1c1a16' },
  scroll:    { padding: 20, paddingBottom: 48 },
  intro:     { fontSize: 14, color: '#1c1a16', lineHeight: 22, marginBottom: 20, paddingHorizontal: 4 },
  card:      { backgroundColor: '#ffffff', borderRadius: 20, padding: 18, marginBottom: 12 },
  emoji:     { fontSize: 26, marginBottom: 8 },
  heading:   { fontSize: 16, fontWeight: '700', color: '#1c1a16', marginBottom: 6 },
  body:      { fontSize: 14, color: 'rgba(28,26,22,0.72)', lineHeight: 21 },
});
