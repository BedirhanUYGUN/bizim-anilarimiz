import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { EmptyState } from "../src/components/EmptyState";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { colors } from "../src/constants/theme";
import { isValidDateString } from "../src/utils/validation";
import type { SpecialDate } from "../src/types/api";

const CATEGORY_PRESETS = ["anniversary", "birthday", "special"] as const;
const CATEGORY_LABELS: Record<string, string> = {
  anniversary: "Yıldönümü",
  birthday: "Doğum Günü",
  special: "Özel",
};

function daysUntil(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + "T00:00:00");
  // For recurring dates, calculate next occurrence
  const thisYear = new Date(today.getFullYear(), target.getMonth(), target.getDate());
  const nextOccurrence = thisYear >= today
    ? thisYear
    : new Date(today.getFullYear() + 1, target.getMonth(), target.getDate());
  return Math.ceil((nextOccurrence.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function categoryColor(category: string): string {
  switch (category) {
    case "anniversary": return colors.primary;
    case "birthday": return colors.accent;
    default: return colors.secondary;
  }
}

function categoryIcon(category: string): keyof typeof Ionicons.glyphMap {
  switch (category) {
    case "anniversary": return "heart";
    case "birthday": return "gift";
    default: return "star";
  }
}

export default function SpecialDatesScreen() {
  const [dates, setDates] = useState<SpecialDate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Form fields
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [category, setCategory] = useState("special");
  const [customCategory, setCustomCategory] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const loadDates = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.listSpecialDates();
      setDates(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Özel günler yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDates();
  }, [loadDates]);

  async function handleCreate() {
    setFormError("");
    const finalCategory = category === "__custom" ? customCategory.trim() : category;

    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (!eventDate.trim()) { setFormError("Tarih gerekli."); return; }
    if (!isValidDateString(eventDate.trim())) { setFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın."); return; }
    if (!finalCategory) { setFormError("Kategori seçimi gerekli."); return; }

    try {
      setSubmitting(true);
      const created = await api.createSpecialDate({
        title: title.trim(),
        event_date: eventDate.trim(),
        category: finalCategory,
      });
      setDates((prev) => [...prev, created]);
      setTitle("");
      setEventDate("");
      setCategory("special");
      setCustomCategory("");
      setShowCreateForm(false);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Özel gün eklenemedi.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Ionicons name="calendar" size={28} color={colors.primary} />
        <Text style={styles.heading}>Özel Günler</Text>
      </View>

      {error ? <ErrorBanner message={error} onRetry={loadDates} /> : null}

      {dates.length === 0 && !showCreateForm && !error ? (
        <EmptyState
          icon="calendar-outline"
          title="Henüz özel gün yok"
          description="İlk özel gününüzü ekleyin!"
          actionLabel="Özel Gün Ekle"
          onAction={() => setShowCreateForm(true)}
        />
      ) : (
        dates.map((d) => (
          <View key={d.id} style={[styles.dateCard, { borderLeftColor: categoryColor(d.category) }]}>
            <View style={styles.dateHeader}>
              <Ionicons name={categoryIcon(d.category)} size={16} color={categoryColor(d.category)} />
              <Text style={styles.dateTitle}>{d.title}</Text>
              <View style={[styles.badge, { backgroundColor: categoryColor(d.category) }]}>
                <Text style={styles.badgeText}>
                  {CATEGORY_LABELS[d.category] ?? d.category}
                </Text>
              </View>
            </View>
            <Text style={styles.mutedText}>{d.event_date}</Text>
            <Text style={styles.countdown}>{daysUntil(d.event_date)} gün kaldı</Text>
          </View>
        ))
      )}

      {showCreateForm ? (
        <View style={styles.formCard}>
          <Text style={styles.formTitle}>Yeni Özel Gün</Text>
          <TextInput
            style={styles.input}
            placeholder="Başlık *"
            placeholderTextColor={colors.muted}
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={styles.input}
            placeholder="Tarih (YYYY-MM-DD) *"
            placeholderTextColor={colors.muted}
            value={eventDate}
            onChangeText={setEventDate}
          />

          <View style={styles.categoryRow}>
            {CATEGORY_PRESETS.map((c) => (
              <Pressable
                key={c}
                style={[styles.categoryPill, category === c && styles.categoryPillActive]}
                onPress={() => { setCategory(c); setCustomCategory(""); }}
              >
                <Ionicons name={categoryIcon(c)} size={14} color={category === c ? "#fff" : colors.text} />
                <Text style={[styles.categoryPillText, category === c && styles.categoryPillTextActive]}>
                  {CATEGORY_LABELS[c]}
                </Text>
              </Pressable>
            ))}
            <Pressable
              style={[styles.categoryPill, category === "__custom" && styles.categoryPillActive]}
              onPress={() => setCategory("__custom")}
            >
              <Ionicons name="ellipsis-horizontal" size={14} color={category === "__custom" ? "#fff" : colors.text} />
              <Text style={[styles.categoryPillText, category === "__custom" && styles.categoryPillTextActive]}>
                Diğer
              </Text>
            </Pressable>
          </View>

          {category === "__custom" ? (
            <TextInput
              style={styles.input}
              placeholder="Kategori adı"
              placeholderTextColor={colors.muted}
              value={customCategory}
              onChangeText={setCustomCategory}
            />
          ) : null}

          {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

          <View style={styles.actionRow}>
            <Pressable style={styles.cancelButton} onPress={() => { setShowCreateForm(false); setFormError(""); }}>
              <Text style={styles.cancelLabel}>İptal</Text>
            </Pressable>
            <Pressable
              style={[styles.submitButton, submitting && styles.disabled]}
              onPress={handleCreate}
              disabled={submitting}
            >
              <Text style={styles.submitLabel}>{submitting ? "Ekleniyor..." : "Ekle"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable style={styles.addButton} onPress={() => setShowCreateForm(true)}>
          <Ionicons name="add-circle-outline" size={20} color="#fff" />
          <Text style={styles.addButtonLabel}>Özel Gün Ekle</Text>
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
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  dateCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderLeftWidth: 4,
    gap: 6,
  },
  dateHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  dateTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  badge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  countdown: { color: colors.secondary, fontWeight: "700", fontSize: 15 },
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
  categoryRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  categoryPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  categoryPillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  categoryPillText: { color: colors.text, fontWeight: "600", fontSize: 13 },
  categoryPillTextActive: { color: "#fff" },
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
