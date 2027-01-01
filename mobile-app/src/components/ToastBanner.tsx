import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ASTRA_MOTION, AstraPalette } from '../theme/astraTheme';

interface ToastBannerProps {
  message: string | null;
  type: 'info' | 'success' | 'error';
  palette: AstraPalette;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ message, type, palette }) => {
  const insets = useSafeAreaInsets();
  const [renderedMsg, setRenderedMsg] = useState<string | null>(message);
  const [renderedType, setRenderedType] = useState<'info' | 'success' | 'error'>(type);
  const translateY = useRef(new Animated.Value(-20)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (message) {
      setRenderedMsg(message);
      setRenderedType(type);
      translateY.setValue(-20);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: 0,
          duration: 240,
          easing: ASTRA_MOTION.easeAstra,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (renderedMsg) {
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: -16,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setRenderedMsg(null);
      });
    }
  }, [message, type, opacity, translateY, renderedMsg]);

  if (!renderedMsg) return null;

  const dotColor =
    renderedType === 'success'
      ? palette.okSolid
      : renderedType === 'error'
      ? palette.errSolid
      : palette.textSecondary;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.wrap,
        {
          top: insets.top + 10,
          opacity,
          transform: [{ translateY }],
          backgroundColor: palette.modalSurface,
          borderColor: palette.borderMedium,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <Text style={[styles.text, { color: palette.textPrimary }]} numberOfLines={2}>
        {renderedMsg}
      </Text>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '90%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    zIndex: 950,
    elevation: 10,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  text: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
});
