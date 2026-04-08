import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { api, ApiError } from "../../src/api/client";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { AnimatedCounter } from "../../src/components/animated/AnimatedCounter";
import { PulsingHeart } from "../../src/components/animated/PulsingHeart";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { colors } from "../../src/constants/theme";
import type { Dashboard, DailyQuestion, DailyQuestionResults } from "../../src/types/api";

function countdownBorderColor(category: string): string {
  switch (category) {
    case "anniversary": return colors.primary;
    case "birthday": return colors.accent;
    default: return colors.secondary;
  }
}

export default function DashboardScreen() {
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
  const [nudgeMessage, setNudgeMessage] = useState("");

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
      setNudgeMessage("");
      const nudge = await api.sendNudge();
      setNudgeMessage(nudge.body);
      setShowConfetti(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setNudgeMessage(err instanceof ApiError ? err.detail : "Gönderilemedi.");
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
        <TextInput
          style={styles.answerInput}
          placeholder="Cevabını yaz..."
          placeholderTextColor={colors.muted}
          value={answer}
          onChangeText={setAnswer}
          multiline
        />
        {answerError ? <Text style={styles.errorText}>{answerError}</Text> : null}
        <AnimatedPressable
          style={[styles.submitButton, submitting && styles.disabled]}
          onPress={handleSubmitAnswer}
          disabled={submitting}
        >
          <Ionicons name="send" size={16} color="#fff" />
          <Text style={styles.submitLabel}>{submitting ? "Gönderiliyor..." : "Cevapla"}</Text>
        </AnimatedPressable>
      </>
    );
  }

  if (loading) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <SkeletonLoader variant="card" style={{ marginBottom: 8 }} />
        <SkeletonLoader variant="card" style={{ marginBottom: 8 }} />
        <SkeletonLoader variant="card" />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <FloatingHearts count={3} maxOpacity={0.08} />

      {/* Profile link */}
      <AnimatedPressable onPress={() => router.push("/profile")} style={styles.profileLink}>
        <Ionicons name="person-circle-outline" size={18} color={colors.primary} />
        <Text style={styles.profileLinkLabel}>Profil</Text>
      </AnimatedPressable>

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
                <AnimatedPressable onPress={() => router.push("/profile")} style={styles.linkButton}>
                  <Ionicons name="settings-outline" size={16} color={colors.primary} />
                  <Text style={styles.linkLabel}>Profil sayfasından ilişki tarihini ayarlayın</Text>
                </AnimatedPressable>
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
            <AnimatedPressable
              style={[styles.nudgeButton, nudgeSending && styles.disabled]}
              onPress={handleSendNudge}
              disabled={nudgeSending}
            >
              <Ionicons name="heart" size={18} color={colors.text} />
              <Text style={styles.nudgeLabel}>
                {nudgeSending ? "Gönderiliyor..." : "Seni Düşünüyorum"}
              </Text>
            </AnimatedPressable>
            {nudgeMessage ? <Text style={styles.nudgeMessage}>{nudgeMessage}</Text> : null}
            <ConfettiHearts active={showConfetti} onComplete={() => setShowConfetti(false)} />
          </GlassmorphicCard>

          <GlassmorphicCard title="Özel Günler" delay={240}>
            {dashboard?.next_countdowns?.length ? (
              dashboard.next_countdowns.map((item) => (
                <View
                  key={`${item.title}-${item.event_date}`}
                  style={[styles.countdownRow, { borderLeftColor: countdownBorderColor(item.category), borderLeftWidth: 3 }]}
                >
                  <Text style={styles.countdownTitle}>{item.title}</Text>
                  <AnimatedCounter value={item.days_until} suffix=" gün" textStyle={styles.countdownValue} />
                </View>
              ))
            ) : (
              <View style={styles.emptyCountdown}>
                <Ionicons name="calendar-outline" size={20} color={colors.muted} />
                <Text style={styles.text}>Henüz özel gün eklenmemiş.</Text>
              </View>
            )}
            <AnimatedPressable onPress={() => router.push("/special-dates")} style={styles.linkButton}>
              <Ionicons name="calendar-outline" size={16} color={colors.primary} />
              <Text style={styles.linkLabel}>Özel Günleri Yönet</Text>
            </AnimatedPressable>
          </GlassmorphicCard>

          <GlassmorphicCard title="Zaman Kapsülleri" delay={320}>
            <Text style={styles.text}>Geleceğe mesaj bırak, zamanı gelince aç.</Text>
            <AnimatedPressable onPress={() => router.push("/capsules")} style={styles.linkButton}>
              <Ionicons name="lock-closed-outline" size={16} color={colors.primary} />
              <Text style={styles.linkLabel}>Kapsülleri Gör</Text>
            </AnimatedPressable>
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
    paddingBottom: 90,
    gap: 16,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.background,
  },
  // Profile link
  profileLink: {
    alignSelf: "flex-end",
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  profileLinkLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 13,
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
  // F3.1 — Answer UI
  answerInput: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
    minHeight: 60,
    textAlignVertical: "top",
  },
  submitButton: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  submitLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.6,
  },
  waitingText: {
    color: colors.accent,
    fontWeight: "600",
    fontStyle: "italic",
  },
  // F3.1 — Reveal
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
  // Nudge
  nudgeButton: {
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  nudgeLabel: {
    color: colors.text,
    fontWeight: "700",
  },
  nudgeMessage: {
    color: colors.secondary,
    fontWeight: "600",
    textAlign: "center",
    fontStyle: "italic",
  },
  // F4.2 — Countdown
  countdownRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    paddingLeft: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  countdownTitle: {
    color: colors.text,
    fontWeight: "600",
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
  // Shared link button
  linkButton: {
    paddingVertical: 10,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
  },
  linkLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 14,
  },
});
