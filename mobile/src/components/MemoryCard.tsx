import { StyleSheet, Text, View } from "react-native";

import { colors } from "../constants/theme";
import { AnimatedPressable } from "./AnimatedPressable";
import type { Memory } from "../types/api";

type Props = {
  memory: Memory;
  onPress?: () => void;
};

export function MemoryCard({ memory, onPress }: Props) {
  const content = (
    <>
      <Text style={styles.time}>{new Date(memory.happened_at).toLocaleString()}</Text>
      <Text style={styles.body}>{memory.text || "Medyalı anı"}</Text>
      <Text style={styles.meta}>
        {memory.media.length} medya - {memory.comments.length} yorum
      </Text>
    </>
  );

  if (onPress) {
    return (
      <AnimatedPressable style={styles.card} onPress={onPress}>
        {content}
      </AnimatedPressable>
    );
  }

  return <View style={styles.card}>{content}</View>;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    backgroundColor: "#fff",
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  time: {
    color: colors.muted,
    fontSize: 12,
  },
  body: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
  },
  meta: {
    color: colors.secondary,
    fontSize: 13,
    fontWeight: "600",
  },
});
