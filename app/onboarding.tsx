import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Dimensions,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { width: W } = Dimensions.get('window');

const C = {
  bg:     '#f5f0e8',
  card:   '#ffffff',
  ink:    '#1c1a16',
  inkMid: 'rgba(28,26,22,0.5)',
  inkDim: 'rgba(28,26,22,0.25)',
  accent: '#d45f2e',
  green:  '#3a6b4a',
};

// Five screens, in the order somebody actually needs them: what this is,
// what earns points, how a point is approved (the bit nobody guesses),
// the photo contest, and the family record.
//
// Nothing here names a thing a family hasn't chosen for themselves. The
// old copy promised Sunday calls, which are now opt-in, and a
// "leaderboard" tab that no longer exists.
const LIGHT = {
  bg: C.bg,
  textColor: C.ink,
  subColor: C.inkMid,
  dotActive: C.ink,
  dotInactive: C.inkDim,
};
const DARK = (bg: string) => ({
  bg,
  textColor: '#fff',
  subColor: 'rgba(255,255,255,0.65)',
  dotActive: '#fff',
  dotInactive: 'rgba(255,255,255,0.25)',
});

const SLIDES = [
  {
    emoji: '🏆',
    title: 'Family Cup',
    subtitle: 'One running competition for a family spread out across the world.',
    ...DARK(C.ink),
  },
  {
    emoji: '⭐',
    title: 'Points for showing up',
    subtitle: 'Your family decides what counts — a phone call, a game night, a visit home — and what each one is worth.',
    ...LIGHT,
  },
  {
    emoji: '🗳',
    title: 'Your family votes it through',
    subtitle: 'Nobody awards themselves anything. You log what you did, everyone else is asked, and it settles 48 hours later.',
    ...LIGHT,
  },
  {
    emoji: '📸',
    title: 'A photo contest every week',
    subtitle: 'Everyone submits one, everyone votes, and the winner takes the week.',
    ...DARK(C.green),
  },
  {
    emoji: '📅',
    title: 'A record worth keeping',
    subtitle: 'Birthdays, trips and the stories behind them — written down once, and searchable by anyone in the family.',
    ...LIGHT,
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  const [page, setPage] = useState(0);

  // The background (the strips above and below the slides) used to switch
  // only once a swipe settled, so it lagged a beat behind whenever two
  // neighbouring slides had different colours. It now blends continuously
  // with the scroll position, and the page-dependent bits (dots, button,
  // Skip) flip as soon as a swipe passes halfway.
  const scrollX = useRef(new Animated.Value(0)).current;
  const bgColor = scrollX.interpolate({
    inputRange: SLIDES.map((_, i) => i * W),
    outputRange: SLIDES.map((s) => s.bg),
    extrapolate: 'clamp',
  });
  const pageRef = useRef(0);
  const onScroll = Animated.event(
    [{ nativeEvent: { contentOffset: { x: scrollX } } }],
    {
      useNativeDriver: false,
      listener: (e: any) => {
        const p = Math.min(SLIDES.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / W)));
        if (p !== pageRef.current) { pageRef.current = p; setPage(p); }
      },
    },
  );

  const next = () => {
    if (page < SLIDES.length - 1) {
      scrollRef.current?.scrollTo({ x: (page + 1) * W, animated: true });
    } else {
      finish();
    }
  };

  const finish = async () => {
    await AsyncStorage.setItem('onboarded', 'true');
    router.replace('/(auth)/login');
  };

  const slide = SLIDES[page];

  return (
    <Animated.View style={[styles.container, { backgroundColor: bgColor }]}>
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
      <StatusBar style={slide.bg === C.ink || slide.bg === C.green ? 'light' : 'dark'} />

      {/* Skip */}
      <TouchableOpacity style={styles.skipBtn} onPress={finish} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <Text style={[styles.skipText, { color: slide.subColor }]}>Skip</Text>
      </TouchableOpacity>

      {/* Slides */}
      <Animated.ScrollView
        ref={scrollRef as any}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {SLIDES.map((s, i) => (
          <View key={i} style={[styles.slide, { backgroundColor: s.bg }]}>
            <Text style={styles.slideEmoji}>{s.emoji}</Text>
            <Text style={[styles.slideTitle, { color: s.textColor }]}>{s.title}</Text>
            <Text style={[styles.slideSubtitle, { color: s.subColor }]}>{s.subtitle}</Text>
          </View>
        ))}
      </Animated.ScrollView>

      {/* Dots */}
      <View style={styles.dotsRow}>
        {SLIDES.map((_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              { backgroundColor: i === page ? slide.dotActive : slide.dotInactive,
                width: i === page ? 20 : 6 }
            ]}
          />
        ))}
      </View>

      {/* CTA */}
      <View style={styles.btnWrap}>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: page === SLIDES.length - 1 ? C.accent : slide.textColor === '#fff' ? '#fff' : C.ink }]}
          onPress={next}
          activeOpacity={0.85}
        >
          <Text style={[styles.btnText, { color: page === SLIDES.length - 1 ? '#fff' : slide.bg }]}>
            {page === SLIDES.length - 1 ? 'Get Started' : 'Next'}
          </Text>
        </TouchableOpacity>
      </View>

    </SafeAreaView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  skipBtn:   { alignSelf: 'flex-end', paddingHorizontal: 24, paddingTop: 8, paddingBottom: 4 },
  skipText:  { fontSize: 14, fontWeight: '500' },

  slide: {
    width: W,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
  },
  slideEmoji:    { fontSize: 72, marginBottom: 32 },
  slideTitle:    { fontSize: 34, fontWeight: '700', letterSpacing: -1, textAlign: 'center', marginBottom: 16 },
  slideSubtitle: { fontSize: 17, lineHeight: 26, textAlign: 'center', fontWeight: '400' },

  dotsRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingBottom: 20 },
  dot:     { height: 6, borderRadius: 3 },

  btnWrap: { paddingHorizontal: 24, paddingBottom: 16 },
  btn:     { borderRadius: 22, paddingVertical: 18, alignItems: 'center' },
  btnText: { fontSize: 16, fontWeight: '700', letterSpacing: 0.1 },
});
