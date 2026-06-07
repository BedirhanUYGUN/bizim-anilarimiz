import { ActivityIndicator, StyleSheet, Text, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { radius, opacity as opacityTokens } from "../../constants/theme";
import { useTheme } from "../../context/ThemeContext";
import { HapticPressable } from "./HapticPressable";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "warm";
type Size = "sm" | "md" | "lg";

type Props = {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  iconPosition?: "left" | "right";
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: ViewStyle;
};

const sizeStyles = {
  sm: { paddingVertical: 8, paddingHorizontal: 14, fontSize: 13, gap: 6 },
  md: { paddingVertical: 12, paddingHorizontal: 18, fontSize: 15, gap: 8 },
  lg: { paddingVertical: 15, paddingHorizontal: 24, fontSize: 16, gap: 8 },
} as const;

const iconSize: Record<Size, number> = { sm: 15, md: 17, lg: 19 };

export function Button({
  label,
  onPress,
  variant = "primary",
  size = "md",
  icon,
  iconPosition = "left",
  loading = false,
  disabled = false,
  fullWidth = false,
  style,
}: Props) {
  const { buttonTokens } = useTheme();
  const tokens = buttonTokens[variant];
  const sz = sizeStyles[size];
  const isDisabled = disabled || loading;

  const containerStyle: ViewStyle = {
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: sz.paddingVertical,
    paddingHorizontal: sz.paddingHorizontal,
    gap: sz.gap,
    borderWidth: tokens.border !== "transparent" ? 1 : 0,
    borderColor: tokens.border,
    alignSelf: fullWidth ? "stretch" : "flex-start",
    opacity: isDisabled ? opacityTokens.disabled : 1,
  };

  if (variant === "warm") {
    return (
      <HapticPressable
        onPress={onPress}
        disabled={isDisabled}
        haptic="medium"
        style={style}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: isDisabled, busy: loading }}
      >
        <LinearGradient
          colors={[
            buttonTokens.warm.gradientStart ?? buttonTokens.warm.bg,
            buttonTokens.warm.gradientEnd ?? buttonTokens.warm.bg,
          ]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={containerStyle}
        >
          {loading ? (
            <ActivityIndicator size="small" color={tokens.fg} />
          ) : (
            <>
              {icon && iconPosition === "left" ? (
                <Ionicons name={icon} size={iconSize[size]} color={tokens.fg} />
              ) : null}
              <Text style={[styles.label, { fontSize: sz.fontSize, color: tokens.fg }]}>{label}</Text>
              {icon && iconPosition === "right" ? (
                <Ionicons name={icon} size={iconSize[size]} color={tokens.fg} />
              ) : null}
            </>
          )}
        </LinearGradient>
      </HapticPressable>
    );
  }

  return (
    <HapticPressable
      onPress={onPress}
      disabled={isDisabled}
      haptic={variant === "danger" ? "medium" : "light"}
      style={[{ backgroundColor: tokens.bg }, containerStyle, style]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={tokens.fg} />
      ) : (
        <>
          {icon && iconPosition === "left" ? (
            <Ionicons name={icon} size={iconSize[size]} color={tokens.fg} />
          ) : null}
          <Text style={[styles.label, { fontSize: sz.fontSize, color: tokens.fg }]}>{label}</Text>
          {icon && iconPosition === "right" ? (
            <Ionicons name={icon} size={iconSize[size]} color={tokens.fg} />
          ) : null}
        </>
      )}
    </HapticPressable>
  );
}

const styles = StyleSheet.create({
  label: {
    fontWeight: "700",
  },
});

export function FullWidthButton(props: Omit<Props, "fullWidth">) {
  return <Button {...props} fullWidth />;
}
