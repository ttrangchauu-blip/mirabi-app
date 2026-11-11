import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { PetArt } from '../../components/PetArt';
import { Text } from '../../components/Typography';
import { categoryOf, useDailyMessage } from '../../dailyMessage/api';
import { radius, type as typeScale } from '../../ui/design';
import { makeStyles, useTheme } from '../../ui/theme';
import { DailyStatus } from './parts';
import type { PetLook } from './DailyMessageScreen';

/** The two states of today's card. The backend says which (`opened`); the app never decides it. */
export type DailyCardState = 'UNOPENED' | 'OPENED';
export const cardState = (opened: boolean): DailyCardState => (opened ? 'OPENED' : 'UNOPENED');

/**
 * "Thông điệp hôm nay" in Tinh thần (and on Home): one card with the user's pet, in two states.
 * UNOPENED says only that something small is waiting: no category, no words of the message, nothing to guess from.
 * OPENED shows the category and the first lines of the message, with "Xem lại", which goes straight to the message.
 * Loading is a quiet skeleton; a request that really failed says so with "Thử lại", never with a made-up message.
 * Nothing is picked here: the backend chose the day's message and keeps whether it was opened.
 */
export function DailyMessageHomeCard({ userId, pet, onOpen }: { userId: number; pet: PetLook; onOpen: () => void }) {
  const s = useStyles();
  const { messageLooks } = useTheme();
  const { today, loading, failure, reload } = useDailyMessage(userId);
  if (!today && failure === 'unavailable') return null;
  if (!today) return <View style={s.wrap} testID="daily-message-card"><DailyStatus compact loading={loading} failure={failure} onRetry={() => { void reload(); }} /></View>;
  const state = cardState(today.opened);
  const c = categoryOf(today.message.category);
  const look = state === 'OPENED' ? messageLooks[c.id] : messageLooks.GIFT;
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" style={({ pressed }) => [s.wrap, pressed && s.pressed]} testID="daily-message-card"
      accessibilityValue={{ text: state }}
      accessibilityLabel={state === 'OPENED' ? `Xem lại thông điệp hôm nay. ${c.label}: ${today.message.content}` : 'Khám phá thông điệp hôm nay. Một điều nhỏ đang chờ bạn.'}>
      <LinearGradient colors={[look.from, look.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.card} testID={`daily-message-card-${state}`}>
        <View style={s.pet} pointerEvents="none"><PetArt pet={pet.id} stage={pet.level} size={54} still /></View>
        <View style={s.copy}>
          {state === 'OPENED' ? <>
            <View style={s.eyebrow}>
              <Ionicons name={c.symbol} size={14} color={look.accent} />
              <Text style={[s.eyebrowText, { color: look.ink }]} numberOfLines={1}>{c.label}</Text>
            </View>
            <Text style={[s.preview, { color: look.ink }]} numberOfLines={3} testID="daily-message-preview">“{today.message.content}”</Text>
          </> : <>
            <Text style={[s.title, { color: look.ink }]} numberOfLines={1}>✨ Thông điệp hôm nay</Text>
            <Text style={[s.subtitle, { color: look.ink }]} testID="daily-message-preview">Một điều nhỏ đang chờ bạn.</Text>
          </>}
          <View style={s.footer}>
            {state === 'OPENED' ? <Text style={[s.footnote, { color: look.ink }]} numberOfLines={1}>Thông điệp hôm nay</Text> : <View />}
            <View style={[s.cta, { backgroundColor: look.chip }]}>
              <Text style={[s.ctaText, { color: look.ink }]}>{state === 'OPENED' ? 'Xem lại' : 'Khám phá'}</Text>
              <Ionicons name="arrow-forward" size={14} color={look.ink} />
            </View>
          </View>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const useStyles = makeStyles(({ elevation }) => StyleSheet.create({
  wrap: { marginBottom: 14 },
  pressed: { opacity: 0.88 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radius.lg, paddingVertical: 14, paddingHorizontal: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', ...elevation.card },
  pet: { width: 58, alignItems: 'center' },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  eyebrowText: { ...typeScale.label },
  title: { ...typeScale.label },
  subtitle: { ...typeScale.body },
  preview: { ...typeScale.body },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  footnote: { ...typeScale.micro, opacity: 0.85, flexShrink: 1 },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill },
  ctaText: { ...typeScale.caption, fontWeight: '700' },
}));
