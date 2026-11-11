import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { setSession } from '../src/api/client';
import { placedBox } from '../src/room/art';
import { dragTo, moveItem } from '../src/room/rules';
import type { Layout, Pose } from '../src/room/types';
import { cameraAxis, RoomScene } from '../src/screens/room/RoomScene';
import { VisitRoom } from '../src/screens/room/VisitRoom';
import { ToastProvider } from '../src/ui/Toast';
import { mockServer, networkDown, USER } from '../test/mockServer';

const at = (item: string, variant: string, x: number, y: number) => ({ item, variant, x, y, flip: false, rotate: 0 });
const LAYOUT: Layout = { wall: 'wall_cream', floor: 'floor_wood_light', items: [
  at('window', 'morning', 180, 268), at('rug_oval', 'sage', 180, 516), at('desk', 'oak', 96, 462), at('plant_flowers', 'pink', 180, 544)] };
const K = 320 / 420; // tests have no layout pass: the canvas is drawn across the scene's 320-point fallback width
const PET = { id: 'fox', name: 'Lửa', level: 2 };

/** Where the pet's feet are on the canvas, read back from its frame on screen. */
function feet() {
  const style = StyleSheet.flatten(screen.getByTestId('room-pet').props.style);
  const size = style.width / K;
  return { x: Math.round(style.left / K + size / 2), feet: Math.round(style.top / K + size) };
}
function tap(x: number, y: number, moveBy = 0) {
  const floor = screen.getByTestId('room-floor');
  const touch = (dx: number) => ({ nativeEvent: { locationX: x * K + dx, locationY: y * K, pageX: x * K + dx, pageY: y * K, touches: [{}] } });
  fireEvent(floor, 'responderGrant', touch(0));
  if (moveBy) fireEvent(floor, 'responderMove', touch(moveBy));
  fireEvent(floor, 'responderRelease', touch(moveBy));
}
async function walk(ms: number) {
  for (let t = 0; t < ms; t += 16) await act(async () => { jest.advanceTimersByTime(16); });
}
/** Decorating's camera as drawn: how far it moved the room (screen points) and its zoom. */
function camera() {
  const transform = StyleSheet.flatten(screen.getByTestId('room-camera').props.style).transform as Record<string, number>[];
  const get = (key: string) => transform.find((entry) => key in entry)![key];
  return { x: get('translateX'), y: get('translateY'), z: get('scale') };
}
/** Where a canvas point is on the screen (in the scene), through the camera. */
function onScreen(x: number, y: number) {
  const canvas = StyleSheet.flatten(screen.getByTestId('room-canvas').props.style);
  const c = camera();
  return { x: c.x + c.z * (canvas.left + x * K), y: c.y + c.z * (canvas.top + y * K) };
}
/** Where a box (left, top, width, height in unzoomed points, as laid out in the room) is on the screen. */
function seen(testID: string) {
  const box = StyleSheet.flatten(screen.getByTestId(testID).props.style);
  const c = camera();
  return { left: c.x + c.z * box.left, top: c.y + c.z * box.top, right: c.x + c.z * (box.left + box.width), bottom: c.y + c.z * (box.top + box.height) };
}
/** Presses the zoom's buttons until the room is at `level`. */
function zoomTo(level: number) {
  for (let i = 0; i < 12 && camera().z !== level; i++) {
    fireEvent.press(screen.getByRole('button', { name: camera().z < level ? 'Phóng to' : 'Thu nhỏ' }));
  }
  expect(camera().z).toBe(level);
}
function scene(props: Partial<React.ComponentProps<typeof RoomScene>> = {}) {
  const base = { layout: LAYOUT, pet: PET, pose: 'rug' as Pose, away: false, description: 'Phòng', walkable: true, onPetPress: jest.fn() };
  return render(<RoomScene {...base} {...props} />);
}

