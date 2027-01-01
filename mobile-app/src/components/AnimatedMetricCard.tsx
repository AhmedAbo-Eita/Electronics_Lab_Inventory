import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AstraPalette, MONO_FONT } from '../theme/astraTheme';

export interface MetricSummaryItem {
  key: string;
  label: string;
  value: number;
  isCurrency?: boolean;
  textOverride?: string;
  valueColor?: string;
  active?: boolean;
  onPress?: () => void;
}

interface MetricSummaryStripProps {
  items: MetricSummaryItem[];
  palette: AstraPalette;
}

const MetricValueText: React.FC<{
  value: number;
  isCurrency?: boolean;
  textOverride?: string;
  color: string;
}> = ({ value, isCurrency = false, textOverride, color }) => {
  const [displayVal, setDisplayVal] = useState<number>(value);
  const prevRef = useRef<number>(value);

  useEffect(() => {
    if (textOverride !== undefined) return;
    const startVal = prevRef.current;
    const endVal = value;
    if (startVal === endVal) {
      setDisplayVal(endVal);
      return;
    }

    const duration = 320;
    const startTime = Date.now();
    let rafId: number;

    const tick = () => {
      const progress = Math.min(1, (Date.now() - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayVal(startVal + (endVal - startVal) * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = endVal;
        setDisplayVal(endVal);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, textOverride]);

  const formatted =
    textOverride !== undefined
      ? textOverride
      : isCurrency
      ? `$${displayVal >= 1000 ? Math.round(displayVal).toLocaleString() : displayVal.toFixed(0)}`
      : Math.round(displayVal).toLocaleString();

  return (
    <Text style={[styles.metricValue, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
      {formatted}
    </Text>
  );
};

export const MetricSummaryStrip: React.FC<MetricSummaryStripProps> = ({ items, palette }) => {
  return (
    <View
      style={[
        styles.stripCard,
        {
          backgroundColor: palette.bgContainer,
          borderColor: palette.borderSubtle,
        },
      ]}
    >
      {items.map((item, idx) => {
        const Content = (
          <View style={styles.cellInner}>
            <Text style={[styles.metricLabel, { color: palette.textSecondary }]} numberOfLines={1}>
              {item.label}
            </Text>
            <MetricValueText
              value={item.value}
              isCurrency={item.isCurrency}
              textOverride={item.textOverride}
              color={item.valueColor || palette.textPrimary}
            />
            {item.active && <View style={[styles.activeBar, { backgroundColor: palette.primary }]} />}
          </View>
        );

        return (
          <React.Fragment key={item.key}>
            {idx > 0 && <View style={[styles.divider, { backgroundColor: palette.borderSubtle }]} />}
            {item.onPress ? (
              <TouchableOpacity activeOpacity={0.75} onPress={item.onPress} style={styles.cell}>
                {Content}
              </TouchableOpacity>
            ) : (
              <View style={styles.cell}>{Content}</View>
            )}
          </React.Fragment>
        );
      })}
    </View>
  );
};

interface AnimatedMetricCardProps {
  title: string;
  value: number;
  isCurrency?: boolean;
  textOverride?: string;
  dotColor?: string;
  palette: AstraPalette;
  active?: boolean;
  onPress?: () => void;
  valueColor?: string;
}

export const AnimatedMetricCard: React.FC<AnimatedMetricCardProps> = ({
  title,
  value,
  isCurrency = false,
  textOverride,
  palette,
  active = false,
  onPress,
  valueColor,
}) => (
  <TouchableOpacity
    activeOpacity={0.8}
    onPress={onPress}
    style={[
      styles.singleCard,
      {
        backgroundColor: palette.bgContainer,
        borderColor: active ? palette.borderStrong : palette.borderSubtle,
      },
    ]}
  >
    <Text style={[styles.metricLabel, { color: palette.textSecondary }]} numberOfLines={1}>
      {title}
    </Text>
    <MetricValueText
      value={value}
      isCurrency={isCurrency}
      textOverride={textOverride}
      color={valueColor || palette.textPrimary}
    />
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  stripCard: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cell: {
    flex: 1,
    position: 'relative',
  },
  cellInner: {
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 8,
  },
  metricLabel: {
    fontSize: 9.5,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  metricValue: {
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    fontSize: 15.5,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  activeBar: {
    position: 'absolute',
    bottom: 0,
    left: 14,
    right: 14,
    height: 2,
    borderRadius: 1,
  },
  singleCard: {
    minWidth: 104,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    gap: 2,
  },
});
