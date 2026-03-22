import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";

import { api } from "../../src/api/client";
import { SectionCard } from "../../src/components/SectionCard";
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

  // F3.1 — Daily Question answer state
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [answerError, setAnswerError] = useState("");
  const [results, setResults] = useState<DailyQuestionResults | null>(null);

  // Nudge state
  const [nudgeSending, setNudgeSending] = useState(false);
  const [nudgeMessage, setNudgeMessage] = useState("");

  useEffect(() => {
    api.getDashboard().then(setDashboard).catch(() => setDashboard(null));
    api.getDailyQuestion().then(setQuestion).catch(() => setQuestion(null));
  }, []);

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
    } catch {
      setAnswerError("Cevap gonderilemedi.");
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
    } catch {
      setNudgeMessage("Gonderilemedi.");
    } finally {
      setNudgeSending(false);
    }
  }

  function renderDailyQuestion() {
    if (!question) {
      return <Text style={styles.text}>Bugunun sorusu henuz uretilemedi.</Text>;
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
          <Text style={styles.waitingText}>Partnerin cevaplamasi bekleniyor...</Text>
        </>
      );
    }

    // UNANSWERED — I haven't answered yet
    return (
      <>
        <Text style={styles.question}>{question.prompt}</Text>
        <TextInput
          style={styles.answerInput}
          placeholder="Cevabini yaz..."
          placeholderTextColor={colors.muted}
          value={answer}
          onChangeText={setAnswer}
          multiline
        />
        {answerError ? <Text style={styles.errorText}>{answerError}</Text> : null}
        <Pressable
          style={[styles.submitButton, submitting && styles.disabled]}
          onPress={handleSubmitAnswer}
          disabled={submitting}
        >
          <Text style={styles.submitLabel}>{submitting ? "Gonderiliyor..." : "Cevapla"}</Text>
        </Pressable>
      </>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {/* Profile link */}
      <Pressable onPress={() => router.push("/profile")} style={styles.profileLink}>
        <Text style={styles.profileLinkLabel}>Profil</Text>
      </Pressable>

      <SectionCard title="Iliski Sayaci">
        <Text style={styles.bigNumber}>
          {dashboard?.relationship_counter
            ? `${dashboard.relationship_counter.days} gun`
            : "Tarih ayarlanmadi"}
        </Text>
        <Text style={styles.text}>Yildonumu ve ozel gunler bu panelden geri sayim kartlari uretir.</Text>
      </SectionCard>

      <SectionCard title="Gunun Sorusu">
        {renderDailyQuestion()}
      </SectionCard>

      {/* Nudge */}
      <SectionCard title="Seni Dusunuyorum">
        <Text style={styles.text}>Partnerine kucuk bir hatirlatma gonder.</Text>
        <Pressable
          style={[styles.nudgeButton, nudgeSending && styles.disabled]}
          onPress={handleSendNudge}
          disabled={nudgeSending}
        >
          <Text style={styles.nudgeLabel}>
            {nudgeSending ? "Gonderiliyor..." : "Seni Dusunuyorum"}
          </Text>
        </Pressable>
        {nudgeMessage ? <Text style={styles.nudgeMessage}>{nudgeMessage}</Text> : null}
      </SectionCard>

      <SectionCard title="Ozel Gunler">
        {dashboard?.next_countdowns?.length ? (
          dashboard.next_countdowns.map((item) => (
            <View
              key={`${item.title}-${item.event_date}`}
              style={[styles.countdownRow, { borderLeftColor: countdownBorderColor(item.category), borderLeftWidth: 3 }]}
            >
              <Text style={styles.countdownTitle}>{item.title}</Text>
              <Text style={styles.countdownValue}>{item.days_until} gun</Text>
            </View>
          ))
        ) : (
          <Text style={styles.text}>Henuz ozel gun eklenmemis.</Text>
        )}
        <Pressable onPress={() => router.push("/special-dates")} style={styles.linkButton}>
          <Text style={styles.linkLabel}>Ozel Gunleri Yonet</Text>
        </Pressable>
      </SectionCard>

      <SectionCard title="Zaman Kapsulleri">
        <Text style={styles.text}>Gelecege mesaj birak, zamani gelince ac.</Text>
        <Pressable onPress={() => router.push("/capsules")} style={styles.linkButton}>
          <Text style={styles.linkLabel}>Kapsulleri Gor</Text>
        </Pressable>
      </SectionCard>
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
  // Profile link
  profileLink: {
    alignSelf: "flex-end",
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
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
  },
  submitLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.6,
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
  // Shared link button
  linkButton: {
    paddingVertical: 10,
    alignItems: "center",
  },
  linkLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 14,
  },
});
