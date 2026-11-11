import React, { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PetArt } from '../../components/PetArt';
import { Text } from '../../components/Typography';
import { CATEGORIES, categoryOf, type DailyCategory, type DailyMessage, dailyStore, useDailyHistory } from '../../dailyMessage/api';
import { radius, type as typeScale } from '../../ui/design';
import { Button, Chip, Segmented } from '../../ui/kit';
import { makeStyles, useTheme } from '../../ui/theme';
import { useToast } from '../../ui/Toast';
import { BackHeader } from '../together/ui';
import type { PetLook } from './DailyMessageScreen';
import { shortDate } from './parts';

type Shelf = 'saved' | 'received';

/** Tất cả and the five categories, as small chips that scroll sideways on a narrow phone. */
function CategoryFilter({ value, onChange }: { value: DailyCategory | null; onChange: (c: DailyCategory | null) => void }) {
  const s = useStyles();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} accessibilityLabel="Lọc theo chủ đề">
      <Chip label="Tất cả" selected={value === null} onPress={() => onChange(null)} />
      {CATEGORIES.map((c) => <Chip key={c.id} label={`${c.icon} ${c.label}`} selected={value === c.id} onPress={() => onChange(c.id)} />)}
    </ScrollView>
  );
}

/** One day: its category (symbol and name), the date, two lines of the message, and its heart. Tapped: the whole message. */
export function HistoryItem({ day, onOpen, onToggle, disabled }: { day: DailyMessage; onOpen: () => void; onToggle: () => void; disabled?: boolean }) {
  const s = useStyles();
  const { messageLooks, t } = useTheme();
  const c = categoryOf(day.message.category);
  const look = messageLooks[c.id];
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${c.label}, ${shortDate(day.date)}. ${day.message.content}`} accessibilityHint="Mở thông điệp"
      style={({ pressed }) => [s.item, pressed && s.dim]} testID={`daily-history-${day.date}`}>
      <View style={[s.itemIcon, { backgroundColor: look.from }]}><Ionicons name={c.symbol} size={18} color={look.accent} /></View>
      <View style={s.itemCopy}>
        <View style={s.itemHead}>
          <Text style={s.itemLabel} numberOfLines={1}>{c.label}</Text>
          <Text style={s.itemDate}>{shortDate(day.date)}</Text>
        </View>
        <Text style={s.itemContent} numberOfLines={2}>{day.message.content}</Text>
      </View>
      <Pressable onPress={onToggle} disabled={disabled} hitSlop={10} accessibilityRole="button" style={s.heart}
        accessibilityLabel={day.message.saved ? 'Bỏ lưu thông điệp' : 'Lưu thông điệp'} accessibilityState={{ selected: day.message.saved, disabled: !!disabled }}>
        <Ionicons name={day.message.saved ? 'heart' : 'heart-outline'} size={20} color={t.accent} />
      </Pressable>
    </Pressable>
  );
}

/**
 * Cuộc sống → Tinh thần → Thông điệp của tôi. "Đã lưu" holds what the user kept; "Đã nhận" every card already turned
 * over (one list from the backend, filtered there, never copied). A page at a time. A card not opened yet is never
 * listed: it stays a surprise. Only the category and the message are shown, never the library's editorial data.
 */
export function DailyMessageHistoryScreen({ userId, pet, onBack, onOpenDay }: { userId: number; pet: PetLook; onBack: () => void; onOpenDay: (day: DailyMessage) => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const toast = useToast();
  const [shelf, setShelf] = useState<Shelf>('saved');
  const [category, setCategory] = useState<DailyCategory | null>(null);
  const history = useDailyHistory(userId, shelf === 'saved', category);
  const toggle = async (day: DailyMessage) => {
    try { await dailyStore(userId).setSaved(day, !day.message.saved); }
    catch { toast('Chưa cập nhật được. Bạn thử lại nhé.', 'error'); }
  };
  const empty = shelf === 'saved'
    ? { title: 'Chưa có thông điệp nào được lưu', body: 'Những thông điệp bạn muốn giữ lại sẽ xuất hiện ở đây.' }
    : { title: 'Chưa có thông điệp nào được mở', body: 'Mỗi ngày, thông điệp bạn mở sẽ được giữ lại ở đây.' };
  return (
    <>
      <BackHeader title="Thông điệp của tôi" subtitle="Những điều bạn muốn giữ lại." onBack={onBack} />
      <Segmented options={[{ value: 'saved', label: 'Đã lưu' }, { value: 'received', label: 'Đã nhận' }]} value={shelf} onChange={setShelf} />
      <CategoryFilter value={category} onChange={setCategory} />
      {history.offline ? <Text style={s.note}>Đang xem bản đã tải trên máy này.</Text> : null}
      {history.items.map((day) => <HistoryItem key={day.date} day={day} onOpen={() => onOpenDay(day)} onToggle={() => { void toggle(day); }} disabled={history.offline} />)}
      {history.loading ? <ActivityIndicator color={t.accent} style={s.spacer} accessibilityLabel="Đang tải" />
        : history.failed ? (
          <View style={s.spacer}>
            <Text style={s.note}>Chưa tải được danh sách. Bạn kiểm tra kết nối rồi thử lại nhé.</Text>
            <Button title="Thử lại" icon="refresh" variant="secondary" onPress={() => { void history.reload(); }} style={s.spacer} />
          </View>
        ) : history.items.length === 0 ? (
          <View style={s.empty} testID="daily-history-empty">
            <PetArt pet={pet.id} stage={pet.level} size={96} />
            <Text style={s.emptyTitle}>{category ? `Chưa có thông điệp ${categoryOf(category).label}` : empty.title}</Text>
            <Text style={s.emptyBody}>{empty.body}</Text>
          </View>
        ) : history.more ? <View style={s.spacer}><Button title="Xem thêm" variant="secondary" onPress={() => { void history.loadMore(); }} /></View> : null}
    </>
  );
}

const useStyles = makeStyles(({ t, elevation }) => StyleSheet.create({
  chips: { gap: 8, paddingVertical: 12 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: t.card, borderRadius: radius.lg, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: t.tint, ...elevation.card },
  itemIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  itemCopy: { flex: 1, minWidth: 0, gap: 4 },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  itemLabel: { ...typeScale.caption, color: t.ink, flexShrink: 1 },
  itemDate: { ...typeScale.caption, color: t.muted },
  itemContent: { ...typeScale.body, color: t.ink },
  heart: { padding: 4, alignSelf: 'center' },
  dim: { opacity: 0.85 },
  note: { ...typeScale.caption, color: t.muted, textAlign: 'center' },
  spacer: { marginTop: 18 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  emptyTitle: { ...typeScale.label, color: t.ink, textAlign: 'center' },
  emptyBody: { ...typeScale.body, color: t.muted, textAlign: 'center', maxWidth: 280 },
}));
