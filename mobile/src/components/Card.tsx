import { type PropsWithChildren } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { colors, radius, shadows, spacing } from "../constants/theme";

type CardVariant = "flat" | "elevated" | "bordered";
type CardSize = "sm" | "md" | "lg";

type CardProps = PropsWithChildren<{
  variant?: CardVariant;
  size?: CardSize;
  style?: StyleProp<ViewStyle>;
}>;

const sizeStyles: Record<CardSize, ViewStyle> = {
  sm: { padding: spacing.md, borderRadius: radius.sm },
  md: { padding: spacing.base, borderRadius: radius.md },
  lg: { padding: spacing.lg, borderRadius: radius.lg },
};

export function Card({
  variant = "flat",
  size = "md",
  style,
  children,
}: CardProps) {
  return (
    <View
      style={[
        styles.base,
        sizeStyles[size],
        variant === "elevated" && shadows.soft,
        variant === "bordered" && styles.bordered,
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
  },
  bordered: {
    borderWidth: 1,
    borderColor: colors.border,
  },
});
