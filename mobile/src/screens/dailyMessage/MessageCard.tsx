import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/Typography';
import { useReduceMotion } from '../../components/useReduceMotion';
import { categoryOf, type DailyMessage } from '../../dailyMessage/api';
import { radius, type as typeScale } from '../../ui/design';
import { makeStyles, type MessageLook, useTheme } from '../../ui/theme';
import { longDate } from './parts';

const MARK = require('../../../assets/logo-mark.png');
// Small decorations at fixed places (percent of the card), so a card looks the same every time it is drawn.
const SPOTS = [[8, 6, 14], [80, 9, 11], [88, 44, 9], [6, 58, 10], [76, 86, 13], [14, 90, 9]] as const;
// The turn, in ms: lift, turn edge-on, swap faces, turn back flat, glow, settle. About 750 ms when the backend answers
// at once; the card stays lifted while it waits, it never turns over before the opening is recorded.
const LIFT = 110, HALF = 150, GLOW = 140, SETTLE = 200;

/** The card's width on this screen: most of a phone's width, never wider than a hand-held card. */
export function useCardWidth(gutter = 48) {
  const { width } = useWindowDimensions();
  return Math.max(220, Math.min(width - gutter, 360));
}

function Decorations({ icon, color }: { icon: React.ComponentProps<typeof Ionicons>['name']; color: string }) {
  return <>{SPOTS.map(([x, y, size], i) => (
    <Ionicons key={i} name={icon} size={size} color={color} style={[styles.spot, { left: `${x}%`, top: `${y}%` }]} />
  ))}</>;
}

/** The back: the Mirabi mark, small stars and a soft frame. A gift to open, not a fortune to read. */
export function CardBack({ width, look, hint }: { width: number; look: MessageLook; hint?: string }) {
  const s = useStyles();
  return (
    <LinearGradient colors={[look.from, look.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.card, { width, minHeight: width * 1.12 }]}>
      <Decorations icon="sparkles" color={look.accent} />
      <View style={[s.frame, { borderColor: look.accent }]} />
      <View style={s.markRing}><Image source={MARK} style={s.mark} accessibilityIgnoresInvertColors /></View>
      <Text style={[s.brand, { color: look.ink }]}>MIRABI</Text>
      {hint ? <Text style={[s.hint, { color: look.ink }]}>{hint}</Text> : null}
    </LinearGradient>
  );
}

/** The front: a small paper card. The category's symbol and name, then the whole message (left-aligned, as one reads a
 * note), then the date. Its height follows the text: a short message makes a short card, a long one grows; nothing is
 * cut or shrunk. Decoration stays in the corners: a soft glow, the category's line drawing, two small sparks. */
export function CardFace({ day, width }: { day: DailyMessage; width: number }) {
  const s = useStyles();
  const { messagePapers } = useTheme();
  const c = categoryOf(day.message.category);
  const p = messagePapers[c.id];
  const narrow = width < 300;
  return (
    <View style={[s.paper, { width, borderColor: p.border }]} accessible accessibilityLabel={`${c.label}. ${day.message.content}`} testID="daily-message-face">
      <LinearGradient colors={p.paper} start={{ x: 0, y: 0 }} end={{ x: 0.35, y: 1 }} style={StyleSheet.absoluteFill} testID="daily-message-paper" />
      <View pointerEvents="none" style={[s.glowWide, { backgroundColor: p.glow }]} />
      <View pointerEvents="none" style={[s.glowCore, { backgroundColor: p.glow }]} />
      <View pointerEvents="none" style={s.drawing}><Ionicons name={c.decoration} size={124} color={p.accent} /></View>
      <View pointerEvents="none" style={s.sparkTop}><Ionicons name="sparkles" size={13} color={p.accent} /></View>
      <View pointerEvents="none" style={s.sparkSide}><Ionicons name="sparkles-outline" size={10} color={p.accent} /></View>
      <View style={s.head}>
        <Ionicons name={c.outline} size={16} color={p.accent} />
        <Text style={[s.category, { color: p.accent }]}>{c.label.toUpperCase()}</Text>
      </View>
      <Text style={[s.content, narrow && s.contentNarrow, { color: p.ink }]} testID="daily-message-content">{day.message.content}</Text>
      <View style={[s.rule, { backgroundColor: p.border }]} />
      <Text style={[s.date, { color: p.muted }]}>{longDate(day.date)}</Text>
    </View>
  );
}

/**
 * The day's card. Face down until tapped: it lifts while the backend records the opening
 * (`onReveal`, which must not pick anything: the message is already the backend's), turns over, and the face glows softly
 * as it settles. A card
 * already opened shows its face at once, without playing the turn again. "Reduce motion": the face simply appears.
 */
