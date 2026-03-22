import { useState } from "react";
import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import { useAuth } from "../src/context/AuthContext";

export default function AuthScreen() {
  const { requestOtp, verifyOtp, loading, error } = useAuth();
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [status, setStatus] = useState("E-posta adresinle giris kodu al.");

  async function handleRequestOtp() {
    try {
      await requestOtp(email.trim());
      setOtpRequested(true);
      setStatus("Kod gonderildi. Supabase email template'in OTP donmesi gerekir.");
    } catch (requestError) {
      setStatus(requestError instanceof Error ? requestError.message : "Kod gonderilemedi.");
    }
  }

  async function handleVerifyOtp() {
    try {
      await verifyOtp(email.trim(), token.trim());
      setStatus("Oturum acildi.");
      router.replace("/pairing");
    } catch (verifyError) {
      setStatus(verifyError instanceof Error ? verifyError.message : "Kod dogrulanamadi.");
    }
  }

  return (
    <View style={styles.screen}>
      <SectionCard eyebrow="Faz 1" title="Supabase Auth">
        <Text style={styles.text}>
          Supabase dokumanindaki email OTP akisini kullaniyoruz. Email template'inde `Token`
          degerinin dondugunden emin ol.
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

        <Pressable onPress={handleRequestOtp} style={styles.primaryButton}>
          <Text style={styles.primaryLabel}>Giris Kodu Gonder</Text>
        </Pressable>

        {otpRequested ? (
          <>
            <TextInput
              keyboardType="number-pad"
              maxLength={6}
              onChangeText={setToken}
              placeholder="6 haneli kod"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={token}
            />
            <Pressable onPress={handleVerifyOtp} style={styles.secondaryButton}>
              <Text style={styles.secondaryLabel}>Kodu Dogrula</Text>
            </Pressable>
          </>
        ) : null}

        {loading ? <ActivityIndicator color={colors.primary} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Text style={styles.status}>{status}</Text>
      </SectionCard>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
    backgroundColor: colors.background,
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
  },
  secondaryLabel: {
    color: colors.secondary,
    fontWeight: "700",
  },
  status: {
    color: colors.text,
  },
  error: {
    color: "#b42318",
  },
});
