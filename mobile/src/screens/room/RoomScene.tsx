import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, GestureResponderEvent, LayoutChangeEvent, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SvgXml } from 'react-native-svg';
import { PetArt } from '../../components/PetArt';
import { Text } from '../../components/Typography';
import { useReduceMotion } from '../../components/useReduceMotion';
import { hasSprite, WALK_CYCLE_MS } from '../../petSprites';
import { type Box, frontSvg, geometry, GUEST_SPOT, homeOf, itemArt, itemAt, itemsInFront, keyOf, liftedSvg, petSpot, placedBox, roomSvg, roomView, seatCover, type Shape, Spot } from '../../room/art';
import type { PetAction } from '../../room/prefs';
import { PROBLEM_TEXT, ridersOf, type Change, type Problem } from '../../room/rules';
import type { Layout, Placement, Pose, RoomKind, RoomPet } from '../../room/types';
import { along, findPath, pathLength, Point, walkSpeedAt, WALK_SPEED } from '../../room/walk';
import { useSwing, useWorldMotion } from '../../world/budget';
import { actTransform, EASE, newActValues, PET_ACTS, playAct } from '../../world/motion';
import { useCelebration } from '../../world/useCelebration';
import { ACT_OF_INTERACTION, artFor, type PetState, usePetMachine } from '../../world/petMachine';
import { makeStyles, useTheme } from '../../ui/theme';

// Until the first layout pass (and in tests, which have none) the room is drawn in a phone-sized space.
const FALLBACK = { width: 320, height: 676 };

/** Draws a room some other way than its catalog drawing (the focus room's rendered pictures). Everything else about the room, its pet and decorating stays as it is. */
export type RoomDrawing = {
  /** The room with these things in it, filling the part of the room shown (`view`, canvas units; the canvas when not given).
   * `bounded` (decorating): the room alone, nothing carried on past its own edges to fill a screen and nothing painted
   * around it, so the editor's background shows there. */
  room: (layout: Layout, view?: Box, bounded?: boolean) => React.ReactNode;
  /** The room's own extent on its canvas (canvas units): what decorating draws, and frames when zoomed out. The canvas
   * when not given (below its `top` for a room with a bleed). */
  stage?: Box;
  /** These things alone, on the canvas. */ items: (items: Placement[]) => React.ReactNode;
  /** What goes over the pet at its seat. */ cover: (layout: Layout, pose: Pose) => React.ReactNode;
  /** No rounded corners: it goes on past its edges (photo mode). */ edgeless?: boolean;
  /** How much higher than the catalog's desk a pet sits at this one (canvas units): studying, with its book on the desk top, and otherwise. */ seatLift?: { study: number; still: number };
  /** Over everything, outside decorating. */ front?: React.ReactNode;
  /** Where each thing is in these pictures, to find it under a finger and frame it (its catalog box otherwise). */ shape?: Shape;
};

type Props = {
  layout: Layout;
  /** Pictures to draw the room with, in place of its catalog drawing. */
  drawing?: RoomDrawing;
  /** At its desk with no session running: its idle strip, not its study strip. */
  seatIdle?: boolean;
  /** Goes up each time it finished something: plays its celebration once, then back to what it was doing. */
  celebrate?: number;
  /** Which room's canvas: Phòng cá nhân (default) or the Focus Space room. */
  kind?: RoomKind;
  /** At its desk on a break (the focus room): sitting (its sit strip, or its still artwork), lowered behind the desk, with a small moon. */
  resting?: boolean;
  pet: RoomPet;
  pose: Pose;
  /** Out on its walk: the room is shown without the pet. */
  away: boolean;
  /** A visiting friend's pet, on its own spot in front that never covers the host. */
  guest?: RoomPet | null;
  onPetPress?: () => void;
  /** The pet's label for a screen reader, when its tap does something other than play. */
  petLabel?: string;
  /** A short line over the pet; a new `key` replays its animation (a hop, or the one of the `action` chosen). */
  reaction?: { key: number; text: string; action?: PetAction } | null;
  /** The small menu next to the pet (or its away marker), opened by a tap on it. While open, a tap anywhere else in the
   * room only closes it. An action that can't be used now is `disabled`, with `note` (why) read after its label. */
  petMenu?: { actions: PetMenuAction[]; onAction: (id: string) => void; onClose: () => void } | null;
  /** Out on its walk: a small marker where the pet would be, saying so; a tap on it can open the menu. */
  awayMarker?: { text: string; onPress?: () => void } | null;
  /** Hops, hearts, the treat, the ball and the walk ring; off, the pet still answers but nothing bounces. */
  effects?: boolean;
  /** Edge to edge (the whole screen), without the rounded corners of a room shown as a card. */
  fullScreen?: boolean;
  /** Points at the top kept for a header drawn over the room: the room's content starts under it. With `safeBottom`,
   * this alone sets the camera, so pass fixed values: a header that grows a line must never move or rescale the room. */
  safeTop?: number;
  /** Points at the bottom covered by the menu bar or a panel (the room goes on under them). */
  safeBottom?: number;
  /** Where the header drawn over the room really ends (points): the pet's menu and lines stay below it. `safeTop` when
   * not given. */
  menuTop?: number;
  description: string;
  /** Decorating: a tap selects the item under it (or clears the selection), a drag moves it inside the room. While it
   * moves, `place` says where it lands (every frame), `preview` whether it may stay there (a few times a second);
   * `onMove` drops it (once, when the finger lifts). */
  editor?: { selected: string | null; onSelect: (item: string | null) => void; place: (item: string, x: number, y: number) => Placement | null;
    preview: (item: string, x: number, y: number) => Change | null; onMove: (item: string, x: number, y: number) => void } | null;
  /** Decorating with its header and panel drawn over the room: the points they cover at the top and the bottom. The
   * camera starts as the one outside decorating (same scale, same place); the room slides up or down (a drag on an
   * empty spot, or by itself to show the selected item) to reach what is under them. Item positions never change.
   * Decorating, the room can also be zoomed in and out (see `ZoomControls`, `cameraAxis`): the whole room is scaled as
   * one, around the middle of what is in view, and zoomed out it stays in the middle of the screen between them. It is
   * back to its own camera afterwards. */
  chrome?: { top: number; bottom: number };
  /** The owner's room, pet on its rug: a tap on free floor walks it there. Never for visitors. */
  walkable?: boolean;
  /** A burst of little hearts over the pet; a new number plays it again. */
  hearts?: number;
  /** Drawn on the room's canvas under the pets, given the points per canvas unit (the light, windows and lamps). */
  underlay?: (k: number) => React.ReactNode;
  /** The owner's room: a tap on one of its things. The thing answers with a small bounce; a lamp also switches here. */
  onItemPress?: (item: Placement) => void;
};

export type PetMenuAction = { id: string; label: string; icon: React.ComponentProps<typeof Ionicons>['name']; disabled?: boolean; note?: string };

/** Canvas units along the floor per full loop of the walk strip, at its walking pace. Its steps follow the distance. */
const STRIDE = (WALK_SPEED * WALK_CYCLE_MS) / 1000;
const TAP_SLOP = 8; // a touch that moves more than this (screen points) is a drag, not a tap
/** A thing smaller than this (screen points) is still found under a finger this far across, around its middle. */
const MIN_TARGET = 40;
/** Decorating zoom, around the room's own camera (1): the buttons go from level to level, two fingers anywhere between
 * the first and the last. */
