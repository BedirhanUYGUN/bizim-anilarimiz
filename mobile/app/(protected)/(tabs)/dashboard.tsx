import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { AnimatedPressable } from "../../../src/components/AnimatedPressable";
import { ErrorBanner } from "../../../src/components/ErrorBanner";
import { GlassmorphicCard } from "../../../src/components/animated/GlassmorphicCard";
import { AnimatedCounter } from "../../../src/components/animated/AnimatedCounter";
import { PulsingHeart } from "../../../src/components/animated/PulsingHeart";
import { ConfettiHearts } from "../../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../../src/components/animated/SkeletonLoader";
import { FloatingHearts } from "../../../src/components/animated/FloatingHearts";
import { Button } from "../../../src/components/ui/Button";
import { IconButton } from "../../../src/components/ui/IconButton";
import { ListRow } from "../../../src/components/ui/ListRow";
import { useToast } from "../../../src/components/ui/toast/useToast";
import type { Palette } from "../../../src/constants/theme";
import { spacing } from "../../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../../src/context/ThemeContext";
import { extractDetail } from "../../../src/utils/extractDetail";
import { useDashboardQuery, useSendNudge } from "../../../src/hooks/useDashboard";
import { useConfetti } from "../../../src/hooks/useConfetti";
import { refreshPrivateData } from "../../../src/lib/relationshipCache";
import type { RelationshipCounter, SpecialDateCategory } from "../../../src/types/api";

function formatNextOccurrence(isoDate: string): string {
  // TZ-güvenli parse: "YYYY-MM-DD" formatını UTC olarak yorumla; cihaz TZ'sine
  // göre gün kayması olmasın. toLocaleDateString ile yerel görüntü yine Türkçe.
  const [year, month, day] = isoDate.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", timeZone: "UTC" });
}

function countdownBorderColor(
  palette: Palette,
  category: SpecialDateCategory,
): string {
  const { colors } = palette;
  switch (category) {
    case "anniversary":
      return colors.primary;
    case "birthday":
      return colors.accent;
    default:
      return colors.secondary;
  }
}

// Backend `days_until` = event_date - today. Geçmiş tarihler için negatif,
// gelecek tarihler için pozitif. UI tarafında işareti normalize edip uygun
// Türkçe etikete çeviriyoruz (ör. yıldönümü için "X gündür").
function formatCountdown(daysUntil: number): { value: number; suffix: string } {
  if (daysUntil > 0) return { value: daysUntil, suffix: " gün kaldı" };
  if (daysUntil < 0) return { value: -daysUntil, suffix: " gündür" };
  return { value: 0, suffix: "bugün" };
}

function todayLabel(category: SpecialDateCategory): string {
  switch (category) {
    case "anniversary":
      return "Kutlu olsun!";
    case "birthday":
      return "İyi ki doğdun!";
    default:
      return "Bugün!";
  }
}

