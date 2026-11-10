import React, { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Valley } from '../life/Valley';

/** 210 on a small phone, 230 on a large one. */
export const walkSceneHeight = (screenHeight: number) => Math.round(Math.min(230, Math.max(210, screenHeight * 0.27)));

/**
 * The walk on Trang chủ: a window on Khám phá's own valley (life/Valley.tsx), the same pictures, sky, weather and road,
 * and the pet at the same place along it, since both go by when the walk began. The pet holds its place on the left and
 * the land goes by, each layer at the speed its distance gives it; the sky follows the local clock.
 */
export function WalkLandscape({ pet, level, walkedFrom = null, now }: {
  pet: string; level: number; /** When the walk began, on this phone's clock (petSpace.walkStartedAt). */ walkedFrom?: number | null; /** A clock for tests. */ now?: () => Date;
}) {
  const { height: screenHeight } = useWindowDimensions();
  const height = walkSceneHeight(screenHeight);
  const [width, setWidth] = useState(0);
  // Without the walk's own start (a preview), it starts when the card is first shown.
  const shownAt = useRef(Date.now()).current;
  // The valley names the time of day it shows (walk-scene-<period>): one clock for the words and the light.
  return <View style={[styles.scene, { height }]} onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))} testID="walk-card">
    <Valley card width={width} height={height} pet={pet} level={level} status="walking" walkedFrom={walkedFrom ?? shownAt} now={now} />
  </View>;
}

const styles = StyleSheet.create({
  scene: { width: '100%', borderRadius: 22, overflow: 'hidden', marginBottom: 10, backgroundColor: '#CFE6F5' },
});
