import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocalSearchParams, useNavigation, router } from "expo-router";
import { usePreventRemove } from "@react-navigation/native";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import Animated, { FadeInDown } from "react-native-reanimated";

import { ApiError } from "../../src/api/client";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { Button } from "../../src/components/ui/Button";
import { TextField } from "../../src/components/ui/TextField";
import { ImageViewer } from "../../src/components/ui/ImageViewer";
import { MemoryVideoPlayer } from "../../src/components/MemoryVideoPlayer";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { useToast } from "../../src/components/ui/toast/useToast";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { ARCHIVED_MEMORY_LABEL } from "../../src/constants/archivedMemory";
import { useTheme, useThemedStyles } from "../../src/context/ThemeContext";
import { uploadMemoryAsset } from "../../src/utils/uploadMemoryAsset";
import { createMemorySubmission, createOperationId, type SubmissionAsset } from "../../src/utils/memorySubmission";
import { useMemoryDraft } from "../../src/hooks/useMemoryDraft";
import { mapsConfigured } from "../../src/lib/maps";
import { getPrivateCacheEpoch } from "../../src/lib/relationshipCache";
import { extractDetail } from "../../src/utils/extractDetail";
import { safeBack } from "../../src/utils/safeBack";
import { useAuth } from "../../src/context/AuthContext";
import {
  useAddComment,
  useAddMemoryMedia,
  useDeleteMemory,
  useDeleteMemoryComment,
  useDeleteMemoryMedia,
  useMemoryDetailQuery,
  useUpdateMemory,
} from "../../src/hooks/useMemories";
import type { MemoryComment, MemoryMedia } from "../../src/types/api";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime"]);
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

function formatDateDMY(d: Date): string {
  return d.toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/**
 * M-038: TimelineCard'daki "X yıl önce bugün" mantığının aynısı, detail
 * header'da rozet olarak göstermek için. UTC karşılaştırması timezone
 * tuzağını önler. Gün/ay eşleşmiyorsa null döner ve rozet render edilmez.
 */
function anniversaryYears(happenedAtIso: string): number | null {
  const happened = new Date(happenedAtIso);
  const now = new Date();
  const diff = now.getUTCFullYear() - happened.getUTCFullYear();
  if (
    diff > 0 &&
    happened.getUTCMonth() === now.getUTCMonth() &&
    happened.getUTCDate() === now.getUTCDate()
  ) {
    return diff;
  }
  return null;
}


let MapView: React.ComponentType<any> | null = null;
let RNMarker: React.ComponentType<any> | null = null;
try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  RNMarker = maps.Marker;
} catch {}

function MediaItem({
  item,
  onPress,
  onDelete,
}: {
  item: MemoryMedia;
  onPress: () => void;
  onDelete?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const imageUri = item.url;

  const handlePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress();
  }, [onPress]);

  const handleDelete = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onDelete?.();
  }, [onDelete]);

  const deleteButton = onDelete ? (
    <Pressable
      style={styles.mediaDeleteBtn}
      onPress={handleDelete}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Medyayı sil"
    >
      <Ionicons name="trash-outline" size={16} color="#fff" />
    </Pressable>
  ) : null;

  if (item.media_type === "video") {
    return (
      <View style={styles.mediaItem}>
        <Pressable style={styles.videoPlaceholder} onPress={onPress} disabled={!imageUri}
          accessibilityRole="button" accessibilityLabel={imageUri ? "Videoyu Oynat" : "Video bağlantısı kullanılamıyor"}>
          <Ionicons name="play-circle-outline" size={36} color="#fff" />
          <Text style={styles.videoLabel}>{imageUri ? "Oynat" : "Yüklenemedi"}</Text>
        </Pressable>
        {deleteButton}
      </View>
    );
  }

  if (!imageUri) {
    return (
      <View style={styles.mediaItem}>
        <View style={styles.imageFallback}>
          <Ionicons name="image-outline" size={32} color={colors.muted} />
          <Text style={styles.imageFallbackText}>Yüklenemedi</Text>
        </View>
        {deleteButton}
      </View>
    );
  }

  return (
    <Pressable
      style={styles.mediaItem}
      onPress={handlePress}
      accessibilityRole="imagebutton"
      accessibilityLabel="Anı medyası"
      accessibilityHint="Tam ekran görüntülemek için aç"
    >
      <Image
        source={{ uri: imageUri }}
        style={styles.mediaImage}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
      />
      {deleteButton}
    </Pressable>
  );
}

