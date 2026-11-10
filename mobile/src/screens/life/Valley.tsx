import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, type ImageSourcePropType, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path, Rect } from 'react-native-svg';
import { sunAt } from '../../components/daylight';
import { hasSprite } from '../../petSprites';
import { useAtmosphere, useSameValue } from '../../world/atmosphere';
import { useFrameWatch, useWorldMotion } from '../../world/budget';
import { Plate } from '../../world/diorama';
import { Fireflies, Fog, LivingPet, type LivingPetHandle, Rain, Snow, Sway } from '../../world/living';
import { EASE, restartFromZero } from '../../world/motion';
import { castBy, Glow, SkyBodies, Stars } from '../../world/sky';
import { useWeather } from '../../world/weather';
import type { PetSpace } from '../main/petSpace';
import { YardClouds } from '../garden/GardenWorld';
import { CARD_HORIZON, CARD_WALK_X, cardLayout, loopAt, loopMs, pacing, RATE, roadTrack, shownSlots, SWAY, valleyLayout, type ValleyLayout, WALK_X, WILD } from './exploreArt';

/**
 * The valley of the pet's walk (exploreArt.ts), drawn by Khám phá on the whole screen and by the walk card of Trang chủ in
 * a smaller window: the same pictures, sky, weather and road, and the pet at the same place along it, since both go by when
 * the walk began.
 */

/** From this dark on only the night picture is drawn: the day's pale edge would show through round the hills. */
const FULL_DARK = 0.9;

type Art = { day: ImageSourcePropType; night: ImageSourcePropType };
type Box = { x: number; y: number; w: number; h: number };
type Picture = Art & Box;

/** One layer's picture at its place along the strip: the same picture by day and at night, crossfading with the dark. */
const Layer = memo(function Layer({ art, l, left, stars }: { art: Picture; l: ValleyLayout; left: number; stars: number }) {
  const width = art.w * l.wide + 0.5, height = art.h * l.tall, style = { left: left + art.x * l.wide, top: l.top + art.y * l.tall };
  return <>
    {stars < FULL_DARK ? <Plate source={art.day} width={width} height={height} style={style} /> : null}
    {stars > 0 ? <Plate source={art.night} width={width} height={height} opacity={stars < FULL_DARK ? stars : 1} style={style} /> : null}
  </>;
});

/** The trees of a hill picture that move with the wind, each from its foot. Always a little: a still tree looks painted. */
const Trees = memo(function Trees({ hill, l, left, wind, stars }: { hill: number; l: ValleyLayout; left: number; wind: number; stars: number }) {
  return <>{SWAY[hill].map((tree) => (
    <Sway key={tree.ms} wind={Math.max(wind, 0.5)} depth={tree.depth} ms={tree.ms} rest={[0, 800]} style={{ position: 'absolute', left: left + tree.x * l.wide, top: l.top + tree.y * l.tall, width: tree.w * l.wide, height: tree.h * l.tall }}>
      <Image source={tree.day} resizeMode="stretch" fadeDuration={0} accessibilityIgnoresInvertColors style={a.whole} />
      {stars > 0 ? <Image source={tree.night} resizeMode="stretch" fadeDuration={0} accessibilityIgnoresInvertColors style={[a.whole, { opacity: stars }]} /> : null}
    </Sway>
  ))}</>;
});

/**
 * An endless layer: its pictures one after the other and the first again at the end, sliding left once per loop. Which
 * pictures are mounted follows the same clock as the loop, once a second: only what is on the screen or about to be holds
 * a texture, and what comes on was mounted long before. Nothing here moves by React: the slide never stops for a render.
 */
