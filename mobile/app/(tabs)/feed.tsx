import { useCallback, useEffect, useState } from "react";
import { Link, router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, { useSharedValue, useAnimatedScrollHandler } from "react-native-reanimated";

import { api, ApiError } from "../../src/api/client";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { TimelineCard, TIMELINE_CENTER_WIDTH } from "../../src/components/TimelineCard";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { ParallaxHeader } from "../../src/components/animated/ParallaxHeader";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { colors } from "../../src/constants/theme";
import type { Memory } from "../../src/types/api";

export default function FeedScreen() {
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

  useEffect(() => {
    loadMemories();
  }, [loadMemories]);

  return (
    <Animated.ScrollView style={styles.screen} contentContainerStyle={styles.content} onScroll={scrollHandler} scrollEventThrottle={16}>
      <FloatingHearts count={4} maxOpacity={0.1} />
      <ParallaxHeader title={"Anılarımız \u2661"} scrollY={scrollY} />

      {loading ? (
        <View style={styles.timeline}>
          <SkeletonLoader variant="timeline-card" />
          <SkeletonLoader variant="timeline-card" />
          <SkeletonLoader variant="timeline-card" />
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

          {/* Timeline end — aligned with center column */}
          <View style={styles.timelineEndRow}>
            <View style={styles.endSide} />
            <View style={styles.timelineEndCenter}>
              <View style={styles.endLine} />
              <Link href="/create-memory" asChild>
                <AnimatedPressable style={styles.endDot}>
                  <Ionicons name="add" size={16} color="#fff" />
                </AnimatedPressable>
              </Link>
              <Text style={styles.endLabel}>Yeni anı ekle</Text>
            </View>
            <View style={styles.endSide} />
          </View>
        </View>
      )}
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingVertical: 20,
    paddingBottom: 90,
    gap: 16,
  },
  padded: {
    paddingHorizontal: 20,
  },
  // Timeline
  timeline: {
    paddingHorizontal: 8,
  },
  // Timeline end — same flex structure as TimelineCard rows
  timelineEndRow: {
    flexDirection: "row",
  },
  endSide: {
    flex: 1,
  },
  timelineEndCenter: {
    width: TIMELINE_CENTER_WIDTH,
    alignItems: "center",
    paddingTop: 4,
    paddingBottom: 16,
  },
  endLine: {
    width: 2,
    height: 20,
    backgroundColor: colors.border,
  },
  endDot: {
    width: TIMELINE_CENTER_WIDTH,
    height: TIMELINE_CENTER_WIDTH,
    borderRadius: TIMELINE_CENTER_WIDTH / 2,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 6,
  },
  endLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
    width: 60,
  },
});
