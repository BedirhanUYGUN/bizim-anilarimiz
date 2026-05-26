import { useEffect, useState } from "react";
import { router } from "expo-router";
import {
  KeyboardAvoidingView,
  Platform,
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
import { isValidPassword } from "../src/utils/validation";

export default function ResetPasswordScreen() {
  const { passwordRecoveryMode, session, updatePassword, loading } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [validationError, setValidationError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!passwordRecoveryMode) {
      router.replace(session ? "/(tabs)/feed" : "/auth");
    }
  }, [passwordRecoveryMode, session]);

  async function handleSubmit() {
    setValidationError("");
    setStatus("");

    if (!passwordRecoveryMode) {
      setStatus("Bu ekrana yalnızca sıfırlama bağlantısıyla erişebilirsin.");
      return;
    }
    if (!isValidPassword(newPassword)) {
      setValidationError("Şifre en az 6 karakter olmalı.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setValidationError("Şifreler eşleşmiyor.");
      return;
    }

    try {
      setSubmitting(true);
      await updatePassword(newPassword);
      setStatus("Şifren güncellendi.");
      router.replace("/(tabs)/feed");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Şifre güncellenemedi.");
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
          <GlassmorphicCard title="Yeni Şifre">
            <Text style={styles.text}>
              Yeni şifreni belirle. En az 6 karakter olmalı.
            </Text>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              onChangeText={setNewPassword}
              placeholder="Yeni şifre"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={newPassword}
            />

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              onChangeText={setConfirmPassword}
              placeholder="Yeni şifre (tekrar)"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={confirmPassword}
            />

            <AnimatedPressable onPress={handleSubmit} style={styles.primaryButton}>
              <Ionicons name="checkmark-circle-outline" size={18} color="#fff" style={styles.buttonIcon} />
              <Text style={styles.primaryLabel}>Şifreyi Güncelle</Text>
            </AnimatedPressable>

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
  status: {
    color: colors.text,
    lineHeight: 20,
  },
  validationError: {
    color: colors.primary,
    fontWeight: "600",
  },
});
