import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { TextField } from "../../src/components/ui/TextField";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useThemedStyles } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { isValidEmail } from "../../src/utils/validation";
import { safeBack } from "../../src/utils/safeBack";

export default function ForgotPasswordScreen() {
  const styles = useThemedStyles(makeStyles);
  const { requestPasswordReset, isBooting } = useAuth();
  const [email, setEmail] = useState("");
  const [validationError, setValidationError] = useState("");
  const [status, setStatus] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pendingRequest = useRef(false);

  async function handleSubmit() {
    if (pendingRequest.current) return;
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
      pendingRequest.current = true;
      setSubmitting(true);
      await requestPasswordReset(trimmed);
      setSubmitted(true);
      setStatus(
        "Mail kutunu kontrol et. Sıfırlama bağlantısına tıklayarak yeni şifreni oluştur.",
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Bağlantı gönderilemedi.");
    } finally {
      pendingRequest.current = false;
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
        <GlassmorphicCard title="Şifre Sıfırla">
          <Text style={styles.text}>
            E-posta adresini gir, şifre sıfırlama bağlantısını gönderelim.
          </Text>

          <TextField
            value={email}
            onChangeText={setEmail}
            placeholder="mail@ornek.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!submitted}
            icon="mail-outline"
            error={validationError || undefined}
            maxLength={254}
            accessibilityLabel="E-posta"
            accessibilityHint="Sıfırlama bağlantısı gönderilecek e-posta adresi"
          />

          {submitted ? (
            <AnimatedPressable
              onPress={() => safeBack("/(auth)/auth")}
              style={styles.primaryButton}
              accessibilityRole="button"
              accessibilityLabel="Giriş sayfasına dön"
            >
              <Ionicons
                name="arrow-back-outline"
                size={18}
                color="#fff"
                style={styles.buttonIcon}
              />
              <Text style={styles.primaryLabel}>Giriş sayfasına dön</Text>
            </AnimatedPressable>
          ) : (
            <AnimatedPressable
              onPress={handleSubmit}
              style={styles.primaryButton}
              accessibilityRole="button"
              accessibilityLabel="Sıfırlama bağlantısı gönder"
              disabled={isBooting || submitting}
              accessibilityState={{ disabled: isBooting || submitting, busy: submitting }}
            >
              <Ionicons
                name="mail-outline"
                size={18}
                color="#fff"
                style={styles.buttonIcon}
              />
              <Text style={styles.primaryLabel}>{submitting ? "Gönderiliyor…" : "Sıfırlama Bağlantısı Gönder"}</Text>
            </AnimatedPressable>
          )}

          {!submitted ? (
            <Pressable
              onPress={() => safeBack("/(auth)/auth")}
              style={styles.backLink}
              accessibilityRole="link"
              accessibilityLabel="Giriş sayfasına dön"
            >
              <Text style={styles.backLabel}>Giriş sayfasına dön</Text>
            </Pressable>
          ) : null}

          {isBooting || submitting ? <SkeletonLoader variant="text" /> : null}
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
  });
};
