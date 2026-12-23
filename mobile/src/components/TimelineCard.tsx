import { useEffect, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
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
  fontFamily,
  fontSize,
  gradients,
  overlay,
  radius,
  shadows,
  spacing,
  type Palette,
} from "../constants/theme";
import { ARCHIVED_MEMORY_LABEL } from "../constants/archivedMemory";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { useCoupleQuery } from "../hooks/useCouple";
import { useReverseGeocode } from "../hooks/useReverseGeocode";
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
  const styles = useThemedStyles(makeStyles);
  const { colors: themeColors } = useTheme();

  // 1. Yazar avatarı
  const { data: couple } = useCoupleQuery();
  const author = couple?.members.find((m) => m.id === memory.author_id) ?? null;

  // 2. Konum chip — sessizce devre dışı kalır lat/lng yoksa
  const geo = useReverseGeocode(memory.latitude, memory.longitude);
  const hasLocation = memory.latitude != null && memory.longitude != null;

  // 3. "X yıl önce bugün" rozeti — UTC ile karşılaştırarak timezone tuzağını önle
  const yearsAgo = useMemo(() => {
    const happened = new Date(memory.happened_at);
    const now = new Date();
    const diff = now.getUTCFullYear() - happened.getUTCFullYear();
    if (
      diff > 0 &&
      happened.getUTCMonth() === now.getUTCMonth() &&
      happened.getUTCDate() === now.getUTCDate()
    ) {
      return diff;
    }
    return null;
  }, [memory.happened_at]);

  // Animasyon değerleri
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
  }, [delay, nodeScale, opacity, translateX]);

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

  // 4. Ayrı foto/video sayımı
  const photoCount = memory.media.filter((m) => m.media_type === "photo").length;
  const videoCount = memory.media.filter((m) => m.media_type === "video").length;

  const dateStr = useMemo(
    () =>
      new Date(memory.happened_at).toLocaleDateString("tr-TR", {
        day: "numeric",
        month: "long",
      }),
    [memory.happened_at],
  );

  const isLeft = side === "left";

  // Tema-duyarlı warm gradient: palette'ın primary ve accent değerlerinden türetilir.
  // %20 / %13 alfa — fotoğrafsız kartlarda dark mode'da da okunaklı kalır.
  const warmGradient: readonly [string, string] = isLeft
    ? [`${themeColors.primary}33`, `${themeColors.accent}22`]
    : [`${themeColors.accent}22`, `${themeColors.primary}33`];

  // 3. Yıl rozeti — sadece koşul sağlandığında render edilir
  const anniversaryBadge =
    yearsAgo !== null ? (
      <View style={styles.anniversaryBadge}>
        <Text style={styles.anniversaryText}>
          {`❤️ ${yearsAgo} yıl önce bugün`}
        </Text>
      </View>
    ) : null;

  // 1. Yazar avatarı — sağ üst köşe
  const authorAvatar = (
    <View style={styles.avatarContainer}>
      {author?.avatar_url ? (
        <Image
          source={{ uri: author.avatar_url }}
          style={styles.avatar}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={150}
        />
      ) : (
        <View style={styles.avatarFallback}>
          {author?.full_name ? (
            <Text style={styles.avatarInitial}>
              {author.full_name.charAt(0).toUpperCase()}
            </Text>
          ) : (
            <Ionicons name="person" size={10} color={overlay.text} />
          )}
        </View>
      )}
    </View>
  );

  const archivedLabel = memory.archived ? (
    <View style={styles.metaItem}>
      <Ionicons name="lock-closed-outline" size={11} color={overlay.text} />
      <Text style={[styles.metaText, styles.archivedText]}>{ARCHIVED_MEMORY_LABEL}</Text>
    </View>
  ) : null;

  const metaRow = (
    <View style={styles.metaRow}>
      {photoCount > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="images-outline" size={11} color={overlay.text} />
          <Text style={styles.metaText}>{photoCount}</Text>
        </View>
      ) : null}
      {videoCount > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="videocam-outline" size={11} color={overlay.text} />
          <Text style={styles.metaText}>{videoCount}</Text>
        </View>
      ) : null}
      {memory.comments.length > 0 ? (
        <View style={styles.metaItem}>
          <Ionicons name="chatbubble-outline" size={11} color={overlay.text} />
          <Text style={styles.metaText}>{memory.comments.length}</Text>
        </View>
      ) : null}
      {hasLocation ? (
        <View style={styles.metaItem}>
          <Ionicons name="location-outline" size={11} color={overlay.text} />
          {geo.address ? (
            <Text style={styles.metaTextLocation} numberOfLines={1}>
              {geo.address}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const displayText = memory.text || FALLBACK_TEXT;
  const hasPhoto = Boolean(firstPhoto);

  let cardContent: React.ReactNode;
  if (hasPhoto && thumbnailUri) {
    // Fotolu kart
    cardContent = (
      <View style={styles.card}>
        <Image
          source={{ uri: thumbnailUri }}
          style={StyleSheet.absoluteFillObject}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={200}
        />
        {/* 3. Yıl rozeti — sol üst */}
        {anniversaryBadge !== null ? (
          <View style={styles.topLeftBadgeWrapper}>{anniversaryBadge}</View>
        ) : null}
        {/* 1. Yazar avatarı — sağ üst */}
        <View style={styles.topRightAvatarWrapper}>{authorAvatar}</View>
        <LinearGradient colors={gradients.photoOverlay} style={styles.overlayGradient}>
          {archivedLabel}
          <Text style={styles.overlayText} numberOfLines={2}>
            {displayText}
          </Text>
          {metaRow}
        </LinearGradient>
      </View>
    );
  } else {
    // 5. "Fotoğraf yüklenemedi" badge'i kaldırıldı — sessiz gradient fallback
    // hasPhoto && !thumbnailUri durumu da aynı gradient card ile gösterilir
    cardContent = (
      <LinearGradient
        colors={warmGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        {/* 3. Yıl rozeti — sol üst */}
        {anniversaryBadge !== null ? (
          <View style={styles.topLeftBadgeWrapper}>{anniversaryBadge}</View>
        ) : null}
        {/* 1. Yazar avatarı — sağ üst */}
        <View style={styles.topRightAvatarWrapper}>{authorAvatar}</View>
        <View style={styles.noPhotoContent}>
          {archivedLabel}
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
        <View style={[styles.line, isFirst ? styles.lineHidden : null]} />
        <Animated.View style={[styles.node, animatedNodeStyle]} />
        <View style={[styles.line, isLast ? styles.lineHidden : null]} />
      </View>
      <View style={styles.rightCol}>{isLeft ? animatedDate : animatedCard}</View>
    </View>
  );
}

function makeStyles(t: Palette) {
  const { colors, spineColors, textColors } = t;
  return StyleSheet.create({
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
    // 3. Yıl rozeti wrapper
    topLeftBadgeWrapper: {
      position: "absolute",
      top: spacing.sm,
      left: spacing.sm,
      zIndex: 10,
    },
    anniversaryBadge: {
      backgroundColor: "rgba(0,0,0,0.45)",
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
      borderRadius: radius.xs,
    },
    anniversaryText: {
      color: overlay.text,
      fontSize: fontSize.xs,
      fontFamily: fontFamily.uiMedium,
    },
    // 1. Yazar avatarı wrapper
    topRightAvatarWrapper: {
      position: "absolute",
      top: spacing.sm,
      right: spacing.sm,
      zIndex: 10,
    },
    avatarContainer: {
      width: 22,
      height: 22,
      borderRadius: 11,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.5)",
    },
    avatar: {
      width: 22,
      height: 22,
      borderRadius: 11,
    },
    avatarFallback: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: "rgba(0,0,0,0.35)",
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      color: overlay.text,
      fontSize: 10,
      fontFamily: fontFamily.uiSemiBold,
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
      flexWrap: "wrap",
      rowGap: spacing.xs,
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
    archivedText: {
      flexShrink: 1,
    },
    metaTextLocation: {
      color: overlay.text,
      fontSize: fontSize.xs,
      fontFamily: fontFamily.uiMedium,
      maxWidth: 70,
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
}
