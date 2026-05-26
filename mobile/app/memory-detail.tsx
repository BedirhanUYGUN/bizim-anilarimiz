import { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, router } from "expo-router";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import Animated, { FadeInDown } from "react-native-reanimated";

import { api, ApiError } from "../src/api/client";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { Button } from "../src/components/ui/Button";
import { TextField } from "../src/components/ui/TextField";
import { ImageViewer } from "../src/components/ui/ImageViewer";
import { useDialog } from "../src/components/ui/dialog/DialogProvider";
import { useToast } from "../src/components/ui/toast/useToast";
import { colors } from "../src/constants/theme";
import { compressImage } from "../src/utils/imageCompression";
import { retryWithBackoff } from "../src/utils/retry";
import { UploadError, uploadFile, verifyUpload } from "../src/utils/upload";
import type { Memory, MemoryComment, MemoryMedia } from "../src/types/api";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime"]);
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

let MapView: React.ComponentType<any> | null = null;
let RNMarker: React.ComponentType<any> | null = null;
try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  RNMarker = maps.Marker;
} catch {}

function MediaItem({ item, onPress, onDelete }: { item: MemoryMedia; onPress: () => void; onDelete: () => void }) {
  const imageUri = item.url;

  const handlePress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress();
  }, [onPress]);

  const handleDelete = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onDelete();
  }, [onDelete]);

  const deleteButton = (
    <Pressable style={styles.mediaDeleteBtn} onPress={handleDelete} hitSlop={8}>
      <Ionicons name="trash-outline" size={16} color="#fff" />
    </Pressable>
  );

  if (item.media_type === "video") {
    return (
      <View style={styles.mediaItem}>
        <View style={styles.videoPlaceholder}>
          <Ionicons name="videocam" size={28} color="#fff" />
          <Text style={styles.videoLabel}>Video</Text>
        </View>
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
    <Pressable style={styles.mediaItem} onPress={handlePress}>
      <Image
        source={{ uri: imageUri }}
        style={styles.mediaImage}
        resizeMode="cover"
      />
      {deleteButton}
    </Pressable>
  );
}

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const dialog = useDialog();
  const toast = useToast();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Media viewer
  const [viewerUri, setViewerUri] = useState<string | null>(null);

  // Media state (add + delete)
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [mediaProgress, setMediaProgress] = useState("");

  // Comment state
  const [commentBody, setCommentBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  async function showMemoryOptions() {
    const confirmed = await dialog.confirm({
      title: "Anıyı sil?",
      description: "Bu anı kalıcı olarak silinecek. Geri alınamaz.",
      danger: true,
      confirmLabel: "Sil",
      cancelLabel: "İptal",
    });
    if (confirmed) handleDeleteMemory();
  }

  async function handleDeleteMemory() {
    if (!memory) return;
    try {
      setDeleting(true);
      await api.deleteMemory(memory.id);
      router.back();
    } catch (err) {
      setDeleting(false);
      toast.show({
        tone: "error",
        title: err instanceof ApiError ? err.detail : "Anı silinemedi. Lütfen tekrar deneyin.",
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
    if (confirmed) handleDeleteMedia(mediaId);
  }

  async function handleDeleteMedia(mediaId: string) {
    if (!memory) return;
    try {
      setMediaError(null);
      await api.deleteMemoryMedia(memory.id, mediaId);
      setMemory({
        ...memory,
        media: memory.media.filter((m) => m.id !== mediaId),
      });
    } catch (err) {
      setMediaError(err instanceof ApiError ? err.detail : "Medya silinemedi.");
    }
  }

  async function handleAddMedia() {
    if (!memory || mediaUploading) return;

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setMediaError("Galeri erişim izni gerekli.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ["images", "videos"],
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.length) return;

    const assets = result.assets;
    const successes: Array<{ storage_path: string; media_type: "photo" | "video" }> = [];
    const failures: string[] = [];
    const total = assets.length;

    setMediaError(null);
    setMediaUploading(true);
    try {
      for (let i = 0; i < total; i++) {
        const asset = assets[i];
        const position = i + 1;
        const mime = asset.mimeType ?? "";
        const isImage = ALLOWED_IMAGE_TYPES.has(mime);
        const isVideo = ALLOWED_VIDEO_TYPES.has(mime);

        if (!isImage && !isVideo) {
          failures.push(`${asset.fileName ?? "dosya"}: desteklenmeyen format`);
          continue;
        }
        const maxSize = isVideo ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;
        if (asset.fileSize && asset.fileSize > maxSize) {
          const limitMB = maxSize / (1024 * 1024);
          failures.push(`${asset.fileName ?? "dosya"}: çok büyük (limit ${limitMB}MB)`);
          continue;
        }

        try {
          setMediaProgress(`${position}/${total} hazırlanıyor...`);

          let uploadUri = asset.uri;
          let contentType = mime || (asset.type === "video" ? "video/mp4" : "image/jpeg");
          let fileName = asset.fileName ?? `media_${Date.now()}`;

          if (asset.type !== "video") {
            const compressed = await compressImage(asset.uri, contentType);
            uploadUri = compressed.uri;
            if (compressed.mimeType !== contentType) {
              contentType = compressed.mimeType;
              const newExt = compressed.mimeType === "image/png" ? ".png" : ".jpg";
              fileName = fileName.replace(/\.[^.]+$/, "") + newExt;
            }
          }

          const blob = await (await fetch(uploadUri)).blob();
          const presign = await api.createUploadPresign({
            file_name: fileName,
            content_type: contentType,
            folder: "memories",
            content_length: blob.size,
          });

          await retryWithBackoff(
            () =>
              uploadFile(uploadUri, presign.upload_url, contentType, (pct) => {
                setMediaProgress(`${position}/${total} · %${Math.round(pct * 100)}`);
              }),
            {
              maxAttempts: 3,
              shouldRetry: (err) =>
                err instanceof UploadError && (err.code === "network" || err.code === "timeout"),
            },
          );

          setMediaProgress(`${position}/${total} doğrulanıyor...`);
          const bucket = presign.bucket ?? "memories";
          await verifyUpload(bucket, presign.storage_path);

          successes.push({
            storage_path: presign.storage_path,
            media_type: asset.type === "video" ? "video" : "photo",
          });
        } catch (err) {
          const reason =
            err instanceof UploadError
              ? err.message
              : err instanceof ApiError
                ? err.detail
                : err instanceof Error
                  ? err.message
                  : "Bilinmeyen hata.";
          failures.push(`${asset.fileName ?? "dosya"}: ${reason}`);
        }
      }

      if (successes.length > 0) {
        setMediaProgress("Kaydediliyor...");
        const updated = await api.addMemoryMedia(memory.id, successes);
        setMemory(updated);
      }

      if (failures.length > 0) {
        setMediaError(`${failures.length} dosya yüklenemedi: ${failures.join("; ")}`);
      }
    } catch (err) {
      setMediaError(err instanceof ApiError ? err.detail : "Medya eklenemedi.");
    } finally {
      setMediaUploading(false);
      setMediaProgress("");
    }
  }

  const loadMemory = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.getMemory(id!);
      setMemory(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Anı yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (id) loadMemory();
  }, [id, loadMemory]);

  async function handleAddComment() {
    if (!memory || !commentBody.trim()) return;
    try {
      setSubmitting(true);
      setCommentError(null);
      const comment = await api.addComment(memory.id, commentBody.trim());
      setMemory({
        ...memory,
        comments: [...memory.comments, comment],
      });
      setCommentBody("");
    } catch (err) {
      setCommentError(err instanceof ApiError ? err.detail : "Yorum gönderilemedi.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <SkeletonLoader variant="card" />
        <SkeletonLoader variant="card" style={{ marginTop: 12 }} />
      </SafeAreaView>
    );
  }

  if (!memory) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <ErrorBanner message={error || "Anı bulunamadı."} onRetry={loadMemory} />
        <AnimatedPressable onPress={() => router.back()} style={styles.backButtonCenter}>
          <Ionicons name="chevron-back" size={18} color={colors.primary} />
          <Text style={styles.backLabel}>Geri Dön</Text>
        </AnimatedPressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={20}
      >
      <View style={styles.topRow}>
        <AnimatedPressable onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="chevron-back" size={20} color={colors.primary} />
          <Text style={styles.backLabel}>Geri</Text>
        </AnimatedPressable>
        <AnimatedPressable
          style={[styles.overflowBtn, deleting && styles.disabled]}
          onPress={showMemoryOptions}
          disabled={deleting}
        >
          {deleting ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.primary} />
          )}
        </AnimatedPressable>
      </View>

      <GlassmorphicCard title="Anı Detay">
        <Text style={styles.date}>
          <Ionicons name="time-outline" size={13} color={colors.muted} />{" "}
          {new Date(memory.happened_at).toLocaleString()}
        </Text>
        {memory.text ? <Text style={styles.memoryText}>{memory.text}</Text> : null}

        {memory.latitude != null && memory.longitude != null ? (
          <View style={styles.locationSection}>
            {MapView && RNMarker ? (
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
                router.push(`/(tabs)/map?focusLat=${memory.latitude}&focusLng=${memory.longitude}`)
              }
            >
              <Ionicons name="map" size={16} color={colors.primary} />
              <Text style={styles.mapButtonLabel}>Haritada Gör</Text>
            </AnimatedPressable>
          </View>
        ) : null}
      </GlassmorphicCard>

      {/* Media */}
      <GlassmorphicCard title={`Medya (${memory.media.length})`}>
        {memory.media.length > 0 ? (
          <View style={styles.mediaGrid}>
            {memory.media.map((m, index) => (
              <Animated.View
                key={m.id}
                entering={FadeInDown.delay(Math.min(index * 100, 500)).springify().damping(14)}
              >
                <MediaItem
                  item={m}
                  onPress={() => {
                    if (m.url) setViewerUri(m.url);
                  }}
                  onDelete={() => confirmDeleteMedia(m.id)}
                />
              </Animated.View>
            ))}
          </View>
        ) : (
          <Text style={styles.mutedText}>Henüz medya yok.</Text>
        )}

        <AnimatedPressable
          style={[styles.addMediaBtn, mediaUploading && styles.disabled]}
          onPress={handleAddMedia}
          disabled={mediaUploading}
        >
          {mediaUploading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
          )}
          <Text style={styles.addMediaLabel}>
            {mediaUploading ? (mediaProgress || "Yükleniyor...") : "Fotoğraf ekle"}
          </Text>
        </AnimatedPressable>

        {mediaError ? <Text style={styles.commentErrorText}>{mediaError}</Text> : null}
      </GlassmorphicCard>

      <ImageViewer
        uri={viewerUri}
        isOpen={!!viewerUri}
        onClose={() => setViewerUri(null)}
      />

      {/* Comments */}
      <GlassmorphicCard title={`Yorumlar (${memory.comments.length})`}>
        {memory.comments.length === 0 ? (
          <Text style={styles.mutedText}>Henüz yorum yok.</Text>
        ) : (
          memory.comments.map((comment: MemoryComment) => (
            <View key={comment.id} style={styles.commentCard}>
              <Text style={styles.commentBody}>{comment.body}</Text>
              <Text style={styles.commentMeta}>
                {new Date(comment.created_at).toLocaleString()}
              </Text>
            </View>
          ))
        )}

        {commentError ? <Text style={styles.commentErrorText}>{commentError}</Text> : null}

        <View style={styles.commentForm}>
          <View style={styles.commentInputWrapper}>
            <TextField
              value={commentBody}
              onChangeText={setCommentBody}
              placeholder="Yorum yaz..."
              multiline
              error={commentError || undefined}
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
      </GlassmorphicCard>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
  // Media
  mediaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  mediaItem: { width: "48%", aspectRatio: 1, borderRadius: 14, overflow: "hidden", position: "relative" },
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
  commentBody: { color: colors.text, fontSize: 15, lineHeight: 22 },
  commentMeta: { color: colors.muted, fontSize: 11 },
  commentErrorText: { color: colors.primary, fontWeight: "600", fontSize: 13 },
  commentForm: { flexDirection: "row", gap: 8, alignItems: "flex-end" },
  commentInputWrapper: { flex: 1 },
  disabled: { opacity: 0.6 },
});
