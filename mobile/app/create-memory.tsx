import { useState } from "react";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { Image, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../src/api/client";
import { ConfettiHearts } from "../src/components/animated/ConfettiHearts";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { LocationPicker } from "../src/components/LocationPicker";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { colors } from "../src/constants/theme";
import { compressImage } from "../src/utils/imageCompression";
import { retryWithBackoff } from "../src/utils/retry";
import { UploadError, uploadFile, verifyUpload } from "../src/utils/upload";

type SelectedAsset = {
  uri: string;
  fileName: string;
  mimeType: string;
  type: "photo" | "video";
  fileSize?: number;
};

// F2.4 — Media validation constants
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime"]);
const MAX_IMAGE_SIZE = 20 * 1024 * 1024; // 20 MB
const MAX_VIDEO_SIZE = 100 * 1024 * 1024; // 100 MB

type Coordinate = {
  latitude: number;
  longitude: number;
};

export default function CreateMemoryScreen() {
  const [text, setText] = useState("");
  const [location, setLocation] = useState<Coordinate | null>(null);
  const [status, setStatus] = useState("Notunu yaz, fotoğraf/video ekle ve kaydet.");

  // F2.1 — Media state
  const [selectedAssets, setSelectedAssets] = useState<SelectedAsset[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [showConfetti, setShowConfetti] = useState(false);

  async function handlePickMedia() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setStatus("Galeri erişim izni gerekli.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ["images", "videos"],
      quality: 0.8,
    });

    if (result.canceled || !result.assets?.length) return;

    // F2.4 — Validate selected assets
    const rejected: string[] = [];
    const valid: SelectedAsset[] = [];

    for (const asset of result.assets) {
      const mime = asset.mimeType ?? "";
      const isImage = ALLOWED_IMAGE_TYPES.has(mime);
      const isVideo = ALLOWED_VIDEO_TYPES.has(mime);

      if (!isImage && !isVideo) {
        rejected.push(`${asset.fileName ?? "dosya"}: desteklenmeyen format (${mime})`);
        continue;
      }

      const maxSize = isVideo ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;
      if (asset.fileSize && asset.fileSize > maxSize) {
        const sizeMB = Math.round(asset.fileSize / (1024 * 1024));
        const limitMB = maxSize / (1024 * 1024);
        rejected.push(`${asset.fileName ?? "dosya"}: çok büyük (${sizeMB}MB, limit ${limitMB}MB)`);
        continue;
      }

      valid.push({
        uri: asset.uri,
        fileName: asset.fileName ?? `media_${Date.now()}`,
        mimeType: mime || (asset.type === "video" ? "video/mp4" : "image/jpeg"),
        type: asset.type === "video" ? "video" : "photo",
        fileSize: asset.fileSize ?? undefined,
      });
    }

    if (rejected.length > 0) {
      setStatus(`${rejected.length} dosya reddedildi: ${rejected.join("; ")}`);
    }

    if (valid.length > 0) {
      setSelectedAssets((prev) => [...prev, ...valid]);
    }
  }

  function removeAsset(index: number) {
    setSelectedAssets((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleCreateMemory() {
    setUploading(true);
    setStatus("");

    const successes: Array<{ storage_path: string; media_type: "photo" | "video" }> = [];
    const failures: Array<{ fileName: string; reason: string }> = [];
    const total = selectedAssets.length;

    try {
      for (let i = 0; i < total; i++) {
        const asset = selectedAssets[i];
        const position = i + 1;

        try {
          setUploadProgress(`${position}/${total} hazırlanıyor...`);

          let uploadUri = asset.uri;
          let contentType = asset.mimeType;
          let fileName = asset.fileName;

          if (asset.type === "photo") {
            const compressed = await compressImage(asset.uri, asset.mimeType);
            uploadUri = compressed.uri;
            if (compressed.mimeType !== asset.mimeType) {
              contentType = compressed.mimeType;
              const newExt = compressed.mimeType === "image/png" ? ".png" : ".jpg";
              fileName = fileName.replace(/\.[^.]+$/, "") + newExt;
            }
          }

          const blob = await (await fetch(uploadUri)).blob();

          const presign = await api.createUploadPresign({
            file_name: fileName,
            content_type: contentType,
            folder: "memories",
            content_length: blob.size,
          });

          await retryWithBackoff(
            () =>
              uploadFile(uploadUri, presign.upload_url, contentType, (pct) => {
                setUploadProgress(`${position}/${total} · %${Math.round(pct * 100)}`);
              }),
            {
              maxAttempts: 3,
              shouldRetry: (err) =>
                err instanceof UploadError && (err.code === "network" || err.code === "timeout"),
            },
          );

          setUploadProgress(`${position}/${total} doğrulanıyor...`);
          const bucket = presign.bucket ?? "memories";
          await verifyUpload(bucket, presign.storage_path);

          successes.push({
            storage_path: presign.storage_path,
            media_type: asset.type,
          });
        } catch (err) {
          const reason =
            err instanceof UploadError
              ? err.message
              : err instanceof ApiError
                ? err.detail
                : err instanceof Error
                  ? err.message
                  : "Bilinmeyen hata.";
          failures.push({ fileName: asset.fileName, reason });
        }
      }

      const hasText = text.trim().length > 0;
      if (successes.length === 0 && !hasText) {
        const summary =
          failures.length > 0
            ? `Hiçbir dosya yüklenemedi: ${failures.map((f) => `${f.fileName} — ${f.reason}`).join("; ")}`
            : "Anı oluşturulamadı.";
        setStatus(summary);
        return;
      }

      setUploadProgress("");
      setStatus("Anı oluşturuluyor...");

      await api.createMemory({
        text: text.trim() || undefined,
        latitude: location?.latitude,
        longitude: location?.longitude,
        media: successes,
      });

      if (failures.length > 0) {
        const failureSummary = failures.map((f) => f.reason).join("; ");
        setStatus(`Anı oluşturuldu. ${failures.length} dosya yüklenemedi: ${failureSummary}`);
      } else {
        setStatus("Anı oluşturuldu.");
      }
      setShowConfetti(true);
      setTimeout(() => router.back(), 1200);
    } catch (error) {
      if (error instanceof ApiError) {
        setStatus(error.detail);
      } else {
        setStatus(error instanceof Error ? error.message : "Anı oluşturulamadı.");
      }
    } finally {
      setUploading(false);
      setUploadProgress("");
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.scrollContent}>
      <ConfettiHearts active={showConfetti} onComplete={() => setShowConfetti(false)} />

      <AnimatedPressable onPress={() => router.back()} style={styles.backButton}>
        <Ionicons name="chevron-back" size={20} color={colors.primary} />
        <Text style={styles.backLabel}>Geri</Text>
      </AnimatedPressable>

      <GlassmorphicCard title="Anı Oluştur">
        <TextInput
          multiline
          onChangeText={setText}
          placeholder="Bugünden bir not bırak..."
          placeholderTextColor={colors.muted}
          style={[styles.input, styles.textarea]}
          value={text}
        />
        <LocationPicker value={location} onChange={setLocation} />

        {/* Media picker */}
        <AnimatedPressable onPress={handlePickMedia} style={styles.pickButton} disabled={uploading}>
          <Ionicons name="images-outline" size={20} color={colors.primary} />
          <Text style={styles.pickLabel}>Fotoğraf / Video Ekle</Text>
        </AnimatedPressable>

        {/* F2.4 — Size limit info */}
        <Text style={styles.limitInfo}>Fotoğraf: max 20MB | Video: max 100MB</Text>

        {/* Thumbnail strip */}
        {selectedAssets.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbStrip}>
            {selectedAssets.map((asset, index) => (
              <View key={`${asset.uri}-${index}`} style={styles.thumbContainer}>
                <Image source={{ uri: asset.uri }} style={styles.thumb} />
                <AnimatedPressable
                  style={styles.thumbRemove}
                  onPress={() => removeAsset(index)}
                >
                  <Ionicons name="close" size={14} color="#fff" />
                </AnimatedPressable>
                {asset.type === "video" ? (
                  <View style={styles.videoBadge}>
                    <Ionicons name="videocam" size={10} color="#fff" />
                  </View>
                ) : null}
              </View>
            ))}
          </ScrollView>
        ) : null}

        {uploadProgress ? <Text style={styles.progressText}>{uploadProgress}</Text> : null}

        <AnimatedPressable
          onPress={handleCreateMemory}
          style={[styles.button, uploading && styles.disabled]}
          disabled={uploading}
        >
          <Ionicons name={uploading ? "cloud-upload-outline" : "save-outline"} size={18} color="#fff" />
          <Text style={styles.buttonLabel}>
            {uploading ? "Yükleniyor..." : "Anıyı Kaydet"}
          </Text>
        </AnimatedPressable>
        <Text style={styles.status}>{status}</Text>
      </GlassmorphicCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: 24,
    flexGrow: 1,
    gap: 12,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    gap: 4,
  },
  backLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 15,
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
  textarea: {
    minHeight: 120,
    textAlignVertical: "top",
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  buttonLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.6,
  },
  status: {
    color: colors.text,
  },
  // Media picker
  pickButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderStyle: "dashed",
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  pickLabel: {
    color: colors.primary,
    fontWeight: "700",
  },
  limitInfo: {
    color: colors.muted,
    fontSize: 12,
    textAlign: "center",
  },
  thumbStrip: {
    flexDirection: "row",
  },
  thumbContainer: {
    marginRight: 10,
    position: "relative",
  },
  thumb: {
    width: 80,
    height: 80,
    borderRadius: 12,
    backgroundColor: colors.border,
  },
  thumbRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  videoBadge: {
    position: "absolute",
    bottom: 4,
    left: 4,
    backgroundColor: "rgba(0,0,0,0.6)",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  progressText: {
    color: colors.secondary,
    fontWeight: "600",
    textAlign: "center",
  },
});
