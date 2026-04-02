import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { colors } from "../constants/theme";
import { AnimatedPressable } from "./AnimatedPressable";

type Props = {
  message: string;
  onRetry?: () => void;
};

export function ErrorBanner({ message, onRetry }: Props) {
  return (
    <View style={styles.banner}>
      <View style={styles.row}>
        <Ionicons name="alert-circle" size={20} color={colors.primary} />
        <Text style={styles.message}>{message}</Text>
      </View>
      {onRetry ? (
        <AnimatedPressable style={styles.retryButton} onPress={onRetry}>
          <Ionicons name="refresh" size={16} color="#fff" />
          <Text style={styles.retryLabel}>Tekrar Dene</Text>
        </AnimatedPressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.errorLight,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#fecaca",
    gap: 12,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  message: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
  },
  retryButton: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
  },
  retryLabel: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
});
