import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "../src/api/client";
import { colors } from "../src/constants/theme";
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

  // Form fields
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    loadCapsules();
  }, []);

  async function loadCapsules() {
    try {
      setLoading(true);
      setError("");
      const data = await api.listCapsules();
      setCapsules(sortCapsules(data));
    } catch {
      setError("Kapsüller yuklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!title.trim() || message.length < 8 || !openAt.trim()) return;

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
    } catch {
      setError("Kapsul olusturulamadi.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUnlock(id: string) {
    try {
      setUnlocking(id);
      const unlocked = await api.unlockCapsule(id);
      setCapsules((prev) =>
        sortCapsules(prev.map((c) => (c.id === id ? unlocked : c)))
      );
    } catch {
      setError("Kapsul acilamadi.");
    } finally {
      setUnlocking(null);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.mutedText}>Yukleniyor...</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Zaman Kapsulleri</Text>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      {capsules.length === 0 && !showCreateForm ? (
        <Text style={styles.mutedText}>Henuz kapsul olusturulmamis.</Text>
      ) : (
        capsules.map((c) => (
          <View
            key={c.id}
            style={[
              styles.capsuleCard,
              c.status === "locked" && styles.capsuleLocked,
              c.status === "available" && styles.capsuleAvailable,
            ]}
          >
            <View style={styles.capsuleHeader}>
              <Text style={styles.capsuleTitle}>{c.title}</Text>
              {c.status === "locked" && (
                <Text style={styles.lockedBadge}>[Kilitli]</Text>
              )}
              {c.status === "available" && (
                <Text style={styles.availableBadge}>Acilmaya hazir!</Text>
              )}
            </View>

            {c.status === "locked" && (
              <Text style={styles.mutedText}>
                {daysUntilOpen(c.open_at)} gun kaldi — {c.open_at.split("T")[0]}
              </Text>
            )}

            {c.status === "available" && (
              <Pressable
                style={[styles.unlockButton, unlocking === c.id && styles.disabled]}
                onPress={() => handleUnlock(c.id)}
                disabled={unlocking === c.id}
              >
                <Text style={styles.unlockLabel}>
                  {unlocking === c.id ? "Aciliyor..." : "Kapsulu Ac"}
                </Text>
              </Pressable>
            )}

            {c.status === "opened" && c.unlocked_payload && (
              <View style={styles.payloadBox}>
                <Text style={styles.payloadText}>{c.unlocked_payload}</Text>
              </View>
            )}
          </View>
        ))
      )}

      {showCreateForm ? (
        <View style={styles.formCard}>
          <Text style={styles.formTitle}>Yeni Kapsul</Text>
          <TextInput
            style={styles.input}
            placeholder="Baslik *"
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
            placeholder="Acilis tarihi (YYYY-MM-DD) *"
            placeholderTextColor={colors.muted}
            value={openAt}
            onChangeText={setOpenAt}
          />

          <View style={styles.actionRow}>
            <Pressable style={styles.cancelButton} onPress={() => setShowCreateForm(false)}>
              <Text style={styles.cancelLabel}>Iptal</Text>
            </Pressable>
            <Pressable
              style={[styles.submitButton, submitting && styles.disabled]}
              onPress={handleCreate}
              disabled={submitting}
            >
              <Text style={styles.submitLabel}>{submitting ? "Olusturuluyor..." : "Olustur"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable style={styles.addButton} onPress={() => setShowCreateForm(true)}>
          <Text style={styles.addButtonLabel}>+ Kapsul Olustur</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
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
    justifyContent: "space-between",
    alignItems: "center",
  },
  capsuleTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  lockedBadge: { color: colors.muted, fontWeight: "600", fontSize: 12 },
  availableBadge: { color: colors.accent, fontWeight: "700", fontSize: 13 },
  unlockButton: {
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: "center",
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
  },
  addButtonLabel: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
