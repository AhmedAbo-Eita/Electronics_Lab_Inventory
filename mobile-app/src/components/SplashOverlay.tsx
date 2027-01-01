import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';
import { ASTRA_MOTION, AstraPalette } from '../theme/astraTheme';

interface SplashOverlayProps {
  visible: boolean;
  palette: AstraPalette;
  statusText?: string;
}

export const SplashOverlay: React.FC<SplashOverlayProps> = ({
  visible,
  palette,
  statusText = 'Initializing components & database...',
}) => {
  const [shouldRender, setShouldRender] = useState(visible);
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const scale = useRef(new Animated.Value(0.96)).current;
  const barPos = useRef(new Animated.Value(-80)).current;

  useEffect(() => {
    Animated.timing(scale, {
      toValue: 1,
      duration: 360,
      easing: ASTRA_MOTION.easeAstra,
      useNativeDriver: true,
    }).start();

    const loop = Animated.loop(
      Animated.timing(barPos, {
        toValue: 200,
        duration: 1150,
        easing: ASTRA_MOTION.easeAstra,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [barPos, scale]);

  useEffect(() => {
    if (visible) {
      setShouldRender(true);
      opacity.setValue(1);
    } else {
      Animated.timing(opacity, {
        toValue: 0,
        duration: 320,
        easing: ASTRA_MOTION.easeAstraFade,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setShouldRender(false);
      });
    }
  }, [visible, opacity]);

  if (!shouldRender) return null;

  const logoSource =
    palette.mode === 'dark'
      ? require('../../assets/appLogo_dark.png')
      : require('../../assets/appLogo.png');

  return (
    <Animated.View
      style={[
        styles.overlay,
        {
          opacity,
          backgroundColor: palette.mode === 'dark' ? 'rgba(0,0,0,0.95)' : 'rgba(247,247,245,0.96)',
        },
      ]}
    >
      <Animated.View style={[styles.card, { transform: [{ scale }] }]}>
        <Image source={logoSource} style={styles.logo} resizeMode="contain" />
        <View style={[styles.track, { backgroundColor: palette.borderSubtle }]}>
          <Animated.View
            style={[
              styles.bar,
              {
                backgroundColor: palette.primary,
                transform: [{ translateX: barPos }],
              },
            ]}
          />
        </View>
        <Text style={[styles.status, { color: palette.textSecondary }]}>{statusText}</Text>
      </Animated.View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    alignItems: 'center',
    gap: 18,
    paddingHorizontal: 24,
  },
  logo: {
    width: 210,
    height: 68,
  },
  track: {
    width: 200,
    height: 2,
    borderRadius: 99,
    overflow: 'hidden',
  },
  bar: {
    width: 80,
    height: 2,
    borderRadius: 99,
  },
  status: {
    fontSize: 12.5,
    fontWeight: '500',
  },
});
