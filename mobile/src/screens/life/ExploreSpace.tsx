import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, BackHandler, Easing, type ImageSourcePropType, Image, LayoutChangeEvent, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path, Rect } from 'react-native-svg';
import type { User } from '../../auth/AuthContext';
import { sunAt } from '../../components/daylight';
import { Text } from '../../components/Typography';
import { lifeEligible } from '../../life/access';
import { petById } from '../../pets';
import { hasSprite } from '../../petSprites';
import { radius, type as typeScale } from '../../ui/design';
import { makeStyles, useTheme } from '../../ui/theme';
import { Button, ProgressBar } from '../../ui/kit';
import { useToast } from '../../ui/Toast';
import { useAtmosphere, useSameValue } from '../../world/atmosphere';
import { useFrameWatch, useWorldMotion } from '../../world/budget';
import { Plate } from '../../world/diorama';
import { Fireflies, Fog, LivingPet, type LivingPetHandle, Rain, Snow, Sway, WeatherChip, WorldPanel } from '../../world/living';
import { EASE, restartFromZero } from '../../world/motion';
import { castBy, Glow, SkyBodies, Stars } from '../../world/sky';
import { useWeather } from '../../world/weather';
import { formatRemaining, normalizePetSpace, type PetSpace } from '../main/petSpace';
import { request } from '../main/shared';
import { YardClouds } from '../garden/GardenWorld';
import { PhotoControls } from './PhotoControls';
import { WalkLandscape } from '../main/WalkLandscape';
import { BELOW_ROAD } from './exploreArt';
import { SWITCHER_HEIGHT, SWITCHER_TOP } from './spaces';

type Props = {
  user: User; top: number; bottom: number;
  /** Changes after the gift popup is confirmed: the walk is read again. */ version: number;
  onOpenGifts: () => Promise<void> | void; onOpenInventory: () => void; onOpenQuests: () => void;
  /** Phiêu lưu cuộc sống, for those aged 16 and over. */ onOpenAdventure?: () => void;
  /** Every answer of /api/pet/space, for the hatching to follow. */ onPetSpace?: (space: unknown) => void;
  /** The app hides its own bars while the scene is alone on the screen. */ onPhotoMode?: (on: boolean) => void;
  /** What the system takes at the bottom of the screen, once the app's own bar has gone. */ safeBottom?: number;
};

const FALLBACK = { width: 390, height: 680 };

/**
 * Khám phá: the pet's walk as a place. All the walk's rules stay in companion.py: this screen only reads
 * /api/pet/space, and never starts, ends or rewards anything by itself (the gift stays in the app's own popup).
 * - The scene is an open valley seen from far back that never ends (exploreArt.ts). While it is out, the pet walks on and
 *   on: it holds its place on the screen and the land goes by, each layer at the speed its distance gives it.
 * - Where it has got to comes from when the walk began, so leaving the app or the screen and coming back finds it further on.
 * - It comes back along the same road, glad to be home, with what it found still wrapped up.
 * - Photo mode only hides things: the scene, the pet and the countdown stay mounted and running, so nothing about the
 *   walk can change by turning it on or off, and the walk may even end while it is on.
 */