export const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const zoomIn = (z: number) => ZOOM_LEVELS.find((level) => level > z + 0.01) ?? MAX_ZOOM;
const zoomOut = (z: number) => [...ZOOM_LEVELS].reverse().find((level) => level < z - 0.01) ?? MIN_ZOOM;
/** "Xem trọn căn phòng" leaves this much (points) between the room and the header, the panel and the sides. */
const FIT_MARGIN = 12;

/**
 * Where decorating's camera may be along one axis: how far (screen points, right or down positive) the room is moved,
 * given the ends [a, b] of its stage unzoomed (points, from the room's top left), the band [lo, hi] of the screen it is
 * seen in (between the header and the panel) and the zoom `z` (the room is scaled from its top left). Zoomed out
 * enough to fit, the stage is in the middle of the band. Otherwise either end can be brought to the band, and so can the
 * place zooming in or out from the room's own camera (0 at 1) keeps it: decorating starts where the room was, and a
 * pinch never jumps (between the zoom where it fits and 1, that place goes over to the middle).
 */
export function cameraAxis(a: number, b: number, lo: number, hi: number, z: number): [number, number] {
  const mid = (lo + hi) / 2;
  const centred = mid - ((a + b) / 2) * z;
  const fitsBelow = (hi - lo) / Math.max(b - a, 1);
  if (z < 1 && z <= fitsBelow) return [centred, centred];
  const near = hi - b * z, far = lo - a * z;
  const home = mid * (1 - z);
  const keep = z >= 1 || fitsBelow >= 1 ? home : centred + (home - centred) * ((z - fitsBelow) / (1 - fitsBelow));
  return [Math.min(near, far, keep), Math.max(near, far, keep)];
}

/** Walks the pet along a path at a steady speed, from wherever it is; `at` is null while it stands on its spot. */
function useWalker(layout: Layout, home: Spot, enabled: boolean) {
  const [at, setAt] = useState<Point | null>(null);
  const [moving, setMoving] = useState(false);
  const [facing, setFacing] = useState<1 | -1>(1);
  const [target, setTarget] = useState<{ key: number; at: Point } | null>(null);
  const live = useRef<{ at: Point | null; path: Point[] | null; walked: number; total: number; started: number; frame: number | null; last: number }>(
    { at: null, path: null, walked: 0, total: 0, started: 0, frame: null, last: 0 });
  const phase = useRef(new Animated.Value(0)).current;
  const stop = useCallback(() => {
    if (live.current.frame !== null) cancelAnimationFrame(live.current.frame);
    live.current.frame = null;
    live.current.path = null;
  }, []);
  // Decorating (where the room changes), studying, resting or out walking: back to its spot, as before.
  useEffect(() => {
    if (enabled) return;
    stop();
    live.current.at = null;
    setAt(null); setMoving(false); setTarget(null);
  }, [enabled, stop]);
  useEffect(() => () => stop(), [stop]);

  const step = useCallback((now: number) => {
    const w = live.current;
    if (!w.path) return;
    // Real time, not frames: the same pace at any refresh rate. A stalled frame never makes it jump ahead.
    w.walked += (walkSpeedAt(now - w.started, w.total - w.walked) * Math.min(100, now - w.last)) / 1000;
    w.last = now;
    phase.setValue(w.walked / STRIDE);
    const next = along(w.path, w.walked);
    w.at = next.at;
    setAt(next.at);
    setFacing(next.facing);
    if (next.done) { w.path = null; w.frame = null; setMoving(false); return; }
    w.frame = requestAnimationFrame(step);
  }, []);

  /** Walk to a tapped floor point; from where it is now when it is already walking. */
  const walkTo = useCallback((to: Point) => {
    const from = live.current.at ?? { x: home.x, feet: home.feet };
    const path = findPath(layout, home.size, from, to);
    if (!path || pathLength(path) < 1) return false;
    if (live.current.frame !== null) cancelAnimationFrame(live.current.frame);
    if (!live.current.at) setAt(from); // leaves its spot: from now on it is drawn where it walks
    Object.assign(live.current, { path, walked: 0, total: pathLength(path), started: Date.now(), last: Date.now(), at: from });
    setTarget((t) => ({ key: (t?.key ?? 0) + 1, at: path[path.length - 1] }));
    setMoving(true);
    live.current.frame = requestAnimationFrame((now) => { live.current.last = now; live.current.started = now; step(now); });
    return true;
  }, [layout, home.x, home.feet, home.size, step]);
  /** Stops where it is (its menu opened on it). */
  const halt = useCallback(() => { stop(); setMoving(false); setTarget(null); }, [stop]);
  return { at, moving, facing, target, walkTo, halt, phase };
}

/**
 * The room in the space it is given. The personal room fills it edge to edge: its content as large as fits at the
 * canvas proportions (never stretched) between `safeTop` and `safeBottom`, the rest more wall and floor around it. The
 * focus room is as large as fits, at the top. The furniture as one drawing, then the pets on top; only the desk a pet
 * sits behind, or furniture it walked behind, is drawn again over it. Everything placed in canvas units (pets, taps,
 * menus) is laid out on the canvas inside the space. While decorating, an overlay above everything picks and drags
 * items: a dragged item (with what stands on it) is lifted off the room, which is drawn once without it, and follows
 * the finger on its own layer; it is put back in its place among the others when it is dropped.
 */
