import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../../src/api/client";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { BucketItemForm } from "../../src/components/BucketItemForm";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { colors } from "../../src/constants/theme";
import type { BucketItem, Memory } from "../../src/types/api";

export default function BucketScreen() {
  const [items, setItems] = useState<BucketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingItem, setEditingItem] = useState<BucketItem | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // Confetti on completion
  const [showConfetti, setShowConfetti] = useState(false);

  // F3.3 — Completion state
  const [completingItem, setCompletingItem] = useState<BucketItem | null>(null);
  const [proofMemories, setProofMemories] = useState<Memory[]>([]);
  const [loadingProofs, setLoadingProofs] = useState(false);
  const [completingError, setCompletingError] = useState("");

  const loadItems = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.listBucketItems();
      setItems(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Bucket list yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  async function handleCreate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) {
    try {
      setError("");
      const created = await api.createBucketItem(data);
      setItems((prev) => [...prev, created]);
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Eklenemedi.");
    }
  }

  async function handleUpdate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) {
    if (!editingItem) return;
    try {
      setError("");
      const updated = await api.updateBucketItem(editingItem.id, {
        title: data.title,
        description: data.description,
        target_date: data.target_date,
        latitude: data.latitude,
        longitude: data.longitude,
      });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setEditingItem(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Güncellenemedi.");
    }
  }

  async function handleArchive(id: string) {
    try {
      setError("");
      const updated = await api.updateBucketItem(id, { status: "archived" });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Arşivlenemedi.");
    }
  }

  async function handleDelete(id: string) {
    try {
      setError("");
      await api.deleteBucketItem(id);
      setItems((prev) => prev.filter((i) => i.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Silinemedi.");
    }
  }

  function formatDateDMY(dateStr: string): string {
    const [year, month, day] = dateStr.split("-");
    return `${day}.${month}.${year}`;
  }

  // F3.3 — Start completion flow
  async function handleStartComplete(item: BucketItem) {
    try {
      setCompletingItem(item);
      setCompletingError("");
      setLoadingProofs(true);
      const memories = await api.listMemories();
      const withPhotos = memories.filter((m) =>
        m.media.some((media) => media.media_type === "photo")
      );
      setProofMemories(withPhotos);
    } catch (err) {
      setCompletingError(err instanceof ApiError ? err.detail : "Anılar yüklenemedi.");
    } finally {
      setLoadingProofs(false);
    }
  }

  async function handleComplete(proofMemoryId: string) {
    if (!completingItem) return;
    try {
      setCompletingError("");
      const updated = await api.completeBucketItem(completingItem.id, proofMemoryId);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setCompletingItem(null);
      setProofMemories([]);
      setShowConfetti(true);
    } catch (err) {
      setCompletingError(err instanceof ApiError ? err.detail : "Tamamlanamadı. Kanıt fotoğrafı gerekli.");
    }
  }

  const plannedItems = items.filter((i) => i.status === "planned");
  const archivedItems = items.filter((i) => i.status === "archived");
  const completedItems = items.filter((i) => i.status === "completed");

  if (loading) {
    return (
      <View style={styles.screen}>
        <View style={styles.content}>
          <SkeletonLoader variant="card" style={{ marginBottom: 12 }} />
          <SkeletonLoader variant="card" style={{ marginBottom: 12 }} />
          <SkeletonLoader variant="card" />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ConfettiHearts active={showConfetti} onComplete={() => setShowConfetti(false)} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Bucket List</Text>

        {error ? <ErrorBanner message={error} onRetry={loadItems} /> : null}

        {plannedItems.length === 0 && completedItems.length === 0 && !showCreateForm && !error ? (
          <EmptyState
            icon="checkbox-outline"
            title="Bucket list boş"
            description="İlk hedefinizi ekleyerek başlayın!"
            actionLabel="Hedef Ekle"
            onAction={() => setShowCreateForm(true)}
          />
        ) : (
          [...plannedItems, ...completedItems].map((item, index) => (
            <Animated.View
              key={item.id}
              entering={FadeInDown.delay(Math.min(index * 80, 480)).springify().damping(14)}
            >
            <AnimatedPressable
              style={styles.itemCard}
              onPress={() => item.status === "planned" ? setEditingItem(item) : null}
            >
              <View style={styles.itemHeader}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                <View style={[styles.typeBadge, item.type === "place" ? styles.placeBadge : styles.activityBadge]}>
                  <Ionicons
                    name={item.type === "place" ? "location" : "bicycle"}
                    size={12}
                    color="#fff"
                  />
                  <Text style={styles.typeBadgeText}>
                    {item.type === "place" ? "Mekân" : "Aktivite"}
                  </Text>
                </View>
              </View>

              {item.description ? (
                <Text style={styles.mutedText} numberOfLines={2}>{item.description}</Text>
              ) : null}

              <View style={styles.itemFooter}>
                {item.target_date ? (
                  <Text style={styles.targetDate}>
                    <Ionicons name="calendar-outline" size={12} color={colors.muted} />{" "}
                    {formatDateDMY(item.target_date)}
                  </Text>
                ) : null}
                {item.latitude != null && item.longitude != null ? (
                  <Text style={styles.targetDate}>
                    <Ionicons name="location-outline" size={12} color={colors.muted} />{" "}
                    {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                  </Text>
                ) : null}
                <View style={[
                  styles.statusBadge,
                  item.status === "completed" ? styles.completedBadge : styles.plannedBadge,
                ]}>
                  <Text style={styles.statusBadgeText}>
                    {item.status === "completed" ? "Tamamlandı" : "Planlı"}
                  </Text>
                </View>
              </View>

              {item.status === "planned" ? (
                <View style={styles.itemActions}>
                  <AnimatedPressable
                    style={styles.completeButton}
                    onPress={(e) => { e.stopPropagation?.(); handleStartComplete(item); }}
                  >
                    <Ionicons name="checkmark-circle" size={14} color="#fff" />
                    <Text style={styles.completeLabel}>Tamamla</Text>
                  </AnimatedPressable>
                  <AnimatedPressable
                    style={styles.archiveButton}
                    onPress={(e) => { e.stopPropagation?.(); handleArchive(item.id); }}
                  >
                    <Ionicons name="archive-outline" size={14} color={colors.muted} />
                    <Text style={styles.archiveLabel}>Arşivle</Text>
                  </AnimatedPressable>
                  <AnimatedPressable
                    style={styles.deleteButton}
                    onPress={(e) => { e.stopPropagation?.(); handleDelete(item.id); }}
                  >
                    <Ionicons name="trash-outline" size={14} color={colors.primary} />
                    <Text style={styles.deleteLabel}>Sil</Text>
                  </AnimatedPressable>
                </View>
              ) : null}
            </AnimatedPressable>
            </Animated.View>
          ))
        )}

        {archivedItems.length > 0 ? (
          <>
            <AnimatedPressable onPress={() => setShowArchived(!showArchived)}>
              <Text style={styles.toggleArchived}>
                <Ionicons name={showArchived ? "eye-off-outline" : "archive-outline"} size={14} color={colors.secondary} />{" "}
                {showArchived ? "Arşivi Gizle" : `Arşivlenmiş (${archivedItems.length})`}
              </Text>
            </AnimatedPressable>
            {showArchived
              ? archivedItems.map((item) => (
                  <View key={item.id} style={[styles.itemCard, styles.archivedCard]}>
                    <Text style={styles.itemTitle}>{item.title}</Text>
                    <Text style={styles.mutedText}>
                      {item.type === "place" ? "Mekân" : "Aktivite"} — Arşivlendi
                    </Text>
                  </View>
                ))
              : null}
          </>
        ) : null}
      </ScrollView>

      {/* Create/Edit overlay */}
      {(showCreateForm || editingItem) ? (
        <View style={styles.overlay}>
          <View style={styles.overlayCard}>
            <Text style={styles.overlayTitle}>
              {editingItem ? "Düzenle" : "Yeni Hedef"}
            </Text>
            <BucketItemForm
              initialValues={editingItem ?? undefined}
              submitLabel={editingItem ? "Kaydet" : "Ekle"}
              onSubmit={editingItem ? handleUpdate : handleCreate}
              onCancel={() => { setShowCreateForm(false); setEditingItem(null); }}
            />
          </View>
        </View>
      ) : null}

      {/* F3.3 — Proof selection overlay */}
      {completingItem ? (
        <View style={styles.overlay}>
          <View style={styles.overlayCard}>
            <Text style={styles.overlayTitle}>
              <Ionicons name="camera-outline" size={20} color={colors.text} />{" "}
              Kanıt Fotoğrafı Seç
            </Text>
            <Text style={styles.mutedText}>
              &quot;{completingItem.title}&quot; için fotoğraflı bir anı seç:
            </Text>

            {completingError ? <Text style={styles.errorText}>{completingError}</Text> : null}

            {loadingProofs ? (
              <SkeletonLoader variant="text" count={2} />
            ) : proofMemories.length === 0 ? (
              <Text style={styles.mutedText}>
                Fotoğraflı anı bulunamadı. Önce bir anı oluştur.
              </Text>
            ) : (
              <ScrollView style={styles.proofList} nestedScrollEnabled>
                {proofMemories.map((memory) => (
                  <AnimatedPressable
                    key={memory.id}
                    style={styles.proofItem}
                    onPress={() => handleComplete(memory.id)}
                  >
                    <Text style={styles.proofTitle}>
                      {memory.text || "Medyalı anı"}
                    </Text>
                    <Text style={styles.proofMeta}>
                      {new Date(memory.happened_at).toLocaleDateString()} — {memory.media.length} medya
                    </Text>
                  </AnimatedPressable>
                ))}
              </ScrollView>
            )}

            <AnimatedPressable
              style={styles.cancelOverlay}
              onPress={() => { setCompletingItem(null); setProofMemories([]); setCompletingError(""); }}
            >
              <Text style={styles.cancelOverlayLabel}>İptal</Text>
            </AnimatedPressable>
          </View>
        </View>
      ) : null}

      {/* FAB */}
      {!showCreateForm && !editingItem && !completingItem ? (
        <AnimatedPressable style={styles.fab} onPress={() => setShowCreateForm(true)}>
          <Ionicons name="add" size={28} color="#fff" />
        </AnimatedPressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, paddingBottom: 80 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  itemCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  archivedCard: { opacity: 0.55 },
  itemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  itemTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  typeBadge: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  placeBadge: { backgroundColor: colors.secondary },
  activityBadge: { backgroundColor: colors.accent },
  typeBadgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  itemFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  targetDate: { color: colors.muted, fontSize: 13 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  plannedBadge: { backgroundColor: colors.border },
  completedBadge: { backgroundColor: colors.primary },
  statusBadgeText: { fontSize: 11, fontWeight: "600", color: colors.text },
  // F3.3 — Item actions row
  itemActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  completeButton: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  completeLabel: { color: "#fff", fontSize: 12, fontWeight: "700" },
  archiveButton: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  archiveLabel: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  deleteButton: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  deleteLabel: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  toggleArchived: { color: colors.secondary, fontWeight: "700", textAlign: "center", paddingVertical: 8 },
  // Overlay
  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "center",
    padding: 24,
  },
  overlayCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 20,
    gap: 14,
    maxHeight: "80%",
  },
  overlayTitle: { fontSize: 20, fontWeight: "700", color: colors.text },
  // F3.3 — Proof selection
  proofList: { maxHeight: 300 },
  proofItem: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  proofTitle: { color: colors.text, fontWeight: "600", fontSize: 15 },
  proofMeta: { color: colors.muted, fontSize: 12, marginTop: 4 },
  cancelOverlay: {
    paddingVertical: 10,
    alignItems: "center",
  },
  cancelOverlayLabel: { color: colors.muted, fontWeight: "700" },
  // FAB
  fab: {
    position: "absolute",
    bottom: 24,
    right: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
});