export function ExploreSpace({ user, top, bottom, version, onOpenGifts, onOpenInventory, onOpenQuests, onOpenAdventure, onPetSpace, onPhotoMode, safeBottom = 0 }: Props) {
  const { t } = useTheme();
  const s = useStyles();
  const toast = useToast();
  const [space, setSpace] = useState<PetSpace | null>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState(FALLBACK);
  const [photo, setPhoto] = useState(false);
  const scene = useRef<View>(null);
  // Only the latest answer counts: one that started before the gift was confirmed is out of date.
  const loads = useRef(0);
  const onPetSpaceRef = useRef(onPetSpace);
  onPetSpaceRef.current = onPetSpace;
  const load = useCallback(async () => {
    const id = ++loads.current;
    try {
      const answer = normalizePetSpace(await request('/api/pet/space'));
      if (id !== loads.current) return;
      setFailed(false);
      setSpace(answer);
      if (answer) onPetSpaceRef.current?.(answer);
    } catch { if (id === loads.current) setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => {
    if (space?.status === 'walking' || space?.status === 'rested') return;
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [space?.status, load]);

  // The bars come back however this screen ends.
  const onPhotoRef = useRef(onPhotoMode);
  onPhotoRef.current = onPhotoMode;
  useEffect(() => { onPhotoRef.current?.(photo); }, [photo]);
  useEffect(() => () => { onPhotoRef.current?.(false); }, []);
  useEffect(() => {
    if (!photo) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setPhoto(false); return true; });
    return () => sub.remove();
  }, [photo]);

  const pet = petById(user.pet);
  const name = user.pet_name ?? pet.name;
  // The scene is laid out for the whole window and never for the space left by the bars, so hiding them moves nothing in it.
  const { height: windowHeight } = useWindowDimensions();
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((b) => (b.width === width && b.height === height ? b : { width, height }));
  };
  const screenHeight = Math.max(windowHeight, size.height);
  // Laid out for the window, the pet's feet above the card at the bottom; drawn down to the bottom of this place, however tall.
  const full = useMemo(() => ({ height: windowHeight, above: BELOW_ROAD, cover: screenHeight }), [windowHeight, screenHeight]);
  const hidden = photo ? s.hidden : null;
  return (
    <View style={s.fill} onLayout={onLayout} testID="explore-space">
      <View ref={scene} collapsable={false} style={[s.scene, { height: screenHeight }]} testID="explore-scene">
        {/* The same scene as the walk card of Trang chủ, on the whole screen: the pet's feet stay above the card at the bottom. */}
        <WalkLandscape pet={pet.id} level={user.level} walking={space?.status === 'walking'} gift={space?.status === 'returned'} full={full} />
      </View>
      <View style={[s.topRow, { top: top + 8 }, hidden]} pointerEvents="box-none">
        <Weather />
        {/* How the scene is seen: two small buttons alike, in the corner under the bar. Both open photo mode, as before; its own
            button brings everything back. */}
        <View style={s.topRight}>
          <Pressable onPress={() => setPhoto(true)} style={s.viewButton} accessibilityRole="button" accessibilityLabel="Toàn màn hình" hitSlop={2} testID="explore-photo-open">
            <Ionicons name="scan-outline" size={20} color={t.accent} />
          </Pressable>
          <Pressable onPress={() => { setPhoto(true); toast('Đã ẩn giao diện', 'info'); }} style={s.viewButton} accessibilityRole="button" accessibilityLabel="Ẩn giao diện" hitSlop={2} testID="explore-photo-toggle">
            <Ionicons name="eye-outline" size={20} color={t.accent} />
          </Pressable>
        </View>
      </View>
      <View style={[s.dock, { bottom: bottom + 10 }, hidden]} pointerEvents="box-none">
        {!space ? (
          <WorldPanel>
            {failed ? <Pressable onPress={() => { setFailed(false); void load(); }} accessibilityRole="button" style={s.retry}>
              <Ionicons name="refresh" size={16} color={t.accent} /><Text style={s.retryText}>Chưa tải được chuyến đi. Chạm để thử lại</Text>
            </Pressable> : <View style={s.retry}><ActivityIndicator color={t.accent} accessibilityLabel="Đang xem pet đi đâu" /></View>}
          </WorldPanel>
        ) : <Journey space={space} name={name} egg={user.level === 0} onExpired={load} onOpenGifts={onOpenGifts} onOpenInventory={onOpenInventory} onOpenQuests={onOpenQuests}
          onOpenAdventure={lifeEligible(user) ? onOpenAdventure : undefined} />}
      </View>
      {photo ? <ExplorePhotoControls scene={scene} top={Math.max(8, top - SWITCHER_HEIGHT - SWITCHER_TOP + 8)} bottom={safeBottom + 18} onClose={() => setPhoto(false)} /> : null}
    </View>
  );
}

/** The real weather, small, in the corner of the sky; nothing at all without a reading. */
function Weather() {
  const s = useStyles();
  const { reading } = useWeather();
  const { night } = useAtmosphere(reading);
  if (!reading) return <View />;
  return <View pointerEvents="none"><WorldPanel style={s.weather}><WeatherChip night={night} /></WorldPanel></View>;
}

