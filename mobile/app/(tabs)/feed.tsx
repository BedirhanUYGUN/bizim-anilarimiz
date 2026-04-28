import { useCallback, useState } from "react";
import { Link, router, useFocusEffect } from "expo-router";
import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { api, ApiError } from "../../src/api/client";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import {
  TimelineCard,
  TIMELINE_CENTER_WIDTH,
} from "../../src/components/TimelineCard";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { Body, Caption, Display } from "../../src/components/Typography";
import {
  colors,
  spacing,
  spineColors,
} from "../../src/constants/theme";
import type { Memory } from "../../src/types/api";

const HEADER_HEIGHT = 120;

export default function FeedScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const scrollY = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const loadMemories = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.listMemories();
      setMemories(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Anılar yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadMemories();
    }, [loadMemories]),
  );

  const animatedHeaderStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollY.value,
      [0, HEADER_HEIGHT],
      [1, 0.3],
      Extrapolation.CLAMP,
    ),
    transform: [
      {
        translateY: interpolate(
          scrollY.value,
          [0, HEADER_HEIGHT],
          [0, -HEADER_HEIGHT * 0.35],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));

  const memoryCountLabel = memories.length > 0
    ? `${memories.length} anı · paylaşılan hikâyeniz`
    : "ilk anıyla başlayın";

  return (
    <View style={styles.screen}>
      <Animated.ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.lg }]}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={[styles.header, animatedHeaderStyle]}>
          <Display size="xl" tone="primary" style={styles.headerTitle}>
            Anılarımız
          </Display>
          <Body size="sm" tone="muted" style={styles.headerSubtitle}>
            {memoryCountLabel}
          </Body>
        </Animated.View>

        {loading ? (
          <View style={styles.timeline}>
            {[0, 1, 2].map((i) => (
              <SkeletonLoader
                key={i}
                variant="timeline-spine"
                side={i % 2 === 0 ? "left" : "right"}
              />
            ))}
          </View>
        ) : error ? (
          <View style={styles.padded}>
            <ErrorBanner message={error} onRetry={loadMemories} />
          </View>
        ) : memories.length === 0 ? (
          <EmptyState
            icon="camera-outline"
            title="Henüz anı yok"
            description="İlk anıyı siz oluşturun!"
            actionLabel="Anı Oluştur"
            onAction={() => router.push("/create-memory")}
          />
        ) : (
          <View style={styles.timeline}>
            {memories.map((memory, index) => (
              <TimelineCard
                key={memory.id}
                memory={memory}
                side={index % 2 === 0 ? "left" : "right"}
                isFirst={index === 0}
                isLast={index === memories.length - 1}
                delay={Math.min(index * 120, 720)}
                onPress={() => router.push(`/memory-detail?id=${memory.id}`)}
              />
            ))}

            {/* Timeline end — add memory CTA aligned to spine */}
            <View style={styles.endRow}>
              <View style={styles.endSide} />
              <View style={styles.endCenter}>
                <View style={styles.endLine} />
                <Link href="/create-memory" asChild>
                  <AnimatedPressable style={styles.endDot}>
                    <Ionicons name="add" size={16} color="#fff" />
                  </AnimatedPressable>
                </Link>
                <Caption tone="muted" style={styles.endLabel}>
                  yeni anı
                </Caption>
              </View>
              <View style={styles.endSide} />
            </View>
          </View>
        )}
      </Animated.ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.lg,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    alignItems: "center",
  },
  headerTitle: {
    textAlign: "center",
  },
  headerSubtitle: {
    marginTop: spacing.xs,
    textAlign: "center",
  },
  padded: {
    paddingHorizontal: spacing.lg,
  },
  timeline: {
    paddingHorizontal: spacing.sm,
  },
  endRow: {
    flexDirection: "row",
  },
  endSide: {
    flex: 1,
  },
  endCenter: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
    paddingTop: spacing.xs,
    paddingBottom: spacing.base,
    gap: spacing.xs,
  },
  endLine: {
    width: 1,
    height: spacing.lg,
    backgroundColor: spineColors.line,
  },
  endDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  endLabel: {
    textAlign: "center",
    width: 60,
  },
});
