import { useEffect, useRef, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as Linking from "expo-linking";
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import DateTimePicker from "@react-native-community/datetimepicker";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { api, ApiError } from "../../src/api/client";
import { ConfettiHearts } from "../../src/components/animated/ConfettiHearts";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { LocationPicker } from "../../src/components/LocationPicker";
import { Button } from "../../src/components/ui/Button";
import { IconButton } from "../../src/components/ui/IconButton";
import { TextField } from "../../src/components/ui/TextField";
import { useToast } from "../../src/components/ui/toast/useToast";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../src/context/ThemeContext";
import { useConfetti } from "../../src/hooks/useConfetti";
import { compressImage } from "../../src/utils/imageCompression";
import { retryWithBackoff } from "../../src/utils/retry";
import { UploadError, uploadFile, verifyUpload } from "../../src/utils/upload";
import { useCreateMemory } from "../../src/hooks/useMemories";

type SelectedAsset = {
  uri: string;
  fileName: string;
  mimeType: string;
  type: "photo" | "video";
  fileSize?: number;
};

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime"]);
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

type Coordinate = {
  latitude: number;
  longitude: number;
};

function formatHappenedAt(d: Date): string {
  // Türkçe locale: "26 Mayıs 2026" — task gereği.
  return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
}

// happened_at için kullanılan alt sınır — 1900-01-01.
const MIN_HAPPENED_AT = new Date(1900, 0, 1);

function promptPermissionSettings(title: string, message: string) {
  Alert.alert(title, message, [
    { text: "Vazgeç", style: "cancel" },
    { text: "Ayarları Aç", onPress: () => Linking.openSettings() },
  ]);
}

export default function CreateMemoryScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const { lat, lng } = useLocalSearchParams<{ lat?: string; lng?: string }>();
  const backTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      // M-006: navigate timer'ı unmount'ta temizle ki çift navigate olmasın.
      if (backTimerRef.current) {
        clearTimeout(backTimerRef.current);
        backTimerRef.current = null;
      }
    };
  }, []);
  const [text, setText] = useState("");
  const [happenedAt, setHappenedAt] = useState<Date>(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [location, setLocation] = useState<Coordinate | null>(() => {
    if (typeof lat !== "string" || typeof lng !== "string") return null;
    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) return null;
    return { latitude: parsedLat, longitude: parsedLng };
  });

  const [selectedAssets, setSelectedAssets] = useState<SelectedAsset[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();

  // ─── Mutation — list + map invalidation on success ────────────────────────

  const createMemoryMutation = useCreateMemory();

  function handleDateChange(_event: unknown, selected?: Date) {
    if (Platform.OS === "android") {
      setShowDatePicker(false);
    }
    if (selected) {
      setHappenedAt(selected);
    }
  }

  async function handlePickMedia() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      if (permission.canAskAgain) {
        toast.show({ tone: "error", title: "Galeri erişim izni gerekli." });
      } else {
        promptPermissionSettings(
          "Galeri izni gerekli",
          "Fotoğraf ve video eklemek için galeri iznine ihtiyacımız var. Ayarlardan açabilirsiniz.",
        );
      }
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ["images", "videos"],
      quality: 0.8,
    });

    if (result.canceled || !result.assets?.length) return;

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
      toast.show({ tone: "error", title: `${rejected.length} dosya reddedildi`, description: rejected.join("; ") });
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

    const successes: { storage_path: string; media_type: "photo" | "video" }[] = [];
    const failures: { fileName: string; reason: string }[] = [];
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

          // M-013: video gibi büyük dosyalarda blob() RAM'i tüketir; presign
          // için boyut gerektiğinden FileSystem.getInfoAsync ile metadata
          // üzerinden boyutu al, sonra streaming upload yoluna gönder.
          const fileInfo = await FileSystem.getInfoAsync(uploadUri);
          const fileSize =
            fileInfo.exists && typeof fileInfo.size === "number"
              ? fileInfo.size
              : asset.fileSize ?? 0;

          const presign = await api.createUploadPresign({
            file_name: fileName,
            content_type: contentType,
            folder: "memories",
            content_length: fileSize,
          });

          await retryWithBackoff(
            () =>
              uploadFile(
                uploadUri,
                presign.upload_url,
                contentType,
                (pct) => {
                  setUploadProgress(`${position}/${total} · %${Math.round(pct * 100)}`);
                },
                fileSize,
              ),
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
        toast.show({ tone: "error", title: summary });
        return;
      }

      setUploadProgress("");

      // Final POST — wrapped in mutation so onSuccess invalidates list + map.
      createMemoryMutation.mutate(
        {
          text: text.trim() || undefined,
          happened_at: happenedAt.toISOString(),
          latitude: location?.latitude,
          longitude: location?.longitude,
          media: successes,
        },
        {
          onSuccess: () => {
            if (failures.length > 0) {
              // Kısmi başarı: anı oluşturuldu ama bazı dosyalar yüklenemedi.
              // Başarısız asset URI'larını listede seçili bırak; kullanıcı
              // hangi dosyanın eksik kaldığını görebilsin ve tekrar deneyebilsin.
              const failedUris = new Set(failures.map((f) => f.fileName));
              setSelectedAssets((prev) => prev.filter((a) => failedUris.has(a.fileName)));
              const failureSummary = failures.map((f) => `${f.fileName}: ${f.reason}`).join("\n");
              toast.show({
                tone: "error",
                title: `${failures.length} dosya yüklenemedi — anı yine de oluşturuldu`,
                description: failureSummary,
              });
              // Kısmi başarıda navigate yok; kullanıcı ekranda kalır.
            } else {
              toast.show({ tone: "success", title: "Anı oluşturuldu." });
              triggerConfetti();
              // M-006: ref ile sakla, unmount'ta temizlenir; navigate'den önce
              // can-go-back kontrolü deep-link senaryosunu da güvenli kılar.
              if (backTimerRef.current) clearTimeout(backTimerRef.current);
              backTimerRef.current = setTimeout(() => {
                backTimerRef.current = null;
                if (router.canGoBack()) {
                  router.back();
                } else {
                  router.replace("/(protected)/(tabs)/feed");
                }
              }, 1200);
            }
          },
          onError: (error) => {
            toast.show({
              tone: "error",
              title: error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Anı oluşturulamadı.",
            });
          },
        },
      );
    } catch (error) {
      toast.show({
        tone: "error",
        title: error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Anı oluşturulamadı.",
      });
    } finally {
      setUploading(false);
      setUploadProgress("");
    }
  }

  const isBusy = uploading || createMemoryMutation.isPending;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
      <ConfettiHearts active={showConfetti} onComplete={dismissConfetti} />

      <View style={styles.topRow}>
        <IconButton
          icon="chevron-back"
          size="md"
          variant="ghost"
          tone="primary"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(protected)/(tabs)/feed"))}
          accessibilityLabel="Geri"
        />
      </View>

      <GlassmorphicCard title="Anı Oluştur">
        <TextField
          value={text}
          onChangeText={setText}
          placeholder="Bugünden bir not bırak..."
          multiline
          maxLength={5000}
        />

        {/* Anı ne zaman yaşandı? — M-003 düzeltmesi, zorunlu alan. */}
        <View style={styles.dateRow}>
          <View style={styles.dateLabelWrap}>
            <Text style={styles.dateLabel}>Anı ne zaman yaşandı?</Text>
            <Text style={styles.dateHint}>Geçmiş bir anı için tarihi değiştir.</Text>
          </View>
          <AnimatedPressable
            style={styles.dateButton}
            onPress={() => setShowDatePicker(true)}
            accessibilityRole="button"
            accessibilityLabel={`Anı tarihi: ${formatHappenedAt(happenedAt)}`}
            accessibilityHint="Anı tarihini değiştirmek için aç"
          >
            <Ionicons name="calendar-outline" size={18} color={colors.primary} />
            <Text style={styles.dateText}>{formatHappenedAt(happenedAt)}</Text>
          </AnimatedPressable>
        </View>

        {showDatePicker ? (
          <View style={styles.pickerContainer}>
            <DateTimePicker
              value={happenedAt}
              mode="date"
              display={Platform.OS === "ios" ? "inline" : "default"}
              maximumDate={new Date()}
              minimumDate={MIN_HAPPENED_AT}
              onChange={handleDateChange}
              locale="tr-TR"
            />
            {Platform.OS === "ios" ? (
              <AnimatedPressable
                onPress={() => setShowDatePicker(false)}
                style={styles.pickerDone}
                accessibilityRole="button"
                accessibilityLabel="Tamam"
              >
                <Text style={styles.pickerDoneText}>Tamam</Text>
              </AnimatedPressable>
            ) : null}
          </View>
        ) : null}

        <LocationPicker value={location} onChange={setLocation} />

        <Button
          label="Fotoğraf / Video Ekle"
          onPress={handlePickMedia}
          variant="ghost"
          size="md"
          fullWidth
          disabled={isBusy}
          icon="images-outline"
          style={styles.pickButton}
        />

        <Text style={styles.limitInfo}>Fotoğraf: max 20MB | Video: max 100MB</Text>

        {selectedAssets.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbStrip}>
            {selectedAssets.map((asset, index) => (
              <View key={`${asset.uri}-${index}`} style={styles.thumbContainer}>
                <Image
                  source={{ uri: asset.uri }}
                  style={styles.thumb}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={150}
                />
                <IconButton
                  icon="close"
                  size="sm"
                  variant="filled"
                  tone="primary"
                  onPress={() => removeAsset(index)}
                  style={styles.thumbRemove}
                />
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

        <Button
          label={isBusy ? "Yükleniyor..." : "Anıyı Kaydet"}
          onPress={handleCreateMemory}
          variant="primary"
          size="lg"
          fullWidth
          loading={isBusy}
          icon={isBusy ? "cloud-upload-outline" : "save-outline"}
        />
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 24,
    flexGrow: 1,
    gap: 12,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  pickButton: {
    borderStyle: "dashed",
    borderWidth: 1,
    borderColor: colors.primary,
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
  dateRow: {
    alignSelf: "stretch",
    gap: 8,
  },
  dateLabelWrap: {
    gap: 2,
  },
  dateLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
  },
  dateHint: {
    color: colors.muted,
    fontSize: 12,
  },
  dateButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  dateText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
  },
  pickerContainer: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  pickerDone: {
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  pickerDoneText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 15,
  },
  });
};