function Loop({ pictures, l, width, value, ms, clock, moving, render }: { pictures: number; l: ValleyLayout; width: number; value: Animated.Value; ms: number; clock: () => number; moving: boolean;
  render: (index: number, left: number) => React.ReactNode }) {
  const span = l.wide * pictures;
  const [slots, setSlots] = useState(() => shownSlots(pictures, l.wide, width, loopAt(clock(), ms), (span / ms) * 1400));
  useEffect(() => {
    const look = () => { const next = shownSlots(pictures, l.wide, width, loopAt(clock(), ms), (span / ms) * 1400); setSlots((old) => (old.join() === next.join() ? old : next)); };
    look();
    if (!moving) return;
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, [pictures, l.wide, width, clock, ms, moving, span]);
  const translateX = useMemo(() => value.interpolate({ inputRange: [0, 1], outputRange: [0, -span] }), [value, span]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: span + l.wide, transform: [{ translateX }] }]}>
    {slots.map((slot) => <React.Fragment key={slot}>{render(slot % pictures, slot * l.wide)}</React.Fragment>)}
  </Animated.View>;
}

/** A value going 0 to 1 and over again, for as long as the pet walks, standing where the walk's own clock says it is: back from the background or reopened, the road has gone on. */
function useLoop(ms: number, on: boolean, clock: () => number) {
  const value = useRef(new Animated.Value(loopAt(clock(), ms))).current;
  useEffect(() => {
    const from = loopAt(clock(), ms);
    value.setValue(from);
    if (!on) return;
    const first = Animated.timing(value, { toValue: 1, duration: ms * (1 - from), easing: Easing.linear, useNativeDriver: true });
    const loop = Animated.loop(restartFromZero(value, 1, ms));
    let stopped = false;
    first.start(({ finished }) => { if (!finished || stopped) return; value.setValue(0); loop.start(); });
    return () => { stopped = true; first.stop(); loop.stop(); };
  }, [on, ms, clock, value]);
  return value;
}

/**
 * The whole scene, far from the panel. While the pet is out it walks and never stops: it holds its place on the screen,
 * its strip and the road are driven by one value, and every other layer slides by how far away it is. Its pace is a whole
 * number of steps per picture, so its feet never slide and the strip is on the frame it started from at each join. Only
 * the time of day and the weather recolour the rest: nothing is remounted, so a walk carries on through any change of
 * light or rain, and through photo mode.
 */
