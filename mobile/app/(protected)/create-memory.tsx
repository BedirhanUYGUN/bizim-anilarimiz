import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { usePreventRemove } from "@react-navigation/native";
import * as ImagePicker from "expo-image-picker";
import {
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

import { ApiError } from "../../src/api/client";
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
import { useAuth } from "../../src/context/AuthContext";
import { useCoupleQuery } from "../../src/hooks/useCouple";
import { useMemoryDraft } from "../../src/hooks/useMemoryDraft";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { getPrivateCacheEpoch } from "../../src/lib/relationshipCache";
import { createMemorySubmission, createOperationId, getSubmissionIdentity, type SubmissionAsset } from "../../src/utils/memorySubmission";
import { uploadMemoryAsset } from "../../src/utils/uploadMemoryAsset";
import { parseCoordinatePair } from "../../src/utils/validation";
import { useAddMemoryMedia, useCreateMemory } from "../../src/hooks/useMemories";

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


export default function CreateMemoryScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const { session, status } = useAuth();
  const coupleQuery = useCoupleQuery();
  const draft = useMemoryDraft("create");
  const navigation = useNavigation();
  const dialog = useDialog();
  const { lat, lng } = useLocalSearchParams<{ lat?: string; lng?: string }>();
  const submitLockRef = useRef(false);
  const pickerLockRef = useRef(false);
  const activeRef = useRef(true);
  const scopeIdentityRef = useRef<string | null>(null);
  scopeIdentityRef.current = getSubmissionIdentity(status, session?.user.id, coupleQuery.data);

  function getScope() {
    return activeRef.current && scopeIdentityRef.current
      ? `${scopeIdentityRef.current}:${getPrivateCacheEpoch()}` : null;
  }

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      submissionRef.current?.discard();
    };
  }, []);
  const [text, setText] = useState("");
  const [happenedAt, setHappenedAt] = useState<Date>(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [location, setLocation] = useState<Coordinate | null>(() => {
    return parseCoordinatePair(lat, lng);
  });

  const [selectedAssets, setSelectedAssets] = useState<SubmissionAsset[]>([]);
  const [uploading, setUploading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const hydratedScopeRef = useRef<string | null>(null);
  const [hydratedScope, setHydratedScope] = useState<string | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  const formRef = useRef({ metadata: {}, assets: selectedAssets } as { metadata: { text?: string; happened_at?: string; latitude?: number; longitude?: number }; assets: SubmissionAsset[] });
  formRef.current = { metadata: { text: text.trim() || undefined, happened_at: happenedAt.toISOString(), latitude: location?.latitude, longitude: location?.longitude }, assets: selectedAssets };
  const leaveAllowedRef = useRef(false);
  const leavePromptRef = useRef(false);

  function saveDraft(submission = submissionRef.current?.exportState() ?? null) {
    return draftRef.current.save({ metadata: submission?.metadata ?? formRef.current.metadata,
      assets: submission?.assets ?? formRef.current.assets, submission });
  }

  // ─── Mutation — list + map invalidation on success ────────────────────────

  const createMemoryMutation = useCreateMemory();
  const appendMediaMutation = useAddMemoryMedia();
  const mutationsRef = useRef({ create: createMemoryMutation.mutateAsync, append: appendMediaMutation.mutateAsync });
  mutationsRef.current = { create: createMemoryMutation.mutateAsync, append: appendMediaMutation.mutateAsync };
  const uploadAssetRef = useRef(uploadSelectedAsset);
  uploadAssetRef.current = uploadSelectedAsset;
  const submissionRef = useRef<ReturnType<typeof createMemorySubmission> | null>(null);
  if (!submissionRef.current) {
    submissionRef.current = createMemorySubmission({
      getScope,
      upload: (asset) => uploadAssetRef.current(asset),
      create: (payload) => mutationsRef.current.create(payload),
      append: (memoryId, media, clientOperationId) =>
        mutationsRef.current.append({ memoryId, media, clientOperationId }),
      persist: (saved) => saveDraft(saved),
    });
  }
  const [submissionState, setSubmissionState] = useState(() => submissionRef.current!.getState());
  const scopeIdentity = scopeIdentityRef.current;
  const renderedScope = scopeIdentity ? `${scopeIdentity}:${getPrivateCacheEpoch()}` : null;
  const previousScopeRef = useRef(renderedScope);
  useLayoutEffect(() => {
    if (previousScopeRef.current !== renderedScope) {
      submissionRef.current!.discard();
      setSubmissionState(submissionRef.current!.getState());
      setSelectedAssets([]);
      setText("");
      setLocation(null);
      hydratedScopeRef.current = null;
      setHydratedScope(null);
      leaveAllowedRef.current = false;
    }
    previousScopeRef.current = renderedScope;
  }, [renderedScope]);

  useEffect(() => {
    if (!draft.ready || !renderedScope || hydratedScopeRef.current === renderedScope) return;
    hydratedScopeRef.current = renderedScope;
    const saved = draft.draft;
    if (saved) {
      if (saved.submission) submissionRef.current!.restore(saved.submission);
      setText(saved.metadata.text ?? "");
      const date = new Date(saved.metadata.happened_at ?? "");
      if (Number.isFinite(date.getTime())) setHappenedAt(date);
      setLocation(typeof saved.metadata.latitude === "number" && typeof saved.metadata.longitude === "number"
        ? { latitude: saved.metadata.latitude, longitude: saved.metadata.longitude } : null);
      const attached = new Set(saved.submission?.attached ?? []);
      setSelectedAssets(saved.assets.filter((asset) => !attached.has(asset.id)));
      setSubmissionState(submissionRef.current!.getState());
      toast.show({ tone: "success", title: "Bu cihazdaki taslağın geri yüklendi." });
      if (saved.submission?.complete) {
        leaveAllowedRef.current = true;
        void draftRef.current.clear();
      }
    }
    setHydratedScope(renderedScope);
  }, [draft.ready, draft.draft, renderedScope, toast]);

  useEffect(() => {
    if (!draft.ready || hydratedScope !== renderedScope || submissionRef.current!.getState().complete || uploading) return;
    // Queue each edit; metadata is small and encrypted, media bytes are never JSON.
    void saveDraft().then(() => setDraftError(null)).catch(() => setDraftError("Taslak cihazına kaydedilemedi. Çıkmadan önce tekrar dene."));
    // Form values are deliberately the save trigger, not a changing native adapter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, happenedAt, location, selectedAssets, draft.ready, renderedScope, hydratedScope]);

  usePreventRemove(!leaveAllowedRef.current && !!scopeIdentity && (uploading || !!text.trim() || selectedAssets.length > 0 || submissionState.started) && !submissionState.complete, ({ data }) => {
    if (leavePromptRef.current) return;
    leavePromptRef.current = true;
    const openedScope = getScope();
    void dialog.confirm({ title: "Taslağı saklayıp çık?", description: uploading ? "Devam eden işlemin sonucu taslağa kaydedilir. Geri döndüğünde aynı kayıt güvenle kontrol edilir." : "Metnin ve seçtiğin dosyalar bu cihazda 7 gün saklanır.", confirmLabel: "Sakla ve Çık", cancelLabel: "Düzenlemeye Dön" }).then(async (confirmed) => {
      if (!confirmed || openedScope !== getScope()) return;
      await saveDraft();
      if (openedScope !== getScope()) return;
      leaveAllowedRef.current = true;
      navigation.dispatch(data.action);
    }).catch(() => toast.show({ tone: "error", title: "Taslak saklanamadı. Bu ekranda kalıp tekrar dene." })).finally(() => { leavePromptRef.current = false; });
  });

  function handleDateChange(_event: unknown, selected?: Date) {
    if (submissionRef.current!.getState().started) return;
    if (Platform.OS === "android") {
      setShowDatePicker(false);
    }
    if (selected) {
      setHappenedAt(selected);
    }
  }

  async function handlePickMedia() {
    if (pickerLockRef.current || submitLockRef.current || !draft.ready) return;
    pickerLockRef.current = true;
    setPicking(true);
    try { await pickMedia(); }
    catch (error) { if (activeRef.current) toast.show({ tone: "error", title: error instanceof Error ? error.message : "Fotoğraf seçici açılamadı. Tekrar dene." }); }
    finally { pickerLockRef.current = false; if (activeRef.current) setPicking(false); }
  }

  async function pickMedia() {
    if (submitLockRef.current || submissionRef.current!.getState().started) return;
    if (selectedAssets.length >= 10) {
      toast.show({ tone: "error", title: "Bir anıya en fazla 10 dosya ekleyebilirsin." });
      return;
    }
    const pickerScope = getScope();
    const result = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ["images", "videos"],
      quality: 0.8,
    });

    if (result.canceled || !result.assets?.length || pickerScope !== getScope()) return;

    const rejected: string[] = [];
    const valid: SubmissionAsset[] = [];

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
        id: createOperationId(),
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
      if (selectedAssets.length + valid.length > 10) {
        toast.show({ tone: "error", title: "En fazla 10 dosya seçebilirsin. İlk 10 dosya eklendi." });
      }
      try {
        const retained = await draft.retain(valid.slice(0, 10 - selectedAssets.length));
        if (pickerScope !== getScope()) return;
        setSelectedAssets((prev) => [...prev, ...retained].slice(0, 10));
      } catch {
        if (pickerScope === getScope()) toast.show({ tone: "error", title: "Dosyalar taslağa kopyalanamadı. Cihazındaki boş alanı kontrol et." });
      }
    }
  }

  function removeAsset(index: number) {
    if (submitLockRef.current || submissionRef.current!.getState().started) return;
    setSelectedAssets((prev) => prev.filter((_, i) => i !== index));
  }

  function uploadSelectedAsset(asset: SubmissionAsset) {
    return uploadMemoryAsset(asset, getScope, setUploadProgress);
  }

  async function handleCreateMemory() {
    // A state update cannot guard two taps in the same JS tick.
    if (submitLockRef.current || pickerLockRef.current || !getScope() || !draft.ready) return;
    submitLockRef.current = true;
    const startedScope = getScope();
    setUploading(true);
    try {
      const submission = submissionRef.current!;
      const work = submission.submit({
        metadata: {
          text: text.trim() || undefined, happened_at: happenedAt.toISOString(),
          latitude: location?.latitude, longitude: location?.longitude,
        },
        assets: selectedAssets,
      });
      setSubmissionState(submission.getState());
      const result = await work;
      if (result.status === "busy" || result.status === "discarded" || startedScope !== getScope()) return;
      setSelectedAssets(result.remainingAssets);
      if (result.status === "partial") {
        toast.show({
          tone: "error",
          title: result.memoryId ? "Anı kaydedildi; eksik dosyaları tekrar deneyebilirsin." : "Dosyalar yüklenemedi. Tekrar deneyebilirsin.",
          description: result.failures.map(({ asset, reason }) => `${asset.fileName}: ${reason}`).join("\n"),
        });
      } else {
        toast.show({ tone: "success", title: result.memoryId && submissionState.memoryId ? "Eksik dosyalar anıya eklendi." : "Anı oluşturuldu." });
        await draft.clear();
        if (startedScope !== getScope()) return;
        leaveAllowedRef.current = true;
        setSubmissionState(submission.getState());
        // Navigate on the committed render, after the removal guard is disabled.
      }
    } catch (error) {
      if (startedScope === getScope()) {
        toast.show({
          tone: "error",
          title: error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Anı oluşturulamadı.",
        });
      }
    } finally {
      submitLockRef.current = false;
      if (activeRef.current) {
        setUploading(false);
        setUploadProgress("");
        setSubmissionState(submissionRef.current!.getState());
      }
    }
  }

  const isBusy = picking || uploading || createMemoryMutation.isPending || appendMediaMutation.isPending;
  const formLocked = !draft.ready || hydratedScope !== renderedScope || isBusy || submissionState.started;

  useEffect(() => {
    if (submissionState.complete && leaveAllowedRef.current) {
      if (router.canGoBack()) router.back();
      else router.replace("/(protected)/(tabs)/feed");
    }
  }, [submissionState.complete]);

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >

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
        <Text style={styles.limitInfo} accessibilityLiveRegion="polite">{draft.error ?? draftError ?? (draft.ready ? "Taslak bu cihazda 7 gün saklanır." : "Taslak hazırlanıyor…")}</Text>
        <TextField
          value={text}
          onChangeText={setText}
          editable={!formLocked}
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
            onPress={() => { if (!formLocked) setShowDatePicker(true); }}
            disabled={formLocked}
            accessibilityRole="button"
            accessibilityLabel={`Anı tarihi: ${formatHappenedAt(happenedAt)}`}
            accessibilityHint="Anı tarihini değiştirmek için aç"
          >
            <Ionicons name="calendar-outline" size={18} color={colors.primary} />
            <Text style={styles.dateText}>{formatHappenedAt(happenedAt)}</Text>
          </AnimatedPressable>
        </View>

        {showDatePicker && !formLocked ? (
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

        <View pointerEvents={formLocked ? "none" : "auto"} accessibilityElementsHidden={formLocked} importantForAccessibility={formLocked ? "no-hide-descendants" : "auto"}>
          <LocationPicker value={location} onChange={(value) => { if (!formLocked) setLocation(value); }} />
        </View>

        <Button
          label="Fotoğraf / Video Ekle"
          onPress={handlePickMedia}
          variant="ghost"
          size="md"
          fullWidth
          disabled={formLocked}
          icon="images-outline"
          style={styles.pickButton}
        />

        <Text style={styles.limitInfo}>Fotoğraf: max 20MB | Video: max 100MB</Text>

        {selectedAssets.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbStrip}>
            {selectedAssets.map((asset, index) => (
              <View key={asset.id} style={styles.thumbContainer}>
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
                  disabled={formLocked}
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

        {submissionState.started && !isBusy && !submissionState.complete ? (
          <Text style={styles.limitInfo} accessibilityLiveRegion="polite">
            {submissionState.blocked
              ? "İstek reddedildi ve yeniden gönderilmeyecek. Kaydını akıştan kontrol edebilirsin."
              : submissionState.pending
                ? "Kaydın sonucu doğrulanamadı. Aynı isteği tekrar kontrol edebilirsin."
                : "Tekrar denediğinde yalnız eksik dosyalar aynı anıya eklenecek."}
          </Text>
        ) : null}

        {submissionState.canEdit ? (
          <Button
            label="Düzenle ve Yeni Deneme Başlat"
            variant="ghost"
            fullWidth
            onPress={() => {
              if (submissionRef.current!.releaseForEditing()) {
                setSubmissionState(submissionRef.current!.getState());
                void saveDraft(null).catch(() => setDraftError("Taslak kaydedilemedi."));
              }
            }}
          />
        ) : null}

        <Button
          label={isBusy ? "Yükleniyor..." : submissionState.pending ? "Kaydı Tekrar Kontrol Et" : submissionState.started ? "Eksikleri Tekrar Dene" : "Anıyı Kaydet"}
          onPress={handleCreateMemory}
          variant="primary"
          size="lg"
          fullWidth
          loading={isBusy}
          disabled={submissionState.blocked || submissionState.complete || !scopeIdentity || !draft.ready}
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