describe('tap the floor to walk the pet', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  test('walks to the tapped point at a steady pace, with its walk strip, then stands again', async () => {
    scene();
    expect(feet()).toEqual({ x: 180, feet: 516 }); // on its rug
    tap(280, 564);
    expect(screen.getByTestId('room-walk-target')).toBeTruthy();
    await walk(300);
    const midway = feet();
    expect(midway.x).toBeGreaterThan(180); // moving, not jumped there
    expect(midway.x).toBeLessThan(280);
    const art = screen.UNSAFE_getByProps({ walking: true }); // the walk strip while it goes
    expect(art).toBeTruthy();
    await walk(1500); // 111 units at 120 a second
    expect(feet()).toEqual({ x: 280, feet: 564 });
    expect(screen.UNSAFE_queryByProps({ walking: true })).toBeNull(); // idle when it arrives
  });

  test('a new tap while walking turns it from where it is, never from where it started', async () => {
    scene();
    tap(280, 564);
    await walk(400);
    const turned = feet();
    tap(100, 574);
    await act(async () => { jest.advanceTimersByTime(16); });
    const after = feet();
    expect(Math.hypot(after.x - turned.x, after.feet - turned.feet)).toBeLessThan(6);
    await walk(3000);
    expect(feet()).toEqual({ x: 100, feet: 574 });
  });

  test('walking left mirrors the walk strip that faces right', async () => {
    scene();
    tap(90, 564);
    await walk(200);
    const mirrored = screen.UNSAFE_getAllByType(require('react-native').Animated.View)
      .some((v: any) => (StyleSheet.flatten(v.props.style)?.transform ?? []).some((t: any) => t.scaleX === -1));
    expect(mirrored).toBe(true);
  });

  test('taps on furniture, on the wall or a drag never move it', async () => {
    scene();
    tap(96, 444); // the desk
    tap(180, 294); // the window, on the wall
    tap(270, 600, 30); // a drag across the floor (the page scrolling)
    expect(screen.queryByTestId('room-walk-target')).toBeNull();
    await walk(500);
    expect(feet()).toEqual({ x: 180, feet: 516 });
  });

  test('behind a plant the plant covers it; in front it does not', async () => {
    scene();
    tap(224, 484); // the floor behind the flowers (they stand at y 544), beside their drawing
    await walk(2500);
    expect(feet()).toEqual({ x: 224, feet: 484 });
    expect(screen.getByTestId('room-front')).toBeTruthy();
    tap(180, 574); // in front of them again, around the pot
    await walk(4000);
    expect(screen.queryByTestId('room-front')).toBeNull();
  });

  test('not while decorating, studying, resting, out walking or for a visitor', () => {
    const editor = { selected: null, onSelect: jest.fn(), place: jest.fn(() => null), preview: jest.fn(() => null), onMove: jest.fn() };
    const cases: Partial<React.ComponentProps<typeof RoomScene>>[] = [{ editor }, { pose: 'study' }, { pose: 'rest' }, { away: true }, { walkable: false }];
    for (const props of cases) {
      const { unmount } = scene(props);
      expect(screen.queryByTestId('room-floor')).toBeNull();
      unmount();
    }
  });

  test('a tap on the pet is play, not a walk', () => {
    const onPetPress = jest.fn();
    scene({ onPetPress });
    fireEvent.press(screen.getByTestId('room-pet'));
    expect(onPetPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('room-walk-target')).toBeNull();
  });
});

