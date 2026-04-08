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

import { colors } from "../../constants/theme";

type PulsingHeartProps = {
  size?: number;
  color?: string;
  maxScale?: number;
  style?: ViewStyle;
};

function PulsingHeartInner({
  size = 24,
  color = colors.primary,
  maxScale = 1.12,
  style,
}: PulsingHeartProps) {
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
      <Ionicons name="heart" size={size} color={color} />
    </Animated.View>
  );
}

export const PulsingHeart = memo(PulsingHeartInner);
