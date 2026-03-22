import { useEffect, useState } from "react";
import { Link, router } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";

import { api } from "../../src/api/client";
import { MemoryCard } from "../../src/components/MemoryCard";
import { SectionCard } from "../../src/components/SectionCard";
import { colors } from "../../src/constants/theme";
import type { Memory } from "../../src/types/api";

export default function FeedScreen() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listMemories()
      .then(setMemories)
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SectionCard eyebrow="Zaman Tuneli" title="Anilarimiz">
        <Text style={styles.text}>
          Foto, video, not ve yorum tek feed icinde toplanir.
        </Text>
        <Link href="/create-memory" asChild>
          <Pressable style={styles.button}>
            <Text style={styles.buttonLabel}>Yeni Ani Ekle</Text>
          </Pressable>
        </Link>
      </SectionCard>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {memories.length === 0 ? <Text style={styles.empty}>Henuz ani yok.</Text> : null}
      {memories.map((memory) => (
        <MemoryCard
          key={memory.id}
          memory={memory}
          onPress={() => router.push(`/memory-detail?id=${memory.id}`)}
        />
      ))}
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
  },
  buttonLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  error: {
    color: "#b42318",
  },
  empty: {
    color: colors.muted,
  },
});
