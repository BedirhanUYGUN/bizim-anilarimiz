import { memo, useEffect } from "react";
import { type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { useTheme } from "../../context/ThemeContext";

type PulsingHeartProps = {
  size?: number;
  color?: string;
  maxScale?: number;
  style?: ViewStyle;
};

function PulsingHeartInner({
  size = 24,
  color,
  maxScale = 1.12,
  style,
}: PulsingHeartProps) {
  const { colors } = useTheme();
  const heartColor = color ?? colors.primary;
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(
        withSpring(maxScale, { damping: 4, stiffness: 200 }),
        withSpring(1, { damping: 6, stiffness: 150 }),
      ),
      -1,
    );
  }, [scale, maxScale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={[animatedStyle, style]}>
      <Ionicons name="heart" size={size} color={heartColor} />
    </Animated.View>
  );
}

export const PulsingHeart = memo(PulsingHeartInner);