export const RoomScene = memo(function RoomScene({ layout, drawing, seatIdle = false, celebrate = 0, kind = 'personal', resting = false, pet, pose, away, guest, onPetPress, petLabel, reaction, petMenu,
  awayMarker, effects = true, fullScreen = false, safeTop = 0, safeBottom = 0, menuTop = safeTop, description, editor, chrome, walkable = false, hearts, underlay, onItemPress }: Props) {
  const s = useStyles();
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  // The items a drag picked up (the dragged one and what stands on it), and how far they are moved, in points.
  const [lifted, setLifted] = useState<string[] | null>(null);
  const offset = useRef(new Animated.ValueXY()).current;
  // Back to no offset once the dropped (or refused) item is drawn in the room again, before that frame shows.
  useLayoutEffect(() => { if (!lifted) offset.setValue({ x: 0, y: 0 }); }, [lifted, offset]);
  const geo = geometry(kind);
  const CANVAS = geo.canvas;
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((b) => (b && b.width === width && b.height === height ? b : { width, height }));
  };
  const space = box ?? FALLBACK;
  // One camera whether decorating or not (set by the space and the fixed reserves only). A room without a bleed (the
  // focus room's own decorating screen) is shown whole, centred.
  const bounded = !!editor && !geo.bleed;
  const { k, view } = roomView(kind, space.width, space.height, safeTop, safeBottom);
  const width = (view[2] - view[0]) * k;
  const height = (view[3] - view[1]) * k;
  // What is drawn: outside decorating, the part of the room shown (with the wall and floor carried on to fill the
  // screen); decorating, the room itself, whole and nothing more, so zoomed out it is seen as the room it is, with the
  // editor's background around it.
  const stage: Box = drawing?.stage ?? (geo.bleed ? [0, geo.top, CANVAS.width, CANVAS.height] : [0, 0, CANVAS.width, CANVAS.height]);
  const drawn: Box = editor ? stage : view;
  // The stage unzoomed (points from the room's top left), and the band of the screen it is seen in while decorating.
  const top = chrome?.top ?? 0, under = chrome?.bottom ?? 0;
  const stageX: [number, number] = [(stage[0] - view[0]) * k, (stage[2] - view[0]) * k];
  const stageY: [number, number] = [(stage[1] - view[1]) * k, (stage[3] - view[1]) * k];
  // "Xem trọn căn phòng": the zoom at which the whole stage fits between the header, the panel and the sides (from the
  // space and the stage, never a number for a phone).
  const fitZoom = clampZoom(Math.min((width - 2 * FIT_MARGIN) / (stageX[1] - stageX[0]), (height - under - top - 2 * FIT_MARGIN) / (stageY[1] - stageY[0])));
  // Decorating zoom is the camera's alone: the room (its drawing, its canvas and everything placed on it) is laid out
  // once at `k` points a canvas unit, and the camera scales and moves all of it together (see `room-camera`). Nothing
  // in the room, and no position, depends on the zoom. Never outside decorating. Decorating opens at 100%, the room
  // where it was outside decorating (the user asked for this on 2026-11-11), until the buttons or two fingers set one.
  const [chosenZoom, setZoom] = useState<number | null>(null);
  const zoom = chosenZoom ?? 1;
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  const z = editor ? zoom : 1;
  useEffect(() => { if (!editor) setZoom(null); }, [!!editor]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawnKey = drawn.map((v) => Math.round(v * 10)).join(' ');
  const room = useMemo(() => (lifted ? { ...layout, items: layout.items.filter((p) => !lifted.includes(keyOf(p))) } : layout), [layout, lifted]);
  const svg = useMemo(() => (drawing ? '' : roomSvg(room, kind, drawn)), [room, kind, drawnKey, !drawing]); // eslint-disable-line react-hooks/exhaustive-deps
  const liftedItems = useMemo(() => (lifted ? layout.items.filter((p) => lifted.includes(keyOf(p))) : null), [layout, lifted]);
  const ghost = useMemo(() => (liftedItems && !drawing ? liftedSvg(liftedItems, kind) : null), [liftedItems, kind, !drawing]); // eslint-disable-line react-hooks/exhaustive-deps
  // The drawing and the canvas inside the space, unzoomed; the part of the canvas on screen between the header and the
  // menu bar (in its own points), for what is placed over the pet.
  const pictureStyle = { left: (drawn[0] - view[0]) * k, top: (drawn[1] - view[1]) * k, width: (drawn[2] - drawn[0]) * k, height: (drawn[3] - drawn[1]) * k };
  const canvasStyle = { left: -view[0] * k, top: -view[1] * k, width: CANVAS.width * k, height: CANVAS.height * k };
  const bounds = { top: view[1] * k + Math.max(safeTop, menuTop), bottom: view[1] * k + height - safeBottom };
  const selected = editor?.selected ? layout.items.find((p) => keyOf(p) === editor.selected) : undefined;
  const frame = selected ? placedBox(selected, drawing?.shape) : null;
  const home = petSpot(layout, pose, kind);
  const canWalk = walkable && kind === 'personal' && !editor && !away && pose === 'rug';
  const walker = useWalker(layout, home, canWalk);
  // At its desk the pet sits on the chair behind it, and the desk's front is drawn over it. Its study strip has the
  // book at the bottom: lowered a little (studySink), the desk's front edge hides its bottom and the book lies on the
  // desk top. Its standing artwork (no strip) sits lower, so the desk hides its legs.
  // (Not while its desk is lifted: the pet stays where it is until the desk is dropped.)
  const desk = pose !== 'rug' ? homeOf(layout, pose) : undefined;
  const deskLifted = !!lifted && !!desk && lifted.includes(keyOf(desk));
  const cover = useMemo(() => (pose === 'rug' || deskLifted ? null : seatCover(layout, pose, kind)), [layout, pose, kind, deskLifted]);
  const studying = pose === 'study' && !resting && !seatIdle && hasSprite(pet.id, pet.level, 'study');
  const sink = cover ? (studying ? cover.studySink - (drawing?.seatLift?.study ?? 0) : cover.sink - (drawing?.seatLift?.still ?? 0)) : 0;
  const spot: Spot = walker.at ? { x: walker.at.x, feet: walker.at.feet, size: home.size } : { ...home, feet: home.feet + sink };
  // Layered by where things touch the floor: the floor items standing in front of the pet's feet that overlap it are
  // drawn again on top of it, whether it walked behind them or stands on its spot (never its own bed or desk). Not
  // the items being dragged: they follow the finger above everything.
  const homePlacement = walker.at ? undefined : homeOf(layout, pose);
  const homeItem = homePlacement ? keyOf(homePlacement) : null;
  const front = useMemo(() => itemsInFront(room, spot.feet, [spot.x - spot.size / 2, spot.feet - spot.size, spot.x + spot.size / 2, spot.feet], homeItem),
    [room, spot.x, spot.feet, spot.size, homeItem]);
  const frontKey = front.map((p) => `${keyOf(p)}:${p.x}:${p.y}`).join('|');
  const overlay = useMemo(() => (drawing ? null : frontSvg(front, kind)), [frontKey, kind, !drawing]); // eslint-disable-line react-hooks/exhaustive-deps
  const menuOpen = !!petMenu && !editor && (!away || !!awayMarker);
  // Decorating's camera, under a header and a panel drawn over the room: the room scaled by the zoom from its top left,
  // then moved by `cam` (screen points, right and down positive). Where it may be is `cameraAxis`, for the stage in the
  // band between the header and the panel. A screen point (sx, sy) is the canvas point
  // ((sx - cam.x) / (k * z) + view[0], (sy - cam.y) / (k * z) + view[1]).
  const camX = useRef(new Animated.Value(0)).current;
  const camY = useRef(new Animated.Value(0)).current;
  const cam = useRef({ x: 0, y: 0 });
  const [minX, maxX] = editor ? cameraAxis(stageX[0], stageX[1], 0, width, z) : [0, 0];
  const [minY, maxY] = editor ? cameraAxis(stageY[0], stageY[1], top, height - under, z) : [0, 0];
  const moveCamera = useCallback((x: number, y: number, animated = false) => {
    const next = { x: Math.min(maxX, Math.max(minX, x)), y: Math.min(maxY, Math.max(minY, y)) };
    cam.current = next;
    if (animated) {
      Animated.parallel([
        Animated.timing(camX, { toValue: next.x, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(camY, { toValue: next.y, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]).start();
    } else { camX.setValue(next.x); camY.setValue(next.y); }
  }, [minX, maxX, minY, maxY, camX, camY]);
  // Kept where it may be whenever that changes (a new zoom, the space, leaving decorating), before the frame shows.
  useLayoutEffect(() => { moveCamera(cam.current.x, cam.current.y); }, [moveCamera]);
  /** Zooms keeping the middle of what is in view (between the header and the panel) where it is. */
  const zoomTo = useCallback((next: number) => {
    const was = zoomNow.current, to = clampZoom(next);
    if (Math.abs(to - was) < 1e-4) return;
    const r = to / was, cx = width / 2, cy = (top + height - under) / 2;
    cam.current = { x: cx - (cx - cam.current.x) * r, y: cy - (cy - cam.current.y) * r };
    zoomNow.current = to;
    setZoom(to);
  }, [top, under, height, width]);
  // The selected item (just added, or picked) is brought out from under the header or the panel, and into view.
  useEffect(() => {
    if (!editor || !frame) return;
    const zk = k * z, { x, y } = cam.current;
    const itemTop = y + (frame[1] - view[1]) * zk, itemBottom = y + (frame[3] - view[1]) * zk;
    const itemLeft = x + (frame[0] - view[0]) * zk, itemRight = x + (frame[2] - view[0]) * zk;
    const low = top + 8, high = height - under - 8;
    let dy = 0, dx = 0;
    if (itemBottom > high) dy = high - itemBottom;
    if (itemTop + dy < low) dy = low - itemTop;
    if (itemRight > width - 8) dx = width - 8 - itemRight;
    if (itemLeft + dx < 8) dx = 8 - itemLeft;
    if (dx || dy) moveCamera(x + dx, y + dy, true);
  }, [editor?.selected]); // eslint-disable-line react-hooks/exhaustive-deps
  const { halt } = walker;
  useEffect(() => { if (menuOpen) halt(); }, [menuOpen, halt]);

  /** A tap on the floor (not on the wall, a piece of furniture or the pet, which have their own taps). */
  const onFloorTap = (x: number, y: number) => {
    const hit = itemAt(layout, x, y, drawing?.shape);
    if (hit) { setPoke((p) => ({ key: (p?.key ?? 0) + 1, item: hit })); onItemPress?.(hit); }
    if (!canWalk || y < CANVAS.floorY) return;
    if (hit && itemArt(hit.item)?.mount === 'floor') return;
    walker.walkTo({ x, feet: y });
  };
  // The thing just tapped, playing its small bounce (drawn again over itself: the room's drawing isn't redone).
  const [poke, setPoke] = useState<{ key: number; item: Placement } | null>(null);
  const pokeSvg = useMemo(() => (poke && !drawing ? liftedSvg([poke.item], kind) : null), [poke, kind, !drawing]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={[s.fill, bounded && s.fillBounded]} onLayout={onLayout}>
      <View style={[s.scene, (fullScreen || drawing?.edgeless) && !bounded && s.sceneScreen, bounded && s.sceneBounded, editor && s.sceneEditing, { width, height }]}
        testID="room-scene">
        {/* The room as one scene: everything in it is laid out unzoomed, and only this view scales and moves it. */}
        <Animated.View style={[StyleSheet.absoluteFill, { transformOrigin: [0, 0, 0], transform: [{ translateX: camX }, { translateY: camY }, { scale: z }] }]}
          pointerEvents="box-none" testID="room-camera">
        <View style={[s.picture, pictureStyle, editor && s.pictureEditing]} pointerEvents="none" accessible accessibilityRole="image"
          accessibilityLabel={description} testID="room-picture">
          {drawing ? drawing.room(room, drawn, !!editor) : <Picture xml={svg} />}
        </View>
        <View style={[s.canvas, canvasStyle]} pointerEvents="box-none" testID="room-canvas">
          {underlay && !editor ? underlay(k) : null}
          {canWalk || (walkable && kind === 'personal' && !editor) ? <FloorTaps k={k} onTap={onFloorTap} testID={canWalk ? 'room-floor' : 'room-items'} /> : null}
          {canWalk && effects && walker.target ? <TargetMark key={walker.target.key} at={walker.target.at} k={k} /> : null}
          {away ? null : <ScenePet pet={pet} spot={spot} k={k} pose={pose} resting={resting} seatIdle={seatIdle} celebrate={editor ? 0 : celebrate} onPress={editor ? undefined : onPetPress} label={petLabel}
            reaction={editor ? null : reaction} effects={effects} moving={walker.moving} facing={walker.facing} phase={walker.phase}
            hearts={editor || !effects ? undefined : hearts} canvasWidth={CANVAS.width} minTop={bounds.top} />}
          {cover && !away ? <View style={StyleSheet.absoluteFill} pointerEvents="none" testID="room-seat-cover">{drawing ? drawing.cover(layout, pose) : <Picture xml={cover.svg} />}</View> : null}
          {(drawing ? front.length > 0 : overlay) && !away ? <View style={StyleSheet.absoluteFill} pointerEvents="none" testID="room-front">{drawing ? drawing.items(front) : <Picture xml={overlay!} />}</View> : null}
          {guest ? <ScenePet pet={guest} spot={GUEST_SPOT} k={k} pose="rug" guest /> : null}
          {poke && (pokeSvg || drawing) && !editor && effects ? <Bounce key={poke.key} x={poke.item.x * k} y={poke.item.y * k} onDone={() => setPoke(null)}>
            {drawing ? drawing.items([poke.item]) : <Picture xml={pokeSvg!} />}
          </Bounce> : null}
          {ghost || (drawing && liftedItems) ? (
            <Animated.View style={[StyleSheet.absoluteFill, { transform: offset.getTranslateTransform() }]} pointerEvents="none" testID="room-lifted">
              {drawing ? drawing.items(liftedItems!) : <Picture xml={ghost!} />}
            </Animated.View>
          ) : null}
          {away && awayMarker && !editor ? <AwayMarker marker={awayMarker} spot={home} k={k} width={canvasStyle.width} /> : null}
          {drawing?.front && !editor ? drawing.front : null}
        </View>
        </Animated.View>
        {/* Decorating's touches and frame are on the screen, over the camera: a finger is turned into a canvas point
            through it, and the frame keeps its line however far the room is zoomed. */}
        {editor ? <EditLayer layout={layout} k={k} z={z} origin={[view[0], view[1]]} cam={{ x: camX, y: camY, at: () => cam.current }} shape={drawing?.shape}
          editor={editor} offset={offset} onLift={setLifted} frame={frame} minTop={chrome ? top : Math.max(safeTop, menuTop)}
          slide={(x, y) => moveCamera(x, y)} zoom={{ at: () => zoomNow.current, to: zoomTo }} /> : null}
        {menuOpen ? <PetMenu menu={petMenu!} spot={away ? { ...home, size: 56 } : spot} k={k} canvas={canvasStyle} bounds={bounds} /> : null}
        {editor ? <ZoomControls zoom={zoom} fit={fitZoom} top={top + 8} onZoom={zoomTo} /> : null}
      </View>
    </View>
  );
});

/** The room drawing; kept apart so the pet moving does not redraw it. */
const Picture = memo(function Picture({ xml }: { xml: string }) {
  return <SvgXml xml={xml} width="100%" height="100%" />;
});

/** A thing answering a tap: gives a little (down first), springs up past its size and settles, from where it stands.
 * It only ever grows, so the same thing in the room's drawing under it never shows at its edges. */
function Bounce({ x, y, onDone, children }: { x: number; y: number; onDone: () => void; children: React.ReactNode }) {
  const { animate } = useWorldMotion();
  const run = useRef(new Animated.Value(0)).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!animate) { done.current(); return; }
    const anim = Animated.timing(run, { toValue: 1, duration: 420, easing: (v) => v, useNativeDriver: true });
    anim.start(({ finished }) => { if (finished) done.current(); });
    return () => anim.stop();
  }, [animate, run]);
  return <Animated.View pointerEvents="none" testID="room-poke" style={[StyleSheet.absoluteFill, { transformOrigin: [x, y, 0], transform: [
    { scaleY: run.interpolate({ inputRange: [0, 0.18, 0.5, 0.8, 1], outputRange: [1, 1.012, 1.07, 1.015, 1] }) },
    { scaleX: run.interpolate({ inputRange: [0, 0.18, 0.5, 0.8, 1], outputRange: [1, 1.045, 1.012, 1.02, 1] }) },
  ] }]}>{children}</Animated.View>;
}

/** Taps on the floor, under the pets. A drag (the page scrolling) or a second finger is never a tap. */
function FloorTaps({ k, onTap, testID = 'room-floor' }: { k: number; onTap: (x: number, y: number) => void; testID?: string }) {
  const touch = useRef<{ x: number; y: number; px: number; py: number; ok: boolean } | null>(null);
  const many = (e: GestureResponderEvent) => (e.nativeEvent.touches?.length ?? 1) > 1;
  return (
    <View style={StyleSheet.absoluteFill} testID={testID}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        const { locationX, locationY, pageX, pageY } = e.nativeEvent;
        touch.current = { x: locationX, y: locationY, px: pageX, py: pageY, ok: !many(e) };
      }}
      onResponderMove={(e) => {
        const t = touch.current;
        if (t && (many(e) || Math.hypot(e.nativeEvent.pageX - t.px, e.nativeEvent.pageY - t.py) > TAP_SLOP)) t.ok = false;
      }}
      onResponderRelease={() => { const t = touch.current; touch.current = null; if (t?.ok) onTap(t.x / k, t.y / k); }}
      onResponderTerminate={() => { touch.current = null; }} />
  );
}

