import { StyleSheet, Text, View, type ViewStyle } from "react-native";
import { type ReactNode } from "react";

import { colors, radius, spacing } from "../../constants/theme";
import { HapticPressable } from "./HapticPressable";

type Tone = "default" | "primary" | "danger";

type Props = {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  tone?: Tone;
  style?: ViewStyle;
};

const titleColor: Record<Tone, string> = {
  default: colors.text,
  primary: colors.primary,
  danger: "#b42318",
};

export function ListRow({ title, subtitle, leading, trailing, onPress, tone = "default", style }: Props) {
  const content = (
    <View style={[styles.row, style]}>
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <View style={styles.center}>
        <Text style={[styles.title, { color: titleColor[tone] }]}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );

  if (onPress) {
    return (
      <HapticPressable onPress={onPress} haptic="light">
        {content}
      </HapticPressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  leading: {
    justifyContent: "center",
    alignItems: "center",
  },
  center: {
    flex: 1,
    gap: 2,
  },
  trailing: {
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
  },
  subtitle: {
    fontSize: 13,
    color: colors.muted,
    lineHeight: 18,
  },
});
