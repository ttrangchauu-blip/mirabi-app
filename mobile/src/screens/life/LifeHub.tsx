import React, { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../../components/Typography';
import { type as typeScale } from '../../ui/design';
import { makeStyles } from '../../ui/theme';
import { useMotionLevel } from '../../world/budget';
import { DURATION, EASE } from '../../world/motion';
import { SpaceIcon } from './SpaceIcon';
import { type LifeSpace, SPACES, spacesFor, SWITCHER_HEIGHT, SWITCHER_TOP } from './spaces';

type Place = (typeof SPACES)[number];
const FOUR = spacesFor(false);

/** A place in the dock: its icon alone, 20 drawn in a 40 x 32 cell (44 to touch with the hit slop). */
const ICON = 20;
const CELL = 40;
const CELL_HEIGHT = SWITCHER_HEIGHT - 6;
/** The chosen place opens into a pill: the icon, this gap, its name, and this much after it. */
const NAME_GAP = 6;
const NAME_END = 12;
/** Opening one place and closing the other, in step. */
const SWITCH_MS = 220;
/** How long a long press shows a place's name. */
const TIP_MS = 1400;

/** One place in the dock. The chosen one widens into a pale pill with its name; the others close back to their icon. The
 * name is always laid out (clipped while closed), so its width is known, also with large text. */
function DockPlace({ place, on, count, still, onPress, onLongPress }: {
  place: Place; on: boolean; count: number; still: boolean; onPress: () => void; onLongPress: () => void;
}) {
  const s = useStyles();
  const [name, setName] = useState(0);
  const open = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (still) { open.setValue(on ? 1 : 0); return; }
    // Width can't run on the native driver, so the whole step stays on the JS one.
    const run = Animated.timing(open, { toValue: on ? 1 : 0, duration: SWITCH_MS, easing: EASE.ui, useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [on, open, still]);
  const width = open.interpolate({ inputRange: [0, 1], outputRange: [CELL, CELL + NAME_GAP + name + NAME_END - (CELL - ICON) / 2] });
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={350} hitSlop={{ top: (44 - CELL_HEIGHT) / 2, bottom: (44 - CELL_HEIGHT) / 2, left: 2, right: 2 }}
      accessibilityRole="tab" accessibilityLabel={place.title} accessibilityState={{ selected: on }}
      accessibilityValue={count > 0 ? { text: `${count} đang chờ` } : undefined} testID={`space-${place.id}`}>
      <Animated.View style={[s.place, { width }]}>
        <Animated.View pointerEvents="none" style={[s.pill, { opacity: open, transform: [{ scale: open.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }] }]} />
        <View>
          <SpaceIcon space={place.id} size={ICON} active={on} />
          {count > 0 ? <View style={s.badge} testID={`space-badge-${place.id}`}><Text style={s.badgeText}>{Math.min(99, count)}</Text></View> : null}
        </View>
        <Animated.View style={[s.nameBox, { opacity: open.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0, 1] }) }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Text style={s.name} numberOfLines={1} maxFontSizeMultiplier={1.3} onLayout={(e) => setName(Math.ceil(e.nativeEvent.layout.width))}>{place.label}</Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

/** The places, as a small floating dock at the top: only icons, the chosen place with its name in a pill. Moving between
 * places closes one pill as the next opens. A long press shows a place's name. `badges`: a count on a place (friend requests). */
export function SpaceSwitcher({ space, onChange, badges, spaces = FOUR }: { space: LifeSpace; onChange: (next: LifeSpace) => void; badges?: Partial<Record<LifeSpace, number>>; /** The places this user has. */ spaces?: readonly Place[] }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  const still = useMotionLevel() === 'still';
  const [tip, setTip] = useState<Place | null>(null);
  useEffect(() => {
    if (!tip) return;
    const timer = setTimeout(() => setTip(null), TIP_MS);
    return () => clearTimeout(timer);
  }, [tip]);
  // A narrow screen loses the space between the icons first; each icon keeps its whole touch.
  const gap = screen < 360 ? 0 : 4;
  return (
    <View pointerEvents="box-none" style={[s.dockRow, { top: insets.top + SWITCHER_TOP, paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }]}>
      <View style={[s.dock, { gap }]} accessibilityRole="tablist" accessibilityLabel="Cuộc sống Mirabi" testID="space-switcher">
        {spaces.map((x) => (
          <DockPlace key={x.id} place={x} on={x.id === space} count={badges?.[x.id] ?? 0} still={still} onPress={() => onChange(x.id)} onLongPress={() => setTip(x)} />
        ))}
      </View>
      {tip ? <View pointerEvents="none" style={s.tip} testID="space-tip"><Text style={s.tipText}>{tip.label}</Text></View> : null}
    </View>
  );
}

/**
 * Cuộc sống Mirabi: one place at a time, filling the whole tab, and the switcher over it. A new place comes in with a
 * short settle (under the scene-change limit), so there is no flash of an empty screen. A place that isn't shown isn't
 * mounted: it holds no timers, loops or textures. Back from another place returns to the pet's home.
 */
export function LifeHub({ space, onSpace, badges, immersive = false, spaces = FOUR, children }: {
  space: LifeSpace; onSpace: (next: LifeSpace) => void; badges?: Partial<Record<LifeSpace, number>>; spaces?: readonly Place[];
  /** Decorating needs the whole screen for its own header. */ immersive?: boolean; children: React.ReactNode;
}) {
  const s = useStyles();
  const still = useMotionLevel() === 'still';
  const enter = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (still) { enter.setValue(1); return; }
    enter.setValue(0);
    const run = Animated.timing(enter, { toValue: 1, duration: DURATION.scene, easing: EASE.ui, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [space, enter, still]);
  useEffect(() => {
    if (space === 'home' || immersive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onSpace('home'); return true; });
    return () => sub.remove();
  }, [space, immersive, onSpace]);
  return (
    <View style={s.fill} testID="life-hub">
      <Animated.View style={[s.fill, { opacity: enter.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.2, 1, 1] }),
        transform: [{ scale: enter.interpolate({ inputRange: [0, 1], outputRange: [1.018, 1] }) }] }]}>
        {children}
      </Animated.View>
      {immersive ? null : <SpaceSwitcher space={space} onChange={onSpace} badges={badges} spaces={spaces} />}
    </View>
  );
}

