import { useEffect } from "react";
import { router } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { api } from "../src/api/client";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";

export default function IndexScreen() {
  const { session, loading } = useAuth();

  useEffect(() => {
    if (loading) return;

    if (!session) {
      router.replace("/auth");
      return;
    }

    api
      .getCouple()
      .then(() => {
        router.replace("/(tabs)/feed");
      })
      .catch(() => {
        router.replace("/pairing");
      });
  }, [session, loading]);

  return (
    <View style={styles.screen}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.background,
  },
});
