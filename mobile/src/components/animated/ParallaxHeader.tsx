import { StyleSheet, type ViewStyle } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";

import { colors } from "../../constants/theme";

type ParallaxHeaderProps = {
  title: string;
  scrollY: SharedValue<number>;
  height?: number;
  style?: ViewStyle;
};

export function ParallaxHeader({
  title,
  scrollY,
  height = 80,
  style,
}: ParallaxHeaderProps) {
  const animatedContainerStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(
          scrollY.value,
          [0, height],
          [0, -height * 0.4],
          Extrapolation.CLAMP,
        ),
      },
    ],
    opacity: interpolate(
      scrollY.value,
      [0, height],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const animatedTextStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: interpolate(
          scrollY.value,
          [0, height * 0.5],
          [1, 0.92],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));

  return (
    <Animated.View
      style={[styles.container, { height }, animatedContainerStyle, style]}
    >
      <Animated.Text style={[styles.title, animatedTextStyle]}>
        {title}
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.text,
    textAlign: "center",
  },
});
