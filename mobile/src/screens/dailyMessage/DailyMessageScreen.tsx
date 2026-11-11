import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { PetArt } from '../../components/PetArt';
import { Text } from '../../components/Typography';
import { useReduceMotion } from '../../components/useReduceMotion';
import { categoryOf, type DailyMessage, dailyStore, useDailyMessage } from '../../dailyMessage/api';
import { drawnCelebrateMs } from '../../petSprites';
import { type as typeScale } from '../../ui/design';
import { makeStyles, useTheme } from '../../ui/theme';
import { useToast } from '../../ui/Toast';
import { BackHeader } from '../together/ui';
import { CardFace, MessageCard, useCardWidth } from './MessageCard';
import { DailyStatus, dayLabel, MessageActions, PetBubble } from './parts';
import { ShareCard, shareDailyMessage } from './ShareCard';

export type PetLook = { id: string; level: number };

/** The pet's size on this screen, and how far it stands over the card's top edge (it brings the card, never covers the words). */
const PET_SIZE = 100;
const PET_OVERLAP = 20;
// Three small sparks in the air around the pet (percent of the stage's width, px from its top): few, faint, fixed.
const SPARKS = [[16, 34, 11], [80, 22, 13], [88, 74, 9]] as const;

/** The same colour, fully transparent: the wash comes in from nothing under the header. */
const clear = (c: string) => `${c.slice(0, 7)}00`;

/** ♡ Lưu (optimistic, turned back with a quiet notice if the backend says no) and ↗ Chia sẻ for one day's message. */
function useMessageActions(userId: number) {
  const toast = useToast();
  const card = useRef<View>(null);
  const [sharing, setSharing] = useState(false);
  const save = async (day: DailyMessage) => {
    const next = !day.message.saved;
    try {
      await dailyStore(userId).setSaved(day, next);
      toast(next ? 'Đã lưu vào Thông điệp của tôi' : 'Đã bỏ lưu', next ? 'success' : 'info');
    } catch {
      toast(next ? 'Chưa lưu được. Bạn thử lại nhé.' : 'Chưa bỏ lưu được. Bạn thử lại nhé.', 'error');
    }
  };
  const share = async (day: DailyMessage) => {
    setSharing(true);
    try { await shareDailyMessage(card, day); } catch { toast('Máy này chưa chia sẻ được thông điệp.', 'info'); } finally { setSharing(false); }
  };
  return { card, sharing, save, share };
}

/**
 * Thông điệp mỗi ngày: the pet brings a small card. Face down, the pet says a gift is waiting; tapped, the card turns
 * and shows the message the backend already chose (nothing is picked here), and the pet is glad for a moment if it has
 * a drawn celebration. Then the screen is for reading: the paper card (category, message, date) and one light bar
 * with ♡ Lưu and ↗ Chia sẻ. Nothing to write, nothing else to do. A card already opened shows its face at once.
 * With `entry` (from Thông điệp của tôi) it shows that day's message instead.
 */
