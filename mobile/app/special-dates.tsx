import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { AnimatedCounter } from "../src/components/animated/AnimatedCounter";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { EmptyState } from "../src/components/EmptyState";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { colors } from "../src/constants/theme";
import { isValidDateString } from "../src/utils/validation";
import type { SpecialDate } from "../src/types/api";

const CATEGORY_PRESETS = ["anniversary", "birthday", "special"] as const;
const CATEGORY_LABELS: Record<string, string> = {
  anniversary: "Yıldönümü",
  birthday: "Doğum Günü",
  special: "Özel",
};

function daysSince(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + "T00:00:00");
  return Math.floor((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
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

  // Form fields (shared for create + edit)
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [category, setCategory] = useState("special");
  const [customCategory, setCustomCategory] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);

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

  function resetForm() {
    setTitle("");
    setEventDate("");
    setCategory("special");
    setCustomCategory("");
    setFormError("");
    setEditingId(null);
    setShowCreateForm(false);
  }

  function startEdit(sd: SpecialDate) {
    setEditingId(sd.id);
    setTitle(sd.title);
    setEventDate(sd.event_date);
    const isPreset = (CATEGORY_PRESETS as readonly string[]).includes(sd.category);
    if (isPreset) {
      setCategory(sd.category);
      setCustomCategory("");
    } else {
      setCategory("__custom");
      setCustomCategory(sd.category);
    }
    setFormError("");
    setShowCreateForm(false);
  }

  async function handleSubmit() {
    setFormError("");
    const finalCategory = category === "__custom" ? customCategory.trim() : category;

    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (!eventDate.trim()) { setFormError("Tarih gerekli."); return; }
    if (!isValidDateString(eventDate.trim())) { setFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın."); return; }
    if (!finalCategory) { setFormError("Kategori seçimi gerekli."); return; }

    try {
      setSubmitting(true);
      if (editingId) {
        const updated = await api.updateSpecialDate(editingId, {
          title: title.trim(),
          event_date: eventDate.trim(),
          category: finalCategory,
        });
        setDates((prev) => prev.map((d) => (d.id === editingId ? updated : d)));
      } else {
        const created = await api.createSpecialDate({
          title: title.trim(),
          event_date: eventDate.trim(),
          category: finalCategory,
        });
        setDates((prev) => [...prev, created]);
      }
      resetForm();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "İşlem başarısız oldu.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.deleteSpecialDate(id);
      setDates((prev) => prev.filter((d) => d.id !== id));
      if (editingId === id) resetForm();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Özel gün silinemedi.");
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

  const isFormVisible = showCreateForm || editingId !== null;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
      <View style={styles.headerRow}>
        <Ionicons name="calendar" size={28} color={colors.primary} />
        <Text style={styles.heading}>Özel Günler</Text>
      </View>

      {error ? <ErrorBanner message={error} onRetry={loadDates} /> : null}

      {dates.length === 0 && !isFormVisible && !error ? (
        <EmptyState
          icon="calendar-outline"
          title="Henüz özel gün yok"
          description="İlk özel gününüzü ekleyin!"
          actionLabel="Özel Gün Ekle"
          onAction={() => setShowCreateForm(true)}
        />
      ) : (
        dates.map((d, index) => (
          <Animated.View
            key={d.id}
            entering={FadeInDown.delay(Math.min(index * 80, 480)).springify().damping(14)}
          >
            <View style={[styles.dateCard, { borderLeftColor: categoryColor(d.category) }]}>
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
              <View style={styles.counterRow}>
                <AnimatedCounter value={daysSince(d.event_date)} suffix=" gündür" textStyle={styles.countdown} />
                <View style={styles.dateActions}>
                  <AnimatedPressable
                    style={styles.iconButton}
                    onPress={() => startEdit(d)}
                    hitSlop={8}
                  >
                    <Ionicons name="create-outline" size={18} color={colors.primary} />
                  </AnimatedPressable>
                  <AnimatedPressable
                    style={styles.iconButton}
                    onPress={() => handleDelete(d.id)}
                    hitSlop={8}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.muted} />
                  </AnimatedPressable>
                </View>
              </View>
            </View>
          </Animated.View>
        ))
      )}

      {isFormVisible ? (
        <View style={styles.formCard}>
          <Text style={styles.formTitle}>{editingId ? "Özel Günü Düzenle" : "Yeni Özel Gün"}</Text>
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
              <AnimatedPressable
                key={c}
                style={[styles.categoryPill, category === c && styles.categoryPillActive]}
                onPress={() => { setCategory(c); setCustomCategory(""); }}
              >
                <Ionicons name={categoryIcon(c)} size={14} color={category === c ? "#fff" : colors.text} />
                <Text style={[styles.categoryPillText, category === c && styles.categoryPillTextActive]}>
                  {CATEGORY_LABELS[c]}
                </Text>
              </AnimatedPressable>
            ))}
            <AnimatedPressable
              style={[styles.categoryPill, category === "__custom" && styles.categoryPillActive]}
              onPress={() => setCategory("__custom")}
            >
              <Ionicons name="ellipsis-horizontal" size={14} color={category === "__custom" ? "#fff" : colors.text} />
              <Text style={[styles.categoryPillText, category === "__custom" && styles.categoryPillTextActive]}>
                Diğer
              </Text>
            </AnimatedPressable>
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
            <AnimatedPressable style={styles.cancelButton} onPress={resetForm}>
              <Text style={styles.cancelLabel}>İptal</Text>
            </AnimatedPressable>
            <AnimatedPressable
              style={[styles.submitButton, submitting && styles.disabled]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              <Text style={styles.submitLabel}>
                {submitting ? (editingId ? "Kaydediliyor..." : "Ekleniyor...") : (editingId ? "Kaydet" : "Ekle")}
              </Text>
            </AnimatedPressable>
          </View>
        </View>
      ) : (
        <AnimatedPressable style={styles.addButton} onPress={() => { resetForm(); setShowCreateForm(true); }}>
          <Ionicons name="add-circle-outline" size={20} color="#fff" />
          <Text style={styles.addButtonLabel}>Özel Gün Ekle</Text>
        </AnimatedPressable>
      )}
      </ScrollView>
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
  counterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  countdown: { color: colors.secondary, fontWeight: "700", fontSize: 15 },
  dateActions: {
    flexDirection: "row",
    gap: 12,
  },
  iconButton: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: colors.background,
  },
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