/** A small ring where the pet is heading, fading out. */
function TargetMark({ at, k }: { at: Point; k: number }) {
  const s = useStyles();
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.timing(fade, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [fade]);
  const w = 26 * k, h = 10 * k;
  return <Animated.View pointerEvents="none" testID="room-walk-target" style={[s.target, {
    left: at.x * k - w / 2, top: at.feet * k - h / 2, width: w, height: h, borderRadius: w,
    opacity: fade.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0] }),
    transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.25] }) }],
  }]} />;
}

/** The pet's interaction menu, above its head (below its feet when there is no room above it under the header), placed
 * on the canvas. A transparent layer under it takes every other tap in the room and only closes it: no walk, no item. */
function PetMenu({ menu, spot, k, canvas, bounds }: {
  menu: NonNullable<Props['petMenu']>; spot: Spot; k: number; canvas: { left: number; top: number; width: number; height: number };
  bounds: { top: number; bottom: number };
}) {
  const { t } = useTheme();
  const s = useStyles();
  const w = Math.min(canvas.width - 16, 4 + menu.actions.length * 64);
  const h = 66;
  const above = (spot.feet - spot.size) * k - h - 6;
  const top = above >= bounds.top + 6 ? above : Math.min(bounds.bottom - h - 6, spot.feet * k + 6);
  const left = Math.max(8, Math.min(canvas.width - w - 8, spot.x * k - w / 2));
  return (
    <>
      <Pressable style={StyleSheet.absoluteFill} onPress={menu.onClose} accessibilityRole="button" accessibilityLabel="Đóng menu tương tác"
        testID="room-pet-menu-backdrop" />
      <View style={[s.canvas, canvas]} pointerEvents="box-none">
        <View style={[s.menu, { left, top, width: w, height: h }]} testID="room-pet-menu" accessibilityRole="menu">
          {menu.actions.map((a) => (
            <Pressable key={a.id} onPress={() => menu.onAction(a.id)} disabled={a.disabled}
              style={({ pressed }) => [s.menuItem, pressed && s.menuPressed, a.disabled && s.menuOff]}
              accessibilityRole="button" accessibilityLabel={a.note ? `${a.label}, ${a.note}` : a.label} accessibilityState={{ disabled: !!a.disabled }}>
              <View style={[s.menuIcon, a.disabled && s.menuIconOff]}><Ionicons name={a.icon} size={17} color={t.onPrimary} /></View>
              <Text style={s.menuText} numberOfLines={1}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </>
  );
}

/** Where an absent pet would be: a small "out on its walk" pill (a tap may open its menu, to leave a greeting). */
function AwayMarker({ marker, spot, k, width }: { marker: NonNullable<Props['awayMarker']>; spot: Spot; k: number; width: number }) {
  const { t } = useTheme();
  const s = useStyles();
  const w = Math.min(width - 16, 220);
  const left = Math.max(8, Math.min(width - w - 8, spot.x * k - w / 2));
  const top = (spot.feet - 28) * k - 22;
  const body = <><Ionicons name="walk-outline" size={15} color={t.accent} /><Text style={s.awayText} numberOfLines={2}>{marker.text}</Text></>;
  return marker.onPress ? (
    <Pressable onPress={marker.onPress} style={({ pressed }) => [s.away, { left, top, maxWidth: w }, pressed && s.menuPressed]} testID="room-away-marker"
      accessibilityRole="button" accessibilityLabel={marker.text} hitSlop={6}>{body}</Pressable>
  ) : (
    <View style={[s.away, { left, top, maxWidth: w }]} pointerEvents="none" testID="room-away-marker" accessible accessibilityLabel={marker.text}>{body}</View>
  );
}

/** "Cho ăn": a small treat dropping to the pet, then gone; "Chơi cùng": a ball bouncing past it. */
function ActionProp({ action, size }: { action: 'feed' | 'play'; size: number }) {
  const run = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    run.setValue(0);
    const anim = Animated.timing(run, { toValue: 1, duration: action === 'feed' ? 900 : 1200, easing: Easing.linear, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [run, action]);
  const px = Math.max(14, size * 0.2);
  if (action === 'feed') {
    return <Animated.View pointerEvents="none" testID="room-pet-treat" style={{ position: 'absolute', left: size / 2 - px / 2, top: size * 0.08,
      opacity: run.interpolate({ inputRange: [0, 0.1, 0.6, 0.8], outputRange: [0, 1, 1, 0], extrapolate: 'clamp' }),
      transform: [{ translateY: run.interpolate({ inputRange: [0, 0.6], outputRange: [-size * 0.3, size * 0.32], extrapolate: 'clamp' }) },
        { scale: run.interpolate({ inputRange: [0.6, 0.8], outputRange: [1, 0.4], extrapolate: 'clamp' }) }] }}>
      <Ionicons name="nutrition" size={px} color="#E8743B" />
    </Animated.View>;
  }
  return <Animated.View pointerEvents="none" testID="room-pet-ball" style={{ position: 'absolute', left: size * 0.86, top: size * 0.62,
    opacity: run.interpolate({ inputRange: [0, 0.08, 0.85, 1], outputRange: [0, 1, 1, 0] }),
    transform: [{ translateX: run.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.9] }) },
      { translateY: run.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -size * 0.32, 0, -size * 0.16, 0] }) },
      { rotate: run.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-540deg'] }) }] }}>
    <Ionicons name="tennisball" size={px} color="#9CC93A" />
  </Animated.View>;
}

/** Little hearts rising over the pet and fading, for a friend's tap. */
function HeartBurst({ size }: { size: number }) {
  const s = useStyles();
  const reduce = useReduceMotion();
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    rise.setValue(0);
    const run = Animated.timing(rise, { toValue: 1, duration: reduce ? 700 : 1300, easing: Easing.out(Easing.quad), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [rise, reduce]);
  const hearts = [[-0.22, 0, 16], [0.02, 0.12, 20], [0.24, 0.05, 14], [-0.06, 0.22, 12]];
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.hearts]} testID="room-hearts">
    {hearts.map(([dx, delay, px], i) => {
      const t = rise.interpolate({ inputRange: [0, delay, 1], outputRange: [0, 0, 1], extrapolate: 'clamp' });
      return <Animated.View key={i} style={{ position: 'absolute', left: size / 2 + dx * size - px / 2, top: size * 0.25,
        opacity: t.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [0, 1, 0.8, 0] }),
        transform: reduce ? [] : [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.45] }) },
          { scale: t.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.5, 1, 0.9] }) }] }}>
        <Ionicons name="heart" size={px} color="#FF7AA8" />
      </Animated.View>;
    })}
  </View>;
}

