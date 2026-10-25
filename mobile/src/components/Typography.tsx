import { Text, type TextProps, type TextStyle } from "react-native";
import { useTheme } from "../context/ThemeContext";

import {
  fontFamily,
  fontSize,
  lineHeight,
  textColors,
} from "../constants/theme";

type DisplaySize = "sm" | "md" | "lg" | "xl";
type BodySize = "xs" | "sm" | "base" | "md";
type TextTone = keyof typeof textColors;

type DisplayProps = TextProps & {
  size?: DisplaySize;
  italic?: boolean;
  tone?: TextTone;
};

type BodyProps = TextProps & {
  size?: BodySize;
  weight?: "regular" | "medium" | "semibold";
  tone?: TextTone;
};

type CaptionProps = TextProps & {
  tone?: TextTone;
  uppercase?: boolean;
};

const displaySizeMap: Record<DisplaySize, number> = {
  sm: fontSize.md,
  md: fontSize.lg,
  lg: fontSize.xl,
  xl: fontSize.xl + 8,
};

const bodySizeMap: Record<BodySize, number> = {
  xs: fontSize.xs,
  sm: fontSize.sm,
  base: fontSize.base,
  md: fontSize.md,
};

export function Display({
  size = "md",
  italic = false,
  tone = "primary",
  style,
  ...rest
}: DisplayProps) {
  const { textColors } = useTheme();
  const fontSizeValue = displaySizeMap[size];
  const familyValue = italic
    ? fontFamily.displayItalic
    : size === "xl" || size === "lg"
      ? fontFamily.displaySemiBold
      : fontFamily.displayRegular;

  const resolvedStyle: TextStyle = {
    fontFamily: familyValue,
    fontSize: fontSizeValue,
    lineHeight: lineHeight.display(fontSizeValue),
    color: textColors[tone],
  };

  return <Text {...rest} style={[resolvedStyle, style]} />;
}

export function Body({
  size = "base",
  weight = "regular",
  tone = "primary",
  style,
  ...rest
}: BodyProps) {
  const { textColors } = useTheme();
  const fontSizeValue = bodySizeMap[size];
  const familyValue =
    weight === "semibold"
      ? fontFamily.uiSemiBold
      : weight === "medium"
        ? fontFamily.uiMedium
        : fontFamily.uiRegular;

  const resolvedStyle: TextStyle = {
    fontFamily: familyValue,
    fontSize: fontSizeValue,
    lineHeight: lineHeight.body(fontSizeValue),
    color: textColors[tone],
  };

  return <Text {...rest} style={[resolvedStyle, style]} />;
}

export function Caption({
  tone = "muted",
  uppercase = false,
  style,
  ...rest
}: CaptionProps) {
  const { textColors } = useTheme();
  const resolvedStyle: TextStyle = {
    fontFamily: fontFamily.uiMedium,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.body(fontSize.xs),
    letterSpacing: uppercase ? 1.2 : 0,
    textTransform: uppercase ? "uppercase" : "none",
    color: textColors[tone],
  };

  return <Text {...rest} style={[resolvedStyle, style]} />;
}