export function MessageCard({ day, onReveal, disabled, hint, width: given }: { day: DailyMessage; onReveal: () => Promise<boolean>; disabled?: boolean; hint: string; width?: number }) {
  const s = useStyles();
  const { messageLooks, messagePapers } = useTheme();
  const still = useReduceMotion();
  const fallback = useCardWidth();
  const width = given ?? fallback;
  const [faceUp, setFaceUp] = useState(day.opened);
  const [busy, setBusy] = useState(false);
  const lift = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const turn = useRef(new Animated.Value(0)).current;
  // Opened elsewhere (another screen, another device): show it, no turn to replay.
  useEffect(() => { if (day.opened && !busy) setFaceUp(true); }, [day.opened, busy]);

  const run = (value: Animated.Value, toValue: number, duration: number) => new Promise<void>((done) => {
    if (still) { value.setValue(toValue); done(); return; }
    Animated.timing(value, { toValue, duration, easing: Easing.inOut(Easing.quad), useNativeDriver: true }).start(() => done());
  });

  async function reveal() {
    if (busy || faceUp || disabled) return;
    setBusy(true);
    try {
      const [, opened] = await Promise.all([run(lift, 1, LIFT), onReveal()]);
      if (!opened) { await run(lift, 0, LIFT); return; }
      await run(turn, 1, HALF);
      setFaceUp(true);
      turn.setValue(-1);
      await run(turn, 0, HALF);
      await run(glow, 1, GLOW);
      await Promise.all([run(glow, 0, SETTLE), run(lift, 0, SETTLE)]);
    } finally { setBusy(false); }
  }

  const transform = [{ perspective: 1000 }, { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) },
    { rotateY: turn.interpolate({ inputRange: [-1, 0, 1], outputRange: ['-90deg', '0deg', '90deg'] }) }];
  const look = messageLooks.GIFT;
  const paper = messagePapers[categoryOf(day.message.category).id];
  return (
    <View style={[s.stage, { width: width + 24 }]}>
      {/* A soft light behind the face once it is flat again, then gone: after the turn the screen is for reading. */}
      {size ? <Animated.View pointerEvents="none" style={[s.glow, { width: size.width, height: size.height, backgroundColor: paper.paper[1], shadowColor: paper.accent,
        opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.7] }), transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] }) }] }]} /> : null}
      <Animated.View style={{ transform }} onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
        {faceUp ? <CardFace day={day} width={width} /> : (
          <Pressable onPress={() => { void reveal(); }} disabled={busy || disabled} accessibilityRole="button"
            accessibilityLabel="Khám phá thông điệp hôm nay" accessibilityHint="Lật lá bài để đọc thông điệp" accessibilityState={{ busy, disabled: !!disabled }}
            testID="daily-message-back">
            <CardBack width={width} look={look} />
          </Pressable>
        )}
      </Animated.View>
      {faceUp ? null : <Text style={s.tapHint}>{busy ? 'Đang mở…' : hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({ spot: { position: 'absolute', opacity: 0.55 } });
const useStyles = makeStyles(({ t, elevation, dark }) => StyleSheet.create({
  stage: { alignSelf: 'center', alignItems: 'center', paddingTop: 6 },
  glow: { position: 'absolute', top: 6, left: 12, borderRadius: 24, shadowOpacity: 0.55, shadowRadius: 18, shadowOffset: { width: 0, height: 0 } },
  card: { borderRadius: radius.xl, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', padding: 26, ...elevation.raised },
  frame: { position: 'absolute', top: 12, left: 12, right: 12, bottom: 12, borderRadius: radius.lg, borderWidth: 1.5, opacity: 0.5 },
  markRing: { width: 104, height: 104, borderRadius: 52, overflow: 'hidden', borderWidth: 3, borderColor: 'rgba(255,255,255,0.75)', backgroundColor: '#FFFFFF' },
  mark: { width: '100%', height: '100%' },
  brand: { ...typeScale.label, letterSpacing: 6, marginTop: 16 },
  hint: { ...typeScale.caption, marginTop: 6, opacity: 0.85 },
  // The opened card: paper, a hairline in the category's hue, a shadow one barely sees.
  paper: { borderRadius: 24, borderWidth: 1, overflow: 'hidden', paddingHorizontal: 24, paddingTop: 30, paddingBottom: 22, minHeight: 200,
    shadowColor: dark ? '#000000' : '#30405C', shadowOpacity: dark ? 0.28 : 0.07, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 2 },
  glowWide: { position: 'absolute', top: -90, right: -80, width: 220, height: 220, borderRadius: 110, opacity: 0.55 },
  glowCore: { position: 'absolute', top: -46, right: -36, width: 120, height: 120, borderRadius: 60, opacity: 0.7 },
  drawing: { position: 'absolute', right: -22, bottom: -18, opacity: dark ? 0.07 : 0.06 },
  sparkTop: { position: 'absolute', top: 18, right: 22, opacity: 0.55 },
  sparkSide: { position: 'absolute', top: 40, right: 44, opacity: 0.35 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  category: { fontSize: 12.5, lineHeight: 16, fontWeight: '700', letterSpacing: 1.6 },
  content: { fontSize: 19, lineHeight: 30, fontWeight: '600', letterSpacing: 0.1, textAlign: 'left', marginTop: 16 },
  contentNarrow: { fontSize: 17.5, lineHeight: 28 },
  rule: { height: 1, marginTop: 22 },
  date: { ...typeScale.caption, fontWeight: '600', marginTop: 10 },
  tapHint: { ...typeScale.label, color: t.accent, marginTop: 16 },
}));
