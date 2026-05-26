import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { api, ApiError } from "../src/api/client";
import { ConfettiHearts } from "../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { EmptyState } from "../src/components/EmptyState";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { colors } from "../src/constants/theme";
import { isFutureDate, isValidDateString } from "../src/utils/validation";
import type { FutureCapsule } from "../src/types/api";

function daysUntilOpen(openAt: string): number {
  const now = new Date();
  const target = new Date(openAt);
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
}

function sortCapsules(capsules: FutureCapsule[]): FutureCapsule[] {
  const order: Record<string, number> = { available: 0, locked: 1, opened: 2 };
  return [...capsules].sort((a, b) => {
    const oa = order[a.status] ?? 1;
    const ob = order[b.status] ?? 1;
    if (oa !== ob) return oa - ob;
    if (a.status === "locked") return new Date(a.open_at).getTime() - new Date(b.open_at).getTime();
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export default function CapsulesScreen() {
  const [capsules, setCapsules] = useState<FutureCapsule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [unlocking, setUnlocking] = useState<string | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);

  // Form fields
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const loadCapsules = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.listCapsules();
      setCapsules(sortCapsules(data));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Kapsüller yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCapsules();
  }, [loadCapsules]);

  async function handleCreate() {
    setFormError("");

    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (message.length < 8) { setFormError("Mesaj en az 8 karakter olmalı."); return; }
    if (!openAt.trim()) { setFormError("Açılış tarihi gerekli."); return; }
    if (!isValidDateString(openAt.trim())) { setFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın."); return; }
    if (!isFutureDate(openAt.trim())) { setFormError("Açılış tarihi gelecekte olmalı."); return; }

    try {
      setSubmitting(true);
      const created = await api.createCapsule({
        title: title.trim(),
        encrypted_payload: message,
        open_at: openAt.trim() + "T00:00:00Z",
      });
      setCapsules((prev) => sortCapsules([...prev, created]));
      setTitle("");
      setMessage("");
      setOpenAt("");
      setShowCreateForm(false);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Kapsül oluşturulamadı.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUnlock(id: string) {
    try {
      setUnlocking(id);
      setError("");
      const unlocked = await api.unlockCapsule(id);
      setCapsules((prev) =>
        sortCapsules(prev.map((c) => (c.id === id ? unlocked : c)))
      );
      setShowConfetti(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Kapsül açılamadı.");
    } finally {
      setUnlocking(null);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <SkeletonLoader variant="card" />
        <SkeletonLoader variant="card" style={{ marginTop: 14 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={20}
      >
        <ConfettiHearts active={showConfetti} onComplete={() => setShowConfetti(false)} />

      <View style={styles.headerRow}>
        <Ionicons name="time" size={28} color={colors.primary} />
        <Text style={styles.heading}>Zaman Kapsülleri</Text>
      </View>

      {error ? <ErrorBanner message={error} onRetry={loadCapsules} /> : null}

      {capsules.length === 0 && !showCreateForm && !error ? (
        <EmptyState
          icon="time-outline"
          title="Henüz kapsül yok"
          description="Geleceğe bir mesaj bırakın!"
          actionLabel="Kapsül Oluştur"
          onAction={() => setShowCreateForm(true)}
        />
      ) : (
        capsules.map((c, index) => (
          <Animated.View
            key={c.id}
            entering={FadeInDown.delay(Math.min(index * 80, 480)).springify().damping(14)}
          >
            <View
              style={[
                styles.capsuleCard,
                c.status === "locked" && styles.capsuleLocked,
                c.status === "available" && styles.capsuleAvailable,
              ]}
            >
              <View style={styles.capsuleHeader}>
                <Ionicons
                  name={c.status === "opened" ? "lock-open" : c.status === "available" ? "gift" : "lock-closed"}
                  size={18}
                  color={c.status === "available" ? colors.accent : colors.muted}
                />
                <Text style={styles.capsuleTitle}>{c.title}</Text>
                {c.status === "locked" ? (
                  <Text style={styles.lockedBadge}>Kilitli</Text>
                ) : null}
                {c.status === "available" ? (
                  <Text style={styles.availableBadge}>Açılmaya hazır!</Text>
                ) : null}
              </View>

              {c.status === "locked" ? (
                <Text style={styles.mutedText}>
                  {daysUntilOpen(c.open_at)} gün kaldı — {c.open_at.split("T")[0]}
                </Text>
              ) : null}

              {c.status === "available" ? (
                <AnimatedPressable
                  style={[styles.unlockButton, unlocking === c.id && styles.disabled]}
                  onPress={() => handleUnlock(c.id)}
                  disabled={unlocking === c.id}
                >
                  <Ionicons name="lock-open" size={18} color="#fff" />
                  <Text style={styles.unlockLabel}>
                    {unlocking === c.id ? "Açılıyor..." : "Kapsülü Aç"}
                  </Text>
                </AnimatedPressable>
              ) : null}

              {c.status === "opened" && c.unlocked_payload ? (
                <View style={styles.payloadBox}>
                  <Text style={styles.payloadText}>{c.unlocked_payload}</Text>
                </View>
              ) : null}
            </View>
          </Animated.View>
        ))
      )}

      {showCreateForm ? (
        <View style={styles.formCard}>
          <Text style={styles.formTitle}>Yeni Kapsül</Text>
          <TextInput
            style={styles.input}
            placeholder="Başlık *"
            placeholderTextColor={colors.muted}
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={[styles.input, styles.textarea]}
            placeholder="Mesaj (min 8 karakter) *"
            placeholderTextColor={colors.muted}
            value={message}
            onChangeText={setMessage}
            multiline
          />
          <TextInput
            style={styles.input}
            placeholder="Açılış tarihi (YYYY-MM-DD) *"
            placeholderTextColor={colors.muted}
            value={openAt}
            onChangeText={setOpenAt}
          />

          {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

          <View style={styles.actionRow}>
            <AnimatedPressable style={styles.cancelButton} onPress={() => { setShowCreateForm(false); setFormError(""); }}>
              <Text style={styles.cancelLabel}>İptal</Text>
            </AnimatedPressable>
            <AnimatedPressable
              style={[styles.submitButton, submitting && styles.disabled]}
              onPress={handleCreate}
              disabled={submitting}
            >
              <Text style={styles.submitLabel}>{submitting ? "Oluşturuluyor..." : "Oluştur"}</Text>
            </AnimatedPressable>
          </View>
        </View>
      ) : (
        <AnimatedPressable style={styles.addButton} onPress={() => setShowCreateForm(true)}>
          <Ionicons name="add-circle-outline" size={20} color="#fff" />
          <Text style={styles.addButtonLabel}>Kapsül Oluştur</Text>
        </AnimatedPressable>
      )}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 14 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  capsuleCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  capsuleLocked: { opacity: 0.65 },
  capsuleAvailable: {
    borderColor: colors.accent,
    backgroundColor: "#fffbf0",
  },
  capsuleHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  capsuleTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  lockedBadge: { color: colors.muted, fontWeight: "600", fontSize: 12 },
  availableBadge: { color: colors.accent, fontWeight: "700", fontSize: 13 },
  unlockButton: {
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  unlockLabel: { color: "#fff", fontWeight: "700" },
  payloadBox: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 14,
  },
  payloadText: { color: colors.text, lineHeight: 22 },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  formTitle: { fontSize: 18, fontWeight: "700", color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  textarea: { minHeight: 100, textAlignVertical: "top" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  cancelButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  cancelLabel: { color: colors.muted, fontWeight: "600" },
  submitButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  submitLabel: { color: "#fff", fontWeight: "700" },
  disabled: { opacity: 0.6 },
  addButton: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  addButtonLabel: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
