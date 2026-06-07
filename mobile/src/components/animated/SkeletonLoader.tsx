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

import type { Palette } from "../../constants/theme";
import { radius, spacing } from "../../constants/theme";
import { useThemedStyles } from "../../context/ThemeContext";

type SkeletonVariant = "text" | "card" | "circle" | "timeline-card" | "timeline-spine";

type SkeletonLoaderProps = {
  variant: SkeletonVariant;
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  count?: number;
  side?: "left" | "right";
  style?: ViewStyle;
};

const SCREEN_WIDTH = Dimensions.get("window").width;

const TIMELINE_CENTER_WIDTH = 32;
const LEGACY_DOT_SIZE = 24;
const LEGACY_LINE_WIDTH = 2;
const LEGACY_CARD_HEIGHT = 180;
const LEGACY_CARD_RADIUS = 18;

const SPINE_NODE_SIZE = 10;

function ShimmerOverlay({ elementWidth }: { elementWidth: number }) {
  const styles = useThemedStyles(makeStyles);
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
        colors={["transparent", "rgba(255,255,255,0.18)", "transparent"]}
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
  const styles = useThemedStyles(makeStyles);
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
  const styles = useThemedStyles(makeStyles);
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
  const styles = useThemedStyles(makeStyles);
  const cardSideWidth = (SCREEN_WIDTH - 40 - TIMELINE_CENTER_WIDTH) * 0.66;

  return (
    <View style={styles.timelineLegacyRow}>
      <View style={styles.timelineLegacyCardSide}>
        <SkeletonShape
          width={cardSideWidth}
          height={LEGACY_CARD_HEIGHT}
          borderRadius={LEGACY_CARD_RADIUS}
        />
      </View>
      <View style={styles.timelineLegacyCenter}>
        <View style={styles.timelineLegacyLine} />
        <View style={styles.timelineLegacyDot} />
        <View style={styles.timelineLegacyLine} />
      </View>
      <View style={styles.timelineLegacyEmptySide} />
    </View>
  );
}

function TimelineSpineVariant({ side }: { side: "left" | "right" }) {
  const styles = useThemedStyles(makeStyles);
  const isLeft = side === "left";
  // Match feed.tsx .timeline outer paddingHorizontal + TimelineCard col paddingHorizontal
  const OUTER_PADDING = spacing.sm * 2;
  const COL_PADDING = spacing.sm * 2;
  const sideWidth =
    (SCREEN_WIDTH - OUTER_PADDING - TIMELINE_CENTER_WIDTH) / 2 - COL_PADDING;
  const cardHeight = Math.round(sideWidth * (4 / 3));

  const cardCol = (
    <View style={styles.spineCardWrapper}>
      <SkeletonShape
        width={sideWidth}
        height={cardHeight}
        borderRadius={radius.md}
      />
    </View>
  );

  const dateCol = (
    <View style={styles.spineDateCol}>
      <SkeletonShape width={72} height={14} borderRadius={7} />
    </View>
  );

  return (
    <View style={styles.spineRow}>
      <View style={[styles.spineLeftCol]}>
        {isLeft ? cardCol : dateCol}
      </View>
      <View style={styles.spineCenter}>
        <View style={styles.spineLine} />
        <View style={styles.spineNode} />
        <View style={styles.spineLine} />
      </View>
      <View style={styles.spineRightCol}>
        {isLeft ? dateCol : cardCol}
      </View>
    </View>
  );
}

export function SkeletonLoader({
  variant,
  width,
  height,
  borderRadius,
  count = 3,
  side = "left",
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
    // Legacy variant — now aliases to the new spine variant for consistency.
    return (
      <View style={style}>
        <TimelineSpineVariant side={side} />
      </View>
    );
  }

  if (variant === "timeline-spine") {
    return (
      <View style={style}>
        <TimelineSpineVariant side={side} />
      </View>
    );
  }

  // Unused helper kept for future reinstating of the legacy skeleton.
  void TimelineCardVariant;
  return null;
}

const makeStyles = (t: Palette) => {
  const { colors, spineColors } = t;
  return StyleSheet.create({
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
  // Legacy timeline-card skeleton (retained for reference)
  timelineLegacyRow: {
    flexDirection: "row",
    minHeight: LEGACY_CARD_HEIGHT + 16,
  },
  timelineLegacyCardSide: {
    flex: 2,
    justifyContent: "center",
    alignItems: "flex-end",
    paddingRight: 10,
  },
  timelineLegacyEmptySide: {
    flex: 1,
  },
  timelineLegacyCenter: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
  },
  timelineLegacyLine: {
    flex: 1,
    width: LEGACY_LINE_WIDTH,
    backgroundColor: colors.border,
  },
  timelineLegacyDot: {
    width: LEGACY_DOT_SIZE,
    height: LEGACY_DOT_SIZE,
    borderRadius: LEGACY_DOT_SIZE / 2,
    backgroundColor: colors.border,
    borderWidth: 3,
    borderColor: colors.background,
  },
  // New spine variant
  spineRow: {
    flexDirection: "row",
    marginBottom: spacing.lg,
  },
  spineLeftCol: {
    flex: 1,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  spineRightCol: {
    flex: 1,
    alignItems: "flex-start",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  spineCenter: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
    justifyContent: "center",
  },
  spineLine: {
    flex: 1,
    width: 1,
    backgroundColor: spineColors.line,
  },
  spineNode: {
    width: SPINE_NODE_SIZE,
    height: SPINE_NODE_SIZE,
    borderRadius: SPINE_NODE_SIZE / 2,
    backgroundColor: spineColors.nodeRing,
    marginVertical: spacing.xs,
  },
  spineCardWrapper: {
    width: "100%",
  },
  spineDateCol: {
    paddingHorizontal: spacing.xs,
  },
  });
};
