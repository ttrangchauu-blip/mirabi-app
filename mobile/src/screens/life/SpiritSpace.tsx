import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Text } from '../../components/Typography';
import { dailyStore, type DailyMessage, useDailyHistory } from '../../dailyMessage/api';
import { type as typeScale } from '../../ui/design';
import { SectionHeader } from '../../ui/kit';
import { makeStyles, useTheme } from '../../ui/theme';
import { useToast } from '../../ui/Toast';
import { DailyMessageHomeCard } from '../dailyMessage/HomeCard';
import { HistoryItem } from '../dailyMessage/HistoryScreen';
import type { PetLook } from '../dailyMessage/DailyMessageScreen';

/** How many saved messages Tinh thần shows; the rest are in Thông điệp của tôi. */
export const RECENT_SAVED = 3;

/**
 * Tinh thần, the fifth place of Cuộc sống (grade 10 and up, like Thông điệp mỗi ngày). Two things only: today's message
 * (its card, face down or opened, as the backend says) and Thông điệp của tôi (the last few saved, "Xem tất cả" for the
 * rest). Nothing to write, no reflection asked for: receive, read, keep or share, done. A quiet page in the interface's
 * own colours, not a rendered scene.
 */
export function SpiritSpace({ userId, pet, top, onOpenToday, onOpenMine, onOpenDay }: {
  userId: number; pet: PetLook; top: number; onOpenToday: () => void; onOpenMine: () => void; onOpenDay: (day: DailyMessage) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const toast = useToast();
  const saved = useDailyHistory(userId, true, null);
  const recent = saved.items.slice(0, RECENT_SAVED);
  const toggle = async (day: DailyMessage) => {
    try { await dailyStore(userId).setSaved(day, !day.message.saved); }
    catch { toast('Chưa cập nhật được. Bạn thử lại nhé.', 'error'); }
  };
  return (
    <LinearGradient colors={t.backdrop} style={s.fill} testID="spirit-space">
      <ScrollView contentContainerStyle={[s.content, { paddingTop: top + 16 }]} showsVerticalScrollIndicator={false}>
        <Text style={s.title} accessibilityRole="header">Tinh thần</Text>
        <Text style={s.subtitle}>Những điều nhỏ dành cho tâm trí của bạn</Text>
        <SectionHeader title="Hôm nay" />
        <DailyMessageHomeCard userId={userId} pet={pet} onOpen={onOpenToday} />
        <SectionHeader title="Thông điệp của tôi" action={{ label: 'Xem tất cả →', onPress: onOpenMine }} />
        <View testID="spirit-recent">
          {recent.map((day) => <HistoryItem key={day.date} day={day} onOpen={() => onOpenDay(day)} onToggle={() => { void toggle(day); }} disabled={saved.offline} />)}
          {!saved.loading && recent.length === 0
            ? <Text style={s.note}>{saved.failed ? 'Chưa tải được thông điệp đã lưu.' : 'Những thông điệp bạn lưu sẽ xuất hiện ở đây.'}</Text> : null}
        </View>
      </ScrollView>
    </LinearGradient>
  );
}

const useStyles = makeStyles(({ t }) => StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 20, paddingBottom: 120 },
  title: { ...typeScale.display, color: t.ink },
  subtitle: { ...typeScale.body, color: t.muted, marginTop: 2, marginBottom: 6 },
  note: { ...typeScale.body, color: t.muted, paddingVertical: 6 },
}));