/** The pet drawing; memoised so the walk (which moves its frame every display frame) does not re-render it. */
const Art = memo(PetArt);

/** How often a drag checks whether the item may stay where it is (the rules walk the floor: not every frame). */
const CHECK_MS = 100;

/** Touch handling while decorating, over the whole room on the screen (it is not zoomed). Reads the latest props
 * through a ref, since the responder is created once. A touch is turned into a canvas point through the camera
 * (screen, minus where the camera moved the room, over the points a canvas unit at this zoom, from the top left of
 * what is shown); a drag moves the item by the finger's way over the same scale. Positions are only ever canvas units:
 * the zoom is never in them. The grab point keeps its place on the item (it never jumps to the finger). Moving only
 * sets `offset` (no new render); whether it may stay there is checked every CHECK_MS, and the room changes once, when
 * it is dropped. */
function EditLayer({ layout, k, z, origin, cam, shape, editor, offset, onLift, frame, minTop, slide, zoom }: {
  layout: Layout;
  /** Points a canvas unit unzoomed, the zoom, and the canvas point at the top left of the room unzoomed (`view`). */
  k: number; z: number; origin: [number, number];
  /** Where the camera moved the room (screen points): as drawn, and now. */
  cam: { x: Animated.Value; y: Animated.Value; at: () => { x: number; y: number } };
  shape?: Shape; editor: NonNullable<Props['editor']>;
  /** How far the lifted items are moved, in unzoomed points (they are drawn in the room). */
  offset: Animated.ValueXY; onLift: (items: string[] | null) => void;
  frame: [number, number, number, number] | null;
  /** The frame's line about a problem stays under this (screen points: the header). */
  minTop: number;
  /** A drag on an empty spot moves the camera (see RoomScene's `chrome`), as far as it may go. */
  slide: (x: number, y: number) => void;
  /** Two fingers pinch the room in or out. */
  zoom: { at: () => number; to: (z: number) => void };
}) {
  const s = useStyles();
  const [problem, setProblem] = useState<Problem | null>(null);
  const latest = useRef({ layout, k, z, origin, cam, shape, editor, onLift, slide, zoom });
  latest.current = { layout, k, z, origin, cam, shape, editor, onLift, slide, zoom };
  // The lifted items' offset as seen on the screen, for the frame.
  const seen = useMemo(() => ({ x: Animated.multiply(offset.x, z), y: Animated.multiply(offset.y, z) }), [offset, z]);
  // A drag that started on no item: where the camera was when it began.
  const sliding = useRef<{ x: number; y: number } | null>(null);
  // Two fingers down: how far apart they started and the zoom then. Nothing else until both lift.
  const pinch = useRef<{ d0: number; z0: number } | null>(null);
  const gesture = useRef<{ item: string; x0: number; y0: number; x: number; y: number; moved: boolean } | null>(null);
  const check = useRef<ReturnType<typeof setTimeout> | null>(null);
  const responder = useMemo(() => {
    const checkNow = () => {
      check.current = null;
      const g = gesture.current;
      if (g?.moved) setProblem(latest.current.editor.preview(g.item, g.x, g.y)?.problem ?? null);
    };
    const end = (commit: boolean) => {
      const g = gesture.current;
      gesture.current = null;
      if (check.current !== null) { clearTimeout(check.current); check.current = null; }
      if (!g?.moved) return;
      // Dropped where it may stay: the room keeps it there; anywhere else it goes back to where it was.
      if (commit) latest.current.editor.onMove(g.item, g.x, g.y);
      latest.current.onLift(null);
      setProblem(null);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { layout: current, k: unzoomed, z: zoomed, origin: [ox, oy], cam: camera, shape: drawn, editor: ed } = latest.current;
        const scale = unzoomed * zoomed, at = camera.at();
        const x = (e.nativeEvent.locationX - at.x) / scale + ox, y = (e.nativeEvent.locationY - at.y) / scale + oy;
        const hit = itemAt(current, x, y, drawn, MIN_TARGET / scale);
        ed.onSelect(hit ? keyOf(hit) : null);
        gesture.current = hit ? { item: keyOf(hit), x0: hit.x, y0: hit.y, x: hit.x, y: hit.y, moved: false } : null;
        sliding.current = hit ? null : at;
        pinch.current = null;
      },
      onPanResponderMove: (e, g) => {
        const touches = e.nativeEvent.touches ?? [];
        if (touches.length >= 2) {
          // A second finger: the item goes back where it was, and the fingers zoom.
          if (gesture.current) end(false);
          sliding.current = null;
          const d = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
          if (!pinch.current) pinch.current = { d0: Math.max(d, 1), z0: latest.current.zoom.at() };
          else latest.current.zoom.to(pinch.current.z0 * (d / pinch.current.d0));
          return;
        }
        if (pinch.current) return;
        if (sliding.current !== null) { latest.current.slide(sliding.current.x + g.dx, sliding.current.y + g.dy); return; }
        const current = gesture.current;
        if (!current || (!current.moved && Math.abs(g.dx) + Math.abs(g.dy) < 4)) return;
        const { layout: now, k: unzoomed, z: zoomed, editor: ed } = latest.current;
        if (!current.moved) {
          current.moved = true;
          offset.setValue({ x: 0, y: 0 });
          latest.current.onLift([current.item, ...ridersOf(now, current.item).map(keyOf)]);
        }
        // The finger's way on the screen, in canvas units at this zoom; `place` keeps it inside the room.
        current.x = current.x0 + g.dx / (unzoomed * zoomed);
        current.y = current.y0 + g.dy / (unzoomed * zoomed);
        const at = ed.place(current.item, current.x, current.y);
        if (at) offset.setValue({ x: (at.x - current.x0) * unzoomed, y: (at.y - current.y0) * unzoomed });
        if (check.current === null) check.current = setTimeout(checkNow, CHECK_MS);
      },
      onPanResponderRelease: () => { sliding.current = null; pinch.current = null; end(true); },
      onPanResponderTerminate: () => { sliding.current = null; pinch.current = null; end(false); },
    });
  }, [offset]);
  useEffect(() => () => { if (check.current !== null) clearTimeout(check.current); }, []);

  // The frame is drawn over the room (it takes no room of its own), where the camera shows the item, and moves with the
  // lifted item. Its line and the problem's words keep their screen size at any zoom.
  const zk = k * z;
  const box = frame ? { left: (frame[0] - origin[0]) * zk, top: (frame[1] - origin[1]) * zk, right: (frame[2] - origin[0]) * zk, bottom: (frame[3] - origin[1]) * zk } : null;
  return (
    <View style={StyleSheet.absoluteFill} {...responder.panHandlers} testID="room-edit-layer">
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: cam.x }, { translateY: cam.y }] }]} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: seen.x }, { translateY: seen.y }] }]} pointerEvents="none">
        {box ? (
          <View style={[s.frame, problem ? s.frameBad : null, { left: box.left - 4, top: box.top - 4, width: box.right - box.left + 8, height: box.bottom - box.top + 8 }]}
            testID={problem ? 'room-selection-invalid' : 'room-selection'} />
        ) : null}
        {problem && box ? (
          <View style={[s.problem, { top: Math.max(minTop + 4 - cam.at().y, box.top - 34) }]} accessibilityLiveRegion="polite">
            <Ionicons name="close-circle" size={14} color="#FFFFFF" /><Text style={s.problemText} selectable={false}>{PROBLEM_TEXT[problem]}</Text>
          </View>
        ) : null}
      </Animated.View>
      </Animated.View>
    </View>
  );
}

