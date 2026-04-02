import { useState } from "react";
import { router } from "expo-router";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";
import { isValidEmail } from "../src/utils/validation";

export default function AuthScreen() {
  const { requestOtp, verifyOtp, loading, error } = useAuth();
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [status, setStatus] = useState("E-posta adresinle giriş kodu al.");
  const [validationError, setValidationError] = useState("");

  async function handleRequestOtp() {
    setValidationError("");

    if (!email.trim()) {
      setValidationError("E-posta adresi gerekli.");
      return;
    }
    if (!isValidEmail(email.trim())) {
      setValidationError("Geçersiz e-posta formatı.");
      return;
    }

    try {
      await requestOtp(email.trim());
      setOtpRequested(true);
      setStatus("Kod gönderildi. Supabase email template'in OTP dönmesi gerekir.");
    } catch (requestError) {
      setStatus(requestError instanceof Error ? requestError.message : "Kod gönderilemedi.");
    }
  }

  async function handleVerifyOtp() {
    setValidationError("");

    if (!token.trim()) {
      setValidationError("Doğrulama kodu gerekli.");
      return;
    }

    try {
      await verifyOtp(email.trim(), token.trim());
      setStatus("Oturum açıldı.");
      router.replace("/pairing");
    } catch (verifyError) {
      setStatus(verifyError instanceof Error ? verifyError.message : "Kod doğrulanamadı.");
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Logo */}
        <View style={styles.logoContainer}>
          <View style={styles.logoCircle}>
            <Ionicons name="heart" size={48} color={colors.primary} />
          </View>
          <Text style={styles.logoText}>Bizim Anılarımız</Text>
        </View>

        <SectionCard title="Giriş">
          <Text style={styles.text}>
            E-posta adresini gir, sana giriş kodu gönderelim.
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

          <AnimatedPressable onPress={handleRequestOtp} style={styles.primaryButton}>
            <Ionicons name="mail-outline" size={18} color="#fff" style={styles.buttonIcon} />
            <Text style={styles.primaryLabel}>Giriş Kodu Gönder</Text>
          </AnimatedPressable>

          {otpRequested ? (
            <>
              <TextInput
                keyboardType="number-pad"
                onChangeText={setToken}
                placeholder="Doğrulama kodu"
                placeholderTextColor={colors.muted}
                style={styles.input}
                value={token}
              />
              <AnimatedPressable onPress={handleVerifyOtp} style={styles.secondaryButton}>
                <Ionicons name="checkmark-circle-outline" size={18} color={colors.secondary} style={styles.buttonIcon} />
                <Text style={styles.secondaryLabel}>Kodu Doğrula</Text>
              </AnimatedPressable>
            </>
          ) : null}

          {loading ? <ActivityIndicator color={colors.primary} /> : null}
          {validationError ? <Text style={styles.validationError}>{validationError}</Text> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Text style={styles.status}>{status}</Text>
        </SectionCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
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
  secondaryButton: {
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.secondary,
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  secondaryLabel: {
    color: colors.secondary,
    fontWeight: "700",
  },
  buttonIcon: {
    marginTop: 1,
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
