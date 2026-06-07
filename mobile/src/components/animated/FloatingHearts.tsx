import { memo, useEffect, useMemo } from "react";
import { Dimensions, StyleSheet, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { Svg, Path } from "react-native-svg";

import { useTheme } from "../../context/ThemeContext";

const HEART_PATH =
  "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

type HeartConfig = {
  startX: number;
  size: number;
  color: string;
  duration: number;
  initialDelay: number;
};

function generateHeartConfigs(count: number, palette: string[]): HeartConfig[] {
  const configs: HeartConfig[] = [];
  for (let i = 0; i < count; i++) {
    configs.push({
      startX: (0.05 + Math.random() * 0.9) * SCREEN_WIDTH,
      size: 10 + Math.random() * 12,
      color: palette[i % palette.length],
      duration: 6000 + Math.random() * 6000,
      initialDelay: Math.random() * 4000,
    });
  }
  return configs;
}

type HeartParticleProps = {
  config: HeartConfig;
  containerHeight: number;
  maxOpacity: number;
};

function HeartParticleInner({
  config,
  containerHeight,
  maxOpacity,
}: HeartParticleProps) {
  const translateY = useSharedValue(0);

  useEffect(() => {
    translateY.value = 0;
    translateY.value = withDelay(
      config.initialDelay,
      withRepeat(
        withSequence(
          withTiming(-containerHeight, {
            duration: config.duration,
            easing: Easing.linear,
          }),
          withTiming(0, { duration: 0 }),
        ),
        -1,
      ),
    );
  }, [translateY, config.initialDelay, config.duration, containerHeight]);

  const progress = useDerivedValue(() => {
    if (containerHeight === 0) return 0;
    return Math.abs(translateY.value) / containerHeight;
  });

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;

    let opacity: number;
    if (p < 0.2) {
      opacity = interpolate(p, [0, 0.2], [0, maxOpacity]);
    } else if (p > 0.8) {
      opacity = interpolate(p, [0.8, 1], [maxOpacity, 0]);
    } else {
      opacity = maxOpacity;
    }

    return {
      transform: [{ translateY: translateY.value }],
      opacity,
    };
  });

  return (
    <Animated.View
      style={[
        styles.particle,
        { left: config.startX, bottom: 0 },
        animatedStyle,
      ]}
    >
      <Svg width={config.size} height={config.size} viewBox="0 0 24 24">
        <Path d={HEART_PATH} fill={config.color} />
      </Svg>
    </Animated.View>
  );
}

const HeartParticle = memo(HeartParticleInner);

type FloatingHeartsProps = {
  count?: number;
  maxOpacity?: number;
  style?: ViewStyle;
};

function FloatingHeartsInner({
  count = 5,
  maxOpacity = 0.12,
  style,
}: FloatingHeartsProps) {
  const { colors } = useTheme();
  const palette = useMemo(
    () => [colors.primary, colors.heartPink, colors.accent, colors.border],
    [colors],
  );
  const configs = useMemo(() => generateHeartConfigs(count, palette), [count, palette]);

  const containerHeight = useMemo(() => {
    return Dimensions.get("window").height;
  }, []);

  return (
    <Animated.View
      style={[styles.container, style]}
      pointerEvents="none"
    >
      {configs.map((config, index) => (
        <HeartParticle
          key={index}
          config={config}
          containerHeight={containerHeight}
          maxOpacity={maxOpacity}
        />
      ))}
    </Animated.View>
  );
}

export const FloatingHearts = memo(FloatingHeartsInner);

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    overflow: "hidden",
  },
  particle: {
    position: "absolute",
  },
});