/** Decorating: zoom in and out over the room's top right corner, under the header; the middle shows the zoom (pinched
 * too) and puts the room back to its own camera; the last button shows the whole room (`fit`). These are on the
 * screen, never zoomed with the room. */
function ZoomControls({ zoom, fit, top, onZoom }: { zoom: number; fit: number; top: number; onZoom: (z: number) => void }) {
  const { t } = useTheme();
  const s = useStyles();
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <View style={[s.zoom, { top }]} testID="room-zoom">
      <Pressable onPress={() => onZoom(zoomIn(zoom))} disabled={zoom >= MAX_ZOOM} hitSlop={4}
        style={({ pressed }) => [s.zoomButton, pressed && s.menuPressed, zoom >= MAX_ZOOM && s.menuOff]}
        accessibilityRole="button" accessibilityLabel="Phóng to" accessibilityState={{ disabled: zoom >= MAX_ZOOM }}>
        <Ionicons name="add" size={20} color={t.accent} />
      </Pressable>
      <Pressable onPress={() => onZoom(1)} disabled={zoom === 1} style={s.zoomLevel} accessibilityRole="button"
        accessibilityLabel={`Thu phóng ${percent}, chạm để về cỡ gốc`} accessibilityState={{ disabled: zoom === 1 }}>
        <Text style={s.zoomText} selectable={false}>{percent}</Text>
      </Pressable>
      <Pressable onPress={() => onZoom(zoomOut(zoom))} disabled={zoom <= MIN_ZOOM} hitSlop={4}
        style={({ pressed }) => [s.zoomButton, pressed && s.menuPressed, zoom <= MIN_ZOOM && s.menuOff]}
        accessibilityRole="button" accessibilityLabel="Thu nhỏ" accessibilityState={{ disabled: zoom <= MIN_ZOOM }}>
        <Ionicons name="remove" size={20} color={t.accent} />
      </Pressable>
      <Pressable onPress={() => onZoom(fit)} disabled={Math.abs(zoom - fit) < 0.005} hitSlop={4}
        style={({ pressed }) => [s.zoomButton, s.zoomFit, pressed && s.menuPressed, Math.abs(zoom - fit) < 0.005 && s.menuOff]}
        accessibilityRole="button" accessibilityLabel="Xem trọn căn phòng" accessibilityState={{ disabled: Math.abs(zoom - fit) < 0.005 }}>
        <Ionicons name="scan-outline" size={18} color={t.accent} />
      </Pressable>
    </View>
  );
}

