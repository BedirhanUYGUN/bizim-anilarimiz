import { type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors, hitSlop, radius, opacity as opacityTokens } from "../../constants/theme";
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
};

const containerSize: Record<Size, number> = { sm: 36, md: 44, lg: 52 };
const iconSize: Record<Size, number> = { sm: 16, md: 20, lg: 24 };

function resolveColors(variant: Variant, tone: Tone) {
  if (variant === "filled") {
    if (tone === "primary") return { bg: colors.primary, fg: "#fff", border: "transparent" };
    if (tone === "danger") return { bg: colors.errorLight, fg: "#b42318", border: colors.errorBorder };
    return { bg: colors.secondary, fg: "#fff", border: "transparent" };
  }
  if (variant === "tinted") {
    if (tone === "primary") return { bg: "rgba(217,102,102,0.12)", fg: colors.primary, border: "transparent" };
    if (tone === "danger") return { bg: colors.errorLight, fg: "#b42318", border: "transparent" };
    return { bg: "rgba(41,68,91,0.1)", fg: colors.secondary, border: "transparent" };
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
}: Props) {
  const dim = containerSize[size];
  const iSize = iconSize[size];
  const { bg, fg, border } = resolveColors(variant, tone);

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
      hitSlop={dim < 44 ? { top: hitSlop.sm, bottom: hitSlop.sm, left: hitSlop.sm, right: hitSlop.sm } : undefined}
      style={[containerStyle, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={iSize} color={fg} />
    </HapticPressable>
  );
}
