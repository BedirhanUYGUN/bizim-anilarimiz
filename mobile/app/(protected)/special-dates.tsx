import { useLayoutEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedCounter } from "../../src/components/animated/AnimatedCounter";
import { formatCountdown } from "../../src/utils/countdown";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { useToast } from "../../src/components/ui/toast/useToast";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { confirmPrivateAction } from "../../src/utils/confirmPrivateAction";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../src/context/ThemeContext";
import { extractDetail } from "../../src/utils/extractDetail";
import { displayDateToIso, formatDateInput, isoToDisplayDate } from "../../src/utils/dateMask";
import {
  useSpecialDatesQuery,
  useCreateSpecialDate,
  useUpdateSpecialDate,
  useDeleteSpecialDate,
} from "../../src/hooks/useSpecialDates";
import { useCoupleGate } from "../../src/hooks/useCoupleGate";
import { getPrivateCacheEpoch } from "../../src/lib/relationshipCache";
import type { SpecialDate, SpecialDateCategory } from "../../src/types/api";

function daysSince(dateStr: string): number {
  // TZ-güvenli parse: "YYYY-MM-DD" formatını UTC olarak yorumla. Backend
  // days_since değerini doğrudan sunuyorsa o tercih edilmeli; bu fonksiyon
  // local UI'da fallback hesaplama yapar.
  const todayUtc = Date.UTC(
    new Date().getFullYear(),
    new Date().getMonth(),
    new Date().getDate(),
  );
  const [year, month, day] = dateStr.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day);
  return Math.floor((todayUtc - targetUtc) / (1000 * 60 * 60 * 24));
}