describe('dragging furniture while decorating', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  /** A one-finger touch on the edit layer (on the screen), where a canvas point is shown, moved by these screen points
   * one after another. */
  function finger(from: { x: number; y: number }) {
    const layer = screen.getByTestId('room-edit-layer');
    const { x: sx, y: sy } = onScreen(from.x, from.y);
    let prev = { x: sx, y: sy }, time = 1;
    const event = (x: number, y: number) => {
      time += 16;
      const touch = { touchActive: true, startPageX: sx, startPageY: sy, startTimeStamp: 1, currentPageX: x, currentPageY: y,
        currentTimeStamp: time, previousPageX: prev.x, previousPageY: prev.y, previousTimeStamp: time - 16 };
      prev = { x, y };
      return { nativeEvent: { locationX: x, locationY: y, pageX: x, pageY: y, touches: [{}], changedTouches: [{}], timestamp: time },
        touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: time, touchBank: [touch] } };
    };
    act(() => { layer.props.onResponderGrant(event(sx, sy)); });
    return {
      move: (dx: number, dy: number) => act(() => { layer.props.onResponderMove(event(sx + dx, sy + dy)); }),
      lift: () => act(() => { layer.props.onResponderRelease(event(prev.x, prev.y)); }),
    };
  }
  function decorating() {
    const editor = { selected: null as string | null, onSelect: jest.fn(), onMove: jest.fn(),
      place: jest.fn((item: string, x: number, y: number) => dragTo(LAYOUT, item, x, y, 'personal')),
      preview: jest.fn((item: string, x: number, y: number) => moveItem(LAYOUT, item, x, y, 'personal')) };
    scene({ editor });
    return editor;
  }
  const roomXml = () => screen.UNSAFE_getAllByType(SvgXml)[0].props.xml as string;

  test('the item keeps the grab point under the finger, follows it on its own layer, and is dropped once', () => {
    const editor = decorating();
    expect(roomXml()).toContain('translate(96 462)'); // the desk, in the room drawing
    const touch = finger({ x: 60, y: 400 }); // on the desk, 36 left of and 62 above its anchor
    expect(editor.onSelect).toHaveBeenCalledWith('desk');
    touch.move(2, 1); // a shake of the finger is not a drag yet
    expect(screen.queryByTestId('room-lifted')).toBeNull();
    touch.move(40, 16);
    touch.move(60, 20);
    // Lifted off the room, which is drawn once without it; the drawing moved with the finger is the desk.
    expect(screen.getByTestId('room-lifted')).toBeTruthy();
    expect(roomXml()).not.toContain('translate(96 462)');
    expect(screen.UNSAFE_getAllByType(SvgXml).some((svg) => svg.props.xml.includes('translate(96 462)'))).toBe(true);
    expect(editor.place).toHaveBeenCalledTimes(2);
    expect(editor.preview).not.toHaveBeenCalled(); // the rules are checked a few times a second, not every frame
    act(() => { jest.advanceTimersByTime(120); });
    expect(editor.preview).toHaveBeenCalledTimes(1);
    expect(editor.onMove).not.toHaveBeenCalled(); // nothing is stored while it moves
    touch.lift();
    // Its anchor moved as far as the finger did (in canvas units), wherever the finger was on it.
    const [item, x, y] = editor.onMove.mock.calls[0];
    expect(item).toBe('desk');
    expect(x).toBeCloseTo(96 + 60 / K);
    expect(y).toBeCloseTo(462 + 20 / K);
    expect(editor.onMove).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('room-lifted')).toBeNull();
  });

  test('decorating keeps the camera of the room: the same scale and place, with its header and panel drawn over it', () => {
    const view = render(<RoomScene layout={LAYOUT} pet={PET} pose="rug" away={false} description="Phòng" safeTop={130} safeBottom={26} />);
    const canvas = () => StyleSheet.flatten(screen.getByTestId('room-canvas').props.style);
    const before = canvas();
    const editor = { selected: null, onSelect: jest.fn(), onMove: jest.fn(), place: jest.fn(() => null), preview: jest.fn(() => null) };
    view.rerender(<RoomScene layout={LAYOUT} pet={PET} pose="rug" away={false} description="Phòng" safeTop={130} safeBottom={26}
      editor={editor} chrome={{ top: 56, bottom: 300 }} />);
    expect(canvas()).toEqual(before);
    // The front edge of the floor is the bottom of what is shown above the bar, in both.
    expect(before.top + before.height).toBeCloseTo(676 - 26, 6);
  });

  test('a drag on an empty spot slides the room to reach what is under the panel, and moves no item', () => {
    const slid = { selected: null as string | null, onSelect: jest.fn(), onMove: jest.fn(), place: jest.fn(() => null), preview: jest.fn(() => null) };
    render(<RoomScene layout={LAYOUT} pet={PET} pose="rug" away={false} description="Phòng" safeTop={130} safeBottom={26}
      editor={slid} chrome={{ top: 56, bottom: 300 }} />);
    const shift = () => camera().y;
    // It opens at 100%, where the room was outside decorating.
    expect(camera()).toEqual({ x: 0, y: 0, z: 1 });
    const start = shift();
    const layer = screen.getByTestId('room-edit-layer');
    const ev = (y: number, t: number) => ({ nativeEvent: { locationX: 400 * K, locationY: 200 * K, pageX: 400 * K, pageY: y, touches: [{}], changedTouches: [{}], timestamp: t },
      touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: t, touchBank: [{ touchActive: true, startPageX: 400 * K,
        startPageY: 300, startTimeStamp: 1, currentPageX: 400 * K, currentPageY: y, currentTimeStamp: t, previousPageX: 400 * K, previousPageY: 300, previousTimeStamp: 1 }] } });
    act(() => { layer.props.onResponderGrant(ev(300, 1)); });
    expect(slid.onSelect).toHaveBeenLastCalledWith(null); // an empty spot of the wall
    act(() => { layer.props.onResponderMove(ev(150, 20)); });
    act(() => { layer.props.onResponderRelease(ev(150, 30)); });
    expect(shift()).toBeLessThan(start); // the room slid up, under the header, to show the floor under the panel
    expect(shift()).toBeGreaterThanOrEqual(start - 150);
    expect(slid.onMove).not.toHaveBeenCalled();
  });

  test('a tap selects without moving anything, and a tap on the floor clears the selection', () => {
    const editor = decorating();
    finger({ x: 60, y: 400 }).lift();
    expect(editor.onSelect).toHaveBeenLastCalledWith('desk');
    finger({ x: 330, y: 700 }).lift();
    expect(editor.onSelect).toHaveBeenLastCalledWith(null);
    expect(editor.onMove).not.toHaveBeenCalled();
    expect(screen.queryByTestId('room-lifted')).toBeNull();
  });

  test('what stands on a desk is lifted with it', () => {
    const onDesk: Layout = { ...LAYOUT, items: [...LAYOUT.items, at('mug', 'cream', 120, 376)] };
    const editor = { selected: null, onSelect: jest.fn(), onMove: jest.fn(), place: jest.fn((item: string, x: number, y: number) => dragTo(onDesk, item, x, y, 'personal')),
      preview: jest.fn(() => null) };
    scene({ layout: onDesk, editor });
    const touch = finger({ x: 60, y: 400 });
    touch.move(30, 0);
    const lifted = screen.UNSAFE_getAllByType(SvgXml).map((svg) => svg.props.xml as string).find((xml) => xml.includes('translate(96 462)'))!;
    expect(lifted).toContain('translate(120 376)'); // the mug goes along
    expect(roomXml()).not.toContain('translate(120 376)');
    touch.lift();
  });

  describe('zoom is the camera alone', () => {
    const CHROME = { top: 56, bottom: 300 };
    const SPACE = { width: 320, height: 676 }; // the scene's size without a layout pass
    function zoomed() {
      const editor = { selected: null as string | null, onSelect: jest.fn(), onMove: jest.fn(),
        place: jest.fn((item: string, x: number, y: number) => dragTo(LAYOUT, item, x, y, 'personal')),
        preview: jest.fn((item: string, x: number, y: number) => moveItem(LAYOUT, item, x, y, 'personal')) };
      scene({ editor, chrome: CHROME, safeTop: 130, safeBottom: 26, walkable: false });
      return editor;
    }
    const style = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

    test.each([0.5, 0.75, 1, 1.25, 1.5])('at %p the wall, the floor, the furniture and the pet are scaled together, and laid out as at 100%%', (level) => {
      zoomed();
      const canvas = style('room-canvas'), picture = style('room-picture'), pet = style('room-pet');
      zoomTo(level);
      // Nothing in the room is laid out again: one transform on one view scales all of it.
      expect(style('room-canvas')).toEqual(canvas);
      expect(style('room-picture')).toEqual(picture);
      expect(style('room-pet')).toEqual(pet);
      expect(camera().z).toBe(level);
      const room = screen.getByTestId('room-camera');
      for (const id of ['room-picture', 'room-canvas', 'room-pet']) expect(within(room).getByTestId(id)).toBeTruthy();
      // The editor's controls and touches are on the screen, never zoomed with the room.
      expect(within(room).queryByTestId('room-zoom')).toBeNull();
      expect(within(room).queryByTestId('room-edit-layer')).toBeNull();
      expect(screen.getByText(`${level * 100}%`)).toBeTruthy();
      // The room keeps its proportions: its drawing is as wide against as tall as its own part of the canvas.
      const shown = seen('room-picture');
      expect((shown.right - shown.left) / (shown.bottom - shown.top)).toBeCloseTo(420 / 610, 5);
    });

    test('decorating draws the room itself (never more wall to fill the screen), on the editor\'s background', () => {
      zoomed();
      // The 2D room's own part of the canvas: from the top of its content to its front edge, never the screen's shape.
      expect(screen.UNSAFE_getAllByType(SvgXml)[0].props.xml).toContain('viewBox="0 160 420 610"');
      expect(StyleSheet.flatten(screen.getByTestId('room-scene').props.style).backgroundColor).not.toBe('#F6EFE6');
    });

    test('zoomed out, the whole room is in the middle between the header and the panel, and stays there', () => {
      zoomed();
      zoomTo(0.5);
      const room = seen('room-picture');
      expect((room.left + room.right) / 2).toBeCloseTo(SPACE.width / 2, 5);
      expect((room.top + room.bottom) / 2).toBeCloseTo((CHROME.top + SPACE.height - CHROME.bottom) / 2, 5);
      expect(room.top).toBeGreaterThanOrEqual(CHROME.top);
      expect(room.bottom).toBeLessThanOrEqual(SPACE.height - CHROME.bottom);
      // A drag on the background does not take it off the middle.
      const layer = screen.getByTestId('room-edit-layer');
      const ev = (x: number, y: number, t: number) => ({ nativeEvent: { locationX: x, locationY: y, pageX: x, pageY: y, touches: [{}], changedTouches: [{}], timestamp: t },
        touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: t, touchBank: [{ touchActive: true, startPageX: 10,
          startPageY: 70, startTimeStamp: 1, currentPageX: x, currentPageY: y, currentTimeStamp: t, previousPageX: 10, previousPageY: 70, previousTimeStamp: 1 }] } });
      act(() => { layer.props.onResponderGrant(ev(10, 70, 1)); });
      act(() => { layer.props.onResponderMove(ev(150, 300, 20)); });
      act(() => { layer.props.onResponderRelease(ev(150, 300, 30)); });
      expect(seen('room-picture')).toEqual(room);
      // At 75% it is taller than the band: centred across, and it slides up and down as far as its ends.
      zoomTo(0.75);
      const r = seen('room-picture');
      expect((r.left + r.right) / 2).toBeCloseTo(SPACE.width / 2, 5);
    });

    test('"Xem trọn căn phòng" fits the whole room between the header, the panel and the sides', () => {
      zoomed();
      zoomTo(1.5);
      fireEvent.press(screen.getByRole('button', { name: 'Xem trọn căn phòng' }));
      expect(camera().z).toBeLessThan(1); // this room is taller than the band at its own size
      const room = seen('room-picture');
      expect(room.top).toBeGreaterThanOrEqual(CHROME.top + 11.9);
      expect(room.bottom).toBeLessThanOrEqual(SPACE.height - CHROME.bottom - 11.9);
      expect(room.left).toBeGreaterThanOrEqual(11.9);
      expect(room.right).toBeLessThanOrEqual(SPACE.width - 11.9);
      // It touches the band on one side at least: as large as fits.
      expect(Math.min(room.top - CHROME.top, SPACE.height - CHROME.bottom - room.bottom, room.left, SPACE.width - room.right)).toBeCloseTo(12, 5);
      expect(screen.getByRole('button', { name: 'Xem trọn căn phòng' }).props.accessibilityState).toEqual({ disabled: true });
    });

    test.each([0.5, 1, 1.5])('a drag at %p picks the item under the finger and moves it by the finger\'s way in canvas units', (level) => {
      const editor = zoomed();
      zoomTo(level);
      const touch = finger({ x: 60, y: 400 }); // on the desk, wherever the camera shows it
      expect(editor.onSelect).toHaveBeenLastCalledWith('desk');
      touch.move(20, 8);
      touch.move(30, 12);
      touch.lift();
      const [item, x, y] = editor.onMove.mock.calls[0];
      expect(item).toBe('desk');
      // The same finger's way is fewer canvas units zoomed in, more zoomed out: the zoom is never in the position.
      expect(x).toBeCloseTo(96 + 30 / (K * level), 6);
      expect(y).toBeCloseTo(462 + 12 / (K * level), 6);
    });

    test('a tap at any zoom finds the same item, and an empty spot of the room is still empty', () => {
      const editor = zoomed();
      for (const level of [0.5, 0.75, 1.25, 1.5]) {
        zoomTo(level);
        finger({ x: 60, y: 400 }).lift();
        expect(editor.onSelect).toHaveBeenLastCalledWith('desk');
        finger({ x: 330, y: 700 }).lift();
        expect(editor.onSelect).toHaveBeenLastCalledWith(null);
      }
    });

    test('zoomed out, a drag past the room\'s side keeps the item inside the room (canvas units, not screen size)', () => {
      const editor = zoomed();
      zoomTo(0.5);
      const touch = finger({ x: 60, y: 400 });
      touch.move(-200, 0); // far past the left wall on the screen
      const placed = editor.place.mock.results[editor.place.mock.results.length - 1].value;
      expect(placed.x).toBe(dragTo(LAYOUT, 'desk', -1000, 462, 'personal')!.x); // as far left as the floor goes, at any zoom
      const lifted = StyleSheet.flatten(screen.getByTestId('room-lifted').props.style).transform as Record<string, number>[];
      expect(lifted.find((e) => 'translateX' in e)!.translateX).toBeCloseTo((placed.x - 96) * K, 6); // drawn in the room's own points
      touch.lift();
    });

    test('the selection frame is on the screen around the item, with the same line at any zoom', () => {
      const props = { layout: LAYOUT, pet: PET, pose: 'rug' as Pose, away: false, description: 'Phòng', safeTop: 130, safeBottom: 26, chrome: CHROME,
        editor: { selected: 'desk', onSelect: jest.fn(), onMove: jest.fn(), place: jest.fn(() => null), preview: jest.fn(() => null) } };
      render(<RoomScene {...props} />);
      const desk = placedBox(LAYOUT.items.find((p) => p.item === 'desk')!)!;
      for (const level of [0.5, 1, 1.5]) {
        zoomTo(level);
        const frame = StyleSheet.flatten(screen.getByTestId('room-selection').props.style);
        expect(frame.borderWidth).toBe(2); // the line is the same at any zoom
        // Around the desk as the camera shows it (the frame's own view is moved by the camera, never scaled).
        const canvas = style('room-canvas');
        expect(frame.left + 4).toBeCloseTo(level * (canvas.left + desk[0] * K), 6);
        expect(frame.top + 4).toBeCloseTo(level * (canvas.top + desk[1] * K), 6);
        expect(frame.width - 8).toBeCloseTo(level * (desk[2] - desk[0]) * K, 6);
        expect(frame.height - 8).toBeCloseTo(level * (desk[3] - desk[1]) * K, 6);
      }
    });

    test('decorating opens at 100%, where the room was, and the buttons take it down to 50% in the middle of the band', () => {
      zoomed();
      expect(camera()).toEqual({ x: 0, y: 0, z: 1 });
      expect(screen.getByText('100%')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Thu nhỏ' }));
      expect(screen.getByText('75%')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Thu nhỏ' }));
      expect(screen.getByText('50%')).toBeTruthy();
      const room = seen('room-picture');
      expect((room.left + room.right) / 2).toBeCloseTo(SPACE.width / 2, 5);
      expect((room.top + room.bottom) / 2).toBeCloseTo((CHROME.top + SPACE.height - CHROME.bottom) / 2, 5);
      expect(screen.getByRole('button', { name: 'Thu nhỏ' }).props.accessibilityState).toEqual({ disabled: true });
    });

    test('pinching sets the zoom the toolbar shows, between 50% and 300%', () => {
      zoomed();
      const layer = screen.getByTestId('room-edit-layer');
      const pinch = (d: number, t: number) => ({ nativeEvent: { locationX: 100, locationY: 200, pageX: 100, pageY: 200,
        touches: [{ pageX: 100, pageY: 200 }, { pageX: 100 + d, pageY: 200 }], changedTouches: [{}], timestamp: t },
        touchHistory: { numberActiveTouches: 2, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: t, touchBank: [] } });
      act(() => { layer.props.onResponderGrant(pinch(100, 1)); });
      act(() => { layer.props.onResponderMove(pinch(100, 10)); });
      act(() => { layer.props.onResponderMove(pinch(75, 20)); });
      expect(camera().z).toBeCloseTo(0.75, 6);
      expect(screen.getByText('75%')).toBeTruthy();
      act(() => { layer.props.onResponderMove(pinch(10, 30)); });
      expect(camera().z).toBe(0.5); // never past the least
      act(() => { layer.props.onResponderMove(pinch(1000, 40)); });
      expect(camera().z).toBe(3);
      act(() => { layer.props.onResponderRelease(pinch(1000, 50)); });
      expect(screen.getByText('300%')).toBeTruthy();
    });

    test('leaving decorating puts the room back to its own camera', () => {
      const editor = { selected: null, onSelect: jest.fn(), onMove: jest.fn(), place: jest.fn(() => null), preview: jest.fn(() => null) };
      const base = { layout: LAYOUT, pet: PET, pose: 'rug' as Pose, away: false, description: 'Phòng', safeTop: 130, safeBottom: 26 };
      const view = render(<RoomScene {...base} editor={editor} chrome={CHROME} />);
      zoomTo(0.5);
      view.rerender(<RoomScene {...base} />);
      expect(camera()).toEqual({ x: 0, y: 0, z: 1 });
    });
  });
});