// Breakdown modunda yıl-ay-gün formatı: sıfır olan başlangıç birimlerini atlar.
// Sıfır ORTADA olan birimler de atlanır (örn. years=2, months=0, days=5 → "2 yıl 5 gün").
function formatBreakdown(counter: RelationshipCounter): string {
  const { years, months, days } = counter;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} yıl`);
  if (months > 0) parts.push(`${months} ay`);
  if (days > 0 || parts.length === 0) parts.push(`${days} gün`);
  return parts.join(" ");
}

// ─── Counter Mode Hook ───────────────────────────────────────────────────────
// ThemeContext (lines 16-42) ile aynı AsyncStorage read/write pattern'i.

type CounterMode = "breakdown" | "total";
const COUNTER_MODE_KEY = "@bizim-anilarimiz/relationship-counter-mode";

function useCounterMode(): [CounterMode, () => void] {
  const [mode, setMode] = useState<CounterMode>("breakdown");
  // Mount-time AsyncStorage read yarışını önler: kullanıcı okuma tamamlanmadan
  // toggle'a basarsa, geç gelen depolama değeri seçimi ezmez.
  const userHasToggled = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(COUNTER_MODE_KEY)
      .then((value) => {
        if (!userHasToggled.current && (value === "breakdown" || value === "total")) {
          setMode(value);
        }
      })
      .catch(() => {
        /* depolama erişilemiyorsa varsayılan "breakdown" kalır */
      });
  }, []);

  const toggle = useCallback(() => {
    userHasToggled.current = true;
    setMode((prev) => {
      const next: CounterMode = prev === "breakdown" ? "total" : "breakdown";
      AsyncStorage.setItem(COUNTER_MODE_KEY, next).catch(() => {
        /* en iyi-çaba */
      });
      return next;
    });
  }, []);

  return [mode, toggle];
}

export default function DashboardScreen() {
  const queryClient = useQueryClient();
  const styles = useThemedStyles(makeStyles);
  const palette = useTheme();
  const { colors } = palette;
  const tabBarHeight = useBottomTabBarHeight();
  const toast = useToast();

  const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();

  // ─── Counter display mode ──────────────────────────────────────────────────

  const [counterMode, toggleCounterMode] = useCounterMode();

  // ─── Queries ───────────────────────────────────────────────────────────────

  const dashboardQuery = useDashboardQuery();

  const dashboard = dashboardQuery.data ?? null;
  const isSolo = dashboard?.couple_id == null;

  // ─── Mutations ─────────────────────────────────────────────────────────────

  const sendNudgeMutation = useSendNudge();

  // ─── Handlers ──────────────────────────────────────────────────────────────

  function handleSendNudge() {
    sendNudgeMutation.mutate(undefined, {
      onSuccess: (nudge) => {
        toast.show({ tone: "success", title: nudge.body });
        triggerConfetti();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      },
      onError: (err) => {
        toast.show({
          tone: "error",
          title: extractDetail(err) ?? "Gönderilemedi.",
        });
      },
    });
  }

  // ─── Loading state ─────────────────────────────────────────────────────────

  if (dashboardQuery.isLoading) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: tabBarHeight + spacing.lg },
        ]}
      >
        <SkeletonLoader variant="card" style={{ marginBottom: 8 }} />
        <SkeletonLoader variant="card" style={{ marginBottom: 8 }} />
        <SkeletonLoader variant="card" />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      refreshControl={<RefreshControl refreshing={dashboardQuery.isRefetching} onRefresh={() => { void refreshPrivateData(queryClient).catch(() => {}); }} />}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarHeight + spacing.lg },
      ]}
    >
      <FloatingHearts count={3} maxOpacity={0.08} />

      <View style={styles.profileRow}>
        <IconButton
          icon="person-circle-outline"
          size="md"
          variant="tinted"
          tone="primary"
          onPress={() => router.push("/(protected)/profile")}
          accessibilityLabel="Profil"
          accessibilityHint="Profil sayfasına gider"
        />
      </View>

      {dashboardQuery.isError && dashboard ? <ErrorBanner message="Son bilgiler gösteriliyor. Panel güncellenemedi." onRetry={() => { void refreshPrivateData(queryClient).catch(() => {}); }} /> : null}
      {dashboardQuery.isError && !dashboard ? (
        <ErrorBanner
          message={extractDetail(dashboardQuery.error) ?? "Dashboard yüklenemedi."}
          onRetry={() => void dashboardQuery.refetch()}
        />
      ) : (
        <>
          {isSolo ? (
            <GlassmorphicCard title="Sürpriz Hazırlığı" delay={0} variant="hero">
              <Text style={styles.text}>
                Anılarını tek başına hazırlayabilirsin. Yalnızca paylaşmayı seçtiğin kişisel anılar
                ortak alana taşınır; seçim sana ait.
              </Text>
              {dashboard?.last_memory_preview ? (
                <Text style={styles.previewText} numberOfLines={2}>
                  Son anı: {dashboard.last_memory_preview}
                </Text>
              ) : null}
              <View style={styles.soloActions}>
                <Button
                  label="Anı Oluştur"
                  onPress={() => router.push("/(protected)/create-memory")}
                  variant="primary"
                  size="md"
                  icon="add-circle-outline"
                  fullWidth
                />
                <Button
                  label="Partnerini Davet Et"
                  onPress={() => router.push("/(protected)/pairing")}
                  variant="ghost"
                  size="sm"
                  icon="heart-outline"
                  style={styles.linkBtn}
                />
              </View>
            </GlassmorphicCard>
          ) : null}

          <GlassmorphicCard title="İlişki Sayacı" delay={0} variant="hero">
            {isSolo ? (
              <>
                <Text style={styles.bigNumber}>—</Text>
                <Button
                  label="Partner davetinden sonra açılır"
                  onPress={() => router.push("/(protected)/pairing")}
                  variant="ghost"
                  size="sm"
                  icon="heart-outline"
                  style={styles.linkBtn}
                />
              </>
            ) : dashboard?.relationship_counter ? (
              <AnimatedPressable
                onPress={toggleCounterMode}
                scaleValue={0.97}
                haptic={true}
                accessibilityRole="button"
                accessibilityLabel={
                  counterMode === "breakdown"
                    ? `İlişki süresi ${formatBreakdown(dashboard.relationship_counter)}. Toplam gün moduna geçmek için dokun.`
                    : `İlişki süresi ${dashboard.relationship_counter.total_days} gün. Yıl-ay-gün moduna geçmek için dokun.`
                }
              >
                <View style={styles.counterRow}>
                  {counterMode === "breakdown" ? (
                    <Text style={styles.bigNumber}>
                      {formatBreakdown(dashboard.relationship_counter)}
                    </Text>
                  ) : (
                    <AnimatedCounter
                      value={dashboard.relationship_counter.total_days}
                      suffix=" gün"
                      textStyle={styles.bigNumber}
                    />
                  )}
                  <PulsingHeart size={28} />
                </View>
                <Text style={styles.toggleHint}>
                  {counterMode === "breakdown" ? "Toplam günü görmek için dokunun" : "Yıl-Ay-Gün için dokunun"}
                </Text>
              </AnimatedPressable>
            ) : (
              <>
                <Text style={styles.bigNumber}>—</Text>
                <Button
                  label="Profil sayfasından ilişki tarihini ayarlayın"
                  onPress={() => router.push("/(protected)/profile")}
                  variant="ghost"
                  size="sm"
                  icon="settings-outline"
                  style={styles.linkBtn}
                />
              </>
            )}
            <Text style={styles.text}>
              Yıldönümü ve özel günler bu panelden geri sayım kartları üretir.
            </Text>
          </GlassmorphicCard>

          {/* Nudge */}
          {isSolo ? (
            <GlassmorphicCard title="Partner Daveti" delay={80}>
              <Text style={styles.text}>
                Hazırladığın anıları göstermek istediğinde davet bağlantısını oluştur.
              </Text>
              <Button
                label="Partnerini Davet Et"
                onPress={() => router.push("/(protected)/pairing")}
                variant="warm"
                size="md"
                fullWidth
                icon="mail-outline"
              />
            </GlassmorphicCard>
          ) : (
            <GlassmorphicCard title="Seni Düşünüyorum" delay={80}>
              <Text style={styles.text}>Partnerine küçük bir hatırlatma gönder.</Text>
              <Button
                label={sendNudgeMutation.isPending ? "Gönderiliyor..." : "Seni Düşünüyorum"}
                onPress={handleSendNudge}
                variant="warm"
                size="md"
                fullWidth
                loading={sendNudgeMutation.isPending}
                icon="heart"
              />
              <ConfettiHearts
                active={showConfetti}
                onComplete={dismissConfetti}
              />
            </GlassmorphicCard>
          )}

          <GlassmorphicCard title="Özel Günler" delay={160}>
            {dashboard?.next_countdowns?.length ? (
              dashboard.next_countdowns.map((item, index) => {
                const { value, suffix } = formatCountdown(item.days_until);
                const subtitle = item.next_occurrence_date
                  ? `Sonraki: ${formatNextOccurrence(item.next_occurrence_date)}`
                  : undefined;
                const trailing =
                  item.days_until === 0 ? (
                    <Text style={styles.todayLabel}>{todayLabel(item.category)}</Text>
                  ) : (
                    <AnimatedCounter
                      value={value}
                      suffix={suffix}
                      textStyle={styles.countdownValue}
                    />
                  );
                return (
                  <ListRow
                    key={`${item.title}-${item.event_date}-${index}`}
                    title={item.title}
                    subtitle={subtitle}
                    trailing={trailing}
                    style={{
                      ...styles.countdownRow,
                      borderLeftColor: countdownBorderColor(palette, item.category),
                    }}
                  />
                );
              })
            ) : (
              <View style={styles.emptyCountdown}>
                <Ionicons name="calendar-outline" size={20} color={colors.muted} />
                <Text style={styles.text}>Henüz özel gün eklenmemiş.</Text>
              </View>
            )}
            <Button
              label={isSolo ? "Partnerini Davet Et" : "Özel Günleri Yönet"}
              onPress={() =>
                router.push(isSolo ? "/(protected)/pairing" : "/(protected)/special-dates")
              }
              variant="ghost"
              size="sm"
              icon={isSolo ? "heart-outline" : "calendar-outline"}
              style={styles.linkBtn}
            />
          </GlassmorphicCard>

          <GlassmorphicCard title="Zaman Kapsülleri" delay={240}>
            <Text style={styles.text}>
              {isSolo
                ? "Zaman kapsülleri ortak çift alanı açıldıktan sonra kullanılabilir."
                : "Geleceğe mesaj bırak, zamanı gelince aç."}
            </Text>
            <Button
              label={isSolo ? "Partnerini Davet Et" : "Kapsülleri Gör"}
              onPress={() =>
                router.push(isSolo ? "/(protected)/pairing" : "/(protected)/capsules")
              }
              variant="ghost"
              size="sm"
              icon={isSolo ? "heart-outline" : "lock-closed-outline"}
              style={styles.linkBtn}
            />
          </GlassmorphicCard>
        </>
      )}
    </ScrollView>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    content: {
      padding: 20,
      gap: 16,
    },
    profileRow: {
      alignSelf: "flex-end",
    },
    bigNumber: {
      color: colors.primary,
      fontSize: 32,
      fontWeight: "800",
    },
    counterRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    text: {
      color: colors.muted,
      lineHeight: 22,
    },
    countdownRow: {
      borderLeftWidth: 3,
      paddingLeft: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    countdownValue: {
      color: colors.secondary,
      fontWeight: "700",
    },
    todayLabel: {
      color: colors.primary,
      fontWeight: "700",
      fontSize: 15,
    },
    emptyCountdown: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    linkBtn: {
      alignSelf: "center",
    },
    toggleHint: {
      color: colors.muted,
      fontSize: 11,
      opacity: 0.7,
      marginTop: 2,
    },
    previewText: {
      color: colors.text,
      fontWeight: "700",
      lineHeight: 22,
    },
    soloActions: {
      gap: 10,
    },
  });
};
