import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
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
import { useConfetti } from "../../src/hooks/useConfetti";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { useToast } from "../../src/components/ui/toast/useToast";
import { extractDetail } from "../../src/utils/extractDetail";
import { isAtLeastOneHourFromNow, isValidDateString } from "../../src/utils/validation";
import type { FutureCapsule } from "../../src/types/api";
import {
  useCapsulesQuery,
  useCreateCapsule,
  useDeleteCapsule,
  useUnlockCapsule,
  useUpdateCapsule,
} from "../../src/hooks/useCapsules";
import { useCoupleGate } from "../../src/hooks/useCoupleGate";

function daysUntilOpen(openAt: string): number {
  const now = new Date();
  const target = new Date(openAt);
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
}

export default function CapsulesScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const dialog = useDialog();
  const toast = useToast();

  // ─── UI state only ──────────────────────────────────────────────────────────

  const [showCreateForm, setShowCreateForm] = useState(false);
  const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [formError, setFormError] = useState("");
  // M-033: unlockMutation.variables tek-istek varsayımı yapar; eşzamanlı
  // tetikleme veya hızlı yeniden tıklama edge case'inde undefined olabilir.
  // Yerel state ile aktif unlock id'yi izleyerek spinner'in doğru karta
  // çizilmesini garanti et.
  const [unlockingId, setUnlockingId] = useState<string | null>(null);

  // Edit state for the inline edit form
  const [editingCapsule, setEditingCapsule] = useState<FutureCapsule | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editOpenAt, setEditOpenAt] = useState("");
  const [editFormError, setEditFormError] = useState("");

  // ─── Queries ────────────────────────────────────────────────────────────────

  const { gate, isLoading: coupleLoading, refetch: refetchCouple } = useCoupleGate();
  const capsulesQuery = useCapsulesQuery();

  const capsules = capsulesQuery.data ?? [];

  // ─── Mutations ──────────────────────────────────────────────────────────────

  const createMutation = useCreateCapsule();
  const updateMutation = useUpdateCapsule();
  const deleteMutation = useDeleteCapsule();
  const unlockMutation = useUnlockCapsule();

  // ─── Handlers ───────────────────────────────────────────────────────────────

  function handleCreate() {
    setFormError("");
    if (gate === "solo") {
      setFormError("Zaman kapsülü için önce partnerini davet etmelisin.");
      return;
    }
    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (message.length < 8) { setFormError("Mesaj en az 8 karakter olmalı."); return; }
    if (!openAt.trim()) { setFormError("Açılış tarihi gerekli."); return; }
    if (!isValidDateString(openAt.trim())) { setFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın."); return; }
    const openAtDate = new Date(openAt.trim() + "T00:00:00Z");
    if (!isAtLeastOneHourFromNow(openAtDate)) { setFormError("Kapsül açılış tarihi en az 1 saat ileride olmalı."); return; }

    createMutation.mutate(
      {
        title: title.trim(),
        payload: message,
        open_at: openAtDate.toISOString(),
      },
      {
        onSuccess: () => {
          setTitle("");
          setMessage("");
          setOpenAt("");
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
        // Error surfaced through unlockMutation.isError below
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
    setEditTitle(capsule.title);
    // show date portion only
    setEditOpenAt(capsule.open_at.slice(0, 10));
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
    if (!editOpenAt.trim() || !isValidDateString(editOpenAt.trim())) {
      setEditFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın.");
      return;
    }
    const openAtDate = new Date(editOpenAt.trim() + "T00:00:00Z");
    if (!isAtLeastOneHourFromNow(openAtDate)) {
      setEditFormError("Kapsül açılış tarihi en az 1 saat ileride olmalı.");
      return;
    }
    updateMutation.mutate(
      { id: editingCapsule.id, patch: { title: editTitle.trim(), open_at: openAtDate.toISOString() } },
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

  // ─── Loading state ──────────────────────────────────────────────────────────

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
          capsules.map((c, index) => (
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
                  <TextInput
                    style={styles.input}
                    placeholder="Açılış tarihi (YYYY-MM-DD) *"
                    placeholderTextColor={colors.muted}
                    value={editOpenAt}
                    onChangeText={setEditOpenAt}
                    maxLength={10}
                    accessibilityLabel="Açılış tarihi"
                    accessibilityHint="YYYY-MM-DD formatında giriniz"
                  />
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
                      {daysUntilOpen(c.open_at)} gün kaldı —{" "}
                      {new Date(c.open_at).toLocaleDateString("tr-TR", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                      })}
                    </Text>
                  ) : null}

                  {c.status === "available" ? (
                    <AnimatedPressable
                      style={[
                        styles.unlockButton,
                        unlockingId === c.id && styles.disabled,
                      ]}
                      onPress={() => handleUnlock(c.id)}
                      disabled={unlockMutation.isPending}
                      accessibilityRole="button"
                      accessibilityLabel={`${c.title} kapsülünü aç`}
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

                  {c.status === "locked" ? (
                    <View style={styles.capsuleActions}>
                      <AnimatedPressable
                        style={styles.capsuleActionBtn}
                        onPress={() => handleOpenEdit(c)}
                        accessibilityRole="button"
                        accessibilityLabel={`${c.title} kapsülünü düzenle`}
                      >
                        <Ionicons name="create-outline" size={16} color={colors.secondary} />
                        <Text style={styles.capsuleActionLabel}>Düzenle</Text>
                      </AnimatedPressable>
                      <AnimatedPressable
                        style={[styles.capsuleActionBtn, styles.capsuleActionDanger]}
                        onPress={() => handleDeleteCapsule(c)}
                        accessibilityRole="button"
                        accessibilityLabel={`${c.title} kapsülünü sil`}
                      >
                        <Ionicons name="trash-outline" size={16} color={colors.primary} />
                        <Text style={[styles.capsuleActionLabel, styles.capsuleActionDangerLabel]}>Sil</Text>
                      </AnimatedPressable>
                    </View>
                  ) : null}
                </View>
              )}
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
            <TextInput
              style={styles.input}
              placeholder="Açılış tarihi (YYYY-MM-DD) *"
              placeholderTextColor={colors.muted}
              value={openAt}
              onChangeText={setOpenAt}
              maxLength={10}
              accessibilityLabel="Açılış tarihi"
              accessibilityHint="YYYY-MM-DD formatında giriniz"
            />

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
