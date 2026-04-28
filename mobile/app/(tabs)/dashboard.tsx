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
import { TextField } from "../../src/components/ui/TextField";
import { ListRow } from "../../src/components/ui/ListRow";
import { useToast } from "../../src/components/ui/toast/useToast";
import { colors, spacing } from "../../src/constants/theme";
import type { Dashboard, DailyQuestion, DailyQuestionResults } from "../../src/types/api";

function countdownBorderColor(category: string): string {
  switch (category) {
    case "anniversary": return colors.primary;
    case "birthday": return colors.accent;
    default: return colors.secondary;
  }
}

export default function DashboardScreen() {
  const tabBarHeight = useBottomTabBarHeight();
  const toast = useToast();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [question, setQuestion] = useState<DailyQuestion | null>(null);
  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);

  // F3.1 — Daily Question answer state
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [answerError, setAnswerError] = useState("");
  const [results, setResults] = useState<DailyQuestionResults | null>(null);

  // Nudge state
  const [nudgeSending, setNudgeSending] = useState(false);

  // Confetti state
  const [showConfetti, setShowConfetti] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setDashboardError(null);
    setQuestionError(null);

    const [dashResult, questionResult] = await Promise.allSettled([
      api.getDashboard(),
      api.getDailyQuestion(),
    ]);

    if (dashResult.status === "fulfilled") {
      setDashboard(dashResult.value);
    } else {
      const err = dashResult.reason;
      setDashboardError(err instanceof ApiError ? err.detail : "Dashboard yüklenemedi.");
    }

    if (questionResult.status === "fulfilled") {
      setQuestion(questionResult.value);
    } else {
      const err = questionResult.reason;
      setQuestionError(err instanceof ApiError ? err.detail : "Günün sorusu yüklenemedi.");
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Fetch results when both partners answered
  useEffect(() => {
    if (question?.answered_by_me && question?.answered_by_partner) {
      api.getDailyResults(question.instance_id).then(setResults).catch(() => {});
    }
  }, [question?.answered_by_me, question?.answered_by_partner, question?.instance_id]);

  async function handleSubmitAnswer() {
    if (!question || !answer.trim()) return;
    try {
      setSubmitting(true);
      setAnswerError("");
      await api.answerDailyQuestion(question.instance_id, answer.trim());
      setQuestion({ ...question, answered_by_me: true });
      setAnswer("");
    } catch (err) {
      setAnswerError(err instanceof ApiError ? err.detail : "Cevap gönderilemedi.");
    } finally {
      setSubmitting(false);
    }
  }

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

  function renderDailyQuestion() {
    if (questionError) {
      return <Text style={styles.errorText}>{questionError}</Text>;
    }

    if (!question) {
      return <Text style={styles.text}>Bugünün sorusu henüz üretilemedi.</Text>;
    }

    // REVEAL — both answered
    if (results?.reveal) {
      return (
        <>
          <Text style={styles.question}>{question.prompt}</Text>
          <View style={styles.revealRow}>
            <View style={styles.revealCard}>
              <Text style={styles.revealLabel}>Sen</Text>
              <Text style={styles.revealAnswer}>{results.my_answer}</Text>
            </View>
            <View style={styles.revealCard}>
              <Text style={styles.revealLabel}>Partner</Text>
              <Text style={styles.revealAnswer}>{results.partner_answer}</Text>
            </View>
          </View>
        </>
      );
    }

    // WAITING — I answered, partner hasn't
    if (question.answered_by_me && !question.answered_by_partner) {
      return (
        <>
          <Text style={styles.question}>{question.prompt}</Text>
          <Text style={styles.waitingText}>Partnerinin cevaplaması bekleniyor...</Text>
        </>
      );
    }

    // UNANSWERED — I haven't answered yet
    return (
      <>
        <Text style={styles.question}>{question.prompt}</Text>
        <TextField
          value={answer}
          onChangeText={setAnswer}
          placeholder="Cevabını yaz..."
          multiline
          error={answerError || undefined}
        />
        <Button
          label={submitting ? "Gönderiliyor..." : "Cevapla"}
          onPress={handleSubmitAnswer}
          variant="primary"
          size="md"
          fullWidth
          loading={submitting}
          icon="send"
          iconPosition="right"
        />
      </>
    );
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

          <GlassmorphicCard title="Günün Sorusu" delay={80} variant="hero">
            {renderDailyQuestion()}
          </GlassmorphicCard>

          {/* Nudge */}
          <GlassmorphicCard title="Seni Düşünüyorum" delay={160}>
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

          <GlassmorphicCard title="Özel Günler" delay={240}>
            {dashboard?.next_countdowns?.length ? (
              dashboard.next_countdowns.map((item) => (
                <ListRow
                  key={`${item.title}-${item.event_date}`}
                  title={item.title}
                  trailing={<AnimatedCounter value={item.days_until} suffix=" gün" textStyle={styles.countdownValue} />}
                  style={{ ...styles.countdownRow, borderLeftColor: countdownBorderColor(item.category) }}
                />
              ))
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

          <GlassmorphicCard title="Zaman Kapsülleri" delay={320}>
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
  question: {
    color: colors.text,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: "700",
  },
  text: {
    color: colors.muted,
    lineHeight: 22,
  },
  errorText: {
    color: colors.primary,
    fontWeight: "600",
  },
  waitingText: {
    color: colors.accent,
    fontWeight: "600",
    fontStyle: "italic",
  },
  revealRow: {
    flexDirection: "row",
    gap: 10,
  },
  revealCard: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: 14,
    padding: 14,
    gap: 6,
  },
  revealLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  revealAnswer: {
    color: colors.text,
    fontSize: 15,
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
