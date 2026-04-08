import { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, router } from "expo-router";
import { ActivityIndicator, Image, Modal, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeInDown } from "react-native-reanimated";

import { api, ApiError } from "../src/api/client";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { colors } from "../src/constants/theme";
import { useResolvedUri } from "../src/hooks/useResolvedUri";
import { getPublicUrl } from "../src/lib/storage";
import type { Memory, MemoryComment, MemoryMedia } from "../src/types/api";

let MapView: React.ComponentType<any> | null = null;
let RNMarker: React.ComponentType<any> | null = null;
try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  RNMarker = maps.Marker;
} catch {}

function MediaItem({ item, onPress, onDelete }: { item: MemoryMedia; onPress: () => void; onDelete: () => void }) {
  const [imgLoading, setImgLoading] = useState(true);
  const { uri: imageUri, onError: handleError } = useResolvedUri(item.storage_path);

  const deleteButton = (
    <AnimatedPressable style={styles.mediaDeleteBtn} onPress={onDelete}>
      <Ionicons name="close" size={14} color="#fff" />
    </AnimatedPressable>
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
    <AnimatedPressable style={styles.mediaItem} onPress={onPress}>
      {imgLoading ? (
        <View style={styles.imageLoader}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : null}
      <Image
        source={{ uri: imageUri }}
        style={styles.mediaImage}
        resizeMode="cover"
        onError={handleError}
        onLoad={() => setImgLoading(false)}
      />
      {deleteButton}
    </AnimatedPressable>
  );
}

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Media viewer
  const [viewerUri, setViewerUri] = useState<string | null>(null);

  // Media delete state
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Comment state
  const [commentBody, setCommentBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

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
      <View style={styles.center}>
        <SkeletonLoader variant="card" />
        <SkeletonLoader variant="card" style={{ marginTop: 12 }} />
      </View>
    );
  }

  if (!memory) {
    return (
      <View style={styles.center}>
        <ErrorBanner message={error || "Anı bulunamadı."} onRetry={loadMemory} />
        <AnimatedPressable onPress={() => router.back()} style={styles.backButtonCenter}>
          <Ionicons name="chevron-back" size={18} color={colors.primary} />
          <Text style={styles.backLabel}>Geri Dön</Text>
        </AnimatedPressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <AnimatedPressable onPress={() => router.back()} style={styles.backButton}>
        <Ionicons name="chevron-back" size={20} color={colors.primary} />
        <Text style={styles.backLabel}>Geri</Text>
      </AnimatedPressable>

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
      {memory.media.length > 0 ? (
        <GlassmorphicCard title={`Medya (${memory.media.length})`}>
          <View style={styles.mediaGrid}>
            {memory.media.map((m, index) => (
              <Animated.View
                key={m.id}
                entering={FadeInDown.delay(Math.min(index * 100, 500)).springify().damping(14)}
              >
                <MediaItem
                  item={m}
                  onPress={() => {
                    const uri = getPublicUrl(m.storage_path);
                    if (uri.startsWith("http")) setViewerUri(uri);
                  }}
                  onDelete={() => handleDeleteMedia(m.id)}
                />
              </Animated.View>
            ))}
          </View>
          {mediaError ? <Text style={styles.commentErrorText}>{mediaError}</Text> : null}
        </GlassmorphicCard>
      ) : null}

      {/* Full-screen image viewer */}
      <Modal visible={!!viewerUri} transparent animationType="fade">
        <View style={styles.viewerOverlay}>
          <AnimatedPressable
            style={styles.viewerClose}
            onPress={() => setViewerUri(null)}
          >
            <Ionicons name="close" size={28} color="#fff" />
          </AnimatedPressable>
          {viewerUri ? (
            <Image
              source={{ uri: viewerUri }}
              style={styles.viewerImage}
              resizeMode="contain"
              onError={() => setViewerUri(null)}
            />
          ) : null}
        </View>
      </Modal>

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
          <TextInput
            style={styles.commentInput}
            placeholder="Yorum yaz..."
            placeholderTextColor={colors.muted}
            value={commentBody}
            onChangeText={setCommentBody}
            multiline
          />
          <AnimatedPressable
            style={[styles.commentSubmit, submitting && styles.disabled]}
            onPress={handleAddComment}
            disabled={submitting || !commentBody.trim()}
          >
            <Ionicons name="send" size={16} color="#fff" />
          </AnimatedPressable>
        </View>
      </GlassmorphicCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background, gap: 16, padding: 20 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  backButton: { flexDirection: "row", alignItems: "center", paddingVertical: 8, gap: 4 },
  backButtonCenter: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingHorizontal: 20, gap: 4 },
  backLabel: { color: colors.primary, fontWeight: "700", fontSize: 15 },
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
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  mediaImage: { width: "100%", height: "100%", backgroundColor: colors.border },
  imageLoader: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.border,
    zIndex: 1,
  },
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
  // Image viewer
  viewerOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
  },
  viewerClose: {
    position: "absolute",
    top: 54,
    right: 20,
    zIndex: 10,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.15)",
    justifyContent: "center",
    alignItems: "center",
  },
  viewerImage: {
    width: "92%",
    height: "75%",
  },
  // Comments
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
  commentInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
    minHeight: 44,
    textAlignVertical: "top",
  },
  commentSubmit: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  disabled: { opacity: 0.6 },
});
