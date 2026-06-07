import { forwardRef, useCallback, type ReactNode } from "react";
import { Pressable, type GestureResponderEvent, type PressableProps, type View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import * as Haptics from "expo-haptics";

type HapticType = "light" | "medium" | "success";

type Props = PressableProps & {
  haptic?: HapticType;
  scale?: number;
  children?: ReactNode;
};

const AnimatedPressableBase = Animated.createAnimatedComponent(Pressable);

function triggerHaptic(type: HapticType) {
  switch (type) {
    case "light":
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      break;
    case "medium":
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      break;
    case "success":
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      break;
  }
}

export const HapticPressable = forwardRef<View, Props>(function HapticPressable(
  {
    haptic = "light",
    scale = 0.97,
    disabled,
    onPressIn,
    onPressOut,
    onPress,
    style,
    children,
    accessibilityRole = "button",
    ...rest
  },
  ref,
) {
  const scaleVal = useSharedValue(1);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scaleVal.value }],
  }));

  const handlePressIn = useCallback(
    (e: GestureResponderEvent) => {
      if (disabled) return;
      scaleVal.value = withSpring(scale, { damping: 15, stiffness: 400 });
      onPressIn?.(e);
    },
    [scaleVal, scale, disabled, onPressIn],
  );

  const handlePressOut = useCallback(
    (e: GestureResponderEvent) => {
      scaleVal.value = withSpring(1, { damping: 12, stiffness: 300 });
      onPressOut?.(e);
    },
    [scaleVal, onPressOut],
  );

  const handlePress = useCallback(
    (e: GestureResponderEvent) => {
      triggerHaptic(haptic);
      onPress?.(e);
    },
    [haptic, onPress],
  );

  return (
    <AnimatedPressableBase
      ref={ref as never}
      style={[style, animStyle]}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      accessibilityRole={accessibilityRole}
      {...rest}
    >
      {children}
    </AnimatedPressableBase>
  );
});