// The dock floats over the scene: see-through glass sized to its places, a hairline edge, the faintest shadow.
const useStyles = makeStyles(({ t, dark }) => StyleSheet.create({
  fill: { flex: 1 },
  dockRow: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  dock: { flexDirection: 'row', alignItems: 'center', height: SWITCHER_HEIGHT, padding: 3, borderRadius: SWITCHER_HEIGHT / 2,
    backgroundColor: dark ? 'rgba(24,37,62,0.80)' : 'rgba(255,255,255,0.78)', borderWidth: StyleSheet.hairlineWidth, borderColor: t.glassBorder,
    shadowColor: '#0B1F3A', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  place: { height: CELL_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingLeft: (CELL - ICON) / 2, borderRadius: CELL_HEIGHT / 2, overflow: 'hidden' },
  pill: { ...StyleSheet.absoluteFillObject, borderRadius: CELL_HEIGHT / 2, backgroundColor: t.tint },
  nameBox: { marginLeft: NAME_GAP, flexShrink: 0 },
  name: { ...typeScale.caption, fontSize: 12, lineHeight: 16, color: t.ink, fontWeight: '800' },
  tip: { marginTop: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: 'rgba(23,40,64,0.86)' },
  tipText: { ...typeScale.caption, fontSize: 12, lineHeight: 16, color: '#FFFFFF', fontWeight: '700' },
  badge: { position: 'absolute', top: -4, right: -10, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: t.danger, borderWidth: 1.5, borderColor: t.card, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: t.onPrimary, fontSize: 9, lineHeight: 11, fontWeight: '900' },
}));
