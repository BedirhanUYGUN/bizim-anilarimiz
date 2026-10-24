import { useLayoutEffect, useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import DateTimePicker from "@react-native-community/datetimepicker";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { useConfetti } from "../../src/hooks/useConfetti";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { useToast } from "../../src/components/ui/toast/useToast";
import { extractDetail } from "../../src/utils/extractDetail";
import type { FutureCapsule } from "../../src/types/api";
import {
  useCapsulesQuery,
  useCreateCapsule,
  useDeleteCapsule,
  useUnlockCapsule,
  useUpdateCapsule,
} from "../../src/hooks/useCapsules";
import { useCoupleGate } from "../../src/hooks/useCoupleGate";
import { getPrivateCacheEpoch } from "../../src/lib/relationshipCache";

// ─── Tarih yardımcıları ───────────────────────────────────────────────────────

/** YYYY-MM-DD gün string'i döndürür. */
function toDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Bugün + 1 gün (saat 00:00 yerel). minimumDate için. */
function getTomorrow(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Kapsülün oluşturanının timezone'unda gün gösterimi.
 * `open_at` UTC ISO datetime; `timezone` IANA string (ör. "Europe/Istanbul").
 */
function formatOpenAt(openAt: string, timezone: string): string {
  return new Date(openAt).toLocaleDateString("tr-TR", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Kapsülün açılmasına kaç gün kaldığını timezone'a göre hesaplar. */
function daysUntilOpen(openAt: string, timezone: string): number {
  const nowStr = new Date().toLocaleDateString("tr-TR", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  // dd.mm.yyyy → Date nesnesine çevir
  const [day, month, year] = nowStr.split(".");
  const todayLocal = new Date(`${year}-${month}-${day}T00:00:00`);

  const targetStr = new Date(openAt).toLocaleDateString("tr-TR", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [tDay, tMonth, tYear] = targetStr.split(".");
  const targetLocal = new Date(`${tYear}-${tMonth}-${tDay}T00:00:00`);

  return Math.max(0, Math.ceil((targetLocal.getTime() - todayLocal.getTime()) / (1000 * 60 * 60 * 24)));
}

// ─── Ekran ────────────────────────────────────────────────────────────────────

export default function CapsulesScreen() {
  const privateCacheEpoch = getPrivateCacheEpoch();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const dialog = useDialog();
  const toast = useToast();
  const { session } = useAuth();
  const myId = session?.user.id;

  // ─── UI state ─────────────────────────────────────────────────────────────

  const [showCreateForm, setShowCreateForm] = useState(false);
  const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  // Date picker state — başlangıç değeri yarın
  const [openAtDate, setOpenAtDate] = useState<Date>(getTomorrow);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [formError, setFormError] = useState("");

  // M-033: yerel state ile aktif unlock id takibi
  const [unlockingId, setUnlockingId] = useState<string | null>(null);

  // Düzenleme state
  const [editingCapsule, setEditingCapsule] = useState<FutureCapsule | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editOpenAtDate, setEditOpenAtDate] = useState<Date>(getTomorrow);
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const [editFormError, setEditFormError] = useState("");

  // ─── Queries ──────────────────────────────────────────────────────────────

  const { gate, couple, isLoading: coupleLoading, refetch: refetchCouple } = useCoupleGate();
  const capsulesQuery = useCapsulesQuery();
  const capsules = capsulesQuery.data ?? [];

  useLayoutEffect(() => {
    setShowCreateForm(false);
    setTitle("");
    setMessage("");
    setOpenAtDate(getTomorrow());
    setShowDatePicker(false);
    setFormError("");
    setUnlockingId(null);
    setEditingCapsule(null);
    setEditTitle("");
    setEditOpenAtDate(getTomorrow());
    setShowEditDatePicker(false);
    setEditFormError("");
  }, [couple?.id, privateCacheEpoch]);

  // ─── Mutations ────────────────────────────────────────────────────────────

  const createMutation = useCreateCapsule();
  const updateMutation = useUpdateCapsule();
  const deleteMutation = useDeleteCapsule();
  const unlockMutation = useUnlockCapsule();

  // ─── Timezone yardımcısı ──────────────────────────────────────────────────

  /**
   * Kapsülün oluşturanının timezone'unu couple members listesinden bulur.
   * Bulunamazsa "Europe/Istanbul" fallback.
   */
  function creatorTimezone(capsule: FutureCapsule): string {
    const member = couple?.members.find((m) => m.id === capsule.created_by_profile_id);
    return member?.timezone ?? "Europe/Istanbul";
  }

  // ─── Handlers ─────────────────────────────────────────────────────────────

  function handleCreate() {
    setFormError("");
    if (gate === "solo") {
      setFormError("Zaman kapsülü için önce partnerini davet etmelisin.");
      return;
    }
    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (message.length < 8) { setFormError("Mesaj en az 8 karakter olmalı."); return; }

    // Backend "en erken yarın" kuralını uygular; burada sadece gün gönderiyoruz.
    createMutation.mutate(
      {
        title: title.trim(),
        payload: message,
        open_at: toDateString(openAtDate),
      },
      {
        onSuccess: () => {
          setTitle("");
          setMessage("");
          setOpenAtDate(getTomorrow());
          setShowCreateForm(false);
          setFormError("");
        },
        onError: (err) => setFormError(extractDetail(err) ?? "Kapsül oluşturulamadı."),
      },
    );
  }

  function handleUnlock(id: string) {
    if (unlockingId) return;
    setUnlockingId(id);
    unlockMutation.mutate(id, {
      onSuccess: () => triggerConfetti(),
      onError: (err) => {
        void err;
      },
      onSettled: () => {
        setUnlockingId(null);
      },
    });
  }

  function handleRetry() {
    void capsulesQuery.refetch();
    refetchCouple();
  }

  function handleOpenEdit(capsule: FutureCapsule) {
    setEditingCapsule(capsule);
    setEditTitle(capsule.title ?? "");
    // open_at UTC ISO → yerel Date nesnesine çevir (picker için)
    setEditOpenAtDate(new Date(capsule.open_at));
    setEditFormError("");
  }

  function handleCancelEdit() {
    setEditingCapsule(null);
    setEditFormError("");
  }

  function handleSaveEdit() {
    if (!editingCapsule) return;
    setEditFormError("");
    if (!editTitle.trim()) { setEditFormError("Başlık gerekli."); return; }

    updateMutation.mutate(
      { id: editingCapsule.id, patch: { title: editTitle.trim(), open_at: toDateString(editOpenAtDate) } },
      {
        onSuccess: () => {
          setEditingCapsule(null);
          toast.show({ tone: "success", title: "Kapsül güncellendi." });
        },
        onError: (err) => {
          setEditFormError(extractDetail(err) ?? "Kapsül güncellenemedi.");
        },
      },
    );
  }

  async function handleDeleteCapsule(capsule: FutureCapsule) {
    const confirmed = await dialog.confirm({
      title: "Kapsülü sil",
      description: "Bu kapsülü silmek istediğine emin misin?",
      danger: true,
      confirmLabel: "Sil",
      cancelLabel: "Vazgeç",
    });
    if (!confirmed) return;
    deleteMutation.mutate(capsule.id, {
      onError: (err) => {
        toast.show({
          tone: "error",
          title: "Kapsül silinemedi",
          description: extractDetail(err) ?? undefined,
        });
      },
    });
  }

  // ─── Loading state ────────────────────────────────────────────────────────

  if (capsulesQuery.isLoading || coupleLoading) {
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
        bottomOffset={spacing.bottomOffset}
      >
        <ConfettiHearts active={showConfetti} onComplete={dismissConfetti} />

        <View style={styles.headerRow}>
          <Ionicons name="time" size={28} color={colors.primary} />
          <Text style={styles.heading} accessibilityRole="header">
            Zaman Kapsülleri
          </Text>
        </View>

        {capsulesQuery.isError ? (
          <ErrorBanner
            message={extractDetail(capsulesQuery.error) ?? "Kapsüller yüklenemedi."}
            onRetry={handleRetry}
          />
        ) : null}

        {unlockMutation.isError ? (
          <ErrorBanner
            message={extractDetail(unlockMutation.error) ?? "Kapsül açılamadı."}
            onRetry={() => unlockMutation.reset()}
          />
        ) : null}

        {gate === "solo" && !capsulesQuery.isError ? (
          <EmptyState
            icon="heart-outline"
            title="Partner daveti gerekli"
            description="Zaman kapsülleri ortak çift alanı açıldıktan sonra kullanılabilir."
            actionLabel="Partnerini Davet Et"
            onAction={() => router.push("/(protected)/pairing")}
          />
        ) : capsules.length === 0 && !showCreateForm && !capsulesQuery.isError ? (
          <EmptyState
            icon="time-outline"
            title="Henüz kapsül yok"
            description="Geleceğe bir mesaj bırakın!"
            actionLabel="Kapsül Oluştur"
            onAction={() => setShowCreateForm(true)}
          />
        ) : (
          capsules.map((c, index) => {
            const isCreator = c.created_by_profile_id === myId;
            const isLocked = c.status === "locked";
            // Karar 1: kilitli + oluşturan değilse başlık null gelir
            const displayTitle = c.title ?? (isLocked && !isCreator ? "🔒 Kilitli kapsül" : "Kapsül");
            const tz = creatorTimezone(c);

            return (
              <Animated.View
                key={c.id}
                entering={FadeInDown.delay(Math.min(index * 80, 480)).springify().damping(14)}
              >
                {editingCapsule?.id === c.id ? (
                  <View style={styles.formCard}>
                    <Text style={styles.formTitle}>Kapsülü Düzenle</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Başlık *"
                      placeholderTextColor={colors.muted}
                      value={editTitle}
                      onChangeText={setEditTitle}
                      maxLength={160}
                      accessibilityLabel="Kapsül başlığı"
                    />
                    {/* Native date picker — düzenleme */}
                    <AnimatedPressable
                      style={styles.datePickerButton}
                      onPress={() => setShowEditDatePicker(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Açılış tarihi seç"
                    >
                      <Ionicons name="calendar-outline" size={18} color={colors.muted} />
                      <Text style={styles.datePickerText}>
                        {toDateString(editOpenAtDate)}
                      </Text>
                    </AnimatedPressable>
                    {showEditDatePicker ? (
                      <DateTimePicker
                        value={editOpenAtDate}
                        mode="date"
                        display={Platform.OS === "ios" ? "spinner" : "default"}
                        minimumDate={getTomorrow()}
                        onChange={(_event, date) => {
                          setShowEditDatePicker(Platform.OS === "ios");
                          if (date) setEditOpenAtDate(date);
                        }}
                      />
                    ) : null}
                    {editFormError ? <Text style={styles.errorText}>{editFormError}</Text> : null}
                    <View style={styles.actionRow}>
                      <AnimatedPressable
                        style={styles.cancelButton}
                        onPress={handleCancelEdit}
                        disabled={updateMutation.isPending}
                        accessibilityRole="button"
                        accessibilityLabel="İptal"
                      >
                        <Text style={styles.cancelLabel}>İptal</Text>
                      </AnimatedPressable>
                      <AnimatedPressable
                        style={[styles.submitButton, updateMutation.isPending && styles.disabled]}
                        onPress={handleSaveEdit}
                        disabled={updateMutation.isPending}
                        accessibilityRole="button"
                        accessibilityLabel="Kaydet"
                        accessibilityState={{ disabled: updateMutation.isPending, busy: updateMutation.isPending }}
                      >
                        <Text style={styles.submitLabel}>
                          {updateMutation.isPending ? "Kaydediliyor..." : "Kaydet"}
                        </Text>
                      </AnimatedPressable>
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.capsuleCard,
                      isLocked && styles.capsuleLocked,
                      c.status === "available" && styles.capsuleAvailable,
                    ]}
                  >
                    <View style={styles.capsuleHeader}>
                      <Ionicons
                        name={c.status === "opened" ? "lock-open" : c.status === "available" ? "gift" : "lock-closed"}
                        size={18}
                        color={c.status === "available" ? colors.accent : colors.muted}
                      />
                      <Text style={styles.capsuleTitle}>{displayTitle}</Text>
                      {isLocked ? (
                        <Text style={styles.lockedBadge}>Kilitli</Text>
                      ) : null}
                      {c.status === "available" ? (
                        <Text style={styles.availableBadge}>Açılmaya hazır!</Text>
                      ) : null}
                    </View>

                    {isLocked ? (
                      <Text style={styles.mutedText}>
                        {daysUntilOpen(c.open_at, tz)} gün kaldı —{" "}
                        {formatOpenAt(c.open_at, tz)}
                      </Text>
                    ) : null}

                    {/* "Kapsülü Aç" her iki üyede görünür (Karar 5) */}
                    {c.status === "available" ? (
                      <AnimatedPressable
                        style={[
                          styles.unlockButton,
                          unlockingId === c.id && styles.disabled,
                        ]}
                        onPress={() => handleUnlock(c.id)}
                        disabled={unlockMutation.isPending}
                        accessibilityRole="button"
                        accessibilityLabel={`${displayTitle} kapsülünü aç`}
                        accessibilityState={{
                          disabled: unlockMutation.isPending,
                          busy: unlockingId === c.id,
                        }}
                      >
                        <Ionicons name="lock-open" size={18} color="#fff" />
                        <Text style={styles.unlockLabel}>
                          {unlockingId === c.id ? "Açılıyor..." : "Kapsülü Aç"}
                        </Text>
                      </AnimatedPressable>
                    ) : null}

                    {c.status === "opened" && c.payload ? (
                      <View style={styles.payloadBox}>
                        <Text style={styles.payloadText}>{c.payload}</Text>
                      </View>
                    ) : null}

                    {/* Düzenle/Sil yalnızca kilitli ve oluşturan (Karar 5) */}
                    {isLocked && isCreator ? (
                      <View style={styles.capsuleActions}>
                        <AnimatedPressable
                          style={styles.capsuleActionBtn}
                          onPress={() => handleOpenEdit(c)}
                          accessibilityRole="button"
                          accessibilityLabel={`${displayTitle} kapsülünü düzenle`}
                        >
                          <Ionicons name="create-outline" size={16} color={colors.secondary} />
                          <Text style={styles.capsuleActionLabel}>Düzenle</Text>
                        </AnimatedPressable>
                        <AnimatedPressable
                          style={[styles.capsuleActionBtn, styles.capsuleActionDanger]}
                          onPress={() => handleDeleteCapsule(c)}
                          accessibilityRole="button"
                          accessibilityLabel={`${displayTitle} kapsülünü sil`}
                        >
                          <Ionicons name="trash-outline" size={16} color={colors.primary} />
                          <Text style={[styles.capsuleActionLabel, styles.capsuleActionDangerLabel]}>Sil</Text>
                        </AnimatedPressable>
                      </View>
                    ) : null}
                  </View>
                )}
              </Animated.View>
            );
          })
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
              maxLength={160}
              accessibilityLabel="Kapsül başlığı"
              accessibilityHint="En fazla 160 karakter"
            />
            <TextInput
              style={[styles.input, styles.textarea]}
              placeholder="Mesaj (min 8 karakter) *"
              placeholderTextColor={colors.muted}
              value={message}
              onChangeText={setMessage}
              multiline
              maxLength={5000}
              accessibilityLabel="Kapsül mesajı"
              accessibilityHint="En az 8, en fazla 5000 karakter"
            />
            {/* Native date picker — oluşturma */}
            <AnimatedPressable
              style={styles.datePickerButton}
              onPress={() => setShowDatePicker(true)}
              accessibilityRole="button"
              accessibilityLabel="Açılış tarihi seç"
            >
              <Ionicons name="calendar-outline" size={18} color={colors.muted} />
              <Text style={styles.datePickerText}>
                {toDateString(openAtDate)}
              </Text>
            </AnimatedPressable>
            {showDatePicker ? (
              <DateTimePicker
                value={openAtDate}
                mode="date"
                display={Platform.OS === "ios" ? "spinner" : "default"}
                minimumDate={getTomorrow()}
                onChange={(_event, date) => {
                  setShowDatePicker(Platform.OS === "ios");
                  if (date) setOpenAtDate(date);
                }}
              />
            ) : null}

            {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

            <View style={styles.actionRow}>
              <AnimatedPressable
                style={styles.cancelButton}
                onPress={() => {
                  setShowCreateForm(false);
                  setFormError("");
                }}
                accessibilityRole="button"
                accessibilityLabel="İptal"
              >
                <Text style={styles.cancelLabel}>İptal</Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.submitButton, createMutation.isPending && styles.disabled]}
                onPress={handleCreate}
                disabled={createMutation.isPending}
                accessibilityRole="button"
                accessibilityLabel="Kapsül oluştur"
                accessibilityState={{ disabled: createMutation.isPending, busy: createMutation.isPending }}
              >
                <Text style={styles.submitLabel}>
                  {createMutation.isPending ? "Oluşturuluyor..." : "Oluştur"}
                </Text>
              </AnimatedPressable>
            </View>
          </View>
        ) : gate === "solo" ? null : (
          <AnimatedPressable
            style={styles.addButton}
            onPress={() => setShowCreateForm(true)}
            accessibilityRole="button"
            accessibilityLabel="Yeni kapsül oluştur"
          >
            <Ionicons name="add-circle-outline" size={20} color="#fff" />
            <Text style={styles.addButtonLabel}>Kapsül Oluştur</Text>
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
    backgroundColor: colors.surface,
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
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  textarea: { minHeight: 100, textAlignVertical: "top" },
  datePickerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  datePickerText: { color: colors.text, fontSize: 15 },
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
  capsuleActions: {
    flexDirection: "row",
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
    marginTop: 4,
  },
  capsuleActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  capsuleActionDanger: {
    borderColor: colors.primary,
  },
  capsuleActionLabel: {
    color: colors.secondary,
    fontWeight: "700",
    fontSize: 13,
  },
  capsuleActionDangerLabel: {
    color: colors.primary,
  },
  });
};
