import React, { forwardRef } from 'react';
import { Image, Platform, Share, StyleSheet, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { PetArt } from '../../components/PetArt';
import { Text } from '../../components/Typography';
import { categoryOf, type DailyMessage } from '../../dailyMessage/api';
import { radius } from '../../ui/design';
import type { MessageLook } from '../../ui/theme';
import { captureView, releaseView } from '../life/exploreCapture';

const MARK = require('../../../assets/logo-mark.png');
export const SHARE_WIDTH = 360;

/**
 * The picture that is shared: the category's look, its symbol, the message, the user's pet and Mirabi's mark. Nothing
 * else: no name, grade, history, streak or account detail. Drawn out of sight, only to be captured.
 */
export const ShareCard = forwardRef<View, { day: DailyMessage; look: MessageLook; pet: { id: string; level: number } }>(function ShareCard({ day, look, pet }, ref) {
  const c = categoryOf(day.message.category);
  return (
    <View ref={ref} collapsable={false} style={styles.offscreen} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="daily-message-share-card">
      <LinearGradient colors={[look.from, look.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
        <Text style={[styles.brand, { color: look.ink }]}>MIRABI</Text>
        <Ionicons name={c.symbol} size={40} color={look.accent} style={styles.symbol} />
        <Text style={[styles.label, { color: look.ink }]}>{c.label.toUpperCase()}</Text>
        <Text style={[styles.content, { color: look.ink }]}>“{day.message.content}”</Text>
        <Ionicons name="sparkles" size={20} color={look.accent} />
        <View style={styles.footer}>
          <PetArt pet={pet.id} stage={pet.level} size={54} still />
          <View style={styles.sign}>
            <Image source={MARK} style={styles.mark} />
            <Text style={[styles.signText, { color: look.ink }]}>Mirabi</Text>
          </View>
        </View>
      </LinearGradient>
    </View>
  );
});

/**
 * Shares the card through the phone's own share sheet as a picture. Where a picture can't be shared (the web, a build
 * without the module), the message itself goes as text through the system's sharing. 'cancelled' is never an error.
 */
export async function shareDailyMessage(card: React.RefObject<View | null>, day: DailyMessage): Promise<'image' | 'text'> {
  if (Platform.OS !== 'web') {
    let uri: string | null = null;
    try {
      if (card.current && await Sharing.isAvailableAsync()) {
        uri = await captureView(card);
        await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Chia sẻ thông điệp' });
        return 'image';
      }
    } catch { /* fall back to the text */ } finally { if (uri) releaseView(uri); }
  }
  await Share.share({ message: `“${day.message.content}”\n— Mirabi` });
  return 'text';
}

const styles = StyleSheet.create({
  offscreen: { position: 'absolute', left: -10000, top: 0, width: SHARE_WIDTH },
  card: { width: SHARE_WIDTH, borderRadius: radius.xl, padding: 30, alignItems: 'center', gap: 14 },
  brand: { fontSize: 15, lineHeight: 20, fontWeight: '900', letterSpacing: 7 },
  symbol: { marginTop: 8 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '800', letterSpacing: 1 },
  content: { fontSize: 20, lineHeight: 30, fontWeight: '700', textAlign: 'center' },
  footer: { flexDirection: 'row', alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 4 },
  sign: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  mark: { width: 24, height: 24, borderRadius: 12 },
  signText: { fontSize: 14, lineHeight: 18, fontWeight: '800' },
});