export const Valley = memo(function Valley({ width, height, pet, level, status, walkedFrom, card = false, now }: {
  width: number; height: number; pet: string; level: number; status: PetSpace['status'] | null; /** When the walk began, on this phone's clock. */ walkedFrom: number | null;
  /** The walk card of Trang chủ: a smaller window on the same valley. */ card?: boolean; /** A clock for tests. */ now?: () => Date;
}) {
  const { reading } = useWeather();
  const { hours, period, mood, light: c } = useAtmosphere(reading, now);
  useFrameWatch(card ? 'walk' : 'explore');
  const id = card ? 'walk' : 'explore';
  const cast = useSameValue(castBy(sunAt(hours)));
  const { animate } = useWorldMotion();
  const l = useMemo(() => (card ? cardLayout(width, height) : valleyLayout(width, height)), [card, width, height]);
  const size = l.pet;
  const paced = useMemo(() => pacing(l.wide, size), [l.wide, size]);
  const walkX = width * (card ? CARD_WALK_X : WALK_X);

  // How long the pet has been out; once it is back, how far it had got.
  const lastElapsed = useRef(0);
  // The walk has just ended: the land stops right where it is, with no step back to the last time it was read.
  const walkStart = useRef(walkedFrom);
  if (walkedFrom !== null) walkStart.current = walkedFrom;
  else if (walkStart.current !== null) { lastElapsed.current = Math.max(0, Date.now() - walkStart.current); walkStart.current = null; }
  const clock = useCallback(() => {
    if (walkedFrom !== null) lastElapsed.current = Math.max(0, Date.now() - walkedFrom);
    return lastElapsed.current;
  }, [walkedFrom]);
  const walking = status === 'walking';
  const on = walking && animate;
  const roadMs = paced.tileMs * WILD.lands.length;
  const road = useLoop(roadMs, on, clock);
  const front = useLoop(loopMs(paced.tileMs, WILD.fronts.length, RATE.front), on, clock);
  const near = useLoop(loopMs(paced.tileMs, WILD.nears.length, RATE.near), on, clock);
  const mid = useLoop(loopMs(paced.tileMs, WILD.mids.length, RATE.mid), on, clock);
  const far = useLoop(loopMs(paced.tileMs, 1, RATE.far), on, clock);
  // Steps go on across the road's loop: a whole number of them per loop, so the strip never skips a frame at the join.
  const phase = useMemo(() => Animated.multiply(road, paced.steps * WILD.lands.length) as unknown as Animated.Value, [road, paced.steps]);
  // Two steps per loop of the strip: the body dips at each landing, and dust is kicked back from it.
  const stepping = useMemo(() => Animated.modulo(Animated.multiply(road, paced.steps * WILD.lands.length * 2), 1), [road, paced.steps]);
  const track = useMemo(() => roadTrack(walkX / l.wide), [walkX, l.wide]);
  const feet = useMemo(() => road.interpolate({ inputRange: track.at, outputRange: track.rows.map((row) => l.top + row * l.tall) }), [road, track, l]);
  const nearer = useMemo(() => road.interpolate({ inputRange: track.at, outputRange: track.scales }), [road, track]);
  const drawn = hasSprite(pet, level, 'walk');

  const petRef = useRef<LivingPetHandle>(null);
  // Setting out, it comes in from the left and the road is already moving, so its pace never jumps. Opened while it is out, it is simply there, walking.
  const entrance = useRef(new Animated.Value(1)).current;
  const was = useRef<PetSpace['status'] | null>(null);
  const [arrived, setArrived] = useState(status !== 'returned');
  const [fromRight, setFromRight] = useState(false);
  useEffect(() => {
    if (status === null) return undefined;
    const before = was.current;
    was.current = status;
    if (status === 'walking') {
      if (before === null || before === 'walking') return undefined;
      entrance.setValue(0);
      const run = Animated.timing(entrance, { toValue: 1, duration: animate ? 1100 : 0, easing: Easing.out(Easing.quad), useNativeDriver: true });
      run.start();
      return () => run.stop();
    }
    if (status === 'returned') {
      // It was walking here: it stops where it is, with no jump, and is glad. Opened later: it comes along the road from the right.
      if (before === 'walking' || before === 'returned') { setArrived(true); if (before === 'walking') void petRef.current?.act('celebrate'); return undefined; }
      setFromRight(true);
      setArrived(false);
      return undefined;
    }
    if (before === 'returned') setArrived(true);
    return undefined;
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its own effect, so that it runs once the pet is standing off the screen on the right.
  useEffect(() => {
    if (!fromRight) return undefined;
    let live = true;
    void petRef.current?.walkTo(0, 0).then(() => {
      if (!live) return;
      setFromRight(false);
      setArrived(true);
      return petRef.current?.act('celebrate');
    });
    return () => { live = false; };
  }, [fromRight]);

  const startX = fromRight ? width * 0.6 + size / 2 : 0;
  const label = walking ? `Pet đang đi trên con đường giữa thung lũng, ${PERIOD[period]}` : `Thung lũng rộng, pet đang đứng trên con đường, ${PERIOD[period]}`;
  const ridge = l.top + l.ridge * l.tall;
  // The low sun warms the land; the pet stands in front of it and keeps its colours.
  const low = Math.max(0, 1 - Math.abs(sunAt(hours).altitude - 0.14) / 0.34) * (1 - mood.gloom) * (1 - c.stars);
  const grey = mood.gloom * (1 - c.stars);
  const loopProps = { l, width, clock, moving: on };
  return (
    <View style={StyleSheet.absoluteFill} accessible accessibilityLabel={card ? `Pet đang đi dạo ${PERIOD[period]} trên con đường giữa những ngọn đồi` : label}
      testID={card ? `walk-scene-${period}` : `explore-road-${period}`}>
      {/* The sky's palest colour meets the land. */}
      <LinearGradient colors={c.sky} end={{ x: 0, y: Math.max(0.2, Math.min(1, (ridge + 90) / height)) }} style={StyleSheet.absoluteFill} />
      {c.stars > 0 ? <Stars width={width} height={Math.max(0, ridge)} opacity={c.stars} scale={card ? 1.2 : 2.4} testID={`${id}-stars`} /> : null}
      {card
        ? <SkyBodies width={width} hours={hours} c={c} horizon={l.top + CARD_HORIZON * l.tall} zenith={16} clip={l.top + CARD_HORIZON * l.tall + 10} body={46} idPrefix="walk" />
        : <SkyBodies width={width} hours={hours} c={c} horizon={ridge + 40} zenith={Math.max(40, l.top * 0.6)} clip={ridge + 70} body={78} idPrefix="explore" />}
      <YardClouds width={width} top={card ? 4 : Math.max(56, l.top * 0.42)} horizon={card ? l.top + CARD_HORIZON * l.tall : ridge + 30} opacity={c.cloudOpacity} night={c.stars} cover={Math.max(mood.cover, 0.6)} />
      <Loop {...loopProps} pictures={1} value={far} ms={loopMs(paced.tileMs, 1, RATE.far)} render={(_, left) => <Layer art={WILD.far} l={l} left={left} stars={c.stars} />} />
      <Loop {...loopProps} pictures={WILD.mids.length} value={mid} ms={loopMs(paced.tileMs, WILD.mids.length, RATE.mid)} render={(i, left) => <>
        <Layer art={WILD.mids[i]} l={l} left={left} stars={c.stars} />
        <Trees hill={i} l={l} left={left} wind={mood.wind} stars={c.stars} />
      </>} />
      <Loop {...loopProps} pictures={WILD.lands.length} value={road} ms={roadMs} render={(i, left) => <Layer art={WILD.lands[i]} l={l} left={left} stars={c.stars} />} />
      <Loop {...loopProps} pictures={WILD.fronts.length} value={front} ms={loopMs(paced.tileMs, WILD.fronts.length, RATE.front)} render={(i, left) => <Layer art={WILD.fronts[i]} l={l} left={left} stars={c.stars} />} />
      <Loop {...loopProps} pictures={WILD.nears.length} value={near} ms={loopMs(paced.tileMs, WILD.nears.length, RATE.near)} render={(i, left) => <Layer art={WILD.nears[i]} l={l} left={left} stars={c.stars} />} />
      {low > 0.02 ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#FFB26B', opacity: Math.round(low * 0.14 * 50) / 50 }]} testID={`${id}-warm-light`} /> : null}
      {grey > 0.02 ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#5C6E86', opacity: Math.round(grey * 0.2 * 50) / 50 }]} /> : null}
      {/* Its feet are this view's origin: the pet's own box hangs from it. It stays at one place across the screen; only the road's rise and fall move it. */}
      <Animated.View pointerEvents="none" style={[a.traveller, { left: walkX, transform: [{ translateX: entrance.interpolate({ inputRange: [0, 1], outputRange: [-width * 0.6, 0] }) }, { translateY: feet }, { scale: nearer },
        { translateY: on ? stepping.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -size * 0.016, 0] }) : 0 }] }]} testID={`${id}-pet`}>
        {/* A soft shadow on the road, leaning away from the sun. */}
        <Svg pointerEvents="none" width={size} height={size * 0.26} style={{ position: 'absolute', left: -size / 2 + cast.dx, top: -size * 0.13, transform: [{ scaleX: cast.stretch }] }}>
          <Glow id={`${id}-pet-shadow`} color="#3A4A2C" opacity={Math.min(0.42, c.shadow * 2.4)} cx={size / 2} cy={size * 0.13} rx={size * 0.42} ry={size * 0.1} />
        </Svg>
        {c.petLight > 0 ? <Svg pointerEvents="none" width={size * 2} height={size * 0.6} style={{ position: 'absolute', left: -size, top: -size * 0.3 }}>
          <Glow id={`${id}-pet-light`} color="#FFF0C4" opacity={c.petLight} cx={size} cy={size * 0.3} rx={size} ry={size * 0.3} />
        </Svg> : null}
        {on ? <Animated.View style={[a.dust, { left: -size * 0.34 - 6, top: -8,
          opacity: stepping.interpolate({ inputRange: [0, 0.12, 0.6, 1], outputRange: [0.45, 0.32, 0, 0.45] }),
          transform: [{ translateX: stepping.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, -size * 0.14, 0] }) }, { scale: stepping.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.5, 1.3, 0.5] }) }] }]}>
          <View style={a.dustDot} /><View style={a.dustSmall} />
        </Animated.View> : null}
        <LivingPet ref={petRef} pet={pet} level={level} size={size} x={startX} y={0} walking={walking} phase={on && drawn ? phase : undefined} facing={fromRight ? -1 : 1} />
        {status === 'returned' && arrived ? <GiftBundle x={size * 0.48} y={0} /> : null}
      </Animated.View>
      <Fireflies width={width} top={ridge + 60} height={Math.max(1, l.top + l.tall * 0.5 - ridge)} strength={c.fireflies} />
      <Fog height={height} strength={mood.fog} top={0.32} />
      <Rain width={width} height={height} strength={mood.rain} wind={mood.wind} ground={Math.min(0.9, (l.top + l.tall * 0.46) / height)} />
      <Snow width={width} height={height} strength={mood.snow} />
    </View>
  );
});