export default function SpecialDatesScreen() {
  const privateCacheEpoch = getPrivateCacheEpoch();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const dialog = useDialog();
  // ─── UI state only ──────────────────────────────────────────────────────────

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [category, setCategory] = useState<SpecialDateCategory>("special");
  const [formError, setFormError] = useState("");

  // ─── Queries ────────────────────────────────────────────────────────────────

  const { gate, couple, isLoading: coupleLoading, refetch: refetchCouple } = useCoupleGate();
  const datesQuery = useSpecialDatesQuery();

  const dates = datesQuery.data ?? [];

  useLayoutEffect(() => {
    setShowCreateForm(false);
    setEditingId(null);
    setTitle("");
    setEventDate("");
    setCategory("special");
    setFormError("");
  }, [couple?.id, privateCacheEpoch]);

  // ─── Mutations ──────────────────────────────────────────────────────────────

  const createMutation = useCreateSpecialDate();
  const updateMutation = useUpdateSpecialDate();
  const deleteMutation = useDeleteSpecialDate();

  // ─── Form helpers ───────────────────────────────────────────────────────────

  function resetForm() {
    setTitle("");
    setEventDate("");
    setCategory("special");
    setFormError("");
    setEditingId(null);
    setShowCreateForm(false);
  }

  function handleCategoryChange(next: SpecialDateCategory) {
    if (next === "anniversary" || next === "birthday") {
      const iso = displayDateToIso(eventDate);
      if (iso) {
        const picked = new Date(iso + "T00:00:00");
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (picked > today) {
          setEventDate(isoToDisplayDate(today.toISOString().slice(0, 10)));
        }
      }
    }
    setCategory(next);
    setFormError("");
  }

  function startEdit(sd: SpecialDate) {
    setEditingId(sd.id);
    setTitle(sd.title);
    setEventDate(isoToDisplayDate(sd.event_date));
    setCategory(sd.category);
    setFormError("");
    setShowCreateForm(false);
  }

  function handleSubmit() {
    setFormError("");
    if (gate === "solo") {
      setFormError("Özel günler için önce partnerini davet etmelisin.");
      return;
    }
    const isoEventDate = displayDateToIso(eventDate);
    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (!eventDate.trim()) { setFormError("Tarih gerekli."); return; }
    if (!isoEventDate) { setFormError("Geçersiz tarih. GG.AA.YYYY formatını kullanın."); return; }

    if (category === "anniversary" || category === "birthday") {
      const picked = new Date(isoEventDate + "T00:00:00");
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (picked > today) {
        setFormError("Yıl dönümü ve doğum günü tarihi gelecekte olamaz.");
        return;
      }
    }

    if (editingId) {
      updateMutation.mutate(
        { id: editingId, data: { title: title.trim(), event_date: isoEventDate, category } },
        {
          onSuccess: resetForm,
          onError: (err) => setFormError(extractDetail(err) ?? "İşlem başarısız oldu."),
        },
      );
    } else {
      createMutation.mutate(
        { title: title.trim(), event_date: isoEventDate, category },
        {
          onSuccess: resetForm,
          onError: (err) => setFormError(extractDetail(err) ?? "İşlem başarısız oldu."),
        },
      );
    }
  }

  async function handleDelete(id: string) {
    await confirmPrivateAction(() => dialog.confirm({
      title: "Özel günü sil?", description: "Bu tarih ve hatırlatması kalıcı olarak silinecek. Geri alınamaz.",
      danger: true, confirmLabel: "Sil", cancelLabel: "Vazgeç",
    }), getPrivateCacheEpoch, () => {
    deleteMutation.mutate(id, {
      onSuccess: () => {
        if (editingId === id) resetForm();
        toast.show({ tone: "success", title: "Özel gün silindi." });
      },
      onError: (err) => {
        const message = extractDetail(err) ?? "Özel gün silinemedi.";
        toast.show({ tone: "error", title: message });
        setFormError(message);
      },
    });
    });
  }

  function handleRetry() {
    void datesQuery.refetch();
    refetchCouple();
  }

  // ─── Loading state ──────────────────────────────────────────────────────────

  if (datesQuery.isLoading || coupleLoading) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <SkeletonLoader variant="card" />
        <SkeletonLoader variant="card" style={{ marginTop: 14 }} />
      </SafeAreaView>
    );
  }

  const isFormVisible = showCreateForm || editingId !== null;
  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
        <View style={styles.headerRow}>
          <Ionicons name="calendar" size={28} color={colors.primary} />
          <Text style={styles.heading} accessibilityRole="header">
            Özel Günler
          </Text>
        </View>

        {datesQuery.isError ? (
          <ErrorBanner
            message={extractDetail(datesQuery.error) ?? "Özel günler yüklenemedi."}
            onRetry={handleRetry}
          />
        ) : null}

        {deleteMutation.isError ? (
          <ErrorBanner
            message={extractDetail(deleteMutation.error) ?? "Silme işlemi başarısız."}
            onRetry={handleRetry}
          />
        ) : null}

        {gate === "solo" && !datesQuery.isError ? (
          <EmptyState
            icon="heart-outline"
            title="Partner daveti gerekli"
            description="Özel günler ve ilişki sayacı partnerin katıldıktan sonra açılır."
            actionLabel="Partnerini Davet Et"
            onAction={() => router.push("/(protected)/pairing")}
          />
        ) : dates.length === 0 && !isFormVisible && !datesQuery.isError ? (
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
              <View style={styles.dateCard}>
                <View style={styles.dateHeader}>
                  <Ionicons name="calendar" size={16} color={colors.secondary} />
                  <Text style={styles.dateTitle}>{d.title}</Text>
                </View>
                <Text style={styles.mutedText}>{isoToDisplayDate(d.event_date)}</Text>
                <View style={styles.counterRow}>
                  {daysSince(d.event_date) === 0 ? (
                    <Text style={styles.countdown}>Bugün</Text>
                  ) : (
                    <AnimatedCounter {...formatCountdown(-daysSince(d.event_date))} textStyle={styles.countdown} />
                  )}
                  <View style={styles.dateActions}>
                    <AnimatedPressable
                      style={styles.iconButton}
                      onPress={() => startEdit(d)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`${d.title} düzenle`}
                    >
                      <Ionicons name="create-outline" size={18} color={colors.primary} />
                    </AnimatedPressable>
                    <AnimatedPressable
                      style={styles.iconButton}
                      onPress={() => handleDelete(d.id)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`${d.title} sil`}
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
              maxLength={160}
              accessibilityLabel="Başlık"
              accessibilityHint="En fazla 160 karakter"
            />

            <View style={styles.categoryRow}>
              <AnimatedPressable
                style={[styles.categoryPill, category === "anniversary" && styles.categoryPillActive]}
                onPress={() => handleCategoryChange("anniversary")}
                accessibilityRole="button"
                accessibilityLabel="Yıl dönümü kategorisi"
                accessibilityState={{ selected: category === "anniversary" }}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    category === "anniversary" && styles.categoryPillTextActive,
                  ]}
                >
                  Yıl dönümü
                </Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.categoryPill, category === "birthday" && styles.categoryPillActive]}
                onPress={() => handleCategoryChange("birthday")}
                accessibilityRole="button"
                accessibilityLabel="Doğum günü kategorisi"
                accessibilityState={{ selected: category === "birthday" }}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    category === "birthday" && styles.categoryPillTextActive,
                  ]}
                >
                  Doğum günü
                </Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.categoryPill, category === "special" && styles.categoryPillActive]}
                onPress={() => handleCategoryChange("special")}
                accessibilityRole="button"
                accessibilityLabel="Özel kategori"
                accessibilityState={{ selected: category === "special" }}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    category === "special" && styles.categoryPillTextActive,
                  ]}
                >
                  Özel
                </Text>
              </AnimatedPressable>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Tarih (GG.AA.YYYY) *"
              placeholderTextColor={colors.muted}
              value={eventDate}
              onChangeText={(value) => setEventDate(formatDateInput(value))}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={10}
              accessibilityLabel="Tarih"
              accessibilityHint="GG.AA.YYYY formatında giriniz"
            />

            {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

            <View style={styles.actionRow}>
              <AnimatedPressable
                style={styles.cancelButton}
                onPress={resetForm}
                accessibilityRole="button"
                accessibilityLabel="İptal"
              >
                <Text style={styles.cancelLabel}>İptal</Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.submitButton, isPending && styles.disabled]}
                onPress={handleSubmit}
                disabled={isPending}
                accessibilityRole="button"
                accessibilityLabel={editingId ? "Kaydet" : "Ekle"}
                accessibilityState={{ disabled: isPending, busy: isPending }}
              >
                <Text style={styles.submitLabel}>
                  {isPending
                    ? editingId
                      ? "Kaydediliyor..."
                      : "Ekleniyor..."
                    : editingId
                      ? "Kaydet"
                      : "Ekle"}
                </Text>
              </AnimatedPressable>
            </View>
          </View>
        ) : gate === "solo" ? null : (
          <AnimatedPressable
            style={styles.addButton}
            onPress={() => {
              resetForm();
              setShowCreateForm(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Yeni özel gün ekle"
          >
            <Ionicons name="add-circle-outline" size={20} color="#fff" />
            <Text style={styles.addButtonLabel}>Özel Gün Ekle</Text>
          </AnimatedPressable>
        )}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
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
    borderLeftColor: colors.secondary,
    gap: 6,
  },
  dateHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  dateTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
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
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 12,
    marginTop: 10,
  },
  cancelButton: {
    flex: 1,
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  cancelLabel: { color: colors.muted, fontWeight: "700", fontSize: 15 },
  submitButton: {
    flex: 1.2,
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  submitLabel: { color: "#fff", fontWeight: "800", fontSize: 15 },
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
  categoryRow: {
    flexDirection: "row",
    gap: 8,
    alignSelf: "stretch",
  },
  categoryPill: {
    flex: 1,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  categoryPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  categoryPillText: {
    color: colors.text,
    fontWeight: "600",
    fontSize: 13,
  },
  categoryPillTextActive: {
    color: "#fff",
  },
  });
};
