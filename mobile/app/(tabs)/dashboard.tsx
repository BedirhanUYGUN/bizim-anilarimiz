import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";

import { api, ApiError } from "../../src/api/client";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { AnimatedCounter } from "../../src/components/animated/AnimatedCounter";
import { PulsingHeart } from "../../src/components/animated/PulsingHeart";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { Button } from "../../src/components/ui/Button";
import { IconButton } from "../../src/components/ui/IconButton";
import { ListRow } from "../../src/components/ui/ListRow";
import { useToast } from "../../src/components/ui/toast/useToast";
import { colors, spacing } from "../../src/constants/theme";
import type { Dashboard } from "../../src/types/api";

function countdownBorderColor(category: string): string {
  switch (category) {
    case "anniversary": return colors.primary;
    case "birthday": return colors.accent;
    default: return colors.secondary;
  }
}

// Backend `days_until` = event_date - today. Geçmiş tarihler için negatif,
// gelecek tarihler için pozitif. UI tarafında işareti normalize edip uygun
// Türkçe etikete çeviriyoruz (ör. yıldönümü için "X gündür").
function formatCountdown(daysUntil: number): { value: number; suffix: string } {
  if (daysUntil > 0) return { value: daysUntil, suffix: " gün kaldı" };
  if (daysUntil < 0) return { value: -daysUntil, suffix: " gündür" };
  return { value: 0, suffix: " — bugün!" };
}

export default function DashboardScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const toast = useToast();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [nudgeSending, setNudgeSending] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setDashboardError(null);
    try {
      const data = await api.getDashboard();
      setDashboard(data);
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.detail : "Dashboard yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleSendNudge() {
    try {
      setNudgeSending(true);
      const nudge = await api.sendNudge();
      toast.show({ tone: "success", title: nudge.body });
      setShowConfetti(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      toast.show({
        tone: "error",
        title: err instanceof ApiError ? err.detail : "Gönderilemedi.",
      });
    } finally {
      setNudgeSending(false);
    }
  }

  if (loading) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.lg }]}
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
      contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.lg }]}
    >
      <FloatingHearts count={3} maxOpacity={0.08} />

      <View style={styles.profileRow}>
        <IconButton
          icon="person-circle-outline"
          size="md"
          variant="tinted"
          tone="primary"
          onPress={() => router.push("/profile")}
        />
      </View>

      {dashboardError ? (
        <ErrorBanner message={dashboardError} onRetry={loadData} />
      ) : (
        <>
          <GlassmorphicCard title="İlişki Sayacı" delay={0} variant="hero">
            {dashboard?.relationship_counter ? (
              <View style={styles.counterRow}>
                <AnimatedCounter value={dashboard.relationship_counter.days} suffix=" gün" textStyle={styles.bigNumber} />
                <PulsingHeart size={28} />
              </View>
            ) : (
              <>
                <Text style={styles.bigNumber}>—</Text>
                <Button
                  label="Profil sayfasından ilişki tarihini ayarlayın"
                  onPress={() => router.push("/profile")}
                  variant="ghost"
                  size="sm"
                  icon="settings-outline"
                  style={styles.linkBtn}
                />
              </>
            )}
            <Text style={styles.text}>Yıldönümü ve özel günler bu panelden geri sayım kartları üretir.</Text>
          </GlassmorphicCard>

          {/* Nudge */}
          <GlassmorphicCard title="Seni Düşünüyorum" delay={80}>
            <Text style={styles.text}>Partnerine küçük bir hatırlatma gönder.</Text>
            <Button
              label={nudgeSending ? "Gönderiliyor..." : "Seni Düşünüyorum"}
              onPress={handleSendNudge}
              variant="warm"
              size="md"
              fullWidth
              loading={nudgeSending}
              icon="heart"
            />
            <ConfettiHearts active={showConfetti} onComplete={() => setShowConfetti(false)} />
          </GlassmorphicCard>

          <GlassmorphicCard title="Özel Günler" delay={160}>
            {dashboard?.next_countdowns?.length ? (
              dashboard.next_countdowns.map((item) => {
                const { value, suffix } = formatCountdown(item.days_until);
                return (
                  <ListRow
                    key={`${item.title}-${item.event_date}`}
                    title={item.title}
                    trailing={<AnimatedCounter value={value} suffix={suffix} textStyle={styles.countdownValue} />}
                    style={{ ...styles.countdownRow, borderLeftColor: countdownBorderColor(item.category) }}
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
              label="Özel Günleri Yönet"
              onPress={() => router.push("/special-dates")}
              variant="ghost"
              size="sm"
              icon="calendar-outline"
              style={styles.linkBtn}
            />
          </GlassmorphicCard>

          <GlassmorphicCard title="Zaman Kapsülleri" delay={240}>
            <Text style={styles.text}>Geleceğe mesaj bırak, zamanı gelince aç.</Text>
            <Button
              label="Kapsülleri Gör"
              onPress={() => router.push("/capsules")}
              variant="ghost"
              size="sm"
              icon="lock-closed-outline"
              style={styles.linkBtn}
            />
          </GlassmorphicCard>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
  emptyCountdown: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  linkBtn: {
    alignSelf: "center",
  },
});
