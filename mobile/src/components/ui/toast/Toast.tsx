import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutUp } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../../../constants/theme";
import { elevation, radius, spacing, zIndex } from "../../../constants/theme";
import { useTheme } from "../../../context/ThemeContext";

type Tone = "default" | "success" | "error" | "info";

type ToastItem = {
  id: string;
  tone: Tone;
  title: string;
  description?: string;
};

type Props = ToastItem;

function buildToneConfig(
  t: Palette,
): Record<
  Tone,
  { bg: string; fg: string; icon: React.ComponentProps<typeof Ionicons>["name"] }
> {
  const { colors } = t;
  return {
    default: { bg: colors.text, fg: colors.background, icon: "information-circle" },
    success: { bg: "#065f46", fg: "#fff", icon: "checkmark-circle" },
    error: { bg: "#b42318", fg: "#fff", icon: "alert-circle" },
    info: { bg: colors.secondary, fg: "#fff", icon: "information-circle-outline" },
  };
}

export type { ToastItem };

export function Toast({ tone, title, description }: Props) {
  const palette = useTheme();
  const toneConfig = useMemo(() => buildToneConfig(palette), [palette]);
  const { bg, fg, icon } = toneConfig[tone];

  return (
    <Animated.View
      entering={FadeInDown.springify().damping(16)}
      exiting={FadeOutUp.duration(200)}
      style={[styles.container, { backgroundColor: bg }, elevation.level3]}
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={description ? `${title}. ${description}` : title}
    >
      <Ionicons name={icon} size={20} color={fg} />
      <View style={styles.textCol}>
        <Text style={[styles.title, { color: fg }]}>{title}</Text>
        {description ? (
          <Text style={[styles.description, { color: fg }]}>{description}</Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm + 4,
    borderRadius: radius.sm,
    marginHorizontal: spacing.base,
    marginBottom: spacing.sm,
    zIndex: zIndex.toast,
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 14,
    fontWeight: "700",
  },
  description: {
    fontSize: 13,
    opacity: 0.85,
  },
});
