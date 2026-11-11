import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { BED_SOIL, BED_TALL } from '../src/screens/garden/gardenArt';
import { bedGround, careSpot, gardenPaths, gardenRoute, GardenWorld, groundOrder, onBed, yardLayout } from '../src/screens/garden/GardenWorld';
import { LivingPet, type LivingPetHandle } from '../src/world/living';

type Spot = { x: number; y: number };
const SIZES = [[320, 568], [360, 640], [390, 844], [430, 932], [768, 960]] as const;
const COUNTS = [3, 6, 9, 12];
const layouts = () => SIZES.flatMap(([w, h]) => COUNTS.map((count) => {
  const yard = yardLayout(count, w, h, 118, 160);
  return { w, h, count, yard, paths: gardenPaths(yard, w) };
}));

/** Every point of a walk, about a point apart. */
function pointsOf(from: Spot, legs: Spot[]) {
  const out: Spot[] = [];
  let here = from;
  for (const leg of legs) {
    const n = Math.max(1, Math.ceil(Math.hypot(leg.x - here.x, leg.y - here.y)));
    for (let i = 0; i <= n; i++) out.push({ x: here.x + ((leg.x - here.x) * i) / n, y: here.y + ((leg.y - here.y) * i) / n });
    here = leg;
  }
  return out;
}

describe('where the pet may walk in its garden', () => {
  it('a bed blocks the ground of its ring of stones only, not its whole picture, so the rows keep a path between them', () => {
    const place = { x: 100, feet: 300, w: 110 };
    const ground = bedGround(place);
    expect(ground.y).toBeCloseTo(300 - 110 * BED_SOIL);
    expect(ground.rx * 2).toBeLessThan(place.w);
    expect(ground.ry * 2).toBeLessThan(place.w * BED_TALL);
    expect(onBed({ x: 100, y: ground.y }, [place])).toBe(true);
    expect(onBed({ x: 100, y: 299 }, [place])).toBe(false); // the bottom of its picture is grass
    expect(onBed({ x: 100 + place.w * 0.49, y: ground.y }, [place])).toBe(false); // and so are its sides
  });

  it('no lane, side or gate runs over a bed, whatever the phone and however many plots', () => {
    for (const { yard, paths, w } of layouts()) {
      for (const lane of paths.lanes) for (let x = lane.left; x <= lane.right; x += 1) expect(onBed({ x, y: lane.y }, yard.places)).toBe(false);
      const [first, last] = [paths.lanes[1].y, paths.lanes[paths.lanes.length - 1].y];
      for (const side of paths.sides) {
        expect(side).toBeGreaterThan(0);
        expect(side).toBeLessThan(w);
        for (let y = first; y <= last; y += 1) expect(onBed({ x: side, y }, yard.places)).toBe(false);
      }
    }
  });

  it('there is an aisle between every two rows, open from one side of the beds to the other', () => {
    for (const { yard, paths } of layouts()) {
      const aisles = paths.lanes.filter((lane) => lane.kind === 'aisle');
      expect(aisles).toHaveLength(yard.rowFeet.length - 1);
      for (const [r, aisle] of aisles.entries()) {
        const back = yard.places.filter((p) => p.row === r), front = yard.places.filter((p) => p.row === r + 1);
        expect(aisle.y).toBeGreaterThan(Math.max(...back.map((p) => bedGround(p).y + bedGround(p).ry)));
        expect(aisle.y).toBeLessThan(Math.min(...front.map((p) => bedGround(p).y - bedGround(p).ry)));
        expect(aisle.left).toBeLessThan(Math.min(...front.map((p) => p.x - bedGround(p).rx)));
        expect(aisle.right).toBeGreaterThan(Math.max(...front.map((p) => p.x + bedGround(p).rx)));
      }
    }
  });

  it('every walk keeps its feet off the beds: from anywhere it may stand, a walk cut short too, to anywhere, a plot it cares for too', () => {
    for (const { yard, paths } of layouts()) {
      const ends = paths.lanes.flatMap((lane) => [{ x: lane.left, y: lane.y }, { x: (lane.left + lane.right) / 2, y: lane.y }, { x: lane.right, y: lane.y }]);
      const cares = yard.places.map((place, i) => careSpot(paths, place, i % 3));
      for (const spot of cares) expect(onBed(spot, yard.places)).toBe(false);
      // Where a walk is when something new calls the pet: half way along any leg.
      const halfway = ends.flatMap((from) => ends.map((to) => {
        const legs = gardenRoute(paths, from, to);
        const at = Math.floor(legs.length / 2), a = legs[at - 1] ?? from, b = legs[at] ?? to;
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }));
      for (const from of [...ends, ...halfway.filter((_, i) => i % 7 === 0)]) for (const to of [...ends, ...cares]) {
        const legs = gardenRoute(paths, from, to);
        let here = from;
        for (const leg of legs) { expect(leg.x === here.x || leg.y === here.y).toBe(true); here = leg; }
        const stepsOnBed = pointsOf(from, legs).filter((p) => onBed(p, yard.places));
        expect(stepsOnBed).toEqual([]);
        if (legs.length) expect(legs[legs.length - 1]).toEqual(to);
      }
    }
  });
});

