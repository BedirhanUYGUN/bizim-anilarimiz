import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";

import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { PulsingHeart } from "../../src/components/animated/PulsingHeart";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { Button } from "../../src/components/ui/Button";
import { TextField } from "../../src/components/ui/TextField";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useAuth } from "../../src/context/AuthContext";
import { useThemedStyles } from "../../src/context/ThemeContext";
import type { ClaimChallenge } from "../../src/types/api";
import { isValidPassword } from "../../src/utils/validation";

/**
 * Taşınan hesabın tek seferlik sahiplenilmesi.
 *
 * Uygulama sunucusu değişti; eski şifreler taşınamadı. Kullanıcının bu cihazda
 * daha önce oturum açmış olması (cihazın bildirim kaydı) kimlik kanıtı sayılır
 * ve burada bir kez yeni şifre belirlenir. Sonrasında doğrudan uygulamaya
 * girilir — ayrıca giriş yapmak gerekmez.
 */
export default function ClaimAccountScreen() {
  const styles = useThemedStyles(makeStyles);
  const { findClaimableAccount, completeAccountClaim } = useAuth();

  const [challenge, setChallenge] = useState<ClaimChallenge | null>(null);
  const [looking, setLooking] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const look = useCallback(async () => {
    setLooking(true);
    setNotFound(false);
    setStatus("");
    try {
      const found = await findClaimableAccount();
      if (found) {
        setChallenge(found);
      } else {
        setNotFound(true);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Hesap aranamadı.");
      setNotFound(true);
    } finally {
      setLooking(false);
    }
  }, [findClaimableAccount]);

  useEffect(() => {
    void look();
  }, [look]);

  async function handleSubmit() {
    setPasswordError("");
    setConfirmError("");
    setStatus("");

    if (!challenge) return;
    if (!isValidPassword(password)) {
      setPasswordError("Şifre en az 6 karakter olmalı.");
      return;
    }
    if (password !== confirmPassword) {
      setConfirmError("Şifreler eşleşmiyor.");
      return;
    }

    try {
      setSubmitting(true);
      await completeAccountClaim(challenge.claim_token, password);
      // Oturum açıldı; (auth)/_layout guard'ı akışa yönlendirir.
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Şifre belirlenemedi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <FloatingHearts count={4} maxOpacity={0.1} />
      <KeyboardAwareScrollView
        style={styles.flex1}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
        <View style={styles.logoContainer}>
          <View style={styles.logoCircle}>
            <PulsingHeart size={48} />
          </View>
          <Text style={styles.logoText} accessibilityRole="header">
            Bizim Anılarımız
          </Text>
        </View>

        <GlassmorphicCard title="Hesabını geri getir">
          {looking ? (
            <>
              <Text style={styles.text}>Bu cihazdaki hesabın aranıyor…</Text>
              <SkeletonLoader variant="text" />
            </>
          ) : null}

          {!looking && challenge ? (
            <>
              <Text style={styles.text}>
                {challenge.full_name
                  ? `Hoş geldin ${challenge.full_name}. Anıların yerinde duruyor.`
                  : "Hoş geldin. Anıların yerinde duruyor."}
              </Text>
              <Text style={styles.text}>
                Uygulamanın sunucusu değişti ve güvenlik gereği eski şifreler taşınmadı.
                Lütfen şifreni yeniden oluştur — sonrasında doğrudan devam edeceksin.
              </Text>
              <Text style={styles.identity} accessibilityLabel="Hesap adresi">
                {challenge.masked_email}
              </Text>

              <TextField
                value={password}
                onChangeText={setPassword}
                placeholder="Yeni şifre (en az 6 karakter)"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                icon="lock-closed-outline"
                error={passwordError || undefined}
                maxLength={128}
                accessibilityLabel="Yeni şifre"
                accessibilityHint="En az 6 karakter yeni şifre giriniz"
              />
              <TextField
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Yeni şifreyi tekrar gir"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                icon="lock-closed-outline"
                error={confirmError || undefined}
                maxLength={128}
                accessibilityLabel="Yeni şifre tekrar"
                accessibilityHint="Aynı şifreyi tekrar giriniz"
              />
              <Button
                label="Şifremi Belirle ve Gir"
                onPress={handleSubmit}
                variant="primary"
                size="lg"
                fullWidth
                loading={submitting}
                disabled={submitting}
                icon="log-in-outline"
              />
            </>
          ) : null}

          {!looking && notFound ? (
            <>
              <Text style={styles.text}>
                Bu cihazda taşınmayı bekleyen bir hesap bulunamadı. Bunun sebebi
                uygulamayı yeniden kurmuş olman ya da bildirim izninin kapalı olması
                olabilir.
              </Text>
              <Text style={styles.text}>
                Şifreni e-posta ile de yenileyebilirsin.
              </Text>
              <Button
                label="Şifremi E-posta ile Yenile"
                onPress={() => router.replace("/(auth)/forgot-password")}
                variant="primary"
                size="lg"
                fullWidth
                icon="mail-outline"
              />
              <Pressable
                onPress={() => void look()}
                style={styles.secondaryLink}
                accessibilityRole="button"
                accessibilityLabel="Yeniden dene"
              >
                <Text style={styles.secondaryLabel}>Yeniden dene</Text>
              </Pressable>
            </>
          ) : null}

          <Pressable
            onPress={() => router.replace("/(auth)/auth")}
            style={styles.secondaryLink}
            accessibilityRole="link"
            accessibilityLabel="Giriş ekranına dön"
          >
            <Text style={styles.secondaryLabel}>Giriş ekranına dön</Text>
          </Pressable>

          {status ? (
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {status}
            </Text>
          ) : null}
        </GlassmorphicCard>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
    },
    flex1: {
      flex: 1,
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      padding: 24,
    },
    logoContainer: {
      alignItems: "center",
      marginBottom: 24,
      gap: 10,
    },
    logoCircle: {
      width: 96,
      height: 96,
      borderRadius: 48,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface,
    },
    logoText: {
      fontSize: 22,
      fontWeight: "600",
      color: colors.text,
    },
    text: {
      color: colors.muted,
      marginBottom: 12,
      lineHeight: 20,
    },
    identity: {
      color: colors.text,
      fontWeight: "600",
      marginBottom: 16,
    },
    secondaryLink: {
      alignSelf: "center",
      paddingVertical: 12,
      paddingHorizontal: 8,
    },
    secondaryLabel: {
      color: colors.primary,
      fontWeight: "500",
    },
    status: {
      marginTop: 12,
      color: colors.text,
      textAlign: "center",
    },
  });
};
