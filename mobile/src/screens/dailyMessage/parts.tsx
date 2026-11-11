import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/Typography';
import { type DailyFailure } from '../../dailyMessage/api';
import { radius, type as typeScale } from '../../ui/design';
import { makeStyles, type MessagePaper, useTheme } from '../../ui/theme';

const DAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const parts = (iso: string) => iso.split('-').map(Number);
/** "Thứ Tư, 11 tháng 11": the day a card belongs to (the server's calendar day, not the device's clock). */
export const dayLabel = (iso: string) => {
  const [y, m, d] = parts(iso);
  return `${DAYS[new Date(y, m - 1, d).getDay()]}, ${d} tháng ${m}`;
};
/** "11 tháng 11, 2026": the date at the foot of an opened card. */
export const longDate = (iso: string) => { const [y, m, d] = parts(iso); return `${d} tháng ${m}, ${y}`; };
/** "11/11/2026", for the history. */
export const shortDate = (iso: string) => { const [y, m, d] = parts(iso); return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`; };

/**
 * ♡ Lưu / ♥ Đã lưu and ↗ Chia sẻ under the card: one light glass bar as wide as the card, line icons in the category's
 * accent, a hairline between the two. Each half is a full 48 px target. Nothing else: no EXP, no streak, nothing to claim.
 */
export function MessageActions({ saved, onSave, onShare, disabled, sharing, width, tone }: {
  saved: boolean; onSave: () => void; onShare: () => void; disabled?: boolean; sharing?: boolean; width?: number; tone?: MessagePaper;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const accent = tone?.accent ?? t.accent;
  const ink = tone?.ink ?? t.ink;
  return (
    <View style={[s.actions, { width, backgroundColor: tone?.bar ?? t.card, borderColor: tone?.border ?? t.tint }]} testID="daily-message-actions">
      <Pressable onPress={onSave} disabled={disabled} accessibilityRole="button" accessibilityLabel={saved ? 'Bỏ lưu thông điệp' : 'Lưu thông điệp'}
        accessibilityState={{ selected: saved, disabled: !!disabled }}
        style={({ pressed }) => [s.action, (pressed || disabled) && s.dim]} testID="daily-message-save">
        <Ionicons name={saved ? 'heart' : 'heart-outline'} size={19} color={accent} />
        <Text style={[s.actionText, { color: ink }]}>{saved ? 'Đã lưu' : 'Lưu'}</Text>
      </Pressable>
      <View style={[s.actionRule, { backgroundColor: tone?.border ?? t.tint }]} />
      <Pressable onPress={onShare} disabled={sharing} accessibilityRole="button" accessibilityLabel="Chia sẻ thông điệp"
        style={({ pressed }) => [s.action, (pressed || sharing) && s.dim]} testID="daily-message-share">
        <Ionicons name="share-outline" size={19} color={accent} />
        <Text style={[s.actionText, { color: ink }]}>Chia sẻ</Text>
      </Pressable>
    </View>
  );
}

/** What the pet says beside the card: a small bubble pointing at it, never over the card. */
export function PetBubble({ text }: { text: string }) {
  const s = useStyles();
  return <View style={s.bubble} accessibilityLiveRegion="polite"><Text style={s.bubbleText}>{text}</Text><View style={s.bubbleTail} /></View>;
}

/**
 * No message to show: still loading (a quiet skeleton, never a big spinner), offline with nothing kept here, or the
 * backend couldn't answer. Never a made-up message instead.
 */
export function DailyStatus({ loading, failure, onRetry, compact = false }: { loading: boolean; failure: DailyFailure | null; onRetry: () => void; compact?: boolean }) {
  const s = useStyles();
  const { t } = useTheme();
  if (loading || !failure) {
    return (
      <View style={[s.skeleton, compact && s.skeletonCompact]} accessible accessibilityLabel="Đang tải thông điệp hôm nay" testID="daily-message-skeleton">
        <View style={[s.bar, { width: '38%' }]} /><View style={[s.bar, s.barTall, { width: '72%' }]} />{compact ? null : <View style={[s.bar, { width: '55%' }]} />}
      </View>
    );
  }
  return (
    <View style={[s.status, compact && s.statusCompact]} testID="daily-message-failure">
      <Ionicons name={failure === 'offline' ? 'cloud-offline-outline' : 'alert-circle-outline'} size={20} color={t.muted} />
      {failure === 'offline'
        ? <Text style={s.statusText}>Bạn đang offline. Kết nối mạng để nhận thông điệp hôm nay.</Text>
        : <View style={s.statusCopy}><Text style={s.statusTitle}>Chưa thể tải thông điệp hôm nay</Text><Text style={s.statusText}>Thử lại sau một chút nhé.</Text></View>}
      <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel="Thử tải lại thông điệp hôm nay" hitSlop={8} style={s.retry}>
        <Text style={s.retryText}>Thử lại</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles(({ t, elevation }) => StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'stretch', alignSelf: 'center', marginTop: 16, borderRadius: radius.pill, borderWidth: 1, overflow: 'hidden' },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, paddingHorizontal: 16 },
  actionRule: { width: 1, marginVertical: 12 },
  actionText: { ...typeScale.label },
  dim: { opacity: 0.7 },
  bubble: { backgroundColor: t.card, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 9, maxWidth: 220, borderWidth: 1, borderColor: t.tint, ...elevation.card },
  bubbleText: { ...typeScale.caption, fontWeight: '700', color: t.ink, lineHeight: 17 },
  bubbleTail: { position: 'absolute', left: -6, bottom: 14, width: 12, height: 12, backgroundColor: t.card, borderLeftWidth: 1, borderBottomWidth: 1, borderColor: t.tint, transform: [{ rotate: '45deg' }] },
  skeleton: { gap: 10, padding: 16, borderRadius: radius.lg, backgroundColor: t.card, borderWidth: 1, borderColor: t.tint },
  skeletonCompact: { gap: 8, padding: 14 },
  bar: { height: 10, borderRadius: 5, backgroundColor: t.tint },
  barTall: { height: 14 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderRadius: radius.lg, backgroundColor: t.card, borderWidth: 1, borderColor: t.tint },
  statusCompact: { padding: 14 },
  statusText: { flex: 1, ...typeScale.body, color: t.muted },
  statusCopy: { flex: 1, gap: 2 },
  statusTitle: { ...typeScale.label, color: t.ink },
  retry: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: t.accentFill },
  retryText: { ...typeScale.caption, color: t.onPrimary },
}));
