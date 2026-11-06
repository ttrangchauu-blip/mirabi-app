import React from 'react';
import { render } from '@testing-library/react-native';
import ART from '../assets/room/room-art.json';
import { defaultLayout, itemArt, itemAt, placedBox } from '../src/room/art';
import type { Layout } from '../src/room/types';
import { HOME_DRAWING, HOME_PHOTO_DRAWING, isPlatedHomeWindow, plateOf } from '../src/screens/room/HomeRoomArt';
import { HOME_HITS } from '../src/screens/room/homeHits';
import { HOME_FLOORS, HOME_ITEMS, HOME_WALLS } from '../src/screens/room/homePlates';

// Nhà của Pet is drawn from rendered 3D pictures (scripts/render-scenes, scene-home.js) on the room's own canvas, so a saved room needs no
// conversion. These check the pictures and the catalog agree; how the room looks is checked by looking at it.
describe('Nhà của Pet in 3D', () => {
  it('has a picture of every item of the starting room, in its colour', () => {
    for (const p of defaultLayout('personal').items) expect(plateOf(p)).not.toBeNull();
  });

  it('has a picture of every item of the catalog, in every colour', () => {
    for (const [id, art] of Object.entries((ART as any).items as Record<string, { variants: { id: string }[] }>)) {
      for (const v of art.variants) expect(plateOf({ item: id, variant: v.id, x: 200, y: 600, flip: false, rotate: 0 })).not.toBeNull();
    }
  });

  it('has every wall and floor of the catalog', () => {
    const surfaces = (ART as any).surfaces as Record<string, { kind: 'wall' | 'floor' }>;
    for (const [id, s] of Object.entries(surfaces)) expect(s.kind === 'wall' ? HOME_WALLS[id] : HOME_FLOORS[id]).toBeTruthy();
  });

  it('only pictures items and colours the catalog has, and every colour of those it pictures', () => {
    for (const [id, plate] of Object.entries(HOME_ITEMS)) {
      const art = itemArt(id);
      expect(art).toBeTruthy();
      expect(Object.keys(plate.variants).sort()).toEqual(art!.variants.map((v) => v.id).sort());
    }
  });

  it('puts each picture where the item was rendered, at its anchor of the starting room when it has one', () => {
    for (const p of defaultLayout('personal').items) expect(HOME_ITEMS[p.item].anchor).toEqual([p.x, p.y]);
  });

  it('keeps the catalog drawing for what has no picture, and a window shown with the sky of the hour keeps its own', () => {
    // An item a newer server may send before this app has its picture.
    expect(plateOf({ item: 'not_in_this_app', variant: 'any', x: 200, y: 600, flip: false, rotate: 0 })).toBeNull();
    const window = { item: 'window', variant: 'morning~starry', x: 210, y: 262, flip: false, rotate: 0 };
    expect(plateOf(window)?.v).toBe(HOME_ITEMS.window.variants.morning);
    expect(isPlatedHomeWindow(window)).toBe(true);
  });

  it('lets the sky show through the window exactly where the room draws its weather', () => {
    // RoomAmbience's GLASS for `window`: x -46..46, y -64..62 around the anchor.
    const [ax, ay] = HOME_ITEMS.window.anchor;
    expect(HOME_ITEMS.window.glass).toEqual([ax - 46, ay - 64, 92, 126]);
    const [rx, ry] = HOME_ITEMS.window_round.anchor;
    expect(HOME_ITEMS.window_round.glass).toEqual([rx - 40, ry - 40, 80, 80]);
    expect(HOME_ITEMS.window_round.glassRound).toBe(true);
  });

  it('picks a thing up wherever its picture is drawn, never by its shadow, and a small one from a finger width around it', () => {
    const shape = HOME_DRAWING.shape!;
    for (const [id, plate] of Object.entries(HOME_ITEMS)) {
      // Inside the picture (shadow included), never smaller than the thing itself: its middle is in it.
      const hit = HOME_HITS[id];
      expect(hit).toBeDefined();
      const [ax, ay] = plate.anchor;
      const v = Object.values(plate.variants)[0];
      const boxes = [v.box, ...(v.sway ?? []).map((part) => part.box)]; // the curtains are pictures of their own
      expect(hit[0]).toBeGreaterThanOrEqual(Math.floor(Math.min(...boxes.map(([x]) => x)) - ax));
      expect(hit[1]).toBeGreaterThanOrEqual(Math.floor(Math.min(...boxes.map(([, y]) => y)) - ay));
      expect(hit[2]).toBeLessThanOrEqual(Math.ceil(Math.max(...boxes.map(([x, , w]) => x + w)) - ax));
      expect(hit[3]).toBeLessThanOrEqual(Math.ceil(Math.max(...boxes.map(([, y, , h]) => y + h)) - ay));
      expect(hit[2] - hit[0]).toBeGreaterThan(4); expect(hit[3] - hit[1]).toBeGreaterThan(4);
    }
    const chair = { item: 'chair', variant: 'oak', x: 210, y: 600, flip: false, rotate: 0 };
    const room: Layout = { wall: 'wall_cream', floor: 'floor_wood_light', items: [chair] };
    // The chair's back in 3D stands higher than its catalog drawing: a finger there takes it.
    expect(itemAt(room, 210, 600 - 100)).toBeNull();
    expect(itemAt(room, 210, 600 - 100, shape)?.item).toBe('chair');
    // Its shadow falls to the right: a finger there is on the floor.
    expect(itemAt(room, 210 + 50, 600 - 10, shape)).toBeNull();
    // Mirrored, its picture is mirrored around its anchor, and so is where it is found.
    expect(placedBox({ ...chair, flip: true }, shape)).toEqual([210 - HOME_HITS.chair[2], 600 + HOME_HITS.chair[1], 210 - HOME_HITS.chair[0], 600 + HOME_HITS.chair[3]]);
    // A mug on the desk is found from a little beside it, and the desk under it everywhere else.
    const desk = { item: 'desk', variant: 'oak', x: 120, y: 476, flip: false, rotate: 0 };
    const mug = { item: 'mug', variant: 'cream', x: 188, y: 390, flip: false, rotate: 0 };
    const study: Layout = { wall: 'wall_cream', floor: 'floor_wood_light', items: [desk, mug] };
    const right = 188 + HOME_HITS.mug[2];
    expect(itemAt(study, right + 6, 380, shape)?.item).toBe('desk');
    expect(itemAt(study, right + 6, 380, shape, 44)?.item).toBe('mug');
    expect(itemAt(study, 80, 440, shape, 44)?.item).toBe('desk');
  });

  it('carries every wall on up to the top of a tall screen, and keeps the cutaway in photo mode', () => {
    for (const wall of Object.keys(HOME_WALLS)) {
      const layout = { ...defaultLayout('personal'), wall };
      const tall = render(<>{HOME_DRAWING.room(layout, [0, -120, 420, 770])}</>);
      expect(tall.queryAllByTestId('home-wall-above').length).toBeGreaterThan(0);
      tall.unmount();
      const photo = render(<>{HOME_PHOTO_DRAWING.room(layout, [0, -120, 420, 770])}</>);
      expect(photo.queryAllByTestId('home-wall-above')).toHaveLength(0);
      photo.unmount();
    }
    // Shown from under the cap down, there is nothing to carry on.
    const low = render(<>{HOME_DRAWING.room(defaultLayout('personal'), [0, 200, 420, 770])}</>);
    expect(low.queryAllByTestId('home-wall-above')).toHaveLength(0);
  });
});
