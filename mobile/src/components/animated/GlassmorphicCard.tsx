import { PropsWithChildren, useEffect, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  type ColorValue,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";

import { shadows } from "../../constants/theme";
import { useTheme } from "../../context/ThemeContext";

type GlassmorphicCardProps = PropsWithChildren<{
  title: string;
  eyebrow?: string;
  variant?: "default" | "hero";
  animated?: boolean;
  delay?: number;
  style?: ViewStyle;
}>;

const HERO_SHADOW_OPACITY = 0.1;

export function GlassmorphicCard({
  title,
  eyebrow,
  variant = "default",
  animated = true,
  delay = 0,
  style,
  children,
}: GlassmorphicCardProps) {
  const scale = useSharedValue(animated ? 0.95 : 1);
  const opacity = useSharedValue(animated ? 0 : 1);

  useEffect(() => {
    if (!animated) return;
    opacity.value = withDelay(delay, withTiming(1, { duration: 400 }));
    scale.value = withDelay(
      delay,
      withSpring(1, { damping: 12, stiffness: 100 }),
    );
  }, [animated, delay, opacity, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  const { colors, glass } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: glass.background,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: glass.border,
          padding: 18,
          gap: 10,
          overflow: "hidden",
        },
        heroCard: {
          backgroundColor: glass.heroBackground,
        },
        gradient: {
          ...StyleSheet.absoluteFillObject,
          borderRadius: 24,
        },
        eyebrow: {
          color: colors.primary,
          fontSize: 12,
          fontWeight: "700",
          textTransform: "uppercase",
          letterSpacing: 1,
        },
        title: {
          color: colors.text,
          fontSize: 22,
          fontWeight: "700",
        },
        content: {
          gap: 10,
        },
      }),
    [colors, glass],
  );

  const isHero = variant === "hero";

  return (
    <Animated.View
      style={[
        styles.card,
        isHero ? styles.heroCard : null,
        shadows.card,
        isHero ? { shadowOpacity: HERO_SHADOW_OPACITY } : null,
        style,
        animatedStyle,
      ]}
    >
      <LinearGradient
        colors={glass.gradientOverlay as readonly [ColorValue, ColorValue]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.gradient}
      />
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.title}>{title}</Text>
      <View style={styles.content}>{children}</View>
    </Animated.View>
  );
}
