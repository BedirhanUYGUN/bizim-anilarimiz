import { memo, useEffect, useState } from "react";
import { Text, type TextStyle } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

type AnimatedCounterProps = {
  value: number;
  duration?: number;
  suffix?: string;
  prefix?: string;
  textStyle?: TextStyle;
};

function AnimatedCounterInner({
  value,
  duration = 800,
  suffix,
  prefix,
  textStyle,
}: AnimatedCounterProps) {
  const animatedValue = useSharedValue(0);
  const [displayValue, setDisplayValue] = useState(0);

  useAnimatedReaction(
    () => Math.round(animatedValue.value),
    (current, previous) => {
      if (current !== previous) {
        runOnJS(setDisplayValue)(current);
      }
    },
  );

  useEffect(() => {
    animatedValue.value = 0;
    animatedValue.value = withTiming(value, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
  }, [value, duration, animatedValue]);

  return (
    <Text style={textStyle}>
      {prefix}{displayValue}{suffix}
    </Text>
  );
}

export const AnimatedCounter = memo(AnimatedCounterInner);