export default function MemoryDetailScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const dialog = useDialog();
  const toast = useToast();
  const { session } = useAuth();
  const mediaDraft = useMemoryDraft("append", id);

  // ─── Queries ──────────────────────────────────────────────────────────────

  const detailQuery = useMemoryDetailQuery(id);
  const memory = detailQuery.data ?? null;

  // ─── Mutations ────────────────────────────────────────────────────────────

  const deleteMemoryMutation = useDeleteMemory();
  const updateMemoryMutation = useUpdateMemory(id);
  const addCommentMutation = useAddComment(id);
  const deleteCommentMutation = useDeleteMemoryComment(id);
  const addMediaMutation = useAddMemoryMedia(id);
  const deleteMediaMutation = useDeleteMemoryMedia(id);

  // ─── Local UI state (not data state) ─────────────────────────────────────

  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [videoUri, setVideoUri] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaProofConflict, setMediaProofConflict] = useState(false);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [mediaProgress, setMediaProgress] = useState("");
  const [commentBody, setCommentBody] = useState("");

  const [pendingAssets, setPendingAssets] = useState<SubmissionAsset[]>([]);
  const [mediaSubmissionState, setMediaSubmissionState] = useState<ReturnType<ReturnType<typeof createMemorySubmission>["getState"]> | null>(null);
  const [otherDraftMemoryId, setOtherDraftMemoryId] = useState<string | null>(null);
  const mediaSubmissionRef = useRef<ReturnType<typeof createMemorySubmission> | null>(null);
  const mediaLockRef = useRef(false);
  const mediaActiveRef = useRef(true);
  const mediaScopeRef = useRef<string | null>(null);
  const epoch = getPrivateCacheEpoch();
  mediaScopeRef.current = mediaDraft.scope ? `${mediaDraft.scope}:${epoch}:${id}` : null;
  const mediaAdaptersRef = useRef({ draft: mediaDraft, append: addMediaMutation.mutateAsync });
  mediaAdaptersRef.current = { draft: mediaDraft, append: addMediaMutation.mutateAsync };
  const hydratedMediaScope = useRef<string | null>(null);
  function getMediaScope() { return mediaActiveRef.current ? mediaScopeRef.current : null; }
  function ensureMediaSubmission() {
    if (!mediaSubmissionRef.current) mediaSubmissionRef.current = createMemorySubmission({
      getScope: getMediaScope, initialMemory: { id: id!, mediaCount: memory?.media.length ?? 0 },
      upload: (asset) => uploadMemoryAsset(asset, getMediaScope, setMediaProgress),
      create: async () => { throw new Error("Bu işlem yalnız mevcut anıya dosya ekler."); },
      append: (memoryId, media, clientOperationId) => mediaAdaptersRef.current.append({ memoryId, media, clientOperationId }),
      persist: (saved) => mediaAdaptersRef.current.draft.save({ metadata: {}, assets: saved?.assets ?? [], submission: saved, memoryId: id }),
    });
    return mediaSubmissionRef.current;
  }
  useEffect(() => {
    mediaActiveRef.current = true;
    return () => { mediaActiveRef.current = false; mediaSubmissionRef.current?.discard(); };
  }, []);
  useLayoutEffect(() => {
    mediaSubmissionRef.current?.discard(); mediaSubmissionRef.current = null;
    hydratedMediaScope.current = null;
    setPendingAssets([]); setMediaSubmissionState(null); setOtherDraftMemoryId(null);
    setMediaUploading(false); setMediaProgress(""); setMediaError(null);
    mediaLockRef.current = false;
    setCommentBody(""); setShowEditForm(false); setViewerUri(null); setVideoUri(null);
  }, [id, mediaDraft.scope, epoch]);
  useEffect(() => {
    const key = `${getMediaScope()}:${id}`;
    if (!mediaDraft.ready || !memory || hydratedMediaScope.current === key) return;
    hydratedMediaScope.current = key;
    const saved = mediaDraft.draft;
    if (!saved) return;
    if (saved.memoryId !== id) { setOtherDraftMemoryId(saved.memoryId ?? null); return; }
    if (saved.submission?.complete) { void mediaDraft.clear(); return; }
    const controller = ensureMediaSubmission();
    if (saved.submission) controller.restore(saved.submission);
    const attached = new Set(saved.submission?.attached ?? []);
    setPendingAssets(saved.assets.filter((asset) => !attached.has(asset.id)));
    setMediaSubmissionState(controller.getState());
    setMediaError("Bu cihazdaki yarım kalan medya eklemesini aynı istekle sürdürebilirsin.");
    // The controller is an imperative, scope-bound single-flight adapter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaDraft.ready, mediaDraft.draft, id, !!memory, mediaDraft.scope, epoch]);

  // Edit form state
  const [showEditForm, setShowEditForm] = useState(false);
  const [editText, setEditText] = useState("");
  const [editDate, setEditDate] = useState<Date>(new Date());
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const leavePromptRef = useRef(false);
  const leaveAllowedRef = useRef(false);
  const editDirty = showEditForm && (editText.trim() !== (memory?.text ?? "").trim() || editDate.toISOString() !== memory?.happened_at);
  usePreventRemove(!leaveAllowedRef.current && !!mediaDraft.scope && (mediaUploading || pendingAssets.length > 0 || !!commentBody.trim() || editDirty), ({ data }) => {
    if (leavePromptRef.current) return;
    leavePromptRef.current = true;
    const scope = getMediaScope();
    void dialog.confirm({ title: "Bu ekrandan çık?", description: `${pendingAssets.length || mediaUploading ? "Medya ekleme taslağın bu cihazda saklanır. " : ""}${commentBody.trim() || editDirty ? "Gönderilmemiş yorumun ve kaydedilmemiş düzenlemelerin silinir." : "Geri döndüğünde aynı kaydı sürdürebilirsin."}`, confirmLabel: "Çık", cancelLabel: "Düzenlemeye Dön" }).then(async (confirmed) => {
      if (!confirmed || scope !== getMediaScope()) return;
      const saved = mediaSubmissionRef.current?.exportState();
      if (saved) await mediaDraft.save({ metadata: {}, assets: saved.assets, submission: saved, memoryId: id });
      if (scope !== getMediaScope()) return;
      leaveAllowedRef.current = true;
      navigation.dispatch(data.action);
    }).catch(() => setMediaError("Taslak saklanamadı. Bu ekranda kalıp tekrar dene.")).finally(() => { leavePromptRef.current = false; });
  });

  // ─── Handlers ─────────────────────────────────────────────────────────────

  function openEditForm() {
    if (!memory) return;
    setEditText(memory.text ?? "");
    setEditDate(new Date(memory.happened_at));
    setShowEditForm(true);
  }

  function handleEditDateChange(_event: unknown, selected?: Date) {
    if (Platform.OS === "android") {
      setShowEditDatePicker(false);
    }
    if (selected) {
      setEditDate(selected);
    }
  }

  function handleSaveEdit() {
    if (!memory) return;
    updateMemoryMutation.mutate(
      {
        text: editText.trim() || null,
        happened_at: editDate.toISOString(),
      },
      {
        onSuccess: () => {
          setShowEditForm(false);
          toast.show({ tone: "success", title: "Anı güncellendi." });
        },
        onError: (err) => {
          toast.show({
            tone: "error",
            title: err instanceof ApiError ? err.detail : "Anı güncellenemedi.",
          });
        },
      },
    );
  }

  async function showMemoryOptions() {
    const confirmed = await dialog.confirm({
      title: "Anıyı sil?",
      description: "Bu anı kalıcı olarak silinecek. Geri alınamaz.",
      danger: true,
      confirmLabel: "Sil",
      cancelLabel: "İptal",
    });
    if (confirmed && memory) {
      deleteMemoryMutation.mutate(memory.id, {
        onSuccess: () => {
          safeBack();
        },
        onError: (err) => {
          toast.show({
            tone: "error",
            // A1: 403 from backend surfaces TR message cleanly
            title: err instanceof ApiError ? err.detail : "Anı silinemedi. Lütfen tekrar deneyin.",
          });
        },
      });
    }
  }

  async function confirmDeleteMedia(mediaId: string) {
    const confirmed = await dialog.confirm({
      title: "Medyayı sil",
      description: "Bu medya bu anıdan silinecek. Emin misin?",
      danger: true,
      confirmLabel: "Sil",
      cancelLabel: "Vazgeç",
    });
    if (confirmed) {
      setMediaProofConflict(false);
      deleteMediaMutation.mutate(mediaId, {
        onError: (err) => {
          // Bağlantı bu ekran açıkken kesilmiş olabilir; o 409 kanıt çakışması değildir.
          if (err instanceof ApiError && err.status === 409 && !/eski bağlantı/i.test(err.detail)) {
            setMediaProofConflict(true);
          } else {
            toast.show({
              tone: "error",
              title: err instanceof ApiError ? err.detail : "Medya silinemedi.",
            });
          }
        },
      });
    }
  }

  async function confirmDeleteComment(commentId: string) {
    const confirmed = await dialog.confirm({
      title: "Yorumu sil",
      description: "Bu yorum kalıcı olarak silinecek.",
      danger: true,
      confirmLabel: "Sil",
      cancelLabel: "Vazgeç",
    });
    if (confirmed) {
      deleteCommentMutation.mutate(commentId, {
        onError: (err) => {
          toast.show({
            tone: "error",
            title: extractDetail(err) ?? "Yorum silinemedi.",
          });
        },
      });
    }
  }

  async function runMediaSubmission(assets: SubmissionAsset[]) {
    const startedScope = getMediaScope();
    if (!startedScope) return;
    const controller = ensureMediaSubmission();
    setMediaUploading(true); setMediaError(null);
    try {
      const result = await controller.submit({ metadata: {}, assets });
      if (startedScope !== getMediaScope() || result.status === "discarded" || result.status === "busy") return;
      setPendingAssets(result.remainingAssets);
      if (result.status === "complete") {
        await mediaDraft.clear();
        mediaSubmissionRef.current = null;
        setMediaSubmissionState(null); setPendingAssets([]); setOtherDraftMemoryId(null);
        toast.show({ tone: "success", title: "Dosyalar anıya eklendi." });
      } else {
        setMediaError(result.failures.map(({ asset, reason }) => `${asset.fileName}: ${reason}`).join("; ") || "Eksik dosyaları aynı anıya tekrar ekleyebilirsin.");
      }
    } catch (error) {
      if (startedScope === getMediaScope()) setMediaError(error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Medya eklenemedi.");
    } finally {
      if (startedScope === getMediaScope()) {
        mediaLockRef.current = false;
        setMediaUploading(false); setMediaProgress("");
        setMediaSubmissionState(mediaSubmissionRef.current?.getState() ?? null);
      }
    }
  }

  async function handleAddMedia() {
    if (!memory || mediaLockRef.current || !mediaDraft.ready || otherDraftMemoryId) return;
    mediaLockRef.current = true; // Covers permission dialog, picker, uploads AND final append.
    const startedScope = getMediaScope();
    setMediaUploading(true); setMediaProgress("Dosyalar hazırlanıyor…");
    try {
      if (mediaSubmissionRef.current?.getState().started || pendingAssets.length) {
        await runMediaSubmission(pendingAssets);
        return;
      }
      const capacity = Math.min(10, 30 - memory.media.length);
      if (capacity <= 0) { setMediaError("Bir anıda toplam en fazla 30 dosya olabilir."); return; }
      const result = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: true, selectionLimit: capacity, mediaTypes: ["images", "videos"], quality: 0.8 });
      if (result.canceled || !result.assets?.length || startedScope !== getMediaScope()) return;
      const valid: SubmissionAsset[] = []; const failures: string[] = [];
      for (const asset of result.assets.slice(0, capacity)) {
        const mime = asset.mimeType ?? ""; const video = ALLOWED_VIDEO_TYPES.has(mime);
        if (!video && !ALLOWED_IMAGE_TYPES.has(mime)) { failures.push("Desteklenmeyen dosya formatı."); continue; }
        if (asset.fileSize && asset.fileSize > (video ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE)) { failures.push(`${asset.fileName ?? "Dosya"}: boyut sınırını aşıyor.`); continue; }
        valid.push({ id: createOperationId(), uri: asset.uri, fileName: asset.fileName ?? `media_${Date.now()}`, mimeType: mime, type: video ? "video" : "photo", fileSize: asset.fileSize });
      }
      if (result.assets.length > capacity) failures.push(`Bu sefer en fazla ${capacity} dosya ekleyebilirsin.`);
      if (!valid.length) { setMediaError(failures.join(" ")); return; }
      const assets = await mediaDraft.retain(valid);
      if (startedScope !== getMediaScope()) return;
      await mediaDraft.save({ metadata: {}, assets, submission: null, memoryId: memory.id });
      setPendingAssets(assets);
      await runMediaSubmission(assets);
      if (failures.length && startedScope === getMediaScope()) toast.show({ tone: "error", title: failures.join(" ") });
    } catch (error) {
      if (startedScope === getMediaScope()) setMediaError(error instanceof Error ? error.message : "Dosyalar hazırlanamadı.");
    } finally {
      if (startedScope === getMediaScope()) { mediaLockRef.current = false; setMediaUploading(false); setMediaProgress(""); }
    }
  }

  function handleAddComment() {
    if (!memory || !commentBody.trim()) return;
    addCommentMutation.mutate(commentBody.trim(), {
      onSuccess: () => {
        setCommentBody("");
      },
      onError: (err) => {
        toast.show({
          tone: "error",
          title: extractDetail(err) ?? "Yorum eklenemedi.",
        });
      },
    });
  }

  // ─── Loading state ─────────────────────────────────────────────────────────

  if (detailQuery.isLoading) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <SkeletonLoader variant="card" />
        <SkeletonLoader variant="card" style={{ marginTop: 12 }} />
      </SafeAreaView>
    );
  }

  // ─── Error / not found state ───────────────────────────────────────────────

  if (!memory) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <ErrorBanner
          message={extractDetail(detailQuery.error) ?? "Anı bulunamadı."}
          onRetry={() => void detailQuery.refetch()}
        />
        <AnimatedPressable onPress={() => safeBack()} style={styles.backButtonCenter}>
          <Ionicons name="chevron-back" size={18} color={colors.primary} />
          <Text style={styles.backLabel}>Geri Dön</Text>
        </AnimatedPressable>
      </SafeAreaView>
    );
  }

  const isAuthor = !!memory.author_id && memory.author_id === session?.user?.id;
  // Eski bağlantıdan kalan anı salt okunurdur; yalnız yazarı silebilir.
  const readOnly = !!memory.archived;
  const deleting = deleteMemoryMutation.isPending;
  const updating = updateMemoryMutation.isPending;
  const submitting = addCommentMutation.isPending;
  const commentError = extractDetail(addCommentMutation.error);

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
      <View style={styles.topRow}>
        <AnimatedPressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(protected)/(tabs)/feed"))}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Geri"
        >
          <Ionicons name="chevron-back" size={20} color={colors.primary} />
          <Text style={styles.backLabel}>Geri</Text>
        </AnimatedPressable>
        <View style={styles.topActions}>
          {/* A4: Edit button — author only */}
          {isAuthor && !readOnly ? (
            <AnimatedPressable
              style={[styles.overflowBtn, updating && styles.disabled]}
              onPress={openEditForm}
              disabled={updating || deleting}
              accessibilityRole="button"
              accessibilityLabel="Anıyı düzenle"
              accessibilityState={{ disabled: updating || deleting }}
            >
              {updating ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="create-outline" size={22} color={colors.primary} />
              )}
            </AnimatedPressable>
          ) : null}
          {/* A1: Delete button — author only */}
          {isAuthor ? (
            <AnimatedPressable
              style={[styles.overflowBtn, deleting && styles.disabled]}
              onPress={showMemoryOptions}
              disabled={deleting || updating}
              accessibilityRole="button"
              accessibilityLabel="Anı seçenekleri"
              accessibilityState={{ disabled: deleting || updating }}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="ellipsis-horizontal" size={22} color={colors.primary} />
              )}
            </AnimatedPressable>
          ) : null}
        </View>
      </View>

      <GlassmorphicCard title="Anı Detay">
        {readOnly ? (
          <View style={styles.anniversaryBadge}>
            <Text style={styles.archivedText}>
              <Ionicons name="lock-closed-outline" size={12} color={colors.muted} />{" "}
              {ARCHIVED_MEMORY_LABEL}
            </Text>
          </View>
        ) : null}
        {(() => {
          const years = anniversaryYears(memory.happened_at);
          return years !== null ? (
            <View style={styles.anniversaryBadge}>
              <Text style={styles.anniversaryText}>
                {`❤️ ${years} yıl önce bugün`}
              </Text>
            </View>
          ) : null;
        })()}
        <Text style={styles.date}>
          <Ionicons name="time-outline" size={13} color={colors.muted} />{" "}
          {new Date(memory.happened_at).toLocaleString("tr-TR", {
            day: "numeric",
            month: "long",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </Text>
        {memory.text ? <Text style={styles.memoryText}>{memory.text}</Text> : null}

        {memory.latitude != null && memory.longitude != null ? (
          <View style={styles.locationSection}>
            {mapsConfigured && MapView && RNMarker ? (
              <MapView
                style={styles.miniMap}
                initialRegion={{
                  latitude: memory.latitude,
                  longitude: memory.longitude,
                  latitudeDelta: 0.01,
                  longitudeDelta: 0.01,
                }}
                scrollEnabled={false}
                zoomEnabled={false}
                rotateEnabled={false}
                pitchEnabled={false}
              >
                <RNMarker
                  coordinate={{ latitude: memory.latitude, longitude: memory.longitude }}
                  pinColor={colors.primary}
                />
              </MapView>
            ) : null}
            <AnimatedPressable
              style={styles.mapButton}
              onPress={() =>
                router.push(`/(protected)/(tabs)/map?focusLat=${memory.latitude}&focusLng=${memory.longitude}`)
              }
            >
              <Ionicons name="map" size={16} color={colors.primary} />
              <Text style={styles.mapButtonLabel}>Haritada Gör</Text>
            </AnimatedPressable>
          </View>
        ) : null}
      </GlassmorphicCard>

      {/* A4: Edit form — shown only for author, toggled by edit button */}
      {showEditForm && isAuthor && !readOnly ? (
        <GlassmorphicCard title="Anıyı Düzenle">
          <TextField
            value={editText}
            onChangeText={setEditText}
            placeholder="Anı metni..."
            multiline
            maxLength={5000}
            accessibilityLabel="Anı metni"
            accessibilityHint="En fazla 5000 karakter"
          />

          <View style={styles.dateRow}>
            <AnimatedPressable
              style={styles.dateButton}
              onPress={() => setShowEditDatePicker(true)}
            >
              <Ionicons name="calendar-outline" size={18} color={colors.primary} />
              <Text style={styles.dateText}>{formatDateDMY(editDate)}</Text>
            </AnimatedPressable>
          </View>

          {showEditDatePicker ? (
            <View style={styles.pickerContainer}>
              <DateTimePicker
                value={editDate}
                mode="date"
                display={Platform.OS === "ios" ? "inline" : "default"}
                maximumDate={new Date()}
                onChange={handleEditDateChange}
                locale="tr-TR"
              />
              {Platform.OS === "ios" ? (
                <AnimatedPressable
                  onPress={() => setShowEditDatePicker(false)}
                  style={styles.pickerDone}
                >
                  <Text style={styles.pickerDoneText}>Tamam</Text>
                </AnimatedPressable>
              ) : null}
            </View>
          ) : null}

          <View style={styles.editActions}>
            <AnimatedPressable
              style={[styles.editCancelBtn, updating && styles.disabled]}
              onPress={() => setShowEditForm(false)}
              disabled={updating}
            >
              <Text style={styles.editCancelLabel}>İptal</Text>
            </AnimatedPressable>
            <AnimatedPressable
              style={[styles.editSaveBtn, updating && styles.disabled]}
              onPress={handleSaveEdit}
              disabled={updating}
            >
              {updating ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.editSaveLabel}>Kaydet</Text>
              )}
            </AnimatedPressable>
          </View>
        </GlassmorphicCard>
      ) : null}

      <GlassmorphicCard title={`Medya (${memory.media.length})`}>
        {memory.media.length > 0 ? (
          <View style={styles.mediaGrid}>
            {memory.media.map((m, index) => (
              <Animated.View
                key={m.id}
                style={styles.mediaItemWrapper}
                entering={FadeInDown.delay(Math.min(index * 100, 500)).springify().damping(14)}
              >
                <MediaItem
                  item={m}
                  onPress={() => {
                    if (m.url) { if (m.media_type === "video") setVideoUri(m.url); else setViewerUri(m.url); }
                  }}
                  onDelete={readOnly ? undefined : () => confirmDeleteMedia(m.id)}
                />
              </Animated.View>
            ))}
          </View>
        ) : (
          <Text style={styles.mutedText}>Henüz medya yok.</Text>
        )}

        {readOnly ? null : (
          <>
            <AnimatedPressable
              style={[styles.addMediaBtn, mediaUploading && styles.disabled]}
              onPress={handleAddMedia}
              disabled={mediaUploading || !mediaDraft.ready || !!otherDraftMemoryId || mediaSubmissionState?.blocked}
              accessibilityRole="button"
              accessibilityLabel={mediaSubmissionState?.pending ? "Kaydı Tekrar Kontrol Et" : pendingAssets.length ? "Eksik Dosyaları Tekrar Dene" : "Fotoğraf / Video Ekle"}
            >
              {mediaUploading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
              )}
              <Text style={styles.addMediaLabel}>
                {mediaUploading ? (mediaProgress || "Yükleniyor...") : mediaSubmissionState?.pending ? "Kaydı Tekrar Kontrol Et" : pendingAssets.length ? "Eksik Dosyaları Tekrar Dene" : "Fotoğraf / Video Ekle"}
              </Text>
            </AnimatedPressable>

            {mediaDraft.error ? <Text style={styles.commentErrorText}>{mediaDraft.error}</Text> : null}
            {otherDraftMemoryId ? <Button label="Yarım Kalan Medya Taslağına Dön" variant="ghost" onPress={() => router.replace({ pathname: "/(protected)/memory-detail", params: { id: otherDraftMemoryId } })} /> : null}
            {mediaError ? <Text style={styles.commentErrorText} accessibilityLiveRegion="polite">{mediaError}</Text> : null}
            {mediaSubmissionState?.canEdit ? <Button label="Dosyaları Yeniden Seç" variant="ghost" onPress={() => {
              if (!mediaSubmissionRef.current?.releaseForEditing()) return;
              void mediaDraft.clear().then(() => {
                mediaSubmissionRef.current = null; setPendingAssets([]); setMediaSubmissionState(null); setMediaError(null);
              }).catch(() => setMediaError("Taslak temizlenemedi. Tekrar dene."));
            }} /> : null}

            {mediaProofConflict ? (
              <View style={styles.proofConflictBanner}>
                <Text style={styles.proofConflictText}>
                  Bu fotoğraf bir hedefin kanıtı. Önce hedefi geri al ya da başka bir kanıt seç.
                </Text>
                <AnimatedPressable
                  style={styles.proofConflictButton}
                  onPress={() => {
                    setMediaProofConflict(false);
                    router.push("/(protected)/(tabs)/bucket");
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Hedefi aç"
                >
                  <Ionicons name="checkbox-outline" size={16} color="#fff" />
                  <Text style={styles.proofConflictButtonLabel}>Hedefi Aç</Text>
                </AnimatedPressable>
              </View>
            ) : null}
          </>
        )}
      </GlassmorphicCard>

      {videoUri ? <MemoryVideoPlayer uri={videoUri} onClose={() => setVideoUri(null)} onRefresh={() => void detailQuery.refetch()} /> : null}
      <ImageViewer
        uri={viewerUri}
        isOpen={!!viewerUri}
        onClose={() => setViewerUri(null)}
      />

      <GlassmorphicCard title={`Yorumlar (${memory.comments.length})`}>
        {memory.comments.length === 0 ? (
          <Text style={styles.mutedText}>Henüz yorum yok.</Text>
        ) : (
          memory.comments.map((comment: MemoryComment) => {
            const isCommentAuthor = !!comment.author_id && comment.author_id === session?.user?.id;
            return (
              <View key={comment.id} style={styles.commentCard}>
                <View style={styles.commentHeader}>
                  <Text style={[styles.commentBody, { flex: 1 }]}>{comment.body}</Text>
                  {isCommentAuthor && !readOnly ? (
                    <AnimatedPressable
                      style={styles.commentDeleteBtn}
                      onPress={() => confirmDeleteComment(comment.id)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Yorumu sil"
                    >
                      <Ionicons name="trash-outline" size={15} color={colors.primary} />
                    </AnimatedPressable>
                  ) : null}
                </View>
                <Text style={styles.commentMeta}>
                  {new Date(comment.created_at).toLocaleString("tr-TR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </Text>
              </View>
            );
          })
        )}

        {readOnly ? null : (
          <>
            {commentError ? <Text style={styles.commentErrorText}>{commentError}</Text> : null}

            <View style={styles.commentForm}>
              <View style={styles.commentInputWrapper}>
                <TextField
                  value={commentBody}
                  onChangeText={setCommentBody}
                  placeholder="Yorum yaz..."
                  multiline
                  error={commentError || undefined}
                  maxLength={1000}
                  accessibilityLabel="Yorum"
                  accessibilityHint="En fazla 1000 karakter"
                />
              </View>
              <Button
                label=""
                onPress={handleAddComment}
                variant="primary"
                size="md"
                loading={submitting}
                disabled={submitting || !commentBody.trim()}
                icon="send"
              />
            </View>
          </>
        )}
      </GlassmorphicCard>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background, gap: 16, padding: 20 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backButton: { flexDirection: "row", alignItems: "center", paddingVertical: 8, gap: 4 },
  backButtonCenter: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingHorizontal: 20, gap: 4 },
  backLabel: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  overflowBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  date: { color: colors.muted, fontSize: 13 },
  memoryText: { color: colors.text, fontSize: 17, lineHeight: 26 },
  // M-038: yıldönümü rozeti — TimelineCard ile tutarlı renk/tipografi.
  anniversaryBadge: {
    alignSelf: "flex-start",
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: colors.surface,
    marginBottom: 6,
  },
  anniversaryText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 12,
  },
  archivedText: { color: colors.muted, fontWeight: "600", fontSize: 12 },
  locationSection: { borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: colors.border },
  miniMap: { height: 140 },
  mapButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    backgroundColor: colors.surface,
  },
  mapButtonLabel: { color: colors.primary, fontWeight: "700", fontSize: 14 },
  mediaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  mediaItemWrapper: { width: "48%" },
  mediaItem: { width: "100%", aspectRatio: 1, borderRadius: 14, overflow: "hidden", position: "relative" },
  mediaDeleteBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(217, 102, 102, 0.92)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  addMediaBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: "dashed",
    backgroundColor: colors.surface,
  },
  addMediaLabel: {
    color: colors.primary,
    fontWeight: "600",
    fontSize: 14,
  },
  mediaImage: { width: "100%", height: "100%", backgroundColor: colors.border },
  imageFallback: {
    width: "100%",
    height: "100%",
    backgroundColor: colors.errorLight,
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  imageFallbackText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "600",
  },
  videoPlaceholder: {
    width: "100%",
    height: "100%",
    backgroundColor: colors.secondary,
    justifyContent: "center",
    alignItems: "center",
    gap: 4,
  },
  videoLabel: { color: "#fff", fontWeight: "700" },
  commentCard: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  commentHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  commentBody: { color: colors.text, fontSize: 15, lineHeight: 22 },
  commentMeta: { color: colors.muted, fontSize: 11 },
  commentDeleteBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  commentErrorText: { color: colors.primary, fontWeight: "600", fontSize: 13 },
  commentForm: { flexDirection: "row", gap: 8, alignItems: "flex-end" },
  commentInputWrapper: { flex: 1 },
  proofConflictBanner: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.primary,
    gap: 10,
    marginTop: 8,
  },
  proofConflictText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  proofConflictButton: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    alignSelf: "flex-start",
  },
  proofConflictButtonLabel: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
  disabled: { opacity: 0.6 },
  topActions: { flexDirection: "row", alignItems: "center" },
  // Edit form
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
  },
  dateButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  dateText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
  },
  pickerContainer: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  pickerDone: {
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  pickerDoneText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 15,
  },
  editActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 4,
    alignSelf: "stretch",
  },
  editCancelBtn: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  editCancelLabel: {
    color: colors.text,
    fontWeight: "600",
    fontSize: 15,
  },
  editSaveBtn: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  editSaveLabel: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
  });
};
