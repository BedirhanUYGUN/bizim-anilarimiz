import { StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../constants/theme";
import { spacing } from "../constants/theme";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { useCoupleQuery, useRestorableCouple } from "../hooks/useCouple";
import { ListRow } from "./ui/ListRow";

/**
 * Eşleşmeden uygulamayı kullanan kişi eşleşme ekranını hiç açmayabilir; ona
 * gelen geri bağlanma isteği açılış ekranında da görünür.
 */
export function RestoreRequestNotice() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { data: couple } = useCoupleQuery();
  const { data: restorable } = useRestorableCouple(couple === null);
  const request = restorable?.request;

  if (
    couple !== null || !restorable?.restorable ||
    request?.direction !== "incoming" || request.status !== "pending"
  ) return null;

  return (
    <View style={styles.container}>
      <ListRow
        title={`${restorable.partner?.full_name?.trim() || "Eski partnerin"} yeniden bağlanmak istiyor`}
        subtitle="Yanıtlamak için dokun"
        leading={<Ionicons name="heart-outline" size={20} color={colors.primary} />}
        trailing={<Ionicons name="chevron-forward" size={18} color={colors.muted} />}
        onPress={() => router.push("/(protected)/pairing")}
      />
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    container: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
  });
};
