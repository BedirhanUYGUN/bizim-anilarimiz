import { useEffect, useMemo, useRef } from "react";
import { Animated, Image, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { colors, gradients, overlay } from "../constants/theme";
import { useResolvedUri } from "../hooks/useResolvedUri";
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
const DOT_SIZE = 24;
const LINE_WIDTH = 2;
const CARD_HEIGHT = 180;
const CARD_RADIUS = 18;
const FALLBACK_TEXT = "Medyalı anı";

export function TimelineCard({ memory, side, isFirst, isLast, delay, onPress }: Props) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(side === "left" ? -20 : 20)).current;

  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 450,
          useNativeDriver: true,
        }),
        Animated.spring(slideAnim, {
          toValue: 0,
          useNativeDriver: true,
          speed: 14,
          bounciness: 4,
        }),
      ]).start();
    }, delay);
    return () => clearTimeout(timer);
  }, [fadeAnim, slideAnim, delay]);

  const firstPhoto = memory.media.find((m) => m.media_type === "photo");
  const storagePath = firstPhoto
    ? (firstPhoto.thumbnail_path || firstPhoto.storage_path)
    : null;
  const { uri: thumbnailUri, onError: handleImageError } = useResolvedUri(storagePath);

  const dateStr = useMemo(
    () => new Date(memory.happened_at).toLocaleDateString("tr-TR", { day: "numeric", month: "short" }),
    [memory.happened_at],
  );

  const isLeft = side === "left";

  const overlayMeta = (
    <View style={styles.overlayMeta}>
      <Text style={styles.overlayDate}>{dateStr}</Text>
      {memory.media.length > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="images-outline" size={11} color={overlay.text} />
          <Text style={styles.metaTextWhite}>{memory.media.length}</Text>
        </View>
      ) : null}
      {memory.comments.length > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="chatbubble-outline" size={11} color={overlay.text} />
          <Text style={styles.metaTextWhite}>{memory.comments.length}</Text>
        </View>
      ) : null}
    </View>
  );

  const displayText = memory.text || FALLBACK_TEXT;

  const cardContent = thumbnailUri ? (
    <View style={styles.card}>
      <Image
        source={{ uri: thumbnailUri }}
        style={StyleSheet.absoluteFillObject}
        resizeMode="cover"
        onError={handleImageError}
      />
      <LinearGradient
        colors={gradients.photoOverlay}
        style={styles.gradientOverlay}
      >
        <Text style={styles.overlayText} numberOfLines={2}>
          {displayText}
        </Text>
        {overlayMeta}
      </LinearGradient>
    </View>
  ) : (
    <LinearGradient
      colors={isLeft ? gradients.warmA : gradients.warmB}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.card}
    >
      <View style={styles.noPhotoContent}>
        <Text style={styles.overlayText} numberOfLines={2}>
          {displayText}
        </Text>
        {overlayMeta}
      </View>
    </LinearGradient>
  );

  const animatedCard = (
    <Animated.View style={{ opacity: fadeAnim, transform: [{ translateX: slideAnim }] }}>
      {onPress ? (
        <AnimatedPressable onPress={onPress}>{cardContent}</AnimatedPressable>
      ) : (
        cardContent
      )}
    </Animated.View>
  );

  return (
    <View style={styles.row}>
      <View style={[isLeft ? styles.cardSide : styles.emptySide, styles.leftSide]}>
        {isLeft ? animatedCard : null}
      </View>
      <View style={styles.center}>
        <View style={[styles.lineSegment, isFirst && styles.lineTransparent]} />
        <View style={styles.dot}>
          <Ionicons name="heart" size={10} color="#fff" />
        </View>
        <View style={[styles.lineSegment, isLast && styles.lineTransparent]} />
      </View>
      <View style={[isLeft ? styles.emptySide : styles.cardSide, styles.rightSide]}>
        {isLeft ? null : animatedCard}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    minHeight: CARD_HEIGHT + 16,
  },
  cardSide: {
    flex: 2,
    justifyContent: "center",
  },
  emptySide: {
    flex: 1,
    justifyContent: "center",
  },
  leftSide: {
    alignItems: "flex-end",
    paddingRight: 10,
  },
  rightSide: {
    alignItems: "flex-start",
    paddingLeft: 10,
  },
  center: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
  },
  lineSegment: {
    flex: 1,
    width: LINE_WIDTH,
    backgroundColor: colors.border,
  },
  lineTransparent: {
    backgroundColor: "transparent",
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: colors.background,
  },
  card: {
    height: CARD_HEIGHT,
    borderRadius: CARD_RADIUS,
    overflow: "hidden",
    backgroundColor: colors.border,
  },
  gradientOverlay: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingBottom: 10,
    paddingTop: 30,
    justifyContent: "flex-end",
    gap: 4,
  },
  noPhotoContent: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    justifyContent: "flex-end",
    gap: 4,
  },
  overlayText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 19,
    textShadowColor: "rgba(0,0,0,0.3)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  overlayDate: {
    color: overlay.text,
    fontSize: 11,
    fontWeight: "600",
  },
  overlayMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  metaTextWhite: {
    color: overlay.text,
    fontSize: 11,
  },
});