function ScenePet({ pet, spot, k, pose, resting: atDeskResting = false, seatIdle = false, celebrate = 0, guest = false, onPress, label, reaction, effects = true, moving = false, facing = 1, hearts,
  canvasWidth = 400, minTop = 0, phase }: {
  pet: RoomPet; spot: Spot; k: number; pose: Pose; resting?: boolean; seatIdle?: boolean; celebrate?: number; guest?: boolean; onPress?: () => void; label?: string; reaction?: Props['reaction'];
  effects?: boolean;
  /** Walking across the room: its walk strip (or, without one, the still artwork with a light bob), facing its way. */
  moving?: boolean; facing?: 1 | -1; hearts?: number; canvasWidth?: number;
  /** How far through its strip its steps are, set from the distance it walked. */ phase?: Animated.Value;
  /** Its line never goes above this (the header over the room). */
  minTop?: number;
}) {
  const s = useStyles();
  const reduce = useReduceMotion();
  const size = spot.size * k;
  const left = (spot.x - spot.size / 2) * k;
  const top = (spot.feet - spot.size) * k;
  const canStudy = hasSprite(pet.id, pet.level, 'study');
  const resting = pose === 'rest' || atDeskResting;
  const seated: PetState = resting ? 'rest' : pose === 'study' && !seatIdle ? 'study' : 'idle';
  // One state for the pet (world/petMachine.ts): what it plays is read from there, never from separate flags.
  const [state, send] = usePetMachine(moving ? 'walk' : seated);
  const party = useCelebration(celebrate, pet.id, pet.level);
  // A celebration comes through idle; when it is over the pet goes back to what it should be doing by then.
  useEffect(() => {
    if (party.on) { send('WAKE'); send('CELEBRATE'); return; }
    send('DONE');
    send(seated === 'rest' ? 'REST' : seated === 'study' ? 'STUDY' : 'WAKE');
  }, [seated, send, party.on]);
  const values = useRef(newActValues()).current;
  const running = useRef<Animated.CompositeAnimation | null>(null);
  const perform = useCallback((name: keyof typeof PET_ACTS, then?: () => void) => {
    running.current?.stop();
    running.current = playAct(PET_ACTS[name], values);
    running.current.start(({ finished }) => { if (finished) then?.(); });
  }, [values]);
  useEffect(() => () => running.current?.stop(), []);

  const motion = !reduce && effects;
  // Weight shifts before the first step, and the body carries on a little at the stop.
  const wasMoving = useRef(moving);
  useEffect(() => {
    send(moving ? 'WALK' : 'ARRIVE');
    if (wasMoving.current !== moving && motion) perform(moving ? 'stepOff' : 'stop');
    wasMoving.current = moving;
  }, [moving, motion, perform, send]);

  const animate = !!reaction && motion;
  useEffect(() => {
    if (!animate) return;
    send('INTERACT');
    perform(ACT_OF_INTERACTION[reaction!.action ?? 'talk'], () => send('DONE'));
  }, [reaction?.key, animate]); // eslint-disable-line react-hooks/exhaustive-deps
  // An act that was cut short (the effects turned off, the screen left) can't leave the machine in it.
  useEffect(() => { if (!reaction && state === 'interact') send('DONE'); }, [reaction, state, send]);

  const shown = artFor(state);
  // Breathing from its feet while it stands around; its baseline and its size at rest never change.
  const breath = useSwing({ ms: 1900, jitter: 0.2, rest: [0, 500], enabled: (state === 'idle' || (state === 'rest' && atDeskResting)) && effects });
  const name = pet.name || 'Pet';
  const art = (
    <Animated.View testID={`room-pet-state-${state}`} style={{ transformOrigin: '50% 100%', transform: actTransform(values, size) }}>
      <Animated.View style={{ transformOrigin: '50% 100%', transform: actTransform(party.values, size) }}>
      <Animated.View style={{ transformOrigin: '50% 100%', transform: [
        { scaleY: breath.interpolate({ inputRange: [-1, 1], outputRange: [1, 1.014] }) },
        { scaleX: breath.interpolate({ inputRange: [-1, 1], outputRange: [1, 0.996] }) },
        // The walk strips face right; walking left mirrors it. Standing still it faces the room again.
        { scaleX: moving ? facing : 1 }] }}>
        {/* A resting pet sits and dozes off when it has a drawn sit strip; otherwise it keeps its still artwork (with a small moon either way). */}
        <Art pet={pet.id} size={size} stage={pet.level} studying={shown.studying && canStudy} resting={shown.still} walking={shown.walking}
          phase={shown.walking ? phase : undefined} cheer={celebrate ? party.cheer : undefined} />
      </Animated.View>
      </Animated.View>
    </Animated.View>
  );
  return (
    <>
      <View style={[s.shadow, { left: left + size * 0.25, top: top + size * 0.935, width: size * 0.5, height: size * 0.07, borderRadius: size }]} pointerEvents="none" />
      {onPress ? (
        <Pressable onPress={onPress} style={[s.pet, { left, top, width: size, height: size }]} accessibilityRole="button"
          accessibilityLabel={label ?? `${name}, chạm để chơi cùng`} testID="room-pet">
          {art}
          {hearts ? <HeartBurst key={hearts} size={size} /> : null}
          {animate && reaction!.action === 'pet' ? <HeartBurst key={`pet${reaction!.key}`} size={size} /> : null}
          {animate && (reaction!.action === 'feed' || reaction!.action === 'play')
            ? <ActionProp key={reaction!.key} action={reaction!.action} size={size} /> : null}
        </Pressable>
      ) : (
        <View style={[s.pet, { left, top, width: size, height: size }]} pointerEvents="none"
          accessible accessibilityLabel={guest ? `${name}, pet của bạn, đang ghé chơi` : name} testID={guest ? 'room-guest-pet' : 'room-pet'}>
          {art}
        </View>
      )}
      {resting && !party.on ? <View style={[s.moon, { left: left + size * 0.78, top: top + size * 0.02 }]} pointerEvents="none"><Ionicons name="moon" size={14} color="#8B8EA6" /></View> : null}
      {reaction ? (
        <View key={reaction.key} pointerEvents="none" style={[s.bubbleWrap, { top: Math.max(minTop + 4, top - 40), left: 0, right: 0 }]}>
          <View style={[s.bubble, { marginLeft: Math.max(0, Math.min(left + size / 2 - 90, k * canvasWidth - 180)) }]} accessibilityLiveRegion="polite">
            <Text style={s.bubbleText} numberOfLines={2}>{reaction.text}</Text>
          </View>
        </View>
      ) : null}
    </>
  );
}

