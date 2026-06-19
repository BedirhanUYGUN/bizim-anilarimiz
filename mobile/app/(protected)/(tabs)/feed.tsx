import { useCallback, useMemo } from "react";
import { Link, router } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { AnimatedPressable } from "../../../src/components/AnimatedPressable";
import { EmptyState } from "../../../src/components/EmptyState";
import { ErrorBanner } from "../../../src/components/ErrorBanner";
import {
  TimelineCard,
  TIMELINE_CENTER_WIDTH,
} from "../../../src/components/TimelineCard";
import { SkeletonLoader } from "../../../src/components/animated/SkeletonLoader";
import { Body, Caption, Display } from "../../../src/components/Typography";
import type { Palette } from "../../../src/constants/theme";
import { spacing } from "../../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../../src/context/ThemeContext";
import { extractDetail } from "../../../src/utils/extractDetail";
import { useMemoriesQuery } from "../../../src/hooks/useMemories";
import {
  setFeedMediaFilter,
  setFeedSearchText,
  useFeedFilters,
} from "../../../src/state/feedFilters";
import type { MediaFilter } from "../../../src/state/feedFilters";
import type { Memory } from "../../../src/types/api";

// ─── Sabitler ─────────────────────────────────────────────────────────────────

const HEADER_HEIGHT = 120;

// ─── Animated SectionList — Reanimated wrapper ─────────────────────────────
// SectionList'in createAnimatedComponent ile sarılması parallax header için
// useAnimatedScrollHandler kullanımını mümkün kılar.

type FeedItem = { memory: Memory; idx: number; isLast: boolean };
const AnimatedSectionList =
  Animated.createAnimatedComponent<React.ComponentProps<typeof SectionList<FeedItem, { key: string }>>>(
    SectionList,
  );

// ─── Yardımcı: ay-yıl anahtarı ve Türkçe format ──────────────────────────────

function formatYearMonth(isoDate: string): string {
  const date = new Date(isoDate);
  return date.toLocaleDateString("tr-TR", { month: "long", year: "numeric" });
}

function groupByMonth(memories: Memory[]): { key: string; items: Memory[] }[] {
  const map = new Map<string, Memory[]>();
  for (const memory of memories) {
    const key = formatYearMonth(memory.happened_at);
    const group = map.get(key);
    if (group) {
      group.push(memory);
    } else {
      map.set(key, [memory]);
    }
  }
  return Array.from(map.entries()).map(([key, items]) => ({ key, items }));
}

function applyMediaFilter(memories: Memory[], filter: MediaFilter): Memory[] {
  if (filter === "all") return memories;
  if (filter === "photo")
    return memories.filter((m) => m.media.some((x) => x.media_type === "photo"));
  if (filter === "video")
    return memories.filter((m) => m.media.some((x) => x.media_type === "video"));
  // note → medyasız VE metni olan anılar
  return memories.filter((m) => m.media.length === 0 && m.text);
}

function applySearchFilter(memories: Memory[], searchText: string): Memory[] {
  if (!searchText) return memories;
  const lower = searchText.toLowerCase();
  return memories.filter((m) =>
    m.text ? m.text.toLowerCase().includes(lower) : false,
  );
}

// ─── Stil fabrikası ───────────────────────────────────────────────────────────

function makeStyles(t: Palette) {
  const { colors, spineColors } = t;
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    contentContainer: {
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
    // ─── Arama bar ────────────────────────────────────────────────
    searchContainer: {
      flexDirection: "row",
      alignItems: "center",
      marginHorizontal: spacing.lg,
      marginBottom: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: spacing.sm,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.text,
      paddingVertical: 0,
    },
    // ─── Filtre chip'leri ─────────────────────────────────────────
    filterRow: {
      flexDirection: "row",
      marginHorizontal: spacing.lg,
      marginBottom: spacing.sm,
      gap: spacing.xs,
    },
    chip: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderRadius: 999,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    chipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    chipText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.muted,
    },
    chipTextActive: {
      color: "#fff",
    },
    // ─── Ay grup başlığı ──────────────────────────────────────────
    groupHeader: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
      paddingBottom: spacing.sm,
      gap: spacing.sm,
      backgroundColor: colors.background,
    },
    groupLine: {
      flex: 1,
      height: 1,
      backgroundColor: colors.border,
    },
    // ─── Timeline ─────────────────────────────────────────────────
    padded: {
      paddingHorizontal: spacing.lg,
    },
    timelinePad: {
      paddingHorizontal: spacing.sm,
    },
    endRow: {
      flexDirection: "row",
      paddingHorizontal: spacing.sm,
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
    nextPageLoader: {
      paddingVertical: spacing.lg,
      alignItems: "center",
    },
  });
}

