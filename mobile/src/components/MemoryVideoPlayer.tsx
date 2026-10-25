import { useCallback } from "react";
import { ActivityIndicator, AppState, Modal, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "./ui/Button";
import { bindVideoLifecycle } from "../utils/videoLifecycle";

/** Mounted only after an explicit play action; one player, no private disk cache. */
export function MemoryVideoPlayer({ uri, onClose, onRefresh }: { uri: string; onClose: () => void; onRefresh: () => void }) {
  const player = useVideoPlayer({ uri, useCaching: false }, (instance) => {
    instance.loop = false;
    instance.staysActiveInBackground = false;
    instance.allowsExternalPlayback = false;
    instance.play();
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  useFocusEffect(useCallback(() => bindVideoLifecycle(player, (listener) => AppState.addEventListener("change", listener)), [player]));
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}><Button label="Videoyu Kapat" variant="ghost" onPress={onClose} icon="close" /></View>
        <VideoView style={styles.video} player={player} nativeControls contentFit="contain"
          fullscreenOptions={{ enable: true }} allowsPictureInPicture={false} accessibilityLabel="Anı videosu; oynat, duraklat ve tam ekran kontrolleri" />
        {status === "loading" ? <ActivityIndicator color="#fff" accessibilityLabel="Video yükleniyor" /> : null}
        {status === "error" ? <View style={styles.error}>
          <Text style={styles.text} accessibilityLiveRegion="polite">Video açılamadı. Bağlantını kontrol edebilir veya bağlantıyı yenileyebilirsin.</Text>
          <Button label="Bağlantıyı Yenile" onPress={() => { onClose(); onRefresh(); }} />
        </View> : null}
      </SafeAreaView>
    </Modal>
  );
}
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: "#111" }, header: { alignItems: "flex-end", padding: 12 },
  video: { flex: 1 }, error: { padding: 24, gap: 12 }, text: { color: "#fff", textAlign: "center" } });