describe('depth by the ground: what is lower on the screen is nearer', () => {
  it('the pet below a row is in front of it, above the next row behind it, as it walks down the aisles', () => {
    for (const { yard, paths } of layouts()) {
      const order = groundOrder(yard.places.map((p) => bedGround(p).y));
      const plotZ = (row: number) => yard.places.filter((p) => p.row === row).map((p) => order.still(bedGround(p).y));
      for (const lane of paths.lanes.filter((l) => l.kind === 'aisle')) {
        const pet = order.walker(lane.y);
        for (const p of yard.places) expect(pet > order.still(bedGround(p).y)).toBe(bedGround(p).y < lane.y);
      }
      // Behind every row on the ground in front of the fence, in front of every row past the last aisle.
      const front = order.walker(paths.lanes[1].y);
      for (const z of plotZ(0)) expect(front).toBeLessThan(z);
      const below = order.walker(yard.rowFeet[yard.rowFeet.length - 1] + 1);
      for (const z of plotZ(yard.rowFeet.length - 1)) expect(below).toBeGreaterThan(z);
    }
  });

  it('one line per thing, by its foot: a pet on the same line as something stands in front of it, and nothing is put on top by a fixed number', () => {
    const order = groundOrder([300, 100, 200]);
    expect(order.still(100)).toBeLessThan(order.still(200));
    expect(order.still(200)).toBeLessThan(order.still(300));
    expect(order.walker(50)).toBeLessThan(order.still(100));
    expect(order.walker(150)).toBeGreaterThan(order.still(100));
    expect(order.walker(150)).toBeLessThan(order.still(200));
    expect(order.walker(200)).toBeGreaterThan(order.still(200));
    expect(order.walker(1e6)).toBeLessThan(order.above);
    expect(order.above).toBeLessThan(20);
  });

  it('a plot being cared for is in front of the pet watching it, so its water and its "+ chăm sóc" are never under the pet', () => {
    for (const { yard, paths } of layouts()) {
      const order = groundOrder(yard.places.map((p) => bedGround(p).y));
      yard.places.forEach((place, i) => {
        const spot = careSpot(paths, place, i % 3);
        expect(order.walker(spot.y)).toBeLessThan(order.still(bedGround(place).y));
        expect(Math.abs(spot.x - place.x)).toBeLessThan(place.pitch); // beside it, not across the garden
      });
    }
  });
});

describe("the pet's depth follows its feet", () => {
  it('is worked out again as it walks, not only once when it is drawn, and it knows where a walk left it', async () => {
    const ref = React.createRef<LivingPetHandle>();
    const z = (y: number) => (y > 300 ? 9 : 3);
    render(<LivingPet ref={ref} pet="fox" level={2} size={70} x={100} y={200} zIndex={z} />);
    const zIndex = () => StyleSheet.flatten(screen.getByTestId(/^living-pet-/).props.style).zIndex;
    expect(zIndex()).toBe(3);
    await act(async () => { await ref.current!.walkTo(140, 360); });
    expect(zIndex()).toBe(9);
    expect(ref.current!.where()).toEqual({ x: 140, y: 360 });
    await act(async () => { await ref.current!.walkTo(140, 250); });
    expect(zIndex()).toBe(3);
  });

  it('a number still works as before', () => {
    render(<LivingPet pet="fox" level={2} size={70} x={100} y={200} zIndex={4} />);
    expect(StyleSheet.flatten(screen.getByTestId(/^living-pet-/).props.style).zIndex).toBe(4);
  });
});

describe('the garden scene', () => {
  const empty = Array.from({ length: 9 }, (_, plot) => ({ plot, empty: true })) as any[];

  it('stands each plot, tree, the fence and the pet by its foot, and only the plots take a finger', () => {
    render(<GardenWorld plots={empty} busy={null} ready={() => false} labelFor={() => ''} onPress={() => {}} top={118} bottom={160} pet={{ id: 'fox', level: 2 }} />);
    const zOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).zIndex as number;
    const plots = empty.map((p) => zOf(`garden-plot-${p.plot}-area`));
    // The same for one row, nearer for each row further down.
    for (const row of [0, 1, 2]) expect(new Set(plots.slice(row * 3, row * 3 + 3)).size).toBe(1);
    expect(plots[0]).toBeLessThan(plots[3]);
    expect(plots[3]).toBeLessThan(plots[6]);
    // At home, on the ground in front of the fence: in front of the fence, behind the first row.
    const pet = screen.getByTestId(/^living-pet-/);
    const petZ = StyleSheet.flatten(pet.props.style).zIndex as number;
    expect(petZ).toBeLessThan(plots[0]);
    expect(petZ).toBeGreaterThan(zOf('garden-fence'));
    expect(petZ).toBeLessThan(100);
    // Nothing standing in the scene takes a tap meant for a plot.
    expect(pet.props.pointerEvents).toBe('none');
    expect(screen.getByTestId('garden-fence').props.pointerEvents).toBe('none');
    for (const sway of screen.getAllByTestId('garden-sway')) expect(sway.props.pointerEvents).toBe('none');
  });

  it("a plant's menu stays over everything in the scene", () => {
    const plots = empty.map((p) => (p.plot === 4 ? { plot: 4, empty: false, item_id: 'seed_daisy', art: 'daisy', stage: 2, stage_count: 5, care: { water: { done: false }, tend: { done: false } } } : p));
    render(<GardenWorld plots={plots} busy={null} selected={4} menu={<></>} ready={() => false} labelFor={() => ''} onPress={() => {}} top={118} bottom={160} pet={{ id: 'fox', level: 2 }} />);
    const zs = [...empty.map((p) => `garden-plot-${p.plot}-area`), 'garden-fence'].map((id) => StyleSheet.flatten(screen.getByTestId(id).props.style).zIndex as number);
    expect(screen.getByTestId('garden-plot-4-selected')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('garden-menu').props.style).zIndex).toBeGreaterThan(Math.max(...zs, StyleSheet.flatten(screen.getByTestId(/^living-pet-/).props.style).zIndex));
  });
});
