import { useLayoutEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import type { Palette } from "../../constants/theme";
import { animation, radius } from "../../constants/theme";
import { useThemedStyles } from "../../context/ThemeContext";

type Option<T extends string> = {
  label: string;
  value: T;
};

type Props<T extends string> = {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
};

export function SegmentedControl<T extends string>({ options, value, onChange }: Props<T>) {
  const styles = useThemedStyles(makeStyles);
  const [containerWidth, setContainerWidth] = useState(0);
  const segmentWidth = containerWidth > 0 ? (containerWidth - 8) / options.length : 0;
  const activeIndex = options.findIndex((o) => o.value === value);

  const translateX = useSharedValue(0);

  useLayoutEffect(() => {
    if (segmentWidth > 0) {
      translateX.value = withSpring(activeIndex * segmentWidth, animation.spring.quick);
    }
  }, [activeIndex, segmentWidth, translateX]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
    width: segmentWidth,
  }));

  return (
    <View
      style={styles.container}
      onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
      accessibilityRole="tablist"
    >
      <Animated.View style={[styles.indicator, indicatorStyle]} />
      {options.map((option) => (
        <Pressable
          key={option.value}
          style={styles.segment}
          onPress={() => onChange(option.value)}
          accessibilityRole="tab"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: option.value === value }}
        >
          <Text
            style={[
              styles.label,
              option.value === value ? styles.activeLabel : styles.inactiveLabel,
            ]}
          >
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    container: {
      flexDirection: "row",
      backgroundColor: colors.background,
      borderRadius: radius.sm,
      padding: 4,
      position: "relative",
    },
    indicator: {
      position: "absolute",
      top: 4,
      left: 4,
      bottom: 4,
      backgroundColor: colors.surface,
      borderRadius: radius.xs,
      borderWidth: 1,
      borderColor: colors.border,
    },
    segment: {
      flex: 1,
      paddingVertical: 9,
      alignItems: "center",
      zIndex: 1,
    },
    label: {
      fontSize: 14,
      fontWeight: "600",
    },
    activeLabel: {
      color: colors.primary,
    },
    inactiveLabel: {
      color: colors.muted,
    },
  });
};
