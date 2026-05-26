import { useState } from "react";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { FloatingHearts } from "../src/components/animated/FloatingHearts";
import { PulsingHeart } from "../src/components/animated/PulsingHeart";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { Button } from "../src/components/ui/Button";
import { TextField } from "../src/components/ui/TextField";
import { SegmentedControl } from "../src/components/ui/SegmentedControl";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import { isValidEmail, isValidPassword } from "../src/utils/validation";

type AuthMode = "signIn" | "signUp";

export default function AuthScreen() {
  const { signIn, signUp, loading, error } = useAuth();
  const [mode, setMode] = useState<AuthMode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setValidationError("");
    setStatus("");
  }

  async function handleSubmit() {
    setValidationError("");
    setStatus("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setValidationError("E-posta adresi gerekli.");
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setValidationError("Geçersiz e-posta formatı.");
      return;
    }
    if (!isValidPassword(password)) {
      setValidationError("Şifre en az 6 karakter olmalı.");
      return;
    }

    try {
      setSubmitting(true);
      if (mode === "signIn") {
        await signIn(trimmedEmail, password);
        router.replace("/pairing");
      } else {
        const result = await signUp(trimmedEmail, password);
        if (result.status === "signed_in") {
          router.replace("/pairing");
        } else {
          setStatus("Hesap oluşturuldu. Giriş yapmadan önce mail kutundaki onay bağlantısına tıkla.");
          setMode("signIn");
          setPassword("");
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
        bottomOffset={20}
      >
          <View style={styles.logoContainer}>
            <View style={styles.logoCircle}>
              <PulsingHeart size={48} />
            </View>
            <Text style={styles.logoText}>Bizim Anılarımız</Text>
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
                : "E-posta ve şifre gir. Hesabını açmadan önce email doğrulama bağlantısına tıklaman gerekecek."}
            </Text>

            <TextField
              value={email}
              onChangeText={setEmail}
              placeholder="mail@ornek.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              icon="mail-outline"
              error={validationError && !password ? validationError : undefined}
            />

            <TextField
              value={password}
              onChangeText={setPassword}
              placeholder="Şifre (en az 6 karakter)"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              icon="lock-closed-outline"
              error={validationError && password ? validationError : undefined}
            />

            <Button
              label={submitLabel}
              onPress={handleSubmit}
              variant="primary"
              size="lg"
              fullWidth
              loading={loading || submitting}
              disabled={loading || submitting}
              icon={submitIcon}
            />

            {mode === "signIn" ? (
              <Pressable onPress={() => router.push("/forgot-password")} style={styles.forgotLink}>
                <Text style={styles.forgotLabel}>Şifremi unuttum</Text>
              </Pressable>
            ) : null}

            {(loading || submitting) ? <SkeletonLoader variant="text" /> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {status ? <Text style={styles.status}>{status}</Text> : null}
          </GlassmorphicCard>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
