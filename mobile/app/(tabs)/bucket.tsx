import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { api } from "../../src/api/client";
import { BucketItemForm } from "../../src/components/BucketItemForm";
import { colors } from "../../src/constants/theme";
import type { BucketItem, Memory } from "../../src/types/api";

export default function BucketScreen() {
  const [items, setItems] = useState<BucketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingItem, setEditingItem] = useState<BucketItem | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // F3.3 — Completion state
  const [completingItem, setCompletingItem] = useState<BucketItem | null>(null);
  const [proofMemories, setProofMemories] = useState<Memory[]>([]);
  const [loadingProofs, setLoadingProofs] = useState(false);
  const [completingError, setCompletingError] = useState("");

  useEffect(() => {
    loadItems();
  }, []);

  async function loadItems() {
    try {
      setLoading(true);
      setError("");
      const data = await api.listBucketItems();
      setItems(data);
    } catch {
      setError("Bucket list yuklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
  }) {
    try {
      setError("");
      const created = await api.createBucketItem(data);
      setItems((prev) => [...prev, created]);
      setShowCreateForm(false);
    } catch {
      setError("Eklenemedi.");
    }
  }

  async function handleUpdate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
  }) {
    if (!editingItem) return;
    try {
      setError("");
      const updated = await api.updateBucketItem(editingItem.id, {
        title: data.title,
        description: data.description,
        target_date: data.target_date,
      });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setEditingItem(null);
    } catch {
      setError("Guncellenemedi.");
    }
  }

  async function handleArchive(id: string) {
    try {
      setError("");
      const updated = await api.updateBucketItem(id, { status: "archived" });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } catch {
      setError("Arsivlenemedi.");
    }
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
    } catch {
      setCompletingError("Anilar yuklenemedi.");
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
    } catch {
      setCompletingError("Tamamlanamadi. Kanit fotografi gerekli.");
    }
  }

  const plannedItems = items.filter((i) => i.status === "planned");
  const archivedItems = items.filter((i) => i.status === "archived");
  const completedItems = items.filter((i) => i.status === "completed");

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.mutedText}>Yukleniyor...</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Bucket List</Text>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        {plannedItems.length === 0 && completedItems.length === 0 && !showCreateForm ? (
          <Text style={styles.mutedText}>Henuz bucket item yok. Ilk hedefini ekle!</Text>
        ) : (
          [...plannedItems, ...completedItems].map((item) => (
            <Pressable
              key={item.id}
              style={styles.itemCard}
              onPress={() => item.status === "planned" ? setEditingItem(item) : null}
            >
              <View style={styles.itemHeader}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                <View style={[styles.typeBadge, item.type === "place" ? styles.placeBadge : styles.activityBadge]}>
                  <Text style={styles.typeBadgeText}>
                    {item.type === "place" ? "Mekan" : "Aktivite"}
                  </Text>
                </View>
              </View>

              {item.description ? (
                <Text style={styles.mutedText} numberOfLines={2}>{item.description}</Text>
              ) : null}

              <View style={styles.itemFooter}>
                {item.target_date ? (
                  <Text style={styles.targetDate}>{item.target_date}</Text>
                ) : null}
                <View style={[
                  styles.statusBadge,
                  item.status === "completed" ? styles.completedBadge : styles.plannedBadge,
                ]}>
                  <Text style={styles.statusBadgeText}>
                    {item.status === "completed" ? "Tamamlandi" : "Planli"}
                  </Text>
                </View>
              </View>

              {item.status === "planned" ? (
                <View style={styles.itemActions}>
                  <Pressable
                    style={styles.completeButton}
                    onPress={(e) => { e.stopPropagation?.(); handleStartComplete(item); }}
                  >
                    <Text style={styles.completeLabel}>Tamamla</Text>
                  </Pressable>
                  <Pressable
                    style={styles.archiveButton}
                    onPress={(e) => { e.stopPropagation?.(); handleArchive(item.id); }}
                  >
                    <Text style={styles.archiveLabel}>Arsivle</Text>
                  </Pressable>
                </View>
              ) : null}
            </Pressable>
          ))
        )}

        {archivedItems.length > 0 ? (
          <>
            <Pressable onPress={() => setShowArchived(!showArchived)}>
              <Text style={styles.toggleArchived}>
                {showArchived ? "Arsivi Gizle" : `Arsivlenmis (${archivedItems.length})`}
              </Text>
            </Pressable>
            {showArchived
              ? archivedItems.map((item) => (
                  <View key={item.id} style={[styles.itemCard, styles.archivedCard]}>
                    <Text style={styles.itemTitle}>{item.title}</Text>
                    <Text style={styles.mutedText}>
                      {item.type === "place" ? "Mekan" : "Aktivite"} — Arsivlendi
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
              {editingItem ? "Duzenle" : "Yeni Hedef"}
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
            <Text style={styles.overlayTitle}>Kanit Fotografi Sec</Text>
            <Text style={styles.mutedText}>
              &quot;{completingItem.title}&quot; icin fotografli bir ani sec:
            </Text>

            {completingError ? <Text style={styles.errorText}>{completingError}</Text> : null}

            {loadingProofs ? (
              <Text style={styles.mutedText}>Anilar yukleniyor...</Text>
            ) : proofMemories.length === 0 ? (
              <Text style={styles.mutedText}>
                Fotografli ani bulunamadi. Once bir ani olustur.
              </Text>
            ) : (
              <ScrollView style={styles.proofList} nestedScrollEnabled>
                {proofMemories.map((memory) => (
                  <Pressable
                    key={memory.id}
                    style={styles.proofItem}
                    onPress={() => handleComplete(memory.id)}
                  >
                    <Text style={styles.proofTitle}>
                      {memory.text || "Medyali ani"}
                    </Text>
                    <Text style={styles.proofMeta}>
                      {new Date(memory.happened_at).toLocaleDateString()} — {memory.media.length} medya
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}

            <Pressable
              style={styles.cancelOverlay}
              onPress={() => { setCompletingItem(null); setProofMemories([]); setCompletingError(""); }}
            >
              <Text style={styles.cancelOverlayLabel}>Iptal</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* FAB */}
      {!showCreateForm && !editingItem && !completingItem ? (
        <Pressable style={styles.fab} onPress={() => setShowCreateForm(true)}>
          <Text style={styles.fabLabel}>+</Text>
        </Pressable>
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
  typeBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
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
  },
  completeLabel: { color: "#fff", fontSize: 12, fontWeight: "700" },
  archiveButton: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  archiveLabel: { color: colors.muted, fontSize: 12, fontWeight: "600" },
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
  fabLabel: { color: "#fff", fontSize: 28, fontWeight: "700", marginTop: -2 },
});
