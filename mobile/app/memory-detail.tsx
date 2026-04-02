import { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, router } from "expo-router";
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import { getPublicUrl } from "../src/lib/storage";
import type { Memory, MemoryComment } from "../src/types/api";

let MapView: React.ComponentType<any> | null = null;
let RNMarker: React.ComponentType<any> | null = null;
try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  RNMarker = maps.Marker;
} catch {}

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Comment state
  const [commentBody, setCommentBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [commentError, setCommentError] = useState("");

  const loadMemory = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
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
      setCommentError("");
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
        <ActivityIndicator size="large" color={colors.primary} />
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

      <SectionCard title="Anı Detay">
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
              <Text style={styles.mapButtonLabel}>Haritada Gor</Text>
            </AnimatedPressable>
          </View>
        ) : null}
      </SectionCard>

      {/* Media */}
      {memory.media.length > 0 ? (
        <SectionCard title={`Medya (${memory.media.length})`}>
          <View style={styles.mediaGrid}>
            {memory.media.map((m) => (
              <View key={m.id} style={styles.mediaItem}>
                {m.media_type === "photo" ? (
                  <Image
                    source={{ uri: getPublicUrl(m.storage_path) }}
                    style={styles.mediaImage}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.videoPlaceholder}>
                    <Ionicons name="videocam" size={28} color="#fff" />
                    <Text style={styles.videoLabel}>Video</Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        </SectionCard>
      ) : null}

      {/* Comments */}
      <SectionCard title={`Yorumlar (${memory.comments.length})`}>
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
      </SectionCard>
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
  mediaItem: { width: "48%", aspectRatio: 1, borderRadius: 14, overflow: "hidden" },
  mediaImage: { width: "100%", height: "100%", backgroundColor: colors.border },
  videoPlaceholder: {
    width: "100%",
    height: "100%",
    backgroundColor: colors.secondary,
    justifyContent: "center",
    alignItems: "center",
    gap: 4,
  },
  videoLabel: { color: "#fff", fontWeight: "700" },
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
