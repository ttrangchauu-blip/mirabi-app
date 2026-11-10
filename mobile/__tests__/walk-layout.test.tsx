import React from 'react';
import { Image } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { walkSceneHeight, WalkLandscape } from '../src/screens/main/WalkLandscape';
import { CARD_HORIZON, cardLayout, ROADS, WILD } from '../src/screens/life/exploreArt';
import { walkStartedAt, type PetSpace } from '../src/screens/main/petSpace';

const noon = () => new Date(2026, 9, 28, 12, 0, 0);

describe('the walk card of Trang chủ', () => {
  test.each([[568, 210], [640, 210], [844, 228], [932, 230], [1334, 230]])('on a screen %i tall it is %i tall', (screen, height) => {
    expect(walkSceneHeight(screen)).toBe(height);
  });

  test('it shows Khám phá\'s own valley: the same pictures', () => {
    render(<WalkLandscape pet="fox" level={2} now={noon} />);
    fireEvent(screen.getByTestId('walk-card'), 'layout', { nativeEvent: { layout: { width: 340 } } });
    const sources = screen.UNSAFE_getAllByType(Image).map((image) => image.props.source);
    expect(sources).toContain(WILD.lands[0].day);
    expect(sources).toContain(WILD.mids[0].day);
    expect(screen.getByTestId('walk-scene-noon')).toBeTruthy();
    expect(screen.getByTestId('walk-pet')).toBeTruthy();
  });

  test.each([[296, 210], [340, 230], [430, 230]])('%i wide: the road low in the card, the pet whole on it, a strip of sky above the hills', (width, height) => {
    const l = cardLayout(width, height);
    const feet = l.top + ROADS[0][0][1] * l.tall;
    expect(feet / height).toBeGreaterThan(0.7);
    expect(feet / height).toBeLessThan(0.9);
    expect(feet - l.pet).toBeGreaterThan(height * 0.25);
    const horizon = l.top + CARD_HORIZON * l.tall;
    expect(horizon / height).toBeGreaterThan(0.12);
    expect(horizon / height).toBeLessThan(0.4);
  });

  test('the card and Khám phá take the start of the walk from the server, so the pet is at the same place on the road in both', () => {
    const space = { status: 'walking', seconds_left: 3000, walk_minutes: 60, return_at: '2026-11-06T11:00:00Z', server_now: '2026-11-06T10:10:00Z', collection: [] } as PetSpace;
    // 50 minutes left of 60: it set out 10 minutes ago, whenever this is asked and whatever the countdown says by then.
    expect(walkStartedAt(space, 1_000_000_000)).toBe(1_000_000_000 - 10 * 60_000);
    expect(walkStartedAt({ ...space, seconds_left: 2990 }, 1_000_000_000)).toBe(1_000_000_000 - 10 * 60_000);
    expect(walkStartedAt({ ...space, status: 'returned' })).toBeNull();
  });
});
