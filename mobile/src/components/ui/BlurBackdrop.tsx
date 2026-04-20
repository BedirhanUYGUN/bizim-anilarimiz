import { StyleSheet, type ViewStyle } from "react-native";
import { BlurView } from "expo-blur";

type Props = {
  intensity?: number;
  tint?: "light" | "dark";
  style?: ViewStyle;
};

export function BlurBackdrop({ intensity = 40, tint = "dark", style }: Props) {
  return <BlurView intensity={intensity} tint={tint} style={[StyleSheet.absoluteFillObject, style]} />;
}
