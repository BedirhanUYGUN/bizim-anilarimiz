import { PropsWithChildren } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { Palette } from "../constants/theme";
import { useThemedStyles } from "../context/ThemeContext";

type Props = PropsWithChildren<{
  title: string;
  eyebrow?: string;
}>;

export function SectionCard({ title, eyebrow, children }: Props) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.card}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: 18,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 10,
    },
    eyebrow: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 1,
    },
    title: {
      color: colors.text,
      fontSize: 22,
      fontWeight: "700",
    },
    content: {
      gap: 10,
    },
  });
};
