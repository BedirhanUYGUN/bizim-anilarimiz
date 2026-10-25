import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";

import { AnimatedPressable } from "../../../src/components/AnimatedPressable";
import { ConfettiHearts } from "../../../src/components/animated/ConfettiHearts";
import { SkeletonLoader } from "../../../src/components/animated/SkeletonLoader";
import { BucketItemCard } from "../../../src/components/BucketItemCard";
import { BucketItemForm } from "../../../src/components/BucketItemForm";
import { ActivityIdeas } from "../../../src/components/ActivityIdeas";
import { EmptyState } from "../../../src/components/EmptyState";
import { ErrorBanner } from "../../../src/components/ErrorBanner";
import { Sheet } from "../../../src/components/ui/sheet/Sheet";
import { useDialog } from "../../../src/components/ui/dialog/DialogProvider";
import { confirmPrivateAction } from "../../../src/utils/confirmPrivateAction";
import type { Palette } from "../../../src/constants/theme";
import { spacing } from "../../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../../src/context/ThemeContext";
import { extractDetail } from "../../../src/utils/extractDetail";
import {
  useArchiveBucketItem,
  useBucketListQuery,
  useCompleteBucketItem,
  useCreateBucketItem,
  useDeleteBucketItem,
  useProofMemoriesQuery,
  useUnarchiveBucketItem,
  useUncompleteBucketItem,
  useUpdateBucketItem,
} from "../../../src/hooks/useBucketList";
import { useCoupleGate } from "../../../src/hooks/useCoupleGate";
import { getPrivateCacheEpoch } from "../../../src/lib/relationshipCache";
import { useConfetti } from "../../../src/hooks/useConfetti";
import type { BucketItem } from "../../../src/types/api";
import { ideaToBucketDraft, type ActivityIdea } from "../../../src/data/activityIdeas";

