import { useCallback, useEffect, useState } from "react";
import { router } from "expo-router";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { FloatingHearts } from "../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import type { Couple } from "../src/types/api";

export default function PairingScreen() {
  const { signOut, session } = useAuth();
  const [couple, setCouple] = useState<Couple | null>(null);
  const [loading, setLoading] = useState(true);

  // Invite creation
  const [inviteeEmail, setInviteeEmail] = useState("");
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteStatus, setInviteStatus] = useState("");

  // Redeem
  const [redeemCode, setRedeemCode] = useState("");

  // Recovery
  const [showRecover, setShowRecover] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoveredCode, setRecoveredCode] = useState<string | null>(null);
  const [recoverStatus, setRecoverStatus] = useState("");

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
    const trimmed = inviteeEmail.trim();
    if (!trimmed) {
      setInviteStatus("Partnerinin e-posta adresini gir.");
      return;
    }
    try {
      const result = await api.createInvite(trimmed);
      setInviteCode(result.code);
      setInviteStatus(
        `Kod 48 saat geçerli. Son kullanma: ${new Date(result.expires_at).toLocaleString()}`
      );
    } catch (error) {
      setInviteStatus(error instanceof ApiError ? error.detail : "Davet kodu oluşturulamadı.");
    }
  }

  async function handleRedeemInvite() {
    if (!redeemCode.trim()) return;
    try {
      const result = await api.redeemInvite(redeemCode.trim());
      setCouple(result);
    } catch (error) {
      setInviteStatus(error instanceof ApiError ? error.detail : "Kod kullanılamadı.");
    }
  }

  async function handleRecoverInvite() {
    const trimmed = recoverEmail.trim();
    if (!trimmed) {
      setRecoverStatus("E-posta adresini gir.");
      return;
    }
    try {
      const result = await api.recoverInvite(trimmed);
      setRecoveredCode(result.code);
      setRecoverStatus(
        `Son kullanma: ${new Date(result.expires_at).toLocaleString()}`
      );
    } catch (error) {
      setRecoverStatus(
        error instanceof ApiError ? error.detail : "Bu e-posta için aktif davet bulunamadı."
      );
      setRecoveredCode(null);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace("/auth");
  }

  if (loading) {
    return (
      <View style={styles.screen}>
        <FloatingHearts count={3} maxOpacity={0.08} />
        <SkeletonLoader variant="card" />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <FloatingHearts count={3} maxOpacity={0.08} />

      {!showRecover ? (
        <>
          <GlassmorphicCard title="Çift Eşleşme">
            <Text style={styles.body}>
              Partnerinin e-postasını girerek davet kodu oluştur veya sana verilen kodu gir.
            </Text>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={setInviteeEmail}
              placeholder="Partnerinin e-postası"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={inviteeEmail}
            />
            <AnimatedPressable style={styles.button} onPress={handleCreateInvite}>
              <Ionicons name="gift-outline" size={18} color="#fff" />
              <Text style={styles.buttonLabel}>Davet Kodu Üret</Text>
            </AnimatedPressable>

            {inviteCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodu:</Text>
                <Text style={styles.code}>{inviteCode}</Text>
                <Text style={styles.codeHint}>Bu kodu partnerine gönder.</Text>
              </View>
            ) : null}

            <View style={styles.divider} />

            <TextInput
              autoCapitalize="characters"
              onChangeText={setRedeemCode}
              placeholder="Partner kodu"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={redeemCode}
            />
            <AnimatedPressable style={styles.secondaryButton} onPress={handleRedeemInvite}>
              <Ionicons name="key-outline" size={18} color={colors.secondary} />
              <Text style={styles.secondaryLabel}>Kodu Kullan</Text>
            </AnimatedPressable>

            {inviteStatus ? <Text style={styles.status}>{inviteStatus}</Text> : null}
          </GlassmorphicCard>

          <AnimatedPressable style={styles.ghostButton} onPress={() => setShowRecover(true)}>
            <Ionicons name="help-circle-outline" size={18} color={colors.muted} />
            <Text style={styles.ghostLabel}>Kodumu Unuttum</Text>
          </AnimatedPressable>
        </>
      ) : (
        <>
          <GlassmorphicCard title="Kodumu Unuttum">
            <Text style={styles.body}>
              Kayıt olduğun e-posta adresini gir, sana ait aktif davet kodunu bulalım.
            </Text>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={setRecoverEmail}
              placeholder="E-posta adresin"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={recoverEmail}
            />
            <AnimatedPressable style={styles.button} onPress={handleRecoverInvite}>
              <Ionicons name="search-outline" size={18} color="#fff" />
              <Text style={styles.buttonLabel}>Kodumu Bul</Text>
            </AnimatedPressable>

            {recoveredCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodun:</Text>
                <Text style={styles.code}>{recoveredCode}</Text>
              </View>
            ) : null}

            {recoverStatus ? <Text style={styles.status}>{recoverStatus}</Text> : null}
          </GlassmorphicCard>

          <AnimatedPressable
            style={styles.ghostButton}
            onPress={() => {
              setShowRecover(false);
              setRecoveredCode(null);
              setRecoverStatus("");
            }}
          >
            <Ionicons name="arrow-back-outline" size={18} color={colors.muted} />
            <Text style={styles.ghostLabel}>Eşleşmeye Dön</Text>
          </AnimatedPressable>
        </>
      )}

      <AnimatedPressable style={styles.ghostButton} onPress={handleSignOut}>
        <Ionicons name="log-out-outline" size={18} color={colors.muted} />
        <Text style={styles.ghostLabel}>Oturumu Kapat</Text>
      </AnimatedPressable>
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
  codeContainer: {
    alignItems: "center",
    gap: 4,
    paddingVertical: 8,
  },
  codeLabel: {
    fontSize: 13,
    color: colors.muted,
  },
  code: {
    color: colors.secondary,
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: 4,
  },
  codeHint: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: "italic",
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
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
