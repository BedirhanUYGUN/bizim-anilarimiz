import { memo, useEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Svg, Path } from "react-native-svg";

import { useTheme } from "../../context/ThemeContext";

const HEART_PATH =
  "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

type ParticleConfig = {
  angle: number;
  velocity: number;
  spin: number;
  size: number;
  color: string;
};

type HeartParticleProps = {
  config: ParticleConfig;
  duration: number;
  isFirst: boolean;
  onComplete?: () => void;
};

function HeartParticleInner({
  config,
  duration,
  isFirst,
  onComplete,
}: HeartParticleProps) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = 0;
    progress.value = withTiming(1, {
      duration,
      easing: Easing.out(Easing.quad),
    });
  }, [duration, progress]);

  useAnimatedReaction(
    () => progress.value,
    (current) => {
      if (isFirst && current >= 1 && onComplete) {
        runOnJS(onComplete)();
      }
    },
  );

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const tx = config.velocity * Math.cos(config.angle) * p;
    const ty =
      -config.velocity * Math.sin(config.angle) * p + 400 * p * p;
    const rotate = config.spin * p * 2;
    const op = p < 0.7 ? 1 : interpolate(p, [0.7, 1], [1, 0]);
    const sc = interpolate(p, [0, 1], [1, 0.3]);

    return {
      transform: [
        { translateX: tx },
        { translateY: ty },
        { rotate: `${rotate}rad` },
        { scale: sc },
      ],
      opacity: op,
    };
  });

  return (
    <Animated.View style={[styles.particle, animatedStyle]}>
      <Svg
        width={config.size}
        height={config.size}
        viewBox="0 0 24 24"
      >
        <Path d={HEART_PATH} fill={config.color} />
      </Svg>
    </Animated.View>
  );
}

const HeartParticle = memo(HeartParticleInner);

type ConfettiHeartsProps = {
  active: boolean;
  onComplete?: () => void;
  particleCount?: number;
  duration?: number;
  colors?: string[];
};

function generateParticles(
  count: number,
  palette: string[],
): ParticleConfig[] {
  const particles: ParticleConfig[] = [];
  for (let i = 0; i < count; i++) {
    particles.push({
      angle: Math.random() * Math.PI * 2,
      velocity: 150 + Math.random() * 200,
      spin: -4 + Math.random() * 8,
      size: 8 + Math.random() * 8,
      color: palette[i % palette.length],
    });
  }
  return particles;
}

export function ConfettiHearts({
  active,
  onComplete,
  particleCount = 15,
  duration = 2000,
  colors: paletteOverride,
}: ConfettiHeartsProps) {
  const theme = useTheme();
  const defaultPalette = useMemo(
    () => [
      theme.colors.primary,
      theme.colors.accent,
      theme.colors.heartPink,
      "#ffcc99",
    ],
    [theme],
  );
  const palette = paletteOverride ?? defaultPalette;
  const particles = useMemo(
    () => (active ? generateParticles(particleCount, palette) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, particleCount],
  );

  if (!active) return null;

  return (
    <View style={styles.container} pointerEvents="none">
      {particles.map((config, index) => (
        <HeartParticle
          key={index}
          config={config}
          duration={duration}
          isFirst={index === 0}
          onComplete={index === 0 ? onComplete : undefined}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  particle: {
    position: "absolute",
  },
});
