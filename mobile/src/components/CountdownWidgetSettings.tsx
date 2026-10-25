import { useState, useSyncExternalStore } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";

import type { Palette } from "../constants/theme";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { countdownWidget } from "../lib/countdownWidgetNative";
import { ErrorBanner } from "./ErrorBanner";
import { SectionCard } from "./SectionCard";
import { Button } from "./ui/Button";
import { useToast } from "./ui/toast/useToast";

export function CountdownWidgetSettings() {
  const state = useSyncExternalStore(countdownWidget.subscribe, countdownWidget.getState, countdownWidget.getState);
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const toast = useToast();
  const [pinning, setPinning] = useState(false);
  if (!state.available) return null;

  async function requestPin() {
    if (pinning) return;
    setPinning(true);
    try {
      const requested = await countdownWidget.requestPin();
      toast.show({ tone: "info", title: requested ? "Widget ekleme isteği gönderildi." : "Ana ekrandan ekleyebilirsin.",
        description: requested ? "Son seçimi telefonunun ana ekranı gösterir." : "Boş alana basılı tut, Widget’lar listesinden geri sayımı seç." });
    } finally { setPinning(false); }
  }

  return (
    <SectionCard title="Ana ekran geri sayımı" eyebrow="İsteğe bağlı">
      <Text style={styles.description}>Yaklaşan özel güne kalan günü göster. Widget’ta ad, fotoğraf veya anı metni bulunmaz.</Text>
      <View style={styles.row}>
        <Text style={styles.label}>Bu çift için etkinleştir</Text>
        <Switch value={state.enabled} disabled={!state.ready || state.loading} onValueChange={(enabled) => { void countdownWidget.setEnabled(enabled); }}
          accessibilityLabel="Özel gün geri sayımı widget’ını etkinleştir" trackColor={{ true: colors.primary, false: colors.border }} />
      </View>
      {!state.scopeKey ? <Text style={styles.note}>Partnerinle eşleştikten sonra açabilirsin.</Text> : null}
      {state.error ? <ErrorBanner message={state.error} onRetry={() => { void countdownWidget.reloadPreference(); }} /> : null}
      {state.enabled ? (
        <>
          <Text style={styles.note}>Bilgi, uygulama açıkken yenilenir. Güncelliğini kaybeden widget uygulamayı açmanı ister.</Text>
          <Button label="Ana ekrana ekle" onPress={() => { void requestPin(); }} loading={pinning} disabled={state.loading} variant="secondary" />
          <Text style={styles.note}>Ekleme düğmesi desteklenmiyorsa ana ekranda boş alana basılı tutup Widget’lar listesini aç.</Text>
        </>
      ) : null}
    </SectionCard>
  );
}

const makeStyles = ({ colors }: Palette) => StyleSheet.create({
  description: { color: colors.text, fontSize: 15, lineHeight: 22 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 48 },
  label: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 21 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 20 },
});
