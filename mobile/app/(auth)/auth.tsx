import { useState } from "react";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { PulsingHeart } from "../../src/components/animated/PulsingHeart";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { Button } from "../../src/components/ui/Button";
import { TextField } from "../../src/components/ui/TextField";
import { SegmentedControl } from "../../src/components/ui/SegmentedControl";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useThemedStyles } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { isValidEmail } from "../../src/utils/validation";
import { loginPasswordError, newPasswordError, PASSWORD_HINT } from "../../src/lib/passwordPolicy";

type AuthMode = "signIn" | "signUp";

export default function AuthScreen() {
  const styles = useThemedStyles(makeStyles);
  const { signIn, signUp, isBooting, error, invitationNotice } = useAuth();
  const [mode, setMode] = useState<AuthMode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setEmailError("");
    setPasswordError("");
    setConfirmError("");
    setStatus("");
  }

  async function handleSubmit() {
    setEmailError("");
    setPasswordError("");
    setConfirmError("");
    setStatus("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setEmailError("E-posta adresi gerekli.");
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setEmailError("Geçersiz e-posta formatı.");
      return;
    }
    const passwordValidation = mode === "signIn" ? loginPasswordError(password) : newPasswordError(password);
    if (passwordValidation) {
      setPasswordError(passwordValidation);
      return;
    }
    if (mode === "signUp" && password !== confirmPassword) {
      setConfirmError("Şifreler eşleşmiyor.");
      return;
    }

    try {
      setSubmitting(true);
      if (mode === "signIn") {
        await signIn(trimmedEmail, password);
        // Route guard in (auth)/_layout.tsx redirects to (protected)/(tabs)/feed
        // once status becomes "authenticated". No imperative push needed.
      } else {
        const result = await signUp(trimmedEmail, password);
        if (result.status === "signed_in") {
          // Route guard handles redirect; nothing to do here.
        } else {
          setStatus(
            "Hesap oluşturuldu. Giriş yapmadan önce mail kutundaki onay bağlantısına tıkla.",
          );
          setMode("signIn");
          setPassword("");
          setConfirmPassword("");
        }
      }
    } catch (submitError) {
      setStatus(submitError instanceof Error ? submitError.message : "İşlem tamamlanamadı.");
    } finally {
      setSubmitting(false);
    }
  }

  const submitLabel = mode === "signIn" ? "Giriş Yap" : "Hesap Oluştur";
  const submitIcon = mode === "signIn" ? "log-in-outline" : "person-add-outline";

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
          <Text
            style={styles.logoText}
            accessibilityRole="header"
            accessibilityLabel="Bizim Anılarımız"
          >
            Bizim Anılarımız
          </Text>
        </View>

        <GlassmorphicCard title={mode === "signIn" ? "Giriş" : "Kayıt"}>
          <SegmentedControl
            options={[
              { label: "Giriş Yap", value: "signIn" },
              { label: "Hesap Oluştur", value: "signUp" },
            ]}
            value={mode}
            onChange={switchMode}
          />

          <Text style={styles.text}>
            {mode === "signIn"
              ? "E-posta ve şifrenle giriş yap."
              : "E-posta ve şifreyle hesabını oluştur. Gerekirse e-posta adresine bir doğrulama bağlantısı gönderilir."}
          </Text>

          <TextField
            label="E-posta"
            value={email}
            onChangeText={setEmail}
            placeholder="mail@ornek.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            icon="mail-outline"
            error={emailError || undefined}
            maxLength={254}
            accessibilityLabel="E-posta"
            accessibilityHint="E-posta adresinizi giriniz"
          />

          <TextField
            label="Şifre"
            value={password}
            onChangeText={setPassword}
            placeholder={mode === "signIn" ? "Mevcut şifren" : "En az 8 karakter"}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            icon="lock-closed-outline"
            error={passwordError || undefined}
            maxLength={mode === "signIn" ? 144 : 72}
            accessibilityLabel="Şifre"
            accessibilityHint={mode === "signIn" ? "Mevcut şifrenizi giriniz" : PASSWORD_HINT}
          />

          {mode === "signUp" ? (
            <TextField
              label="Şifre tekrar"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Şifreyi tekrar gir"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              icon="lock-closed-outline"
              error={confirmError || undefined}
              maxLength={72}
              accessibilityLabel="Şifre tekrar"
              accessibilityHint="Aynı şifreyi tekrar giriniz"
            />
          ) : null}

          <Button
            label={submitLabel}
            onPress={handleSubmit}
            variant="primary"
            size="lg"
            fullWidth
            loading={isBooting || submitting}
            disabled={isBooting || submitting}
            icon={submitIcon}
          />

          {mode === "signIn" ? (
            <>
              <Pressable
                onPress={() => router.push("/(auth)/forgot-password")}
                style={styles.forgotLink}
                accessibilityRole="link"
                accessibilityLabel="Şifremi unuttum"
                accessibilityHint="Şifre sıfırlama ekranına gider"
              >
                <Text style={styles.forgotLabel}>Şifremi unuttum</Text>
              </Pressable>
              {/* Sunucu değişikliği sonrası taşınan hesaplar için tek seferlik
                  yol. Cihaz tanınmazsa ekran kullanıcıyı e-posta akışına
                  yönlendirir, bu yüzden herkese görünmesi sakıncalı değil. */}
              <Pressable
                onPress={() => router.push("/(auth)/claim-account")}
                style={styles.forgotLink}
                accessibilityRole="link"
                accessibilityLabel="Daha önce hesabım vardı, giremiyorum"
                accessibilityHint="Taşınan hesabı bu cihazdan geri getirme ekranına gider"
              >
                <Text style={styles.forgotLabel}>Daha önce hesabım vardı, giremiyorum</Text>
              </Pressable>
            </>
          ) : null}

          {isBooting || submitting ? <SkeletonLoader variant="text" /> : null}
          {error ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          {invitationNotice === "expired" ? (
            <Text style={styles.status} accessibilityLiveRegion="polite">Davet bağlantısının süresi dolmuş. Gönderenden yeni kod iste; hesabına normal şekilde giriş yapabilirsin.</Text>
          ) : null}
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
      backgroundColor: colors.surface,
      borderWidth: 2,
      borderColor: colors.border,
      justifyContent: "center",
      alignItems: "center",
    },
    logoText: {
      fontSize: 24,
      fontWeight: "800",
      color: colors.primary,
    },
    text: {
      color: colors.muted,
      lineHeight: 22,
    },
    forgotLink: {
      alignItems: "center",
      paddingVertical: 6,
    },
    forgotLabel: {
      color: colors.secondary,
      fontWeight: "600",
    },
    status: {
      color: colors.text,
    },
    error: {
      color: "#b42318",
    },
  });
};
