import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";

import { api, ApiError } from "../../src/api/client";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { BucketItemForm } from "../../src/components/BucketItemForm";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { Button } from "../../src/components/ui/Button";
import { Chip } from "../../src/components/ui/Chip";
import { Sheet } from "../../src/components/ui/sheet/Sheet";
import { colors, spacing } from "../../src/constants/theme";
import type { BucketItem, Memory } from "../../src/types/api";

export default function BucketScreen() {
  const tabBarHeight = useBottomTabBarHeight();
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
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.lg }]}>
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
                <Chip
                  label={item.type === "place" ? "Mekân" : "Aktivite"}
                  icon={item.type === "place" ? "location" : "bicycle"}
                  tone={item.type === "place" ? "primary" : "accent"}
                  size="sm"
                />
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
                <Chip
                  label={item.status === "completed" ? "Tamamlandı" : "Planlı"}
                  tone={item.status === "completed" ? "success" : "neutral"}
                  size="sm"
                />
              </View>

              {item.status === "planned" ? (
                <View style={styles.itemActions}>
                  <Button
                    label="Tamamla"
                    onPress={() => handleStartComplete(item)}
                    variant="primary"
                    size="sm"
                    icon="checkmark-circle"
                  />
                  <Button
                    label="Arşivle"
                    onPress={() => handleArchive(item.id)}
                    variant="secondary"
                    size="sm"
                    icon="archive-outline"
                  />
                  <Button
                    label="Sil"
                    onPress={() => handleDelete(item.id)}
                    variant="danger"
                    size="sm"
                    icon="trash-outline"
                  />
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

      <Sheet
        isOpen={showCreateForm || editingItem !== null}
        onClose={() => { setShowCreateForm(false); setEditingItem(null); }}
        snapPoints={["70%"]}
        title={editingItem ? "Düzenle" : "Yeni Hedef"}
      >
        <Sheet.Body>
          <BucketItemForm
            initialValues={editingItem ?? undefined}
            submitLabel={editingItem ? "Kaydet" : "Ekle"}
            onSubmit={editingItem ? handleUpdate : handleCreate}
            onCancel={() => { setShowCreateForm(false); setEditingItem(null); }}
          />
        </Sheet.Body>
      </Sheet>

      <Sheet
        isOpen={completingItem !== null}
        onClose={() => { setCompletingItem(null); setProofMemories([]); setCompletingError(""); }}
        snapPoints={["60%"]}
        title="Kanıt Fotoğrafı Seç"
      >
        <Sheet.Body>
          {completingItem ? (
            <>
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
            </>
          ) : null}
        </Sheet.Body>
      </Sheet>

      {!showCreateForm && !editingItem && !completingItem ? (
        <AnimatedPressable
          style={[styles.fab, { bottom: tabBarHeight + 16 }]}
          onPress={() => setShowCreateForm(true)}
        >
          <Ionicons name="add" size={28} color="#fff" />
        </AnimatedPressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14 },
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
    gap: 8,
  },
  itemTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  itemFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  targetDate: { color: colors.muted, fontSize: 13 },
  itemActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    flexWrap: "wrap",
  },
  toggleArchived: { color: colors.secondary, fontWeight: "700", textAlign: "center", paddingVertical: 8 },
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
  fab: {
    position: "absolute",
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