// ------------------------------------------------------------------------------------------------ photo mode
/** All that is left on the screen in photo mode (the two study rooms have the same). */
function ExplorePhotoControls(props: { scene: React.RefObject<View | null>; top: number; bottom: number; onClose: () => void }) {
  const toast = useToast();
  return <PhotoControls {...props} notify={toast} />;
}

// ------------------------------------------------------------------------------------------------ the panel
/** What the walk is at, in words. The second-by-second countdown lives here alone, so the road never re-renders for it. */
function Journey({ space, name, egg, onExpired, onOpenGifts, onOpenInventory, onOpenQuests, onOpenAdventure }: {
  space: PetSpace; name: string; egg: boolean; onExpired: () => void; onOpenGifts: Props['onOpenGifts']; onOpenInventory: () => void; onOpenQuests: () => void; onOpenAdventure?: () => void;
}) {
  const { t } = useTheme();
  const s = useStyles();
  // How far the phone's clock is from the server's, worked out once per answer: redone on a later render, `server_now`
  // would be old by then and the time left would never go down.
  const offset = useRef({ answer: null as string | null, ms: 0 });
  if (space.server_now && offset.current.answer !== space.server_now) offset.current = { answer: space.server_now, ms: Date.parse(space.server_now) - Date.now() };
  const left = useCallback(() => (space.return_at ? Math.max(0, Math.ceil((Date.parse(space.return_at) - Date.now() - offset.current.ms) / 1000)) : space.seconds_left),
    [space.return_at, space.seconds_left]);
  const [seconds, setSeconds] = useState(left);
  // Folded each time Khám phá opens, so the scene has the screen; opened by a tap anywhere on its heading.
  const [small, setSmall] = useState(true);
  const walking = space.status === 'walking';
  useEffect(() => {
    if (!walking) return;
    setSeconds(left());
    const timer = setInterval(() => {
      const next = left();
      setSeconds(next);
      if (next <= 0) { clearInterval(timer); onExpired(); }
    }, 1000);
    return () => clearInterval(timer);
  }, [walking, left, onExpired]);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    if (opening) return;
    setOpening(true);
    try { await onOpenGifts(); } finally { setOpening(false); }
  };
  const adventure = onOpenAdventure ? (
    <Pressable onPress={onOpenAdventure} style={s.link} accessibilityRole="button" accessibilityLabel="Phiêu lưu cuộc sống: Hoạt động thật, bản đồ phiêu lưu" testID="open-adventure" hitSlop={8}>
      <Ionicons name="map-outline" size={15} color={t.accent} /><Text style={s.linkText}>Phiêu lưu cuộc sống</Text>
    </Pressable>
  ) : null;
  const inventory = (
    <Pressable onPress={onOpenInventory} style={s.link} accessibilityRole="button" accessibilityLabel="Kho đồ" hitSlop={8}>
      <Ionicons name="cube-outline" size={15} color={t.accent} /><Text style={s.linkText}>Kho đồ</Text>
    </Pressable>
  );
  const links = <View style={s.links}>{inventory}{adventure}</View>;

  if (walking) {
    const total = Math.max(1, space.walk_minutes * 60);
    const arrival = space.return_at ? new Date(space.return_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
    // Folded: the name, the time left with the time it comes back, and the bar. Opened: the gift's secret and the links too.
    return <WorldPanel style={s.walkBody}>
      <Pressable onPress={() => setSmall((was) => !was)} style={s.headingRow} accessibilityRole="button" accessibilityLabel={small ? 'Mở rộng thẻ' : 'Thu gọn thẻ'}
        accessibilityState={{ expanded: !small }} hitSlop={{ top: 8, bottom: 4, left: 8, right: 8 }} testID="explore-card-fold">
        <Text style={[s.walkHeading, s.grow]}>{name} đang khám phá</Text>
        <Ionicons name={small ? 'chevron-up' : 'chevron-down'} size={18} color={t.muted} />
      </Pressable>
      <View style={s.timeRow} accessible accessibilityLabel={`Còn ${formatRemaining(seconds)}${arrival ? `, về lúc ${arrival}` : ''}`}>
        <Ionicons name="time-outline" size={15} color={t.accent} />
        <Text style={s.walkTime}>{formatRemaining(seconds)}</Text>
        {arrival ? <Text style={s.arrival}>·  Về lúc {arrival}</Text> : null}
      </View>
      <ProgressBar value={Math.max(0, Math.min(1, 1 - seconds / total))} thickness={4} />
      {small ? null : <>
        <Text style={s.body}>Quà vẫn là bí mật cho tới khi {name} về nhà.</Text>
        {links}
      </>}
    </WorldPanel>;
  }
  if (space.status === 'returned') {
    return <WorldPanel style={s.panelBody}>
      <Text style={s.heading}>{name} đã trở về!</Text>
      <Text style={s.body}>{name} mang về một món quà dành cho bạn.</Text>
      <Button title="Xem quà" icon="gift-outline" onPress={() => { void open(); }} loading={opening} />
    </WorldPanel>;
  }
  if (space.status === 'waiting_hatch') {
    return <WorldPanel style={s.panelBody}>
      <Text style={s.heading}>Trứng sắp nở rồi</Text>
      <Text style={s.body}>Pet sẽ đi khám phá sau khi nở xong. Về Trang chủ để xem trứng nở nhé.</Text>
    </WorldPanel>;
  }
  if (space.status === 'rested') {
    return <WorldPanel style={s.panelBody}>
      <Text style={s.heading}>Hôm nay {name} đã đi khám phá</Text>
      <Text style={s.body}>{space.last_find ? `Lần này ${name} tìm được ${space.last_find.name}. ` : ''}Mai hoàn thành mục tiêu, {name} lại lên đường.</Text>
      {links}
    </WorldPanel>;
  }
  return <WorldPanel style={s.panelBody}>
    <Text style={s.heading}>{egg ? 'Trứng đang được ủ ấm' : `${name} đang chờ lên đường`}</Text>
    <Text style={s.body}>Hoàn thành mọi mục tiêu hôm nay, {name} sẽ tự lên đường khám phá và mang quà về.</Text>
    <Button title="Xem mục tiêu hôm nay" icon="ribbon-outline" variant="secondary" onPress={onOpenQuests} />
    {links}
  </WorldPanel>;
}

