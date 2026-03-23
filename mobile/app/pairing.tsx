import { useEffect, useState } from "react";
import { Link, router } from "expo-router";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api } from "../src/api/client";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import type { Couple } from "../src/types/api";

export default function PairingScreen() {
  const { signOut, session } = useAuth();
  const [couple, setCouple] = useState<Couple | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [redeemCode, setRedeemCode] = useState("");
  const [status, setStatus] = useState("Davet kodu oluşturup partnerine gönderebilirsin.");

  useEffect(() => {
    api
      .getCouple()
      .then((response) => {
        setCouple(response);
        setStatus("Çift eşleşmesi aktif.");
      })
      .catch(() => {
        setCouple(null);
      });
  }, []);

  useEffect(() => {
    if (!session) {
      router.replace("/auth");
    }
  }, [session]);

  async function handleCreateInvite() {
    try {
      const result = await api.createInvite();
      setInviteCode(result.code);
      setStatus(`Kod 48 saat geçerli. Son kullanma: ${new Date(result.expires_at).toLocaleString()}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Davet kodu oluşturulamadı.");
    }
  }

  async function handleRedeemInvite() {
    try {
      const result = await api.redeemInvite(redeemCode.trim());
      setCouple(result);
      setStatus("Eşleşme tamamlandı.");
      setRedeemCode("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Kod kullanılamadı.");
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace("/auth");
  }

  return (
    <View style={styles.screen}>
      <SectionCard title="Çift Eşleşme">
        <Text style={styles.body}>
          Davet kodu oluşturup partnerine gönder. Sonraki aşamada derin link veya QR
          eklenebilir.
        </Text>
        {couple ? (
          <View style={styles.memberBox}>
            <Ionicons name="people" size={20} color={colors.secondary} />
            <Text style={styles.memberTitle}>Aktif eşleşme</Text>
            {couple.members.map((member) => (
              <Text key={member.id} style={styles.memberRow}>
                {member.full_name ?? member.id}
              </Text>
            ))}
          </View>
        ) : null}
        <Pressable style={styles.button} onPress={handleCreateInvite}>
          <Ionicons name="gift-outline" size={18} color="#fff" />
          <Text style={styles.buttonLabel}>Davet Kodu Üret</Text>
        </Pressable>
        {inviteCode ? <Text style={styles.code}>{inviteCode}</Text> : null}
        {!couple ? (
          <>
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
          </>
        ) : null}
        <Text style={styles.status}>{status}</Text>
      </SectionCard>

      <Link href="/(tabs)/feed" asChild>
        <Pressable style={styles.secondaryButton}>
          <Ionicons name="home-outline" size={18} color={colors.secondary} />
          <Text style={styles.secondaryLabel}>Akışa Geç</Text>
        </Pressable>
      </Link>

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
  memberBox: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  memberTitle: {
    color: colors.secondary,
    fontWeight: "700",
  },
  memberRow: {
    color: colors.text,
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