const PERIOD: Record<string, string> = { morning: 'buổi sáng', noon: 'buổi trưa', afternoon: 'buổi chiều', night: 'buổi tối' };

/** What the pet carried home: a wrapped bundle that lands beside it with a bounce and sparkles once. */
export function GiftBundle({ x, y }: { x: number; y: number }) {
  const { animate } = useWorldMotion();
  const pop = useRef(new Animated.Value(animate ? 0 : 1)).current;
  useEffect(() => {
    if (!animate) { pop.setValue(1); return; }
    const run = Animated.timing(pop, { toValue: 1, duration: 620, easing: EASE.land, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [animate, pop]);
  const sparkles = [[-24, -44], [26, -50], [0, -62], [-34, -18], [34, -22]];
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: x - 22, top: y - 42, width: 44, height: 44 }} testID="explore-gift">
      {sparkles.map(([dx, dy], i) => <Animated.View key={i} style={{ position: 'absolute', left: 18, top: 24, opacity: pop.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 0] }),
        transform: [{ translateX: pop.interpolate({ inputRange: [0, 1], outputRange: [0, dx] }) }, { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [0, dy] }) }] }}>
        <Ionicons name="sparkles" size={12} color="#F7C53F" />
      </Animated.View>)}
      <Animated.View style={{ transformOrigin: '50% 100%', opacity: pop.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }), transform: [
        { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [-46, 0] }) }, { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }}>
        <Svg width={44} height={44} viewBox="0 0 44 44">
          <Rect x={7} y={18} width={30} height={23} rx={4} fill="#F7A072" stroke="#8A4A2C" strokeWidth={1.6} />
          <Rect x={5} y={13} width={34} height={8} rx={3} fill="#FBC17F" stroke="#8A4A2C" strokeWidth={1.6} />
          <Rect x={19} y={13} width={6} height={28} fill="#FFF1C9" stroke="#8A4A2C" strokeWidth={1} />
          <Path d="M22 13c-4-6-11-7-12-3 0 3 6 4 12 3Zm0 0c4-6 11-7 12-3 0 3-6 4-12 3Z" fill="#FFF1C9" stroke="#8A4A2C" strokeWidth={1.4} />
        </Svg>
      </Animated.View>
    </View>
  );
}

// Inside the picture: the layers' frames and the dust under the pet's feet.
const a = StyleSheet.create({
  // On the web an image keeps its file's size unless it is told otherwise.
  whole: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  traveller: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  dust: { position: 'absolute', flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  dustDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: 'rgba(214,196,160,0.9)' },
  dustSmall: { width: 4, height: 4, borderRadius: 2, marginBottom: 3, backgroundColor: 'rgba(214,196,160,0.9)' },
});
