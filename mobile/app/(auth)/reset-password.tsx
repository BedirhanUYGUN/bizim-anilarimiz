import { useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Redirect } from "expo-router";

import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { TextField } from "../../src/components/ui/TextField";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useThemedStyles } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { newPasswordError, PASSWORD_HINT } from "../../src/lib/passwordPolicy";

export default function ResetPasswordScreen() {
  const styles = useThemedStyles(makeStyles);
  const { status, recoveryToken, completePasswordReset } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [submitStatus, setSubmitStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const pendingRequest = useRef(false);

  async function handleSubmit() {
    if (pendingRequest.current) return;
    setPasswordError("");
    setConfirmError("");
    setSubmitStatus("");

    if (status !== "recovering" || !recoveryToken) {
      setSubmitStatus("Bu ekrana yalnızca sıfırlama bağlantısıyla erişebilirsin.");
      return;
    }
    const validationError = newPasswordError(newPassword);
    if (validationError) {
      setPasswordError(validationError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setConfirmError("Şifreler eşleşmiyor.");
      return;
    }

    try {
      pendingRequest.current = true;
      setSubmitting(true);
      await completePasswordReset(recoveryToken, newPassword);
      setSubmitStatus("Şifren güncellendi. Yeni şifrenle giriş yapabilirsin.");
    } catch (err) {
      setSubmitStatus(err instanceof Error ? err.message : "Şifre güncellenemedi.");
    } finally {
      pendingRequest.current = false;
      setSubmitting(false);
    }
  }

  // A cold reset has no login screen beneath it. Redirect only through the
  // mounted screen; a late completion cannot navigate from an unmounted view.
  if (status === "unauthenticated" && !recoveryToken) return <Redirect href="/(auth)/auth" />;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <FloatingHearts count={4} maxOpacity={0.1} />
      <KeyboardAwareScrollView
        style={styles.flex1}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
        <GlassmorphicCard title="Yeni Şifre">
          <Text style={styles.text}>Yeni şifreni belirle. {PASSWORD_HINT}</Text>

          <TextField
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="Yeni şifre"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            icon="lock-closed-outline"
            error={passwordError || undefined}
            maxLength={72}
            accessibilityLabel="Yeni şifre"
            accessibilityHint={PASSWORD_HINT}
          />

          <TextField
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Yeni şifre (tekrar)"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            icon="lock-closed-outline"
            error={confirmError || undefined}
            maxLength={72}
            accessibilityLabel="Yeni şifre tekrar"
            accessibilityHint="Aynı şifreyi tekrar giriniz"
          />

          <AnimatedPressable
            onPress={handleSubmit}
            style={styles.primaryButton}
            accessibilityRole="button"
            accessibilityLabel="Şifreyi güncelle"
            disabled={submitting}
            accessibilityState={{ disabled: submitting, busy: submitting }}
          >
            <Ionicons
              name="checkmark-circle-outline"
              size={18}
              color="#fff"
              style={styles.buttonIcon}
            />
            <Text style={styles.primaryLabel}>{submitting ? "Güncelleniyor…" : "Şifreyi Güncelle"}</Text>
          </AnimatedPressable>

          {submitting ? <SkeletonLoader variant="text" /> : null}
          {submitStatus ? (
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {submitStatus}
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
    text: {
      color: colors.muted,
      lineHeight: 22,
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
  });
};
