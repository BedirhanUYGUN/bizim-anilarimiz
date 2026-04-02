import { useCallback, useEffect, useState } from "react";
import { router } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import type { Couple } from "../src/types/api";

export default function PairingScreen() {
  const { signOut, session } = useAuth();
  const [couple, setCouple] = useState<Couple | null>(null);
  const [loading, setLoading] = useState(true);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [redeemCode, setRedeemCode] = useState("");
  const [status, setStatus] = useState("Davet kodu oluşturup partnerine gönderebilirsin.");

  const loadCouple = useCallback(async () => {
    try {
      setLoading(true);
      const response = await api.getCouple();
      setCouple(response);
    } catch {
      setCouple(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCouple();
  }, [loadCouple]);

  useEffect(() => {
    if (!session) {
      router.replace("/auth");
    }
  }, [session]);

  useEffect(() => {
    if (!loading && couple) {
      router.replace("/(tabs)/feed");
    }
  }, [loading, couple]);

  async function handleCreateInvite() {
    try {
      const result = await api.createInvite();
      setInviteCode(result.code);
      setStatus(`Kod 48 saat geçerli. Son kullanma: ${new Date(result.expires_at).toLocaleString()}`);
    } catch (error) {
      setStatus(error instanceof ApiError ? error.detail : "Davet kodu oluşturulamadı.");
    }
  }

  async function handleRedeemInvite() {
    try {
      const result = await api.redeemInvite(redeemCode.trim());
      setCouple(result);
      setStatus("Eşleşme tamamlandı.");
      setRedeemCode("");
    } catch (error) {
      setStatus(error instanceof ApiError ? error.detail : "Kod kullanılamadı.");
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace("/auth");
  }

  if (loading) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <SectionCard title="Çift Eşleşme">
        <Text style={styles.body}>
          Davet kodu oluşturup partnerine gönder ya da partnerinden aldığın kodu gir.
        </Text>
        <Pressable style={styles.button} onPress={handleCreateInvite}>
          <Ionicons name="gift-outline" size={18} color="#fff" />
          <Text style={styles.buttonLabel}>Davet Kodu Üret</Text>
        </Pressable>
        {inviteCode ? <Text style={styles.code}>{inviteCode}</Text> : null}
        <TextInput
          autoCapitalize="characters"
          onChangeText={setRedeemCode}
          placeholder="Partner kodu"
          placeholderTextColor={colors.muted}
          style={styles.input}
          value={redeemCode}
        />
        <Pressable style={styles.secondaryButton} onPress={handleRedeemInvite}>
          <Ionicons name="key-outline" size={18} color={colors.secondary} />
          <Text style={styles.secondaryLabel}>Kodu Kullan</Text>
        </Pressable>
        <Text style={styles.status}>{status}</Text>
      </SectionCard>

      <Pressable style={styles.ghostButton} onPress={handleSignOut}>
        <Ionicons name="log-out-outline" size={18} color={colors.muted} />
        <Text style={styles.ghostLabel}>Oturumu Kapat</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
    backgroundColor: colors.background,
    gap: 18,
  },
  body: {
    color: colors.muted,
    fontSize: 15,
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
    fontSize: 15,
    fontWeight: "700",
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: colors.text,
  },
  code: {
    color: colors.secondary,
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: 4,
  },
  status: {
    color: colors.text,
    fontSize: 14,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  secondaryLabel: {
    color: colors.secondary,
    fontWeight: "700",
  },
  ghostButton: {
    alignItems: "center",
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
  },
  ghostLabel: {
    color: colors.muted,
    fontWeight: "600",
  },
});
