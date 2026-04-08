import { useEffect } from "react";
import { Dimensions, StyleSheet, View, type DimensionValue, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";

import { colors } from "../../constants/theme";

type SkeletonVariant = "text" | "card" | "circle" | "timeline-card";

type SkeletonLoaderProps = {
  variant: SkeletonVariant;
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  count?: number;
  style?: ViewStyle;
};

const SCREEN_WIDTH = Dimensions.get("window").width;

const TIMELINE_CENTER_WIDTH = 32;
const DOT_SIZE = 24;
const LINE_WIDTH = 2;
const CARD_HEIGHT = 180;
const CARD_RADIUS = 18;

function ShimmerOverlay({ elementWidth }: { elementWidth: number }) {
  const shimmerX = useSharedValue(0);
  const gradientWidth = Math.round(elementWidth * 0.4);

  useEffect(() => {
    shimmerX.value = 0;
    shimmerX.value = withRepeat(
      withTiming(1, { duration: 1200, easing: Easing.linear }),
      -1,
    );
  }, [shimmerX]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: interpolate(
          shimmerX.value,
          [0, 1],
          [-elementWidth, elementWidth],
        ),
      },
    ],
  }));

  return (
    <Animated.View style={[styles.shimmerContainer, animatedStyle]}>
      <LinearGradient
        colors={["transparent", "rgba(255,253,251,0.5)", "transparent"]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={{ width: gradientWidth, height: "100%" }}
      />
    </Animated.View>
  );
}

function SkeletonShape({
  width: shapeWidth,
  height: shapeHeight,
  borderRadius: shapeBorderRadius,
  style: shapeStyle,
}: {
  width: DimensionValue;
  height: number;
  borderRadius: number;
  style?: ViewStyle;
}) {
  const numericWidth =
    typeof shapeWidth === "number" ? shapeWidth : SCREEN_WIDTH - 40;

  return (
    <View
      style={[
        styles.shape,
        {
          width: shapeWidth,
          height: shapeHeight,
          borderRadius: shapeBorderRadius,
        },
        shapeStyle,
      ]}
    >
      <ShimmerOverlay elementWidth={numericWidth} />
    </View>
  );
}

function TextVariant({
  count,
  width,
}: {
  count: number;
  width: DimensionValue;
}) {
  const resolvedWidth = width ?? "100%";
  const lines = Array.from({ length: count }, (_, i) => i);

  return (
    <View style={styles.textContainer}>
      {lines.map((i) => (
        <SkeletonShape
          key={i}
          width={i === count - 1 ? "60%" : resolvedWidth}
          height={14}
          borderRadius={7}
        />
      ))}
    </View>
  );
}

function TimelineCardVariant() {
  const cardSideWidth = (SCREEN_WIDTH - 40 - TIMELINE_CENTER_WIDTH) * 0.66;

  return (
    <View style={styles.timelineRow}>
      <View style={styles.timelineCardSide}>
        <SkeletonShape
          width={cardSideWidth}
          height={CARD_HEIGHT}
          borderRadius={CARD_RADIUS}
        />
      </View>
      <View style={styles.timelineCenter}>
        <View style={styles.timelineLine} />
        <View style={styles.timelineDot} />
        <View style={styles.timelineLine} />
      </View>
      <View style={styles.timelineEmptySide} />
    </View>
  );
}

export function SkeletonLoader({
  variant,
  width,
  height,
  borderRadius,
  count = 3,
  style,
}: SkeletonLoaderProps) {
  if (variant === "text") {
    return (
      <View style={style}>
        <TextVariant count={count} width={width ?? "100%"} />
      </View>
    );
  }

  if (variant === "card") {
    return (
      <View style={style}>
        <SkeletonShape
          width={width ?? "100%"}
          height={height ?? 160}
          borderRadius={borderRadius ?? 24}
        />
      </View>
    );
  }

  if (variant === "circle") {
    const size = height ?? 48;
    return (
      <View style={style}>
        <SkeletonShape
          width={size}
          height={size}
          borderRadius={borderRadius ?? size / 2}
        />
      </View>
    );
  }

  if (variant === "timeline-card") {
    return (
      <View style={style}>
        <TimelineCardVariant />
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  shape: {
    backgroundColor: colors.border,
    overflow: "hidden",
  },
  shimmerContainer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: "200%",
    flexDirection: "row",
    alignItems: "center",
  },
  textContainer: {
    gap: 10,
  },
  timelineRow: {
    flexDirection: "row",
    minHeight: CARD_HEIGHT + 16,
  },
  timelineCardSide: {
    flex: 2,
    justifyContent: "center",
    alignItems: "flex-end",
    paddingRight: 10,
  },
  timelineEmptySide: {
    flex: 1,
  },
  timelineCenter: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
  },
  timelineLine: {
    flex: 1,
    width: LINE_WIDTH,
    backgroundColor: colors.border,
  },
  timelineDot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    backgroundColor: colors.border,
    borderWidth: 3,
    borderColor: colors.background,
  },
});