export default function BucketScreen() {
  const privateCacheEpoch = getPrivateCacheEpoch();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const tabBarHeight = useBottomTabBarHeight();
  const dialog = useDialog();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showIdeas, setShowIdeas] = useState(false);
  const [selectedIdea, setSelectedIdea] = useState<ActivityIdea | null>(null);
  const [editingItem, setEditingItem] = useState<BucketItem | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();

  // Completion sheet state
  const [completingItem, setCompletingItem] = useState<BucketItem | null>(null);

  // ─── Queries ──────────────────────────────────────────────────────────────

  const { gate, couple, isLoading: coupleLoading, refetch: refetchCouple } = useCoupleGate();
  const listQuery = useBucketListQuery();
  const proofMemoriesQuery = useProofMemoriesQuery(completingItem !== null);

  const items = listQuery.items;
  const members = couple?.members ?? [];
  const proofMemories = proofMemoriesQuery.data ?? [];

  useLayoutEffect(() => {
    setEditingItem(null);
    setCompletingItem(null);
    setShowCreateForm(false);
    setShowIdeas(false);
    setSelectedIdea(null);
    setShowArchived(false);
  }, [couple?.id, privateCacheEpoch]);

  // ─── Mutations ────────────────────────────────────────────────────────────

  const createMutation = useCreateBucketItem();
  const updateMutation = useUpdateBucketItem();
  const archiveMutation = useArchiveBucketItem();
  const unarchiveMutation = useUnarchiveBucketItem();
  const deleteMutation = useDeleteBucketItem();
  const completeMutation = useCompleteBucketItem();
  const uncompleteMutation = useUncompleteBucketItem();

  // ─── Mutation error messages (last one wins for the banner) ───────────────

  const mutationError =
    extractDetail(createMutation.error) ??
    extractDetail(updateMutation.error) ??
    extractDetail(archiveMutation.error) ??
    extractDetail(unarchiveMutation.error) ??
    extractDetail(deleteMutation.error) ??
    extractDetail(completeMutation.error) ??
    extractDetail(uncompleteMutation.error) ??
    null;

  // ─── Handlers ─────────────────────────────────────────────────────────────

  function openCreateForm() {
    setEditingItem(null);
    setSelectedIdea(null);
    setShowIdeas(false);
    setShowCreateForm(true);
  }

  function closeForm() {
    setShowCreateForm(false);
    setEditingItem(null);
    setSelectedIdea(null);
  }

  function handleChooseIdea(idea: ActivityIdea) {
    if (gate !== "paired" || getPrivateCacheEpoch() !== privateCacheEpoch) return;
    setSelectedIdea(idea);
    setEditingItem(null);
    setShowIdeas(false);
    setShowCreateForm(true);
  }

  function handleDelete(item: BucketItem) {
    void confirmPrivateAction(() => dialog.confirm({
      title: "Hedefi sil?", description: `“${item.title}” kalıcı olarak silinecek. Geri alınamaz.`,
      danger: true, confirmLabel: "Sil", cancelLabel: "Vazgeç",
    }), getPrivateCacheEpoch, () => deleteMutation.mutate(item.id));
  }

  function handleCreate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) {
    if (gate !== "paired" || getPrivateCacheEpoch() !== privateCacheEpoch) return;
    createMutation.mutate(data, {
      onSuccess: closeForm,
    });
  }

  function handleUpdate(data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) {
    if (!editingItem) return;
    updateMutation.mutate(
      {
        id: editingItem.id,
        data: {
          type: data.type,
          title: data.title,
          description: data.description,
          target_date: data.target_date,
          latitude: data.latitude,
          longitude: data.longitude,
        },
      },
      { onSuccess: () => setEditingItem(null) },
    );
  }

  function handleComplete(proofMemoryId: string) {
    if (!completingItem) return;
    completeMutation.mutate(
      { id: completingItem.id, proofMemoryId },
      {
        onSuccess: () => {
          setCompletingItem(null);
          triggerConfetti();
        },
      },
    );
  }

  function handleRetry() {
    void listQuery.refetch();
    refetchCouple();
  }

  // ─── Derived lists ────────────────────────────────────────────────────────

  const plannedItems = items.filter((i) => i.status === "planned");
  const archivedItems = items.filter((i) => i.status === "archived");
  const completedItems = items.filter((i) => i.status === "completed");

  // ─── Loading state ────────────────────────────────────────────────────────

  if (listQuery.isLoading || coupleLoading) {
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

  // ─── Error state ──────────────────────────────────────────────────────────

  if (listQuery.isError && !listQuery.data) {
    return (
      <View style={styles.screen}>
        <View style={styles.content}>
          <ErrorBanner
            message={extractDetail(listQuery.error) ?? "Yapılacaklar yüklenemedi."}
            onRetry={handleRetry}
          />
        </View>
      </View>
    );
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <View style={styles.screen}>
      <ConfettiHearts active={showConfetti} onComplete={dismissConfetti} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.lg }]}
      >
        <Text style={styles.heading} accessibilityRole="header">
          Yapılacaklar
        </Text>
        {gate === "paired" ? (
          <>
            <AnimatedPressable style={styles.ideasButton} onPress={() => setShowIdeas((value) => !value)}
              accessibilityRole="button" accessibilityLabel="Birlikte yapılacak fikirleri göster" accessibilityState={{ expanded: showIdeas }}>
              <Ionicons name="bulb-outline" size={20} color={colors.primary} />
              <Text style={styles.ideasLabel}>{showIdeas ? "Fikirleri gizle" : "Birlikte yapılacak bir fikir bul"}</Text>
            </AnimatedPressable>
            {showIdeas ? <ActivityIdeas key={`${couple?.id}:${privateCacheEpoch}`} onChoose={handleChooseIdea} /> : null}
          </>
        ) : null}
        {listQuery.isError ? <ErrorBanner message="Son hedefler gösteriliyor. Liste güncellenemedi." onRetry={handleRetry} /> : null}

        {mutationError && !completingItem && !showCreateForm && !editingItem ? (
          <ErrorBanner message={mutationError} onRetry={handleRetry} />
        ) : null}

        {gate === "solo" ? (
          <EmptyState
            icon="heart-outline"
            title="Partner daveti gerekli"
            description="Ortak hedefler partnerin katıldıktan sonra açılır. Bu sırada anılarını tek başına hazırlayabilirsin."
            actionLabel="Partnerini Davet Et"
            onAction={() => router.push("/(protected)/pairing")}
          />
        ) : plannedItems.length === 0 && completedItems.length === 0 && !showCreateForm ? (
          <EmptyState
            icon="checkbox-outline"
            title="Listen boş"
            description="İlk hedefinizi ekleyerek başlayın!"
            actionLabel="Hedef Ekle"
            onAction={openCreateForm}
          />
        ) : (
          [...plannedItems, ...completedItems].map((item, index) => (
            <Animated.View
              key={item.id}
              entering={FadeInDown.delay(Math.min(index * 80, 480)).springify().damping(14)}
            >
              <BucketItemCard
                item={item}
                members={members}
                onPress={(it) => (it.status === "planned" ? setEditingItem(it) : undefined)}
                onComplete={(it) => setCompletingItem(it)}
                onArchive={(it) => archiveMutation.mutate(it.id)}
                onDelete={handleDelete}
                onUncomplete={(it) => uncompleteMutation.mutate(it.id)}
              />
            </Animated.View>
          ))
        )}

        {archivedItems.length > 0 ? (
          <>
            <AnimatedPressable
              onPress={() => setShowArchived(!showArchived)}
              accessibilityRole="button"
              accessibilityLabel={
                showArchived ? "Arşivi gizle" : `Arşivlenmiş ${archivedItems.length} hedef göster`
              }
            >
              <Text style={styles.toggleArchived}>
                <Ionicons
                  name={showArchived ? "eye-off-outline" : "archive-outline"}
                  size={14}
                  color={colors.secondary}
                />{" "}
                {showArchived ? "Arşivi Gizle" : `Arşivlenmiş (${archivedItems.length})`}
              </Text>
            </AnimatedPressable>
            {showArchived
              ? archivedItems.map((item) => (
                  <View key={item.id} style={styles.archivedCard}>
                    <View style={styles.archivedInfo}>
                      <Text style={styles.archivedTitle}>{item.title}</Text>
                      <Text style={styles.archivedMeta}>
                        {item.type === "place" ? "Mekân" : "Aktivite"} — Arşivlendi
                      </Text>
                    </View>
                    <AnimatedPressable
                      style={styles.restoreButton}
                      onPress={() => unarchiveMutation.mutate(item.id)}
                      accessibilityLabel={`${item.title} hedefini geri yükle`}
                    >
                      <Ionicons name="refresh" size={14} color={colors.primary} />
                      <Text style={styles.restoreLabel}>Geri Yükle</Text>
                    </AnimatedPressable>
                  </View>
                ))
              : null}
          </>
        ) : null}

        {listQuery.hasNextPage ? (
          <AnimatedPressable
            style={styles.loadMoreButton}
            onPress={() => void listQuery.fetchNextPage()}
            disabled={listQuery.isFetchingNextPage}
            accessibilityRole="button"
            accessibilityLabel="Daha fazla hedef yükle"
            accessibilityState={{ busy: listQuery.isFetchingNextPage }}
          >
            {listQuery.isFetchingNextPage ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={styles.loadMoreLabel}>Daha fazla yükle</Text>
            )}
          </AnimatedPressable>
        ) : null}
      </ScrollView>

      <Sheet
        isOpen={showCreateForm || editingItem !== null}
        onClose={closeForm}
        snapPoints={["70%"]}
        title={editingItem ? "Düzenle" : "Yeni Hedef"}
      >
        <Sheet.Body>
          <BucketItemForm
            key={editingItem?.id ?? selectedIdea?.id ?? "new-target"}
            initialValues={editingItem ?? (selectedIdea ? ideaToBucketDraft(selectedIdea) : undefined)}
            submitLabel={editingItem ? "Kaydet" : "Ekle"}
            onSubmit={editingItem ? handleUpdate : handleCreate}
            onCancel={closeForm}
          />
        </Sheet.Body>
      </Sheet>

      <Sheet
        isOpen={completingItem !== null}
        onClose={() => {
          setCompletingItem(null);
          completeMutation.reset();
        }}
        snapPoints={["60%"]}
        title="Kanıt Fotoğrafı Seç"
      >
        <Sheet.Body>
          {completingItem ? (
            <>
              <Text style={styles.mutedText}>
                &quot;{completingItem.title}&quot; için fotoğraflı bir anı seç:
              </Text>
              {completeMutation.isError ? (
                <Text style={styles.errorText}>
                  {extractDetail(completeMutation.error) ?? "Tamamlanamadı. Kanıt fotoğrafı gerekli."}
                </Text>
              ) : null}
              {proofMemoriesQuery.isLoading ? (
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
                        {memory.text ?? "Medyalı anı"}
                      </Text>
                      <Text style={styles.proofMeta}>
                        {new Date(memory.happened_at).toLocaleDateString("tr-TR")} —{" "}
                        {memory.media.length} medya
                      </Text>
                    </AnimatedPressable>
                  ))}
                </ScrollView>
              )}
            </>
          ) : null}
        </Sheet.Body>
      </Sheet>

      {!showCreateForm && !editingItem && !completingItem && !showIdeas ? (
        gate === "solo" ? null : (
          <AnimatedPressable
            style={[styles.fab, { bottom: tabBarHeight + 16 }]}
            onPress={openCreateForm}
            accessibilityRole="button"
            accessibilityLabel="Yeni hedef ekle"
            accessibilityHint="Hedef oluşturma formunu açar"
          >
            <Ionicons name="add" size={28} color="#fff" />
          </AnimatedPressable>
        )
      ) : null}
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14 },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
  ideasButton: { minHeight: 48, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 16,
    backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: 10 },
  ideasLabel: { flex: 1, color: colors.primary, fontSize: 15, lineHeight: 22, fontWeight: "700" },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  archivedCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.border,
    opacity: 0.75,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  archivedInfo: {
    flex: 1,
    gap: 2,
  },
  archivedTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "700",
  },
  archivedMeta: {
    color: colors.muted,
    fontSize: 12,
  },
  restoreButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  restoreLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.primary,
  },
  toggleArchived: {
    color: colors.secondary,
    fontWeight: "700",
    textAlign: "center",
    paddingVertical: 8,
  },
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
    shadowRadius: 4,
    shadowOpacity: 0.25,
  },
  loadMoreButton: {
    alignItems: "center",
    paddingVertical: 14,
  },
  loadMoreLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 14,
  },
  });
};
