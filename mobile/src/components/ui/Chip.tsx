import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../../constants/theme";
import { radius } from "../../constants/theme";
import { useTheme } from "../../context/ThemeContext";

type Tone = "neutral" | "primary" | "accent" | "success" | "warning";
type Size = "sm" | "md";

type Props = {
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  tone?: Tone;
  size?: Size;
};

const sizeMap: Record<Size, { px: number; py: number; fontSize: number; iconSize: number }> = {
  sm: { px: 8, py: 3, fontSize: 11, iconSize: 11 },
  md: { px: 10, py: 5, fontSize: 13, iconSize: 13 },
};

function buildToneMap(t: Palette): Record<Tone, { bg: string; fg: string }> {
  const { colors } = t;
  return {
    neutral: { bg: colors.border, fg: colors.text },
    primary: { bg: colors.primary, fg: "#fff" },
    accent: { bg: colors.accent, fg: colors.text },
    success: { bg: "#d1fae5", fg: "#065f46" },
    warning: { bg: "#fef3c7", fg: "#92400e" },
  };
}

export function Chip({ label, icon, tone = "neutral", size = "md" }: Props) {
  const palette = useTheme();
  const toneMap = useMemo(() => buildToneMap(palette), [palette]);
  const { bg, fg } = toneMap[tone];
  const sz = sizeMap[size];

  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: bg, paddingHorizontal: sz.px, paddingVertical: sz.py },
      ]}
    >
      {icon ? <Ionicons name={icon} size={sz.iconSize} color={fg} /> : null}
      <Text style={[styles.label, { color: fg, fontSize: sz.fontSize }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: radius.pill,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
  },
  label: {
    fontWeight: "700",
  },
});
