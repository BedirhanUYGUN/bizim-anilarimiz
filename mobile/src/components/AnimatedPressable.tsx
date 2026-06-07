import { forwardRef, useCallback } from "react";
import { type GestureResponderEvent, Pressable, type PressableProps, type View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import * as Haptics from "expo-haptics";

type Props = PressableProps & {
  scaleValue?: number;
  haptic?: boolean;
};

const AnimatedPressableBase = Animated.createAnimatedComponent(Pressable);

export const AnimatedPressable = forwardRef<View, Props>(function AnimatedPressable(
  {
    style,
    scaleValue = 0.96,
    haptic = true,
    disabled,
    onPressIn,
    onPressOut,
    onPress,
    children,
    accessibilityRole = "button",
    ...rest
  },
  ref,
) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = useCallback(
    (e: GestureResponderEvent) => {
      if (disabled) return;
      scale.value = withSpring(scaleValue, { damping: 15, stiffness: 400 });
      onPressIn?.(e);
    },
    [scale, scaleValue, disabled, onPressIn],
  );

  const handlePressOut = useCallback(
    (e: GestureResponderEvent) => {
      scale.value = withSpring(1, { damping: 12, stiffness: 300 });
      onPressOut?.(e);
    },
    [scale, onPressOut],
  );

  const handlePress = useCallback(
    (e: GestureResponderEvent) => {
      if (haptic) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      onPress?.(e);
    },
    [haptic, onPress],
  );

  return (
    <AnimatedPressableBase
      ref={ref as never}
      style={[style, animatedStyle]}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      {...rest}
    >
      {children}
    </AnimatedPressableBase>
  );
});
