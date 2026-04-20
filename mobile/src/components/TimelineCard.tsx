import { useEffect, useMemo } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import {
  colors,
  fontFamily,
  fontSize,
  gradients,
  overlay,
  radius,
  shadows,
  spacing,
  spineColors,
  textColors,
} from "../constants/theme";
import { AnimatedPressable } from "./AnimatedPressable";
import type { Memory } from "../types/api";

type Props = {
  memory: Memory;
  side: "left" | "right";
  isFirst: boolean;
  isLast: boolean;
  delay: number;
  onPress?: () => void;
};

export const TIMELINE_CENTER_WIDTH = 32;
const NODE_SIZE = 10;
const FALLBACK_TEXT = "Medyalı anı";

export function TimelineCard({ memory, side, isFirst, isLast, delay, onPress }: Props) {
  const opacity = useSharedValue(0);
  const translateX = useSharedValue(side === "left" ? -12 : 12);
  const nodeScale = useSharedValue(0);

  useEffect(() => {
    opacity.value = withDelay(delay, withTiming(1, { duration: 450 }));
    translateX.value = withDelay(delay, withSpring(0, { damping: 15, stiffness: 120 }));
    nodeScale.value = withDelay(
      delay + 180,
      withSequence(
        withSpring(1.3, { damping: 8, stiffness: 180 }),
        withSpring(1, { damping: 12, stiffness: 140 }),
      ),
    );
  }, []);

  const animatedCardStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }],
  }));

  const animatedNodeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: nodeScale.value }],
  }));

  const animatedDateStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const firstPhoto = memory.media.find((m) => m.media_type === "photo");
  const thumbnailUri = firstPhoto
    ? (firstPhoto.thumbnail_url ?? firstPhoto.url ?? null)
    : null;

  const dateStr = useMemo(
    () =>
      new Date(memory.happened_at).toLocaleDateString("tr-TR", {
        day: "numeric",
        month: "long",
      }),
    [memory.happened_at],
  );

  const isLeft = side === "left";

  const metaRow = (
    <View style={styles.metaRow}>
      {memory.media.length > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="images-outline" size={11} color={overlay.text} />
          <Text style={styles.metaText}>{memory.media.length}</Text>
        </View>
      ) : null}
      {memory.comments.length > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="chatbubble-outline" size={11} color={overlay.text} />
          <Text style={styles.metaText}>{memory.comments.length}</Text>
        </View>
      ) : null}
    </View>
  );

  const displayText = memory.text || FALLBACK_TEXT;
  const hasPhoto = Boolean(firstPhoto);

  let cardContent: React.ReactNode;
  if (hasPhoto && thumbnailUri) {
    cardContent = (
      <View style={styles.card}>
        <Image
          source={{ uri: thumbnailUri }}
          style={StyleSheet.absoluteFillObject}
          resizeMode="cover"
        />
        <LinearGradient colors={gradients.photoOverlay} style={styles.overlayGradient}>
          <Text style={styles.overlayText} numberOfLines={2}>
            {displayText}
          </Text>
          {metaRow}
        </LinearGradient>
      </View>
    );
  } else if (hasPhoto) {
    cardContent = (
      <LinearGradient
        colors={isLeft ? gradients.warmA : gradients.warmB}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        <View style={styles.noPhotoContent}>
          <View style={styles.failedBadge}>
            <Ionicons name="image-outline" size={12} color={overlay.text} />
            <Text style={styles.failedBadgeText}>Fotoğraf yüklenemedi</Text>
          </View>
          <Text style={styles.overlayText} numberOfLines={3}>
            {displayText}
          </Text>
          {metaRow}
        </View>
      </LinearGradient>
    );
  } else {
    cardContent = (
      <LinearGradient
        colors={isLeft ? gradients.warmA : gradients.warmB}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        <View style={styles.noPhotoContent}>
          <Text style={styles.overlayText} numberOfLines={3}>
            {displayText}
          </Text>
          {metaRow}
        </View>
      </LinearGradient>
    );
  }

  const animatedCard = (
    <Animated.View style={[styles.cardWrapper, animatedCardStyle]}>
      {onPress ? (
        <AnimatedPressable onPress={onPress}>{cardContent}</AnimatedPressable>
      ) : (
        cardContent
      )}
    </Animated.View>
  );

  const animatedDate = (
    <Animated.View style={animatedDateStyle}>
      <Text style={[styles.dateText, isLeft ? styles.dateAlignLeft : styles.dateAlignRight]}>
        {dateStr}
      </Text>
    </Animated.View>
  );

  return (
    <View style={styles.row}>
      <View style={styles.leftCol}>{isLeft ? animatedCard : animatedDate}</View>
      <View style={styles.spine}>
        <View style={[styles.line, isFirst && styles.lineHidden]} />
        <Animated.View style={[styles.node, animatedNodeStyle]} />
        <View style={[styles.line, isLast && styles.lineHidden]} />
      </View>
      <View style={styles.rightCol}>{isLeft ? animatedDate : animatedCard}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    marginBottom: spacing.lg,
  },
  leftCol: {
    flex: 1,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  rightCol: {
    flex: 1,
    alignItems: "flex-start",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  spine: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
    justifyContent: "center",
  },
  line: {
    flex: 1,
    width: 1,
    backgroundColor: spineColors.line,
  },
  lineHidden: {
    backgroundColor: "transparent",
  },
  node: {
    width: NODE_SIZE,
    height: NODE_SIZE,
    borderRadius: NODE_SIZE / 2,
    backgroundColor: spineColors.node,
    marginVertical: spacing.xs,
  },
  cardWrapper: {
    width: "100%",
  },
  card: {
    aspectRatio: 3 / 4,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.border,
    ...shadows.soft,
  },
  failedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    alignSelf: "flex-start",
    backgroundColor: "rgba(0,0,0,0.35)",
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.xs,
    marginBottom: spacing.xs,
  },
  failedBadgeText: {
    color: overlay.text,
    fontSize: fontSize.xs,
    fontFamily: fontFamily.uiMedium,
  },
  overlayGradient: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    paddingTop: spacing.xl,
    justifyContent: "flex-end",
    gap: spacing.xs,
  },
  noPhotoContent: {
    flex: 1,
    padding: spacing.md,
    justifyContent: "flex-end",
    gap: spacing.xs,
  },
  overlayText: {
    color: "#fff",
    fontSize: fontSize.sm,
    fontFamily: fontFamily.uiSemiBold,
    lineHeight: Math.round(fontSize.sm * 1.4),
    textShadowColor: "rgba(0,0,0,0.3)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  metaText: {
    color: overlay.text,
    fontSize: fontSize.xs,
    fontFamily: fontFamily.uiMedium,
  },
  dateText: {
    fontFamily: fontFamily.displayItalic,
    fontSize: fontSize.sm,
    color: textColors.muted,
    lineHeight: Math.round(fontSize.sm * 1.3),
  },
  dateAlignLeft: {
    textAlign: "left",
  },
  dateAlignRight: {
    textAlign: "right",
  },
});