// ─── Ana ekran ────────────────────────────────────────────────────────────────

export default function FeedScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const theme = useTheme();
  const { colors } = theme;
  const styles = useThemedStyles(makeStyles);

  const scrollY = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  // ─── Filter state ──────────────────────────────────────────────────────────
  // M-024: filter state'i modul-scoped store'da tutulur; tab değişiminde
  // (Tabs componentleri unmount edebilir) kaybolmaz.

  const { searchText, mediaFilter } = useFeedFilters();
  const setSearchText = setFeedSearchText;
  const setMediaFilter = setFeedMediaFilter;

  // ─── Data (M-027: paginated infinite query) ───────────────────────────────

  const memoriesQuery = useMemoriesQuery();
  const memories = memoriesQuery.memories;

  // ─── Filter zinciri: önce mediaFilter, sonra searchText ───────────────────

  const filteredMemories = useMemo(() => {
    const afterMedia = applyMediaFilter(memories, mediaFilter);
    return applySearchFilter(afterMedia, searchText);
  }, [memories, mediaFilter, searchText]);

  // ─── Section list verisi: ay başlığına göre grupla, isLast bayrağını
  // global filteredMemories listesine göre hesapla.

  const sections = useMemo(() => {
    let i = 0;
    const total = filteredMemories.length;
    return groupByMonth(filteredMemories).map((g) => ({
      key: g.key,
      data: g.items.map((memory) => {
        const item: FeedItem = { memory, idx: i, isLast: i === total - 1 };
        i += 1;
        return item;
      }),
    }));
  }, [filteredMemories]);

  // ─── Header micro-stat ────────────────────────────────────────────────────
  // memories listesi desc sıralı (en yeni önce); en eski son elemanda

  const memoryCountLabel = useMemo(() => {
    if (memories.length === 0) return "ilk anıyla başlayın";
    if (filteredMemories.length !== memories.length) {
      return `${filteredMemories.length} / ${memories.length} anı`;
    }
    const oldest = memories[memories.length - 1];
    const daysSinceFirst = Math.floor(
      (Date.now() - new Date(oldest.happened_at).getTime()) / 86400000,
    );
    return `${memories.length} anı · ${daysSinceFirst} gün`;
  }, [memories, filteredMemories]);

  // ─── Animated header ──────────────────────────────────────────────────────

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

  // ─── Boş durum türü ───────────────────────────────────────────────────────

  const isFiltering = mediaFilter !== "all" || searchText.length > 0;
  const showFilterEmpty = filteredMemories.length === 0 && memories.length > 0;

  // ─── Render callbacks (M-026: useCallback ile stabilize) ──────────────────

  const keyExtractor = useCallback((item: FeedItem) => item.memory.id, []);

  const renderItem = useCallback(
    ({ item }: { item: FeedItem }) => (
      <TimelineCard
        memory={item.memory}
        side={item.idx % 2 === 0 ? "left" : "right"}
        isFirst={item.idx === 0}
        isLast={item.isLast}
        delay={Math.min(item.idx * 120, 720)}
        onPress={() =>
          router.push(`/(protected)/memory-detail?id=${item.memory.id}`)
        }
      />
    ),
    [],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: { key: string } }) => (
      <View style={styles.groupHeader}>
        <View style={styles.groupLine} />
        <Caption tone="muted">{section.key}</Caption>
        <View style={styles.groupLine} />
      </View>
    ),
    [styles.groupHeader, styles.groupLine],
  );

  const handleEndReached = useCallback(() => {
    if (
      memoriesQuery.hasNextPage &&
      !memoriesQuery.isFetchingNextPage &&
      !isFiltering
    ) {
      void memoriesQuery.fetchNextPage();
    }
  }, [memoriesQuery, isFiltering]);

  // ─── ListHeaderComponent: animasyonlu başlık + arama + filtre ─────────────

  const ListHeader = (
    <View>
      <Animated.View style={[styles.header, animatedHeaderStyle]}>
        <Display size="xl" tone="primary" style={styles.headerTitle}>
          Anılarımız
        </Display>
        <Body size="sm" tone="muted" style={styles.headerSubtitle}>
          {memoryCountLabel}
        </Body>
      </Animated.View>

      {memories.length > 0 ? (
        <>
          <View style={styles.searchContainer}>
            <Ionicons name="search-outline" size={18} color={colors.muted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Anılarda ara..."
              placeholderTextColor={colors.muted}
              value={searchText}
              onChangeText={setSearchText}
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
          </View>

          <View style={styles.filterRow}>
            {(
              [
                { key: "all", label: "Tümü" },
                { key: "photo", label: "Foto" },
                { key: "video", label: "Video" },
                { key: "note", label: "Not" },
              ] as { key: MediaFilter; label: string }[]
            ).map(({ key, label }) => (
              <Pressable
                key={key}
                style={[styles.chip, mediaFilter === key ? styles.chipActive : null]}
                onPress={() => setMediaFilter(key)}
              >
                <Body
                  size="sm"
                  style={[
                    styles.chipText,
                    mediaFilter === key ? styles.chipTextActive : null,
                  ]}
                >
                  {label}
                </Body>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );

  // ─── ListFooterComponent: pagination spinner + zaman çizelgesi sonu ───────

  const ListFooter = (
    <View>
      {memoriesQuery.isFetchingNextPage ? (
        <View style={styles.nextPageLoader}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : null}

      {/* Sayfalama hatası — mevcut liste korunur, inline hata gösterilir */}
      {memoriesQuery.isError && memories.length > 0 ? (
        <View style={[styles.nextPageLoader, styles.padded]}>
          <ErrorBanner
            message={extractDetail(memoriesQuery.error) ?? "Sonraki sayfa yüklenemedi."}
            onRetry={() => void memoriesQuery.refetch()}
          />
        </View>
      ) : null}

      {/* Sadece sonuncusu render edildiğinde ve filtre yokken "yeni anı" CTA */}
      {!isFiltering && !memoriesQuery.hasNextPage && memories.length > 0 ? (
        <View style={styles.endRow}>
          <View style={styles.endSide} />
          <View style={styles.endCenter}>
            <View style={styles.endLine} />
            <Link href="/(protected)/create-memory" asChild>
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
      ) : null}
    </View>
  );

  // ─── Erken çıkış: yükleniyor / hata / boş durumlar ────────────────────────
  // FlatList içinde ListEmptyComponent kullanabiliriz; ancak header animated
  // ScrollView yerine sade liste gerektirdiği için bu durumları dışta render
  // ediyoruz. Performance kazancı ana liste senaryosundadır.

  if (memoriesQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <View style={[styles.contentContainer, styles.timelinePad]}>
          {[0, 1, 2].map((i) => (
            <SkeletonLoader
              key={i}
              variant="timeline-spine"
              side={i % 2 === 0 ? "left" : "right"}
            />
          ))}
        </View>
      </View>
    );
  }

  // Tam-ekran hata sadece mevcut veri yoksa gösterilir. Sayfalama hatası
  // (sonraki sayfa yüklenemedi) durumunda liste içinde inline gösterilir;
  // kullanıcı elindeki anıları kaybetmez.
  if (memoriesQuery.isError && memories.length === 0) {
    return (
      <View style={styles.screen}>
        <View style={[styles.contentContainer, styles.padded]}>
          <ErrorBanner
            message={extractDetail(memoriesQuery.error) ?? "Anılar yüklenemedi."}
            onRetry={() => void memoriesQuery.refetch()}
          />
        </View>
      </View>
    );
  }

  if (memories.length === 0) {
    return (
      <View style={styles.screen}>
        <View style={styles.contentContainer}>
          <Animated.View style={[styles.header, animatedHeaderStyle]}>
            <Display size="xl" tone="primary" style={styles.headerTitle}>
              Anılarımız
            </Display>
            <Body size="sm" tone="muted" style={styles.headerSubtitle}>
              {memoryCountLabel}
            </Body>
          </Animated.View>
          <EmptyState
            icon="camera-outline"
            title="Henüz anı yok"
            description="İlk anıyı siz oluşturun!"
            actionLabel="Anı Oluştur"
            onAction={() => router.push("/(protected)/create-memory")}
          />
        </View>
      </View>
    );
  }

  if (showFilterEmpty) {
    return (
      <View style={styles.screen}>
        <View style={styles.contentContainer}>
          {ListHeader}
          <EmptyState
            icon="search-outline"
            title="Sonuç bulunamadı"
            description="Aramaya uyan anı bulunamadı."
          />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <AnimatedSectionList
        sections={sections}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        ListHeaderComponent={ListHeader}
        ListFooterComponent={ListFooter}
        stickySectionHeadersEnabled
        contentContainerStyle={[
          styles.contentContainer,
          styles.timelinePad,
          { paddingBottom: tabBarHeight + spacing.lg },
        ]}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.4}
        removeClippedSubviews
        maxToRenderPerBatch={10}
        windowSize={7}
        initialNumToRender={8}
        refreshControl={
          <RefreshControl
            refreshing={memoriesQuery.isRefetching && !memoriesQuery.isFetchingNextPage}
            onRefresh={() => void memoriesQuery.refetch()}
            tintColor={colors.primary}
          />
        }
      />
    </View>
  );
}
