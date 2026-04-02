import { forwardRef, useCallback, useRef } from "react";
import { Animated, Pressable, type PressableProps, type View } from "react-native";
import * as Haptics from "expo-haptics";

type Props = PressableProps & {
  scaleValue?: number;
  haptic?: boolean;
};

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
    ...rest
  },
  ref,
) {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = useCallback(
    (e: any) => {
      if (disabled) return;
      Animated.spring(scale, {
        toValue: scaleValue,
        useNativeDriver: true,
        speed: 50,
        bounciness: 4,
      }).start();
      onPressIn?.(e);
    },
    [scale, scaleValue, disabled, onPressIn],
  );

  const handlePressOut = useCallback(
    (e: any) => {
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        speed: 40,
        bounciness: 6,
      }).start();
      onPressOut?.(e);
    },
    [scale, onPressOut],
  );

  const handlePress = useCallback(
    (e: any) => {
      if (haptic) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      onPress?.(e);
    },
    [haptic, onPress],
  );

  return (
    <Animated.View ref={ref} style={{ transform: [{ scale }] }}>
      <Pressable
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
        style={style}
        disabled={disabled}
        {...rest}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
});