describe('the decorating camera along one axis', () => {
  // A stage 600 points long, in a band from 100 to 500.
  const axis = (z: number) => cameraAxis(0, 600, 100, 500, z);
  test('zoomed out to fit, the stage is in the middle of the band', () => {
    const [lo, hi] = axis(0.5);
    expect(lo).toBe(hi);
    expect(lo + (300 * 0.5)).toBe(300); // its middle on the band's
  });
  test('larger than the band, either end can be brought to it, and the room\'s own camera at 1', () => {
    const [lo, hi] = axis(1);
    expect(lo).toBe(500 - 600); // its far end at the band's end
    expect(hi).toBe(100); // its near end at the band's start
    expect(lo).toBeLessThanOrEqual(0);
    expect(hi).toBeGreaterThanOrEqual(0);
  });
  test('no jump on the way from fitting to 1', () => {
    let prev = axis(400 / 600);
    for (let z = 400 / 600 + 0.01; z <= 1; z += 0.01) {
      const next = axis(z);
      expect(Math.abs(next[0] - prev[0])).toBeLessThan(10);
      expect(Math.abs(next[1] - prev[1])).toBeLessThan(10);
      prev = next;
    }
  });
});

describe('playing with a friend\'s pet on a visit', () => {
  const visited = (over: Record<string, any> = {}) => ({
    owner: { id: 2, display_name: 'Mây', avatar_theme: 'aqua', pet: 'cat', pet_name: 'Bông', pet_level: 2 }, room: { name: 'Phòng của Bông', layout: LAYOUT },
    pet: { id: 'cat', name: 'Bông', level: 2 }, activity: 'idle', walk: { away: false }, guest_pet: { id: 'fox', name: 'Lửa', level: 1 },
    can_invite_study: true, available_at: { hello: null, cheer: null, study_invite: null },
    pet_gift: { exp: 2, daily_cap: 10, available: true, reason: null }, ...over,
  });
  const played = (over: Record<string, any> = {}) => ({ status: 200, body: { granted: 2, reason: 'granted', pet_name: 'Bông', pet_level: 2, replayed: false, ...over } });
  function visit() {
    return render(<ToastProvider><VisitRoom userId={2} me={{ ...USER, pet: 'fox', pet_name: 'Lửa' } as any} onBack={jest.fn()} /></ToastProvider>);
  }
  // "Chào pet" plays for a moment (PLAY_MS) and taps meanwhile are ignored: `later()` moves the clock past it.
  let clockOffset = 0;
  const realNow = Date.now.bind(Date);
  const later = () => { clockOffset += 2000; };
  beforeEach(() => {
    setSession({ accessToken: 'access-1', refreshToken: 'refresh-token-1-0123456789abcdef' });
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffset);
  });
  afterEach(() => { (Date.now as jest.Mock).mockRestore(); });
  /** A tap on their pet, then "Chào pet" in its menu. */
  async function greet() {
    fireEvent.press(await screen.findByTestId('room-pet'));
    fireEvent.press(within(screen.getByTestId('room-pet-menu')).getByRole('button', { name: 'Chào pet' }));
  }

  test('"Chào pet" makes it hop with hearts; the first gives it EXP once and says so, later ones just play', async () => {
    const server = mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited() }, 'POST /api/personal-room/visit/2/pet-play': played() });
    visit();
    await greet();
    expect(screen.queryByTestId('room-pet-menu')).toBeNull();
    expect(screen.getByText('Chào bạn! Cảm ơn đã ghé chơi nha!')).toBeTruthy();
    expect(screen.getByTestId('room-hearts')).toBeTruthy();
    expect(await screen.findByLabelText('+2 EXP cho Bông')).toBeTruthy();
    // While it plays, more taps open nothing and ask for nothing.
    fireEvent.press(screen.getByTestId('room-pet'));
    expect(screen.queryByTestId('room-pet-menu')).toBeNull();
    later();
    await greet();
    later();
    await greet();
    expect(screen.getByText('Ồ, có khách! Vui quá đi!')).toBeTruthy(); // it keeps playing
    expect(server.callsTo('POST /api/personal-room/visit/2/pet-play')).toHaveLength(1);
    expect(screen.queryByTestId('room-floor')).toBeNull(); // a visitor never moves the host's pet
    expect(screen.queryByTestId('room-edit-layer')).toBeNull(); // nor anything in the room
  });

  test('the menu sits by the pet, inside the room', async () => {
    mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited() } });
    visit();
    fireEvent.press(await screen.findByTestId('room-pet'));
    const menu = StyleSheet.flatten(screen.getByTestId('room-pet-menu').props.style);
    const pet = StyleSheet.flatten(screen.getByTestId('room-pet').props.style);
    expect(menu.left).toBeGreaterThanOrEqual(8);
    expect(menu.left + menu.width).toBeLessThanOrEqual(320 - 8);
    expect(menu.top + menu.height <= pet.top || menu.top >= pet.top + pet.height).toBe(true); // never over the pet
    fireEvent.press(screen.getByTestId('room-pet-menu-backdrop'));
    expect(screen.queryByTestId('room-pet-menu')).toBeNull();
  });

  test('when today\'s EXP is given, a short note once, then only play', async () => {
    const server = mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited({ pet_gift: { exp: 2, daily_cap: 10, available: false, reason: 'pet_full' } }) } });
    visit();
    await greet();
    expect(await screen.findByLabelText('Bông đã nhận đủ EXP từ bạn bè hôm nay. Vẫn chơi cùng được nhé!')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Đóng thông báo' }));
    later();
    await greet();
    await act(async () => {});
    expect(screen.queryByLabelText(/đã nhận đủ EXP/)).toBeNull(); // not again on every tap
    expect(server.callsTo('POST /api/personal-room/visit/2/pet-play')).toHaveLength(0);
  });

  test('the backend says no (already given from another device): the note once, never "+2 EXP"', async () => {
    mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited() },
      'POST /api/personal-room/visit/2/pet-play': played({ granted: 0, reason: 'already_given' }) });
    visit();
    await greet();
    expect(await screen.findByLabelText('Hôm nay bạn đã tặng EXP cho Bông rồi. Vẫn chơi cùng được nhé!')).toBeTruthy();
    expect(screen.queryByLabelText(/\+2 EXP/)).toBeNull();
  });

  test('a lost connection asks again on the next tap with the same request id', async () => {
    let tries = 0;
    const server = mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited() },
      'POST /api/personal-room/visit/2/pet-play': () => (++tries === 1 ? networkDown() : played()) });
    visit();
    await greet();
    await waitFor(() => expect(tries).toBe(1));
    later();
    await greet();
    expect(await screen.findByLabelText('+2 EXP cho Bông')).toBeTruthy();
    const [a, b] = server.callsTo('POST /api/personal-room/visit/2/pet-play');
    expect(a.body.client_request_id).toBe(b.body.client_request_id);
  });

  test('a pet out walking is not there to play with', async () => {
    const server = mockServer({ 'GET /api/personal-room/visit/2': { status: 200, body: visited({ walk: { away: true },
      pet_gift: { exp: 2, daily_cap: 10, available: false, reason: 'pet_away' } }) } });
    visit();
    fireEvent.press(await screen.findByTestId('room-away-marker')); // where the pet would be: a greeting can be left
    expect(screen.getByRole('button', { name: 'Để lại lời chào' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chào pet' })).toBeNull();
    expect(screen.queryByTestId('room-pet')).toBeNull();
    expect(server.callsTo('POST /api/personal-room/visit/2/pet-play')).toHaveLength(0);
  });
});
