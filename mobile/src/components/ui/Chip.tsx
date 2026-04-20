import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors, radius } from "../../constants/theme";

type Tone = "neutral" | "primary" | "accent" | "success" | "warning";
type Size = "sm" | "md";

type Props = {
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  tone?: Tone;
  size?: Size;
};

const toneMap: Record<Tone, { bg: string; fg: string }> = {
  neutral: { bg: colors.border, fg: colors.text },
  primary: { bg: colors.primary, fg: "#fff" },
  accent: { bg: colors.accent, fg: colors.text },
  success: { bg: "#d1fae5", fg: "#065f46" },
  warning: { bg: "#fef3c7", fg: "#92400e" },
};

const sizeMap: Record<Size, { px: number; py: number; fontSize: number; iconSize: number }> = {
  sm: { px: 8, py: 3, fontSize: 11, iconSize: 11 },
  md: { px: 10, py: 5, fontSize: 13, iconSize: 13 },
};

export function Chip({ label, icon, tone = "neutral", size = "md" }: Props) {
  const { bg, fg } = toneMap[tone];
  const sz = sizeMap[size];

  return (
    <View style={[styles.chip, { backgroundColor: bg, paddingHorizontal: sz.px, paddingVertical: sz.py }]}>
      {icon ? (
        <Ionicons name={icon} size={sz.iconSize} color={fg} />
      ) : null}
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
