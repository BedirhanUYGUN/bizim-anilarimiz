import { StyleSheet, Text, View } from "react-native";

import { colors, spacing } from "../../constants/theme";

type Props = {
  inset?: boolean;
  label?: string;
};

export function Divider({ inset = false, label }: Props) {
  if (label) {
    return (
      <View style={styles.labelRow}>
        <View style={[styles.line, inset && styles.inset]} />
        <Text style={styles.labelText}>{label}</Text>
        <View style={[styles.line, inset && styles.inset]} />
      </View>
    );
  }

  return (
    <View style={[styles.line, styles.full, inset && styles.inset]} />
  );
}

const styles = StyleSheet.create({
  full: {
    width: "100%",
  },
  line: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  inset: {
    marginHorizontal: spacing.md,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginVertical: spacing.xs,
  },
  labelText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "600",
  },
});
