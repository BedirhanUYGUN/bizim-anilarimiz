import { useState } from "react";
import { router } from "expo-router";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { FloatingHearts } from "../src/components/animated/FloatingHearts";
import { PulsingHeart } from "../src/components/animated/PulsingHeart";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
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
    }
  }

  const submitLabel = mode === "signIn" ? "Giriş Yap" : "Hesap Oluştur";
  const submitIcon = mode === "signIn" ? "log-in-outline" : "person-add-outline";

  return (
    <View style={styles.screen}>
      <FloatingHearts count={4} maxOpacity={0.1} />
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.logoContainer}>
            <View style={styles.logoCircle}>
              <PulsingHeart size={48} />
            </View>
            <Text style={styles.logoText}>Bizim Anılarımız</Text>
          </View>

          <GlassmorphicCard title={mode === "signIn" ? "Giriş" : "Kayıt"}>
            <View style={styles.modeToggle}>
              <Pressable
                onPress={() => switchMode("signIn")}
                style={[styles.modeTab, mode === "signIn" ? styles.modeTabActive : null]}
              >
                <Text style={[styles.modeLabel, mode === "signIn" ? styles.modeLabelActive : null]}>
                  Giriş Yap
                </Text>
              </Pressable>
              <Pressable
                onPress={() => switchMode("signUp")}
                style={[styles.modeTab, mode === "signUp" ? styles.modeTabActive : null]}
              >
                <Text style={[styles.modeLabel, mode === "signUp" ? styles.modeLabelActive : null]}>
                  Hesap Oluştur
                </Text>
              </Pressable>
            </View>

            <Text style={styles.text}>
              {mode === "signIn"
                ? "E-posta ve şifrenle giriş yap."
                : "Yeni hesap oluşturmak için e-posta ve şifre gir."}
            </Text>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="mail@ornek.com"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={email}
            />

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              onChangeText={setPassword}
              placeholder="Şifre (en az 6 karakter)"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={password}
            />

            <AnimatedPressable onPress={handleSubmit} style={styles.primaryButton}>
              <Ionicons name={submitIcon} size={18} color="#fff" style={styles.buttonIcon} />
              <Text style={styles.primaryLabel}>{submitLabel}</Text>
            </AnimatedPressable>

            {mode === "signIn" ? (
              <Pressable onPress={() => router.push("/forgot-password")} style={styles.forgotLink}>
                <Text style={styles.forgotLabel}>Şifremi unuttum</Text>
              </Pressable>
            ) : null}

            {loading ? <SkeletonLoader variant="text" /> : null}
            {validationError ? <Text style={styles.validationError}>{validationError}</Text> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {status ? <Text style={styles.status}>{status}</Text> : null}
          </GlassmorphicCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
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
  modeToggle: {
    flexDirection: "row",
    backgroundColor: colors.background,
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 10,
  },
  modeTabActive: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modeLabel: {
    color: colors.muted,
    fontWeight: "600",
  },
  modeLabelActive: {
    color: colors.primary,
    fontWeight: "700",
  },
  text: {
    color: colors.muted,
    lineHeight: 22,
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
  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  primaryLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  buttonIcon: {
    marginTop: 1,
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
  validationError: {
    color: colors.primary,
    fontWeight: "600",
  },
  error: {
    color: "#b42318",
  },
});
