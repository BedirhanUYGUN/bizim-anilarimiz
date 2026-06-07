import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../constants/theme";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { AnimatedPressable } from "./AnimatedPressable";
import { PulsingHeart } from "./animated/PulsingHeart";

type Props = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
};

export function EmptyState({ icon, title, description, actionLabel, onAction }: Props) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  return (
    <Animated.View
      entering={FadeIn.duration(400)}
      style={styles.container}
      accessibilityRole="summary"
    >
      <View style={styles.iconCircle}>
        <Ionicons name={icon} size={40} color={colors.primary} />
        <PulsingHeart size={14} style={styles.miniHeart} />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.description}>{description}</Text>
      {actionLabel && onAction ? (
        <AnimatedPressable
          style={styles.actionButton}
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <Text style={styles.actionLabel}>{actionLabel}</Text>
        </AnimatedPressable>
      ) : null}
    </Animated.View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    container: {
      alignItems: "center",
      paddingVertical: 32,
      paddingHorizontal: 24,
      gap: 10,
    },
    iconCircle: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: colors.errorLight,
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 4,
    },
    miniHeart: {
      position: "absolute",
      top: -2,
      right: -2,
    },
    title: {
      color: colors.text,
      fontSize: 18,
      fontWeight: "700",
      textAlign: "center",
    },
    description: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 22,
      textAlign: "center",
    },
    actionButton: {
      backgroundColor: colors.primary,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 24,
      marginTop: 6,
    },
    actionLabel: {
      color: "#fff",
      fontWeight: "700",
      fontSize: 15,
    },
  });
};
