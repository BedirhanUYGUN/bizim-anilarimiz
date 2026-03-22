import { useEffect, useState } from "react";
import { Link, router } from "expo-router";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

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
  const [status, setStatus] = useState("Davet kodu olusturup partnerine gonderebilirsin.");

  useEffect(() => {
    api
      .getCouple()
      .then((response) => {
        setCouple(response);
        setStatus("Cift eslesmesi aktif.");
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
      setStatus(`Kod 48 saat gecerli. Son kullanma: ${new Date(result.expires_at).toLocaleString()}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Davet kodu olusturulamadi.");
    }
  }

  async function handleRedeemInvite() {
    try {
      const result = await api.redeemInvite(redeemCode.trim());
      setCouple(result);
      setStatus("Eslesme tamamlandi.");
      setRedeemCode("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Kod kullanilamadi.");
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace("/auth");
  }

  return (
    <View style={styles.screen}>
      <SectionCard eyebrow="Faz 1" title="Cift Eslesme">
        <Text style={styles.body}>
          MVP icin akisi davet kodu uzerinden baslatiyoruz. Sonraki sprintte derin link veya QR
          eklenebilir.
        </Text>
        {couple ? (
          <View style={styles.memberBox}>
            <Text style={styles.memberTitle}>Aktif eslesme</Text>
            {couple.members.map((member) => (
              <Text key={member.id} style={styles.memberRow}>
                {member.full_name ?? member.id}
              </Text>
            ))}
          </View>
        ) : null}
        <Pressable style={styles.button} onPress={handleCreateInvite}>
          <Text style={styles.buttonLabel}>Davet Kodu Uret</Text>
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
              <Text style={styles.secondaryLabel}>Kodu Kullan</Text>
            </Pressable>
          </>
        ) : null}
        <Text style={styles.status}>{status}</Text>
      </SectionCard>

      <Link href="/(tabs)/feed" asChild>
        <Pressable style={styles.secondaryButton}>
          <Text style={styles.secondaryLabel}>Feed'e Gec</Text>
        </Pressable>
      </Link>

      <Pressable style={styles.ghostButton} onPress={handleSignOut}>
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
  },
  ghostLabel: {
    color: colors.muted,
    fontWeight: "600",
  },
});
