import { useEffect, useState } from "react";
import { useLocalSearchParams, router } from "expo-router";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "../src/api/client";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import type { Memory, MemoryComment } from "../src/types/api";

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Comment state
  const [commentBody, setCommentBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (id) loadMemory();
  }, [id]);

  async function loadMemory() {
    try {
      setLoading(true);
      setError("");
      const data = await api.getMemory(id!);
      setMemory(data);
    } catch {
      setError("Ani yuklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleAddComment() {
    if (!memory || !commentBody.trim()) return;
    try {
      setSubmitting(true);
      setError("");
      const comment = await api.addComment(memory.id, commentBody.trim());
      setMemory({
        ...memory,
        comments: [...memory.comments, comment],
      });
      setCommentBody("");
    } catch {
      setError("Yorum gonderilemedi.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.mutedText}>Yukleniyor...</Text>
      </View>
    );
  }

  if (!memory) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error || "Ani bulunamadi."}</Text>
        <Pressable onPress={() => router.back()} style={styles.backButtonCenter}>
          <Text style={styles.backLabel}>Geri Don</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()} style={styles.backButton}>
        <Text style={styles.backLabel}>Geri</Text>
      </Pressable>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <SectionCard title="Ani Detay">
        <Text style={styles.date}>{new Date(memory.happened_at).toLocaleString()}</Text>
        {memory.text ? <Text style={styles.memoryText}>{memory.text}</Text> : null}

        {memory.latitude != null && memory.longitude != null ? (
          <Text style={styles.location}>
            Konum: {memory.latitude.toFixed(4)}, {memory.longitude.toFixed(4)}
          </Text>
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
                    source={{ uri: m.storage_path }}
                    style={styles.mediaImage}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.videoPlaceholder}>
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
          <Text style={styles.mutedText}>Henuz yorum yok.</Text>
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

        <View style={styles.commentForm}>
          <TextInput
            style={styles.commentInput}
            placeholder="Yorum yaz..."
            placeholderTextColor={colors.muted}
            value={commentBody}
            onChangeText={setCommentBody}
            multiline
          />
          <Pressable
            style={[styles.commentSubmit, submitting && styles.disabled]}
            onPress={handleAddComment}
            disabled={submitting || !commentBody.trim()}
          >
            <Text style={styles.commentSubmitLabel}>
              {submitting ? "..." : "Gonder"}
            </Text>
          </Pressable>
        </View>
      </SectionCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background, gap: 16 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  backButton: { paddingVertical: 8 },
  backButtonCenter: { paddingVertical: 10, paddingHorizontal: 20 },
  backLabel: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  date: { color: colors.muted, fontSize: 13 },
  memoryText: { color: colors.text, fontSize: 17, lineHeight: 26 },
  location: { color: colors.secondary, fontSize: 13, fontWeight: "600" },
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
  commentSubmitLabel: { color: "#fff", fontWeight: "700", fontSize: 13 },
  disabled: { opacity: 0.6 },
});
