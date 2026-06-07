import { type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../../constants/theme";
import { hitSlop, radius, opacity as opacityTokens } from "../../constants/theme";
import { useTheme } from "../../context/ThemeContext";
import { HapticPressable } from "./HapticPressable";

type Size = "sm" | "md" | "lg";
type Variant = "filled" | "ghost" | "tinted";
type Tone = "primary" | "neutral" | "danger";

type Props = {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  size?: Size;
  variant?: Variant;
  tone?: Tone;
  onPress?: () => void;
  disabled?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

const containerSize: Record<Size, number> = { sm: 36, md: 44, lg: 52 };
const iconSize: Record<Size, number> = { sm: 16, md: 20, lg: 24 };

function resolveColors(palette: Palette, variant: Variant, tone: Tone) {
  const { colors } = palette;
  if (variant === "filled") {
    if (tone === "primary") return { bg: colors.primary, fg: "#fff", border: "transparent" };
    if (tone === "danger")
      return { bg: colors.errorLight, fg: "#b42318", border: colors.errorBorder };
    return { bg: colors.secondary, fg: "#fff", border: "transparent" };
  }
  if (variant === "tinted") {
    if (tone === "primary")
      return { bg: palette.stateColors.hover, fg: colors.primary, border: "transparent" };
    if (tone === "danger")
      return { bg: colors.errorLight, fg: "#b42318", border: "transparent" };
    return { bg: palette.stateColors.hover, fg: colors.secondary, border: "transparent" };
  }
  if (tone === "primary") return { bg: "transparent", fg: colors.primary, border: "transparent" };
  if (tone === "danger") return { bg: "transparent", fg: "#b42318", border: "transparent" };
  return { bg: "transparent", fg: colors.muted, border: "transparent" };
}

export function IconButton({
  icon,
  size = "md",
  variant = "ghost",
  tone = "primary",
  onPress,
  disabled = false,
  style,
  accessibilityLabel,
  accessibilityHint,
}: Props) {
  const palette = useTheme();
  const dim = containerSize[size];
  const iSize = iconSize[size];
  const { bg, fg, border } = resolveColors(palette, variant, tone);

  const containerStyle: ViewStyle = {
    width: dim,
    height: dim,
    borderRadius: radius.sm,
    backgroundColor: bg,
    borderWidth: border !== "transparent" ? 1 : 0,
    borderColor: border,
    alignItems: "center",
    justifyContent: "center",
    opacity: disabled ? opacityTokens.disabled : 1,
  };

  return (
    <HapticPressable
      onPress={onPress}
      disabled={disabled}
      haptic="light"
      hitSlop={
        dim < 44
          ? { top: hitSlop.sm, bottom: hitSlop.sm, left: hitSlop.sm, right: hitSlop.sm }
          : undefined
      }
      style={[containerStyle, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={iSize} color={fg} />
    </HapticPressable>
  );
}