const useStyles = makeStyles(({ t, elevation }) => StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'flex-start', minHeight: 0 },
  scene: { borderRadius: 26, overflow: 'hidden', backgroundColor: '#F6EFE6' },
  sceneScreen: { borderRadius: 0 },
  // Decorating: the room as a card on a plain background, its edges plain to see.
  fillBounded: { justifyContent: 'center', backgroundColor: t.bg },
  sceneBounded: { borderRadius: 6 },
  // Decorating: around the room (zoomed out, or past its walls) is the editor's own plain background, never more wall.
  sceneEditing: { backgroundColor: t.bg },
  canvas: { position: 'absolute' },
  picture: { position: 'absolute', left: 0, top: 0 },
  // Decorating draws the room alone: nothing of its pictures is seen past its own edges.
  pictureEditing: { overflow: 'hidden' },
  zoom: { position: 'absolute', right: 10, width: 40, alignItems: 'center', borderRadius: 20, backgroundColor: t.glass,
    borderWidth: 1, borderColor: t.border, shadowColor: t.shadow, shadowOpacity: 0.14, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
    elevation: 3 },
  zoomButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  zoomLevel: { height: 22, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderBottomWidth: 1,
    borderColor: t.tint },
  zoomText: { color: t.ink, fontSize: 10, fontWeight: '800' },
  zoomFit: { borderTopWidth: 1, borderColor: t.tint },
  pet: { position: 'absolute', alignItems: 'center', justifyContent: 'flex-end' },
  frame: { position: 'absolute', borderRadius: 12, borderWidth: 2, borderStyle: 'dashed', borderColor: '#2E9E6A', backgroundColor: 'rgba(46,158,106,0.10)' },
  frameBad: { borderColor: '#D64545', backgroundColor: 'rgba(214,69,69,0.14)' },
  problem: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#D64545',
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  problemText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  // A soft contact shadow under the feet, so the pet stands on the rug or the floor.
  shadow: { position: 'absolute', backgroundColor: 'rgba(90,64,48,0.18)' },
  target: { position: 'absolute', borderWidth: 2, borderColor: 'rgba(31,111,168,0.75)', backgroundColor: 'rgba(255,255,255,0.45)' },
  hearts: { overflow: 'visible' },
  moon: { position: 'absolute', width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFFCC', alignItems: 'center', justifyContent: 'center' },
  bubbleWrap: { position: 'absolute' },
  bubble: { width: 180, backgroundColor: t.card, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7,
    shadowColor: elevation.floating.shadowColor, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  bubbleText: { color: t.ink, fontSize: 13, lineHeight: 17, fontWeight: '700', textAlign: 'center' },
  menu: { position: 'absolute', flexDirection: 'row', alignItems: 'stretch', padding: 2, borderRadius: 20, backgroundColor: t.card,
    borderWidth: 1.5, borderColor: t.inputBorder, shadowColor: elevation.floating.shadowColor, shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  menuItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 16, minWidth: 44 },
  menuPressed: { backgroundColor: t.tint },
  menuIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: t.accentFill, alignItems: 'center', justifyContent: 'center' },
  menuText: { color: t.ink, fontSize: 11, fontWeight: '800' },
  menuOff: { opacity: 0.45 },
  menuIconOff: { backgroundColor: t.placeholder },
  away: { position: 'absolute', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 18, backgroundColor: t.glass, borderWidth: 1.5, borderColor: t.inputBorder },
  awayText: { flexShrink: 1, color: t.ink, fontSize: 12, fontWeight: '800' },
}));