// Over the valley: the buttons, the switch and the panel's words are interface (glass, theme ink).
const useStyles = makeStyles(({ t }) => StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
  scene: { position: 'absolute', left: 0, right: 0, top: 0, overflow: 'hidden' },
  hidden: { display: 'none' },
  topRow: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // 40 drawn, 44 to touch (with the hit slop); a hairline edge and the faintest shadow, nothing raised.
  viewButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.glass,
    borderWidth: StyleSheet.hairlineWidth, borderColor: t.glassBorder, shadowColor: '#0B1F3A', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  weather: { paddingVertical: 2, paddingHorizontal: 4 },
  dock: { position: 'absolute', left: 12, right: 12 },
  panelBody: { gap: 8, padding: 16, borderRadius: radius.lg },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  // The walking card, tighter than the others: about 84 points folded.
  walkBody: { gap: 6, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.lg },
  walkHeading: { ...typeScale.title, color: t.ink, fontSize: 16, lineHeight: 22 },
  walkTime: { fontSize: 17, lineHeight: 22, fontWeight: '800', color: t.accent, fontVariant: ['tabular-nums'] },
  arrival: { ...typeScale.caption, color: t.muted, fontSize: 12, lineHeight: 16 },
  heading: { ...typeScale.title, color: t.ink, fontSize: 17, lineHeight: 22 },
  body: { ...typeScale.body, color: t.muted, fontSize: 13, lineHeight: 18 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { fontSize: 19, lineHeight: 24, fontWeight: '900', color: t.accent, fontVariant: ['tabular-nums'] },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 28 },
  linkText: { ...typeScale.caption, color: t.accent, fontWeight: '800' },
  retry: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  retryText: { ...typeScale.caption, color: t.accent },
}));
