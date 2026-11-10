import fs from 'fs';
import path from 'path';
import React from 'react';
import { Image, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { markSheetsLoaded, PetArt } from '../src/components/PetArt';
import { PETS } from '../src/pets';
import { hasSprite, petSprite, REST_WINDOW, SPRITE_LAYOUT } from '../src/petSprites';

const stagesOf = (king: string) => ['Lv0_Trung_Pet', 'Lv1_So_Sinh', 'Lv2_Phat_Trien', 'Lv3_Nang_Cao', 'Lv4_Truong_Thanh', 'Lv5_Dai_Than', king];
/** The pets with a drawn sit strip: id, assets folder, its levels. */
const DRAWN = [['cat', 'mist', stagesOf('Lv6_Vua_Suong')], ['bunny', 'electric', stagesOf('Lv6_Vua_Dien')], ['penguin', 'ice', stagesOf('Lv6_Vua_Bang')], ['turtle', 'grass', stagesOf('Lv6_Vua_Co')], ['fox', 'fire', stagesOf('Lv6_Vua_Lua')]] as const;
const DRAWN_IDS = DRAWN.map(([id]) => id) as readonly string[];
const { cols } = SPRITE_LAYOUT.rest;

const imageOf = (name: string) => screen.UNSAFE_root.findAllByType(Image).find((image: any) => new RegExp(`_${name}`).test(JSON.stringify(image.props.source)));
const restImage = () => imageOf('Rest');
const styleOf = (node: any) => StyleSheet.flatten(node.props.style) ?? {};
const windowOf = (size: number) => size + 2 * Math.round((size * (REST_WINDOW - 1)) / 2);
/** The still artwork (the stage's picture, not a strip). */
const stillArt = () => screen.UNSAFE_root.findAllByType(Image).filter((image: any) => !/_(Rest|Idle|Study|Walk)/.test(JSON.stringify(image.props.source)));

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

// First in the file: nothing has marked this sheet as loaded yet.
it('shows the still artwork at the idle size until the sit strip has loaded, then only the strip', () => {
  render(<PetArt pet="bunny" size={66} stage={3} resting />);
  expect(restImage()).toBeDefined();
  expect(stillArt()).toHaveLength(1);
  expect(styleOf(stillArt()[0])).toMatchObject({ width: 66, height: 66 });
  act(() => { fireEvent(restImage()!, 'load'); });
  expect(stillArt()).toHaveLength(0);
});

describe('the strips', () => {
  it('has one for each level of every drawn pet, named after it, and none for the other elements', () => {
    for (const [id, folder, stages] of DRAWN) stages.forEach((name, stage) => {
      expect(JSON.stringify(petSprite(id, stage, 'rest'))).toContain(`${folder}/rest/${name}_Rest`);
    });
    for (const pet of PETS.filter((p) => !DRAWN_IDS.includes(p.id))) for (let stage = 0; stage <= 6; stage++) {
      expect(hasSprite(pet.id, stage, 'rest')).toBe(false);
    }
  });

  it('is 8 frames in a row, within what phones draw, with clear edges so no frame shows a sliver of the next', () => {
    const { PNG } = require('pngjs');
    for (const [, folder, stages] of DRAWN) for (const name of stages) {
      const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, `../assets/pets/${folder}/rest/${name}_Rest.png`)));
      expect([png.width, png.height]).toEqual([2048, 256]);
      const alpha = (x: number, y: number) => png.data[(y * png.width + x) * 4 + 3];
      let onEdges = 0;
      for (let frame = 0; frame < cols; frame++) for (let i = 0; i < 256; i++) {
        const x0 = frame * 256;
        onEdges += alpha(x0, i) + alpha(x0 + 255, i) + alpha(x0 + i, 0) + alpha(x0 + i, 255);
      }
      expect(onEdges).toBe(0);
    }
  });
});

describe('PetArt resting', () => {
  beforeAll(() => { DRAWN_IDS.forEach((id) => markSheetsLoaded([0, 1, 2, 3, 4, 5, 6].map((stage) => petSprite(id, stage, 'rest')!))); });

  it('plays the sit strip in place of the idle, in its wider frame on the same bottom edge and centre', () => {
    render(<PetArt pet="bunny" size={66} stage={3} resting />);
    expect(imageOf('Idle')).toBeUndefined();
    const image = restImage()!;
    const frame = windowOf(66);
    expect(styleOf(image)).toMatchObject({ width: frame * cols, height: frame });
    let layer: any = image.parent; // up from the sheet to the layer that places the wider frame
    while (layer && styleOf(layer).bottom === undefined) layer = layer.parent;
    expect(styleOf(layer)).toMatchObject({ position: 'absolute', left: (66 - frame) / 2, bottom: 0 });
  });

  it('follows the level, and goes back to the idle when the break is over', () => {
    const { rerender } = render(<PetArt pet="bunny" size={66} stage={6} resting />);
    expect(JSON.stringify(restImage()!.props.source)).toMatch(/Lv6_Vua_Dien_Rest/);
    rerender(<PetArt pet="bunny" size={66} stage={6} />);
    expect(restImage()).toBeUndefined();
    expect(imageOf('Idle')).toBeDefined();
  });

  it('keeps the still artwork for a pet without a sit strip, as before', () => {
    const undrawn = PETS.find((p) => !DRAWN_IDS.includes(p.id));
    if (!undrawn) return; // every element has its sit strip: nothing left to fall back
    render(<PetArt pet={undrawn.id} size={66} stage={3} resting />);
    expect(restImage()).toBeUndefined();
    expect(imageOf('Idle')).toBeUndefined();
    expect(stillArt()).toHaveLength(1);
  });

  it('stays still when told to (a crowded room, "reduce motion" in the caller), sit strip or not', () => {
    render(<PetArt pet="bunny" size={66} stage={3} resting still />);
    expect(restImage()).toBeUndefined();
    expect(stillArt()).toHaveLength(1);
  });
});
