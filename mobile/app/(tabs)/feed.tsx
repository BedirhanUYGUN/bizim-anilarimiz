import { useCallback, useEffect, useState } from "react";
import { Link, router } from "expo-router";
import { ActivityIndicator, ScrollView, StyleSheet, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../../src/api/client";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { MemoryCard } from "../../src/components/MemoryCard";
import { SectionCard } from "../../src/components/SectionCard";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { colors } from "../../src/constants/theme";
import type { Memory } from "../../src/types/api";

export default function FeedScreen() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.listMemories();
      setMemories(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Anılar yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMemories();
  }, [loadMemories]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SectionCard eyebrow="Zaman Tüneli" title="Anılarımız">
        <Text style={styles.text}>
          Fotoğraf, video, not ve yorum tek akışta toplanır.
        </Text>
        <Link href="/create-memory" asChild>
          <AnimatedPressable style={styles.button}>
            <Ionicons name="add-circle-outline" size={20} color="#fff" />
            <Text style={styles.buttonLabel}>Yeni Anı Ekle</Text>
          </AnimatedPressable>
        </Link>
      </SectionCard>

      {loading ? (
        <ActivityIndicator size="large" color={colors.primary} style={styles.loader} />
      ) : error ? (
        <ErrorBanner message={error} onRetry={loadMemories} />
      ) : memories.length === 0 ? (
        <EmptyState
          icon="camera-outline"
          title="Henüz anı yok"
          description="İlk anıyı siz oluşturun!"
          actionLabel="Anı Oluştur"
          onAction={() => router.push("/create-memory")}
        />
      ) : (
        memories.map((memory) => (
          <MemoryCard
            key={memory.id}
            memory={memory}
            onPress={() => router.push(`/memory-detail?id=${memory.id}`)}
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: 20,
    gap: 16,
  },
  text: {
    color: colors.muted,
    lineHeight: 22,
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  buttonLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  loader: {
    marginTop: 24,
  },
});