export function DailyMessageScreen({ userId, pet, entry, onBack }: { userId: number; pet: PetLook; entry?: DailyMessage; onBack: () => void }) {
  const s = useStyles();
  const { messageLooks, messagePapers } = useTheme();
  const toast = useToast();
  const still = useReduceMotion();
  const today = useDailyMessage(userId, !entry);
  const actions = useMessageActions(userId);
  const width = useCardWidth(40);
  // A day from the history follows saves made anywhere (this screen, the list, another card).
  const [shown, setShown] = useState<DailyMessage | null>(entry ?? null);
  useEffect(() => (entry ? dailyStore(userId).onChange((d) => { if (d.date === entry.date) setShown(d); }) : undefined), [entry, userId]);
  const day = entry ? shown : today.today;
  const cheer = useRef(new Animated.Value(0)).current;
  const celebrate = () => {
    const ms = drawnCelebrateMs(pet.id, pet.level, still);
    if (!ms) return;
    cheer.setValue(0);
    Animated.timing(cheer, { toValue: 1, duration: ms, useNativeDriver: false }).start(() => cheer.setValue(0));
  };
  const reveal = async () => {
    try { await today.open(); celebrate(); return true; } catch { toast('Chưa mở được thông điệp. Bạn thử lại nhé.', 'error'); return false; }
  };

  const header = <BackHeader title={entry ? 'Thông điệp' : 'Thông điệp hôm nay'} subtitle={entry ? dayLabel(entry.date) : 'Một điều nhỏ dành cho bạn.'} onBack={onBack} />;
  if (!day) return <>{header}<View style={s.statusWrap}><DailyStatus loading={today.loading} failure={today.failure} onRetry={() => { void today.reload(); }} /></View></>;

  const paper = messagePapers[categoryOf(day.message.category).id];
  const gift = messageLooks.GIFT.accent;
  // The air behind the pet and the card: the category's tint once opened, the gift's before; it fades into the screen.
  const wash: [string, string, string] = day.opened ? paper.wash : [`${gift}1F`, `${gift}0D`, `${gift}00`];
  const spark = day.opened ? paper.accent : gift;
  return (
    <>
      {header}
      <View style={s.stage} testID="daily-message-stage">
        <LinearGradient pointerEvents="none" colors={[clear(wash[0]), wash[0], wash[1], wash[2]]} locations={[0, 0.14, 0.55, 1]} style={StyleSheet.absoluteFill} />
        {/* Two soft patches of air, fading out at top and bottom, so no edge is ever seen. */}
        <LinearGradient pointerEvents="none" colors={[clear(wash[1]), wash[1], clear(wash[1])]} style={[s.cloud, s.cloudLeft]} />
        <LinearGradient pointerEvents="none" colors={[clear(wash[0]), wash[0], clear(wash[0])]} style={[s.cloud, s.cloudRight]} />
        {SPARKS.map(([x, y, size], i) => (
          <View key={i} pointerEvents="none" style={[s.spark, { left: `${x}%`, top: y }]}><Ionicons name="sparkles" size={size} color={spark} /></View>
        ))}
        <View style={[s.petRow, !day.opened && s.petRowTalking]}>
          <View pointerEvents="none"><PetArt pet={pet.id} stage={pet.level} size={PET_SIZE} cheer={entry ? undefined : cheer} /></View>
          {day.opened ? null : <View style={s.bubble}><PetBubble text="Mình có một món quà nhỏ dành cho bạn hôm nay ✨" /></View>}
        </View>
        {entry ? <View style={s.center}><CardFace day={day} width={width} /></View>
          : <MessageCard key={day.date} day={day} onReveal={reveal} disabled={today.offline} width={width} hint={today.offline ? 'Cần kết nối mạng để mở lá bài' : 'Chạm để khám phá'} />}
        {day.opened ? <>
          <MessageActions width={width} tone={paper} saved={day.message.saved} onSave={() => { void actions.save(day); }} onShare={() => { void actions.share(day); }}
            sharing={actions.sharing} disabled={today.offline} />
          <ShareCard ref={actions.card} day={day} look={messageLooks[day.message.category]} pet={pet} />
        </> : null}
        {today.offline ? <Text style={s.note}>Đang xem bản đã tải trên máy này.</Text> : null}
      </View>
    </>
  );
}

const useStyles = makeStyles(({ t }) => StyleSheet.create({
  statusWrap: { marginTop: 12 },
  // Edge to edge behind the pet and the card (the screen's own padding is 20), so the tint reads as air, not a panel.
  stage: { marginHorizontal: -20, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, overflow: 'hidden' },
  cloud: { position: 'absolute', borderRadius: 999, opacity: 0.6 },
  cloudLeft: { width: 220, height: 220, top: 10, left: -110 },
  cloudRight: { width: 200, height: 200, top: 30, right: -90 },
  spark: { position: 'absolute', opacity: 0.4 },
  petRow: { alignItems: 'center', justifyContent: 'center', marginBottom: -PET_OVERLAP, zIndex: 2, elevation: 6, minHeight: PET_SIZE },
  petRowTalking: { flexDirection: 'row', gap: 10 },
  // The bubble beside the pet, not over it nor over the card; it narrows on a small phone.
  bubble: { flexShrink: 1, marginBottom: PET_OVERLAP },
  center: { alignItems: 'center', paddingTop: 6 },
  note: { ...typeScale.caption, color: t.muted, textAlign: 'center', marginTop: 12 },
}));
