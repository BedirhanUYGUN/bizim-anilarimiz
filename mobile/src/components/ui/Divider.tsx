import { StyleSheet, Text, View } from "react-native";

import type { Palette } from "../../constants/theme";
import { spacing } from "../../constants/theme";
import { useThemedStyles } from "../../context/ThemeContext";

type Props = {
  inset?: boolean;
  label?: string;
};

export function Divider({ inset = false, label }: Props) {
  const styles = useThemedStyles(makeStyles);
  if (label) {
    return (
      <View style={styles.labelRow}>
        <View style={[styles.line, inset && styles.inset]} />
        <Text style={styles.labelText}>{label}</Text>
        <View style={[styles.line, inset && styles.inset]} />
      </View>
    );
  }

  return <View style={[styles.line, styles.full, inset && styles.inset]} />;
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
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
};
