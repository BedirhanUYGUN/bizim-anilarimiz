import { useCallback, useEffect, useState } from "react";
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, ApiError } from "../src/api/client";
import { FloatingHearts } from "../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { Button } from "../src/components/ui/Button";
import { TextField } from "../src/components/ui/TextField";
import { Divider } from "../src/components/ui/Divider";
import { useToast } from "../src/components/ui/toast/useToast";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import type { Couple } from "../src/types/api";

export default function PairingScreen() {
  const { signOut, session } = useAuth();
  const toast = useToast();
  const [couple, setCouple] = useState<Couple | null>(null);
  const [loading, setLoading] = useState(true);

  // Invite creation
  const [inviteeEmail, setInviteeEmail] = useState("");
  const [inviteCode, setInviteCode] = useState<string | null>(null);

  // Redeem
  const [redeemCode, setRedeemCode] = useState("");

  // Recovery
  const [showRecover, setShowRecover] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoveredCode, setRecoveredCode] = useState<string | null>(null);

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
      toast.show({ tone: "error", title: "Partnerinin e-posta adresini gir." });
      return;
    }
    try {
      const result = await api.createInvite(trimmed);
      setInviteCode(result.code);
      toast.show({
        tone: "success",
        title: "Davet kodu oluşturuldu.",
        description: `Son kullanma: ${new Date(result.expires_at).toLocaleString()}`,
      });
    } catch (error) {
      toast.show({
        tone: "error",
        title: error instanceof ApiError ? error.detail : "Davet kodu oluşturulamadı.",
      });
    }
  }

  async function handleRedeemInvite() {
    if (!redeemCode.trim()) return;
    try {
      const result = await api.redeemInvite(redeemCode.trim());
      setCouple(result);
      toast.show({ tone: "success", title: "Eşleşme tamamlandı!" });
    } catch (error) {
      toast.show({
        tone: "error",
        title: error instanceof ApiError ? error.detail : "Kod kullanılamadı.",
      });
    }
  }

  async function handleRecoverInvite() {
    const trimmed = recoverEmail.trim();
    if (!trimmed) {
      toast.show({ tone: "error", title: "E-posta adresini gir." });
      return;
    }
    try {
      const result = await api.recoverInvite(trimmed);
      setRecoveredCode(result.code);
      toast.show({
        tone: "info",
        title: "Davet kodun bulundu.",
        description: `Son kullanma: ${new Date(result.expires_at).toLocaleString()}`,
      });
    } catch (error) {
      toast.show({
        tone: "error",
        title: error instanceof ApiError ? error.detail : "Bu e-posta için aktif davet bulunamadı.",
      });
      setRecoveredCode(null);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace("/auth");
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
        <FloatingHearts count={3} maxOpacity={0.08} />
        <SkeletonLoader variant="card" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <FloatingHearts count={3} maxOpacity={0.08} />
      <KeyboardAwareScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={20}
      >

      {!showRecover ? (
        <>
          <GlassmorphicCard title="Çift Eşleşme">
            <Text style={styles.body}>
              Partnerinin e-postasını girerek davet kodu oluştur veya sana verilen kodu gir.
            </Text>

            <TextField
              value={inviteeEmail}
              onChangeText={setInviteeEmail}
              placeholder="Partnerinin e-postası"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              icon="mail-outline"
            />
            <Button
              label="Davet Kodu Üret"
              onPress={handleCreateInvite}
              variant="primary"
              size="md"
              fullWidth
              icon="gift-outline"
            />

            {inviteCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodu:</Text>
                <Text style={styles.code}>{inviteCode}</Text>
                <Text style={styles.codeHint}>Bu kodu partnerine gönder.</Text>
              </View>
            ) : null}

            <Divider />

            <TextField
              value={redeemCode}
              onChangeText={setRedeemCode}
              placeholder="Partner kodu"
              autoCapitalize="characters"
              icon="key-outline"
            />
            <Button
              label="Kodu Kullan"
              onPress={handleRedeemInvite}
              variant="secondary"
              size="md"
              fullWidth
              icon="key-outline"
            />
          </GlassmorphicCard>

          <Button
            label="Kodumu Unuttum"
            onPress={() => setShowRecover(true)}
            variant="ghost"
            size="md"
            icon="help-circle-outline"
            style={styles.centeredBtn}
          />
        </>
      ) : (
        <>
          <GlassmorphicCard title="Kodumu Unuttum">
            <Text style={styles.body}>
              Kayıt olduğun e-posta adresini gir, sana ait aktif davet kodunu bulalım.
            </Text>

            <TextField
              value={recoverEmail}
              onChangeText={setRecoverEmail}
              placeholder="E-posta adresin"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              icon="mail-outline"
            />
            <Button
              label="Kodumu Bul"
              onPress={handleRecoverInvite}
              variant="primary"
              size="md"
              fullWidth
              icon="search-outline"
            />

            {recoveredCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodun:</Text>
                <Text style={styles.code}>{recoveredCode}</Text>
              </View>
            ) : null}
          </GlassmorphicCard>

          <Button
            label="Eşleşmeye Dön"
            onPress={() => {
              setShowRecover(false);
              setRecoveredCode(null);
            }}
            variant="ghost"
            size="md"
            icon="arrow-back-outline"
            style={styles.centeredBtn}
          />
        </>
      )}

      <Button
        label="Oturumu Kapat"
        onPress={handleSignOut}
        variant="ghost"
        size="md"
        icon="log-out-outline"
        style={styles.centeredBtn}
      />
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 24,
    justifyContent: "center",
    gap: 18,
  },
  body: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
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
  centeredBtn: {
    alignSelf: "center",
  },
});
