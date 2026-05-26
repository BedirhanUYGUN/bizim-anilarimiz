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
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { FloatingHearts } from "../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import { isValidEmail } from "../src/utils/validation";

export default function ForgotPasswordScreen() {
  const { requestPasswordReset, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [validationError, setValidationError] = useState("");
  const [status, setStatus] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit() {
    setValidationError("");
    setStatus("");

    const trimmed = email.trim();
    if (!trimmed) {
      setValidationError("E-posta adresi gerekli.");
      return;
    }
    if (!isValidEmail(trimmed)) {
      setValidationError("Geçersiz e-posta formatı.");
      return;
    }

    try {
      setSubmitting(true);
      await requestPasswordReset(trimmed);
      setSubmitted(true);
      setStatus("Mail kutunu kontrol et. Sıfırlama bağlantısına tıklayarak yeni şifreni oluştur.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Bağlantı gönderilemedi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <FloatingHearts count={4} maxOpacity={0.1} />
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <GlassmorphicCard title="Şifre Sıfırla">
            <Text style={styles.text}>
              E-posta adresini gir, şifre sıfırlama bağlantısını gönderelim.
            </Text>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              editable={!submitted}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="mail@ornek.com"
              placeholderTextColor={colors.muted}
              style={[styles.input, submitted ? styles.inputDisabled : null]}
              value={email}
            />

            {submitted ? (
              <AnimatedPressable onPress={() => router.back()} style={styles.primaryButton}>
                <Ionicons name="arrow-back-outline" size={18} color="#fff" style={styles.buttonIcon} />
                <Text style={styles.primaryLabel}>Giriş sayfasına dön</Text>
              </AnimatedPressable>
            ) : (
              <AnimatedPressable onPress={handleSubmit} style={styles.primaryButton}>
                <Ionicons name="mail-outline" size={18} color="#fff" style={styles.buttonIcon} />
                <Text style={styles.primaryLabel}>Sıfırlama Bağlantısı Gönder</Text>
              </AnimatedPressable>
            )}

            {!submitted ? (
              <Pressable onPress={() => router.back()} style={styles.backLink}>
                <Text style={styles.backLabel}>Giriş sayfasına dön</Text>
              </Pressable>
            ) : null}

            {(loading || submitting) ? <SkeletonLoader variant="text" /> : null}
            {validationError ? <Text style={styles.validationError}>{validationError}</Text> : null}
            {status ? <Text style={styles.status}>{status}</Text> : null}
          </GlassmorphicCard>
        </ScrollView>
      </KeyboardAvoidingView>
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
  inputDisabled: {
    opacity: 0.6,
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
  backLink: {
    alignItems: "center",
    paddingVertical: 6,
  },
  backLabel: {
    color: colors.secondary,
    fontWeight: "600",
  },
  status: {
    color: colors.text,
    lineHeight: 20,
  },
  validationError: {
    color: colors.primary,
    fontWeight: "600",
  },
});
