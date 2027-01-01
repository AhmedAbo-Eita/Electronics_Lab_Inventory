import React, { useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { AstraPalette } from '../theme/astraTheme';

interface StarSpec {
  id: number;
  nx: number;
  ny: number;
  radius: number;
  opacity: number;
}

interface AstraStarfieldProps {
  palette: AstraPalette;
  paused?: boolean;
  replayTrigger?: number;
}

export const AstraStarfield: React.FC<AstraStarfieldProps> = ({ palette }) => {
  const { width, height } = useWindowDimensions();

  const stars = useMemo<StarSpec[]>(() => {
    const count = 28;
    const out: StarSpec[] = [];
    for (let i = 0; i < count; i++) {
      // Deterministic pseudo-random spread for calm, consistent star placement
      const seedA = Math.sin((i + 1) * 12.9898) * 43758.5453;
      const seedB = Math.sin((i + 1) * 78.233) * 24634.6345;
      const seedC = Math.sin((i + 1) * 45.164) * 19341.123;
      const nx = seedA - Math.floor(seedA);
      const ny = seedB - Math.floor(seedB);
      const r = seedC - Math.floor(seedC);
      out.push({
        id: i,
        nx,
        ny,
        radius: 0.75 + r * 0.9,
        opacity: 0.15 + r * 0.27,
      });
    }
    return out;
  }, []);

  if (palette.mode === 'light') {
    return <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.bgSurface }]} pointerEvents="none" />;
  }

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.bgSurface }]} pointerEvents="none">
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        {stars.map((s) => (
          <Circle
            key={s.id}
            cx={s.nx * width}
            cy={s.ny * height}
            r={s.radius}
            fill={palette.starWhite}
            opacity={s.opacity}
          />
        ))}
      </Svg>
    </View>
  );
};
