import React from 'react';
import { Image, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { walkSceneHeight, WalkLandscape } from '../src/screens/main/WalkLandscape';

const noon = () => new Date(2026, 9, 28, 12, 0, 0);

describe('the walk scene', () => {
  test('on the whole screen of Khám phá the land keeps its shape, and the meadow goes on under it to the bottom edge, never a flat colour', () => {
    for (const [height, cover] of [[568, 568], [844, 900], [932, 932]]) {
      const view = render(<WalkLandscape pet="fox" level={2} now={noon} walking={false} full={{ height, above: 300, cover }} />);
      const root = screen.getByTestId('walk-scene-noon');
      expect(StyleSheet.flatten(root.props.style).height).toBe(cover);
      const styles = screen.UNSAFE_getAllByType(Image).map((image) => ({ src: image.props.source, ...StyleSheet.flatten(image.props.style) }));
      const land = styles.filter((st) => Math.abs(st.width / st.height - 3) < 0.05);
      expect(land.length).toBeGreaterThan(0);
      const landBottom = land[0].top + land[0].height;
      // The meadow starts where the land ends and reaches past the bottom of the space.
      const meadow = screen.getByTestId('walk-meadow');
      const pictures = styles.filter((st) => Math.abs(st.top - landBottom) < 1 && Math.abs(st.width / st.height - 3) >= 0.05);
      expect(meadow).toBeTruthy();
      expect(pictures.length).toBeGreaterThan(0);
      for (const st of pictures) expect(st.top + st.height).toBeGreaterThanOrEqual(cover);
      // The pet's feet stand on the land, 300 points over the window's bottom, however much taller the space is drawn.
      const feetFromTop = cover - StyleSheet.flatten(screen.getByTestId('walk-pet').props.style).bottom;
      expect(feetFromTop).toBeCloseTo(height - 300, 0);
      expect(feetFromTop).toBeGreaterThan(land[0].top + land[0].height * 0.85);
      expect(feetFromTop).toBeLessThan(landBottom);
      view.unmount();
    }
  });

  test.each([[568, 210], [640, 210], [844, 228], [932, 230], [1334, 230]])('on a screen %i tall it is %i tall', (screen, height) => {
    expect(walkSceneHeight(screen)).toBe(height);
  });

  function scene() {
    render(<WalkLandscape pet="fox" level={2} now={noon} />);
    const root = screen.getByTestId('walk-scene-noon');
    fireEvent(root, 'layout', { nativeEvent: { layout: { width: 296 } } });
    return StyleSheet.flatten(root.props.style).height as number;
  }

  test('a taller scene shows more sky: the land keeps the 3:1 shape of its picture and stands on the bottom edge', () => {
    const height = scene();
    const land = screen.UNSAFE_getAllByType(Image).map((image) => StyleSheet.flatten(image.props.style)).filter((style) => style.height > 100);
    expect(land.length).toBeGreaterThan(0);
    for (const style of land) {
      expect(style.width / style.height).toBeCloseTo(3, 1);
      expect(style.top + style.height).toBe(height);
      expect(style.top / height).toBeGreaterThan(0.3); // only empty sky above the picture
    }
  });

  test('the pet is whole and in the lower part of the scene', () => {
    const height = scene();
    const { bottom } = StyleSheet.flatten(screen.getByTestId('walk-pet').props.style);
    const [top, foot] = [height - bottom - 76, height - bottom];
    expect(top).toBeGreaterThan(height * 0.55);
    expect(foot).toBeLessThan(height);
  });
});
