import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  LayoutChangeEvent,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ASTRA_MOTION, AstraPalette, MONO_FONT } from '../theme/astraTheme';

export interface SegmentOption {
  key: string;
  label: string;
  badge?: string;
}

interface SegmentedControlProps {
  options: SegmentOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
  palette: AstraPalette;
  compact?: boolean;
}

export const SegmentedControl: React.FC<SegmentedControlProps> = ({
  options,
  selectedKey,
  onSelect,
  palette,
  compact = false,
}) => {
  const [containerWidth, setContainerWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;

  const pad = compact ? 2 : 3;
  const activeIdx = Math.max(0, options.findIndex((o) => o.key === selectedKey));
  const pillWidth = containerWidth > pad * 2 ? (containerWidth - pad * 2) / Math.max(1, options.length) : 0;

  useEffect(() => {
    if (pillWidth <= 0) return;
    Animated.spring(translateX, {
      toValue: activeIdx * pillWidth,
      ...ASTRA_MOTION.springConfig,
      useNativeDriver: true,
    }).start();
  }, [activeIdx, pillWidth, translateX]);

  const onLayout = (e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  };

  return (
    <View
      onLayout={onLayout}
      style={[
        styles.track,
        {
          backgroundColor: palette.navTrackBg,
          borderColor: palette.borderMedium,
          padding: pad,
        },
      ]}
    >
      {pillWidth > 0 && (
        <Animated.View
          style={[
            styles.indicator,
            {
              width: pillWidth,
              backgroundColor: palette.primaryContainer,
              borderColor: palette.pillIndicatorBorder,
              transform: [{ translateX }],
              top: pad,
              bottom: pad,
              left: pad,
            },
          ]}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.key === selectedKey;
        return (
          <TouchableOpacity
            key={opt.key}
            activeOpacity={0.85}
            onPress={() => onSelect(opt.key)}
            style={[styles.btn, { paddingVertical: compact ? 6 : 7 }]}
          >
            <View style={styles.labelRow}>
              <Text
                numberOfLines={1}
                style={[
                  styles.label,
                  {
                    fontSize: compact ? 12 : 13,
                    color: isActive ? palette.onPrimaryContainer : palette.textSecondary,
                    fontWeight: isActive ? '600' : '500',
                  },
                ]}
              >
                {opt.label}
              </Text>
              {opt.badge !== undefined && opt.badge !== '' && (
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: isActive ? palette.textSecondary : palette.textMuted,
                    },
                  ]}
                >
                  {opt.badge}
                </Text>
              )}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    position: 'relative',
    alignItems: 'center',
  },
  indicator: {
    position: 'absolute',
    borderRadius: 999,
    borderWidth: 1,
  },
  btn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    zIndex: 1,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  label: {
    letterSpacing: -0.15,
  },
  badgeText: {
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
    fontWeight: '600',
  },
});
