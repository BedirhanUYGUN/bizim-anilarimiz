import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from "react-native";
import { BottomSheetScrollView } from "@gorhom/bottom-sheet";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { API_URL, ApiError, api } from "../../src/api/client";
import { useAuth } from "../../src/context/AuthContext";
import { useTheme, type ThemeMode } from "../../src/context/ThemeContext";
import { spacing } from "../../src/constants/theme";
import { AnimatedCounter } from "../../src/components/animated/AnimatedCounter";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { CountdownWidgetSettings } from "../../src/components/CountdownWidgetSettings";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { Sheet } from "../../src/components/ui/sheet/Sheet";
import { Button } from "../../src/components/ui/Button";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { useToast } from "../../src/components/ui/toast/useToast";
import { compressImage } from "../../src/utils/imageCompression";
import { extractDetail } from "../../src/utils/extractDetail";
import { retryWithBackoff } from "../../src/utils/retry";
import { UploadError, uploadFile } from "../../src/utils/upload";
import { readImageType, uploadFileName } from "../../src/utils/uploadFormat";
import { getRelationshipStartDateError } from "../../src/utils/validation";
import { safeBack } from "../../src/utils/safeBack";
import { newPasswordError, PASSWORD_HINT } from "../../src/lib/passwordPolicy";
import { getNotificationPermissionState, registerForPushNotifications, type NotificationPermissionState } from "../../src/lib/notifications";
import {
  useMeQuery,
  useUpdateProfile,
  useUpdateCouple,
} from "../../src/hooks/useProfile";
import { useSpecialDatesQuery } from "../../src/hooks/useSpecialDates";
import { useCoupleQuery } from "../../src/hooks/useCouple";
import type { Profile, ProfileUpdate } from "../../src/types/api";

const AVATAR_BUCKET = "avatars";
const AVATAR_SIZE = 96;

type NotificationPreferenceKey =
  | "notification_enabled"
  | "notify_nostalgia"
  | "notify_capsules"
  | "notify_memory_activity"
  | "notify_bucket_activity";

const NOTIFICATION_OPTIONS: {
  key: NotificationPreferenceKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "notification_enabled", label: "Tüm bildirimler", icon: "notifications-outline" },
  { key: "notify_nostalgia", label: "Nostalji", icon: "time-outline" },
  { key: "notify_capsules", label: "Zaman kapsülü", icon: "mail-open-outline" },
  { key: "notify_memory_activity", label: "Yeni anı paylaşıldı", icon: "images-outline" },
  { key: "notify_bucket_activity", label: "Yeni hedef eklendi", icon: "checkbox-outline" },
];

function notificationSummary(profile: Profile | null, permission: NotificationPermissionState | null): string {
  if (permission?.status === "build-disabled") return "Bu test sürümünde kapalı";
  if (permission?.status === "denied" || permission?.status === "undetermined") return "Telefonda izin kapalı";
  if (!profile?.notification_enabled) return "Kapalı";
  const enabledCount = NOTIFICATION_OPTIONS
    .filter((option) => option.key !== "notification_enabled")
    .filter((option) => profile[option.key]).length;
  return `${enabledCount}/4 açık`;
}

function daysSince(dateStr: string): number {
  // TZ-güvenli parse: "YYYY-MM-DD" formatını UTC olarak yorumla; cihaz TZ'sine
  // göre gün kayması olmasın.
  const todayUtc = Date.UTC(
    new Date().getFullYear(),
    new Date().getMonth(),
    new Date().getDate(),
  );
  const [year, month, day] = dateStr.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day);
  return Math.floor((todayUtc - targetUtc) / (1000 * 60 * 60 * 24));
}

function categoryIcon(category: string): keyof typeof Ionicons.glyphMap {
  switch (category) {
    case "anniversary": return "heart";
    case "birthday": return "gift";
    default: return "star";
  }
}

function buildAvatarPublicUrl(storagePath: string): string {
  // Avatarlar herkese acik bucket'ta durur; imzali bilet gerekmez, bu yuzden
  // adres kalicidir ve istemci onbellegi calisir.
  const normalized = storagePath.startsWith(`${AVATAR_BUCKET}/`)
    ? storagePath.slice(AVATAR_BUCKET.length + 1)
    : storagePath;
  return `${API_URL}/storage/${AVATAR_BUCKET}/${normalized}`;
}

function deviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Blob okunamadı."));
        return;
      }
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Blob okunamadı."));
    reader.readAsDataURL(blob);
  });
}

export default function ProfileScreen() {
  const toast = useToast();
  const dialog = useDialog();
  const { signOut, changePassword } = useAuth();
  const themeCtx = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { colors, mode, setMode } = themeCtx;
  const styles = useMemo(() => makeStyles(themeCtx, windowHeight), [themeCtx, windowHeight]);

  // ─── Queries ────────────────────────────────────────────────────────────────

  const meQuery = useMeQuery();
  const coupleQuery = useCoupleQuery();
  const specialDatesQuery = useSpecialDatesQuery();

  const profile = meQuery.data ?? null;
  const couple = coupleQuery.data ?? null;
  const specialDates = specialDatesQuery.data ?? [];

  // ─── Mutations ──────────────────────────────────────────────────────────────

  const updateProfileMutation = useUpdateProfile();
  const updateCoupleMutation = useUpdateCouple();

  // ─── UI state ───────────────────────────────────────────────────────────────

  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState("");
  const [profileFormError, setProfileFormError] = useState("");

  const [editingCouple, setEditingCouple] = useState(false);
  const [relationshipStart, setRelationshipStart] = useState("");
  const [coupleFormError, setCoupleFormError] = useState("");

  const [avatarUploading, setAvatarUploading] = useState(false);

  const [passwordSheetOpen, setPasswordSheetOpen] = useState(false);
  const [notificationSheetOpen, setNotificationSheetOpen] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermissionState | null>(null);
  const [permissionUpdating, setPermissionUpdating] = useState(false);
  const permissionPending = useRef(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  const [exporting, setExporting] = useState(false);

  const [deleteAccountSheetOpen, setDeleteAccountSheetOpen] = useState(false);
  const [deleteAccountConfirmText, setDeleteAccountConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState("");

  useEffect(() => {
    let mounted = true;
    async function refreshPermission() {
      const state = await getNotificationPermissionState();
      if (mounted) setNotificationPermission(state);
    }
    void refreshPermission();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshPermission();
    });
    return () => { mounted = false; subscription.remove(); };
  }, []);

  async function enableNotifications() {
    if (permissionPending.current) return;
    permissionPending.current = true;
    setPermissionUpdating(true);
    try {
      const token = await registerForPushNotifications();
      const state = await getNotificationPermissionState();
      setNotificationPermission(state);
      if (state.status === "granted" && !token) {
        toast.show({ tone: "info", title: "İzin açık; bildirim servisine şu anda ulaşılamadı. Tekrar deneyebilirsin." });
      }
    } catch {
      toast.show({ tone: "error", title: "Bildirim kaydı yenilenemedi. Tekrar deneyebilirsin." });
    } finally {
      permissionPending.current = false;
      setPermissionUpdating(false);
    }
  }

  // ─── Timezone auto-sync ─────────────────────────────────────────────────────
  // On first mount, if the device timezone differs from the server-stored one,
  // silently PATCH it once. useRef ensures this fires exactly once per mount session.

  const timezoneSynced = useRef(false);

  useEffect(() => {
    if (timezoneSynced.current) return;
    if (!meQuery.data) return;
    const deviceTz = deviceTimezone();
    if (!deviceTz) return;
    if (meQuery.data.timezone === deviceTz) return;
    timezoneSynced.current = true;
    // M-036: sessiz fail bırakma — onError ile dev modda log + bir sonraki
    // mount'ta tekrar denenebilsin diye synced bayrağını geri al.
    updateProfileMutation.mutate(
      { timezone: deviceTz },
      {
        onError: (err) => {
          timezoneSynced.current = false;
          if (__DEV__) {
            console.warn("[profile] timezone auto-sync başarısız:", err);
          }
        },
      },
    );
    // M-015: mutation referansı her render'da değişebilir (RQ stable değil);
    // deps'e koymak sonsuz döngüye yol açar. timezoneSynced ref'i tek seferlik
    // tetiklemeyi garanti eder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meQuery.data]);

  // ─── Handlers ───────────────────────────────────────────────────────────────

  function handleStartEditing() {
    setFullName(profile?.full_name ?? "");
    setProfileFormError("");
    setEditing(true);
  }

  function handleSaveProfile() {
    setProfileFormError("");
    const tz = deviceTimezone();
    updateProfileMutation.mutate(
      {
        full_name: fullName.trim() || null,
        ...(tz ? { timezone: tz } : {}),
      },
      {
        onSuccess: () => {
          setEditing(false);
        },
        onError: (err) => {
          setProfileFormError(extractDetail(err) ?? "Profil güncellenemedi.");
        },
      },
    );
  }

  function handleToggleNotificationPreference(key: NotificationPreferenceKey) {
    if (!profile || updateProfileMutation.isPending) return;
    const nextValue = !profile[key];
    updateProfileMutation.mutate(
      { [key]: nextValue } as ProfileUpdate,
      {
        onError: (err) => {
          toast.show({
            tone: "error",
            title: "Bildirim ayarı güncellenemedi",
            description: extractDetail(err) ?? undefined,
          });
        },
      },
    );
  }

  function handleReportChildSafetyConcern() {
    const subject = encodeURIComponent("Child Safety Concern - Bizim Anılarımız");
    const body = encodeURIComponent(
      "Please describe the child safety concern, affected content or account, and any relevant details.",
    );
    Linking.openURL(`mailto:destek@example.com?subject=${subject}&body=${body}`).catch(() => {
      toast.show({
        tone: "error",
        title: "E-posta uygulaması açılamadı",
        description: "Lütfen bildiriminizi destek@example.com adresine iletin.",
      });
    });
  }

  function handleStartEditingCouple() {
    setRelationshipStart(couple?.relationship_start_date ?? "");
    setCoupleFormError("");
    setEditingCouple(true);
  }

  function handleSaveCouple() {
    setCoupleFormError("");
    const relationshipStartError = getRelationshipStartDateError(relationshipStart);
    if (relationshipStartError) {
      setCoupleFormError(relationshipStartError);
      return;
    }
    updateCoupleMutation.mutate(
      { relationship_start_date: relationshipStart.trim() || null },
      {
        onSuccess: () => {
          setEditingCouple(false);
        },
        onError: (err) => {
          setCoupleFormError(extractDetail(err) ?? "İlişki bilgileri güncellenemedi.");
        },
      },
    );
  }

  async function handlePickAvatar() {
    if (avatarUploading) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      toast.show({ tone: "error", title: "Galeri erişim izni gerekli." });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    try {
      setAvatarUploading(true);
      const sourceType = await readImageType(asset.uri) ?? asset.mimeType ?? "image/jpeg";
      const compressed = await compressImage(asset.uri, sourceType);
      const contentType = compressed.mimeType;
      const fileName = uploadFileName(`avatar_${Date.now()}`, contentType);
      // M-013: avatar küçük (1 MB civarı) — blob yine de güvenli, ama tutarlılık
      // için metadata yoluna geç. uploadFile boyut < threshold ise XHR yolunu
      // kullanmaya devam edecek.
      const avatarInfo = await FileSystem.getInfoAsync(compressed.uri);
      const avatarSize =
        avatarInfo.exists && typeof avatarInfo.size === "number" ? avatarInfo.size : 0;
      const presign = await api.createUploadPresign({
        file_name: fileName,
        content_type: contentType,
        folder: "avatars",
        content_length: avatarSize,
      });
      await retryWithBackoff(
        () => uploadFile(compressed.uri, presign.upload_url, contentType, undefined, avatarSize),
        {
          maxAttempts: 3,
          shouldRetry: (err) =>
            err instanceof UploadError && (err.code === "network" || err.code === "timeout"),
        },
      );
      const publicUrl = buildAvatarPublicUrl(presign.storage_path);
      updateProfileMutation.mutate(
        { avatar_url: publicUrl },
        {
          onSuccess: () => {
            toast.show({ tone: "success", title: "Profil fotoğrafı güncellendi." });
          },
          onError: (err) => {
            toast.show({
              tone: "error",
              title: "Fotoğraf yüklenemedi",
              description: extractDetail(err) ?? undefined,
            });
          },
        },
      );
    } catch (err) {
      const message =
        err instanceof UploadError
          ? err.message
          : err instanceof ApiError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "Fotoğraf yüklenemedi.";
      toast.show({ tone: "error", title: "Fotoğraf yüklenemedi", description: message });
    } finally {
      setAvatarUploading(false);
    }
  }

  async function handleSignOut() {
    const ok = await dialog.confirm({
      title: "Çıkış yap",
      description: "Hesabından çıkmak istediğine emin misin?",
      confirmLabel: "Çıkış yap",
      cancelLabel: "Vazgeç",
      danger: true,
    });
    if (!ok) return;
    try {
      await signOut();
    } catch (err) {
      toast.show({
        tone: "error",
        title: "Çıkış yapılamadı",
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleDisbandCouple() {
    if (!couple) return;
    const ok = await dialog.confirm({
      title: "Bağlantıyı kes",
      description:
        "Ortak alan ikiniz için de kapanır. Herkes kendi eklediği anıları görmeye devam eder. Yeniden bağlanmak için partnerinin onayı gerekir. Hesabınız silinmez.",
      confirmLabel: "Bağlantıyı kes",
      cancelLabel: "Vazgeç",
      danger: true,
    });
    if (!ok) return;
    updateCoupleMutation.mutate(
      { status: "archived" },
      {
        onSuccess: () => {
          toast.show({ tone: "success", title: "Bağlantı kesildi." });
        },
        onError: (err) => {
          toast.show({
            tone: "error",
            title: "Bağlantı kesilemedi",
            description: extractDetail(err) ?? undefined,
          });
        },
      },
    );
  }

  function openPasswordSheet() {
    setCurrentPassword("");
    setNewPassword("");
    setNewPasswordConfirm("");
    setPasswordError("");
    setPasswordSheetOpen(true);
  }

  async function handleSavePassword() {
    setPasswordError("");
    if (!currentPassword) {
      setPasswordError("Mevcut şifreni gir.");
      return;
    }
    const validationError = newPasswordError(newPassword);
    if (validationError) {
      setPasswordError(validationError);
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setPasswordError("Şifreler eşleşmiyor.");
      return;
    }
    try {
      setPasswordSaving(true);
      await changePassword(currentPassword, newPassword);
      setPasswordSheetOpen(false);
      toast.show({ tone: "success", title: "Şifren güncellendi." });
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "Şifre güncellenemedi.");
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleExportZip() {
    if (exporting) return;
    try {
      setExporting(true);
      const blob = await api.exportMemoriesZip();
      const base64 = await blobToBase64(blob);
      const today = new Date().toISOString().slice(0, 10);
      const fileUri = `${FileSystem.documentDirectory}anilarimiz-${today}.zip`;
      await FileSystem.writeAsStringAsync(fileUri, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(fileUri, {
          mimeType: "application/zip",
          dialogTitle: "Anılarımı paylaş",
          UTI: "public.zip-archive",
        });
      } else {
        toast.show({
          tone: "success",
          title: "Dışa aktarıldı",
          description: `Dosya: ${fileUri}`,
        });
      }
    } catch (err) {
      toast.show({
        tone: "error",
        title: "Dışa aktarılamadı",
        description: err instanceof ApiError ? err.detail : err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  function openDeleteAccountSheet() {
    setDeleteAccountConfirmText("");
    setDeleteAccountError("");
    setDeleteAccountSheetOpen(true);
  }

  async function handleDeleteAccount() {
    if (deleteAccountConfirmText !== "SIL") return;
    try {
      setDeletingAccount(true);
      setDeleteAccountError("");
      await api.deleteAccount();
      setDeleteAccountSheetOpen(false);
      await signOut();
    } catch (err) {
      setDeleteAccountError(extractDetail(err instanceof Error ? err : new Error("Hesap silinemedi.")) ?? "Hesap silinemedi.");
    } finally {
      setDeletingAccount(false);
    }
  }

  // ─── Loading state ────────────────────────────────────────────────────────

  if (meQuery.isLoading || coupleQuery.isLoading) {
    return (
      <SafeAreaView style={[styles.center, styles.content]} edges={["top", "bottom"]}>
        <SkeletonLoader variant="circle" height={64} />
        <SkeletonLoader variant="card" style={{ marginTop: 16 }} />
        <SkeletonLoader variant="card" style={{ marginTop: 12 }} />
      </SafeAreaView>
    );
  }

  // ─── Error state ──────────────────────────────────────────────────────────

  if (meQuery.isError && !profile) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <ErrorBanner
          message={extractDetail(meQuery.error) ?? "Profil yüklenemedi."}
          onRetry={() => void meQuery.refetch()}
        />
      </SafeAreaView>
    );
  }

  const avatarUrl = profile?.avatar_url ?? null;

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >
      <AnimatedPressable onPress={() => safeBack()} style={styles.backButton}>
        <Ionicons name="chevron-back" size={20} color={colors.primary} />
        <Text style={styles.backLabel}>Geri</Text>
      </AnimatedPressable>

      <View style={styles.headerBlock}>
        <AnimatedPressable
          style={styles.avatarWrap}
          onPress={handlePickAvatar}
          disabled={avatarUploading}
          accessibilityLabel="Profil fotoğrafını değiştir"
        >
          {avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              style={styles.avatarImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
            />
          ) : (
            <View style={styles.avatarFallback}>
              <Ionicons name="person" size={44} color={colors.primary} />
            </View>
          )}
          <View style={styles.avatarBadge}>
            <Ionicons
              name={avatarUploading ? "hourglass-outline" : "camera"}
              size={14}
              color="#fff"
            />
          </View>
        </AnimatedPressable>
        <Text style={styles.headerName} numberOfLines={1}>
          {profile?.full_name?.trim() || "İsmini ekle"}
        </Text>
        {profile?.email ? (
          <Text style={styles.headerEmail} numberOfLines={1}>{profile.email}</Text>
        ) : null}
      </View>

      {meQuery.isError ? (
        <Text style={styles.errorText}>
          {extractDetail(meQuery.error) ?? "Profil yüklenemedi."}
        </Text>
      ) : null}

      <GlassmorphicCard title="Kişisel Bilgiler">
        {editing ? (
          <>
            <Text style={styles.label}>İsim</Text>
            <TextInput
              style={styles.input}
              value={fullName}
              onChangeText={setFullName}
              placeholder="Adınız"
              placeholderTextColor={colors.muted}
            />
            {profileFormError ? <Text style={styles.formError}>{profileFormError}</Text> : null}
            <View style={styles.actionRow}>
              <AnimatedPressable
                style={styles.cancelButton}
                onPress={() => {
                  setEditing(false);
                  setProfileFormError("");
                  setFullName(profile?.full_name ?? "");
                }}
              >
                <Text style={styles.cancelLabel}>İptal</Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.saveButton, updateProfileMutation.isPending && styles.disabled]}
                onPress={handleSaveProfile}
                disabled={updateProfileMutation.isPending}
              >
                <Ionicons name="save-outline" size={16} color="#fff" />
                <Text style={styles.saveLabel}>
                  {updateProfileMutation.isPending ? "Kaydediliyor..." : "Kaydet"}
                </Text>
              </AnimatedPressable>
            </View>
          </>
        ) : (
          <>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>İsim</Text>
              <Text style={styles.infoValue}>{profile?.full_name?.trim() || "Belirtilmemiş"}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>E-posta</Text>
              <Text style={styles.infoValue}>{profile?.email || "—"}</Text>
            </View>
            <View style={styles.actionsColumn}>
              <AnimatedPressable
                style={styles.linkRow}
                onPress={() => setNotificationSheetOpen(true)}
              >
                <Ionicons name="notifications-outline" size={16} color={colors.secondary} />
                <Text style={styles.linkLabel}>Bildirimler</Text>
                <Text style={styles.linkValue}>{notificationSummary(profile, notificationPermission)}</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </AnimatedPressable>
              <AnimatedPressable style={styles.linkRow} onPress={openPasswordSheet}>
                <Ionicons name="lock-closed-outline" size={16} color={colors.secondary} />
                <Text style={styles.linkLabel}>Şifreyi Değiştir</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </AnimatedPressable>
              <AnimatedPressable style={styles.linkRow} onPress={handleReportChildSafetyConcern}>
                <Ionicons name="shield-checkmark-outline" size={16} color={colors.secondary} />
                <Text style={styles.linkLabel}>Çocuk güvenliği bildirimi</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </AnimatedPressable>
              <AnimatedPressable style={styles.editButton} onPress={handleStartEditing}>
                <Ionicons name="create-outline" size={14} color={colors.primary} />
                <Text style={styles.editLabel}>Düzenle</Text>
              </AnimatedPressable>
            </View>
          </>
        )}
      </GlassmorphicCard>

      {couple ? (
        <GlassmorphicCard title="İlişki Bilgileri">
          {editingCouple ? (
            <>
              <Text style={styles.label}>İlişki Başlangıcı (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                value={relationshipStart}
                onChangeText={setRelationshipStart}
                placeholder="2024-01-15"
                placeholderTextColor={colors.muted}
              />
              {coupleFormError ? <Text style={styles.formError}>{coupleFormError}</Text> : null}
              <View style={styles.actionRow}>
                <AnimatedPressable
                  style={styles.cancelButton}
                  onPress={() => {
                    setEditingCouple(false);
                    setCoupleFormError("");
                  }}
                >
                  <Text style={styles.cancelLabel}>İptal</Text>
                </AnimatedPressable>
                <AnimatedPressable
                  style={[styles.saveButton, updateCoupleMutation.isPending && styles.disabled]}
                  onPress={handleSaveCouple}
                  disabled={updateCoupleMutation.isPending}
                >
                  <Ionicons name="save-outline" size={16} color="#fff" />
                  <Text style={styles.saveLabel}>
                    {updateCoupleMutation.isPending ? "Kaydediliyor..." : "Kaydet"}
                  </Text>
                </AnimatedPressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Durum</Text>
                <Text style={styles.infoValue}>
                  {couple.status === "active" ? "Aktif" : couple.status}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>İlişki Başlangıcı</Text>
                <Text style={styles.infoValue}>
                  {couple.relationship_start_date || "Belirtilmemiş"}
                </Text>
              </View>
              {couple.members.map((m) => (
                <View key={m.id} style={styles.memberRow}>
                  {m.avatar_url ? (
                    <Image
                      source={{ uri: m.avatar_url }}
                      style={styles.memberAvatar}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.memberAvatarFallback}>
                      <Ionicons name="person" size={16} color={colors.muted} />
                    </View>
                  )}
                  <Text style={styles.memberName}>{m.full_name?.trim() || "İsimsiz"}</Text>
                </View>
              ))}
              <View style={styles.actionsColumn}>
                <AnimatedPressable style={styles.dangerLinkRow} onPress={handleDisbandCouple}>
                  <Ionicons name="heart-dislike-outline" size={16} color={colors.primary} />
                  <Text style={styles.dangerLinkLabel}>Bağlantıyı Kes</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                </AnimatedPressable>
                <AnimatedPressable style={styles.editButton} onPress={handleStartEditingCouple}>
                  <Ionicons name="create-outline" size={14} color={colors.primary} />
                  <Text style={styles.editLabel}>Düzenle</Text>
                </AnimatedPressable>
              </View>
            </>
          )}
        </GlassmorphicCard>
      ) : (
        <GlassmorphicCard title="Partner Daveti">
          <Text style={styles.mutedText}>
            Anılarını hazırlamaya devam edebilirsin. Hazır olduğunda partnerini davet edip bu alanı birlikte kullanabilirsiniz.
          </Text>
          <AnimatedPressable style={styles.inviteButton} onPress={() => router.push("/(protected)/pairing")}>
            <Ionicons name="heart-circle-outline" size={18} color="#fff" />
            <Text style={styles.inviteLabel}>Partnerini Davet Et</Text>
          </AnimatedPressable>
        </GlassmorphicCard>
      )}

      {couple ? (
        <GlassmorphicCard title="Özel Günler ve Sayaçlar">
          {specialDates.length === 0 ? (
            <Text style={styles.mutedText}>Henüz özel gün eklenmemiş.</Text>
          ) : (
            specialDates.map((sd) => {
              const elapsed = daysSince(sd.event_date);
              const tint =
                sd.category === "anniversary"
                  ? colors.primary
                  : sd.category === "birthday"
                    ? colors.accent
                    : colors.secondary;
              return (
                <View
                  key={sd.id}
                  style={[styles.specialDateRow, { borderLeftColor: tint }]}
                >
                  <View style={styles.specialDateInfo}>
                    <View style={styles.specialDateHeader}>
                      <Ionicons name={categoryIcon(sd.category)} size={16} color={tint} />
                      <Text style={styles.specialDateTitle}>{sd.title}</Text>
                    </View>
                    <Text style={styles.specialDateDate}>{sd.event_date}</Text>
                  </View>
                  <View style={styles.counterBadge}>
                    <AnimatedCounter value={elapsed} textStyle={styles.counterNumber} />
                    <Text style={styles.counterLabel}>gündür</Text>
                  </View>
                </View>
              );
            })
          )}
          <AnimatedPressable style={styles.addDateButton} onPress={() => router.push("/(protected)/special-dates")}>
            <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
            <Text style={styles.addDateLabel}>Özel Gün Ekle / Yönet</Text>
          </AnimatedPressable>
        </GlassmorphicCard>
      ) : null}

      <CountdownWidgetSettings />

      <GlassmorphicCard title="Görünüm">
        <Text style={styles.mutedText}>
          Tema sistemden alınabilir veya açık/koyu olarak sabitlenebilir.
        </Text>
        <View style={styles.segmentRow}>
          {(["system", "light", "dark"] as ThemeMode[]).map((m) => {
            const isActive = mode === m;
            const label = m === "system" ? "Sistem" : m === "light" ? "Açık" : "Koyu";
            const icon: keyof typeof Ionicons.glyphMap =
              m === "system" ? "phone-portrait-outline" : m === "light" ? "sunny-outline" : "moon-outline";
            return (
              <AnimatedPressable
                key={m}
                style={[styles.segment, isActive && styles.segmentActive]}
                onPress={() => setMode(m)}
                accessibilityLabel={`Tema: ${label}`}
              >
                <Ionicons
                  name={icon}
                  size={16}
                  color={isActive ? "#fff" : colors.secondary}
                />
                <Text style={[styles.segmentLabel, isActive && styles.segmentLabelActive]}>
                  {label}
                </Text>
              </AnimatedPressable>
            );
          })}
        </View>
      </GlassmorphicCard>

      <GlassmorphicCard title="Hesap">
        <AnimatedPressable
          style={[styles.linkRow, exporting && styles.disabled]}
          onPress={handleExportZip}
          disabled={exporting}
        >
          <Ionicons name="download-outline" size={16} color={colors.secondary} />
          <Text style={styles.linkLabel}>
            {exporting ? "Hazırlanıyor..." : "Anılarımı Dışa Aktar (ZIP)"}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </AnimatedPressable>
        <AnimatedPressable style={styles.dangerLinkRow} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={16} color={colors.primary} />
          <Text style={styles.dangerLinkLabel}>Çıkış Yap</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </AnimatedPressable>
        <AnimatedPressable style={styles.dangerLinkRow} onPress={openDeleteAccountSheet}>
          <Ionicons name="trash-outline" size={16} color={colors.primary} />
          <Text style={styles.dangerLinkLabel}>Hesabımı Sil</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </AnimatedPressable>
      </GlassmorphicCard>
      </KeyboardAwareScrollView>

      <Sheet
        isOpen={passwordSheetOpen}
        onClose={() => setPasswordSheetOpen(false)}
        snapPoints={["70%"]}
        title="Şifreyi Değiştir"
      >
        <Sheet.Body>
          <Text style={styles.mutedText}>Yeni şifre için: {PASSWORD_HINT}</Text>
          <Text style={styles.label}>Mevcut şifre</Text>
          <TextInput
            style={styles.input}
            value={currentPassword}
            onChangeText={setCurrentPassword}
            placeholder="Şu anki şifren"
            maxLength={144}
            placeholderTextColor={colors.muted}
            secureTextEntry
            autoCapitalize="none"
          />
          <Text style={styles.label}>Yeni şifre</Text>
          <TextInput
            style={styles.input}
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="En az 8 karakter"
            maxLength={72}
            placeholderTextColor={colors.muted}
            secureTextEntry
            autoCapitalize="none"
          />
          <Text style={styles.label}>Yeni şifre (tekrar)</Text>
          <TextInput
            style={styles.input}
            value={newPasswordConfirm}
            onChangeText={setNewPasswordConfirm}
            placeholder="Tekrar gir"
            maxLength={72}
            placeholderTextColor={colors.muted}
            secureTextEntry
            autoCapitalize="none"
          />
          {passwordError ? <Text style={styles.formError}>{passwordError}</Text> : null}
          <View style={styles.actionRow}>
            <AnimatedPressable
              style={styles.cancelButton}
              onPress={() => setPasswordSheetOpen(false)}
            >
              <Text style={styles.cancelLabel}>İptal</Text>
            </AnimatedPressable>
            <AnimatedPressable
              style={[styles.saveButton, passwordSaving && styles.disabled]}
              onPress={handleSavePassword}
              disabled={passwordSaving}
            >
              <Ionicons name="save-outline" size={16} color="#fff" />
              <Text style={styles.saveLabel}>
                {passwordSaving ? "Kaydediliyor..." : "Kaydet"}
              </Text>
            </AnimatedPressable>
          </View>
        </Sheet.Body>
      </Sheet>

      <Sheet
        isOpen={notificationSheetOpen}
        onClose={() => setNotificationSheetOpen(false)}
        snapPoints={["85%"]}
        title="Bildirimler"
      >
        <Sheet.Body>
          <BottomSheetScrollView style={styles.notificationScroll} contentContainerStyle={styles.preferenceList}>
          <View style={styles.preferenceList}>
            <Text style={styles.mutedText} accessibilityLiveRegion="polite">
              {!notificationPermission ? "Telefon izni kontrol ediliyor…"
                : notificationPermission.status === "build-disabled" ? "Bu test sürümünde push bildirimleri kapalı. Hesap tercihlerini değiştirebilirsin; bu telefona bildirim gönderilmez."
                  : notificationPermission.status === "unsupported" ? "Bu ortamda push bildirimleri desteklenmiyor."
                    : notificationPermission.status === "granted" ? "Bu telefonda bildirim izni açık. Teslimat için internet ve çalışan bir bildirim kaydı da gerekir."
                      : notificationPermission.status === "unavailable" ? "Telefonun bildirim izni şu anda kontrol edilemiyor. Tekrar deneyebilirsin."
                        : "Telefonun bildirim izni kapalı. Aşağıdaki hesap tercihleri açık olsa da bu telefonda bildirim görünmez."}
            </Text>
            {notificationPermission && !["build-disabled", "unsupported"].includes(notificationPermission.status) ? (
              <>
                <Button label={notificationPermission.status === "granted" ? "Bildirim Kaydını Yenile" : "Bildirim İzni Ver / Tekrar Dene"}
                  onPress={() => { void enableNotifications(); }} loading={permissionUpdating}
                  disabled={notificationPermission.status === "denied" && !notificationPermission.canAskAgain}
                  variant="ghost" icon="notifications-outline" />
                <Button label="Telefon Ayarlarını Aç" variant="ghost" icon="settings-outline" onPress={() => {
                  void Linking.openSettings().catch(() => toast.show({ tone: "error", title: "Telefon ayarları açılamadı." }));
                }} />
              </>
            ) : null}
            <Text style={styles.mutedText}>Aşağıdaki seçimler hesabındaki bildirim türlerini belirler; telefon izninden ayrıdır.</Text>
          </View>
          <View style={styles.preferenceList}>
            {NOTIFICATION_OPTIONS.map((option) => {
              const enabled = Boolean(profile?.[option.key] ?? true);
              return (
                <View key={option.key} style={styles.preferenceRow}>
                  <View style={styles.preferenceInfo}>
                    <Ionicons name={option.icon} size={18} color={colors.secondary} />
                    <Text style={styles.preferenceTitle}>{option.label}</Text>
                  </View>
                  <Switch
                    value={enabled}
                    onValueChange={() => handleToggleNotificationPreference(option.key)}
                    disabled={updateProfileMutation.isPending}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#fff"
                    accessibilityLabel={option.label}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: enabled, disabled: updateProfileMutation.isPending }}
                  />
                </View>
              );
            })}
          </View>
          </BottomSheetScrollView>
        </Sheet.Body>
      </Sheet>

      <Sheet
        isOpen={deleteAccountSheetOpen}
        onClose={() => {
          if (!deletingAccount) setDeleteAccountSheetOpen(false);
        }}
        snapPoints={["60%"]}
        title="Hesabı Sil"
      >
        <Sheet.Body>
          <Text style={styles.deleteAccountWarning}>
            Hesabını silmek istediğinden emin misin? Bağlantın arşivlenecek, anıların silinecek. Bu işlem geri alınamaz.
          </Text>
          <Text style={styles.label}>Onaylamak için {'"SIL"'} yaz</Text>
          <TextInput
            style={styles.input}
            value={deleteAccountConfirmText}
            onChangeText={setDeleteAccountConfirmText}
            placeholder="SIL"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!deletingAccount}
            accessibilityLabel="Hesap silme onay alanı"
            accessibilityHint='Hesabı silmek için "SIL" yazın'
          />
          {deleteAccountError ? (
            <Text style={styles.formError}>{deleteAccountError}</Text>
          ) : null}
          <View style={styles.actionRow}>
            <AnimatedPressable
              style={styles.cancelButton}
              onPress={() => setDeleteAccountSheetOpen(false)}
              disabled={deletingAccount}
            >
              <Text style={styles.cancelLabel}>Vazgeç</Text>
            </AnimatedPressable>
            <AnimatedPressable
              style={[
                styles.deleteAccountButton,
                (deleteAccountConfirmText !== "SIL" || deletingAccount) && styles.disabled,
              ]}
              onPress={handleDeleteAccount}
              disabled={deleteAccountConfirmText !== "SIL" || deletingAccount}
              accessibilityRole="button"
              accessibilityLabel="Hesabı kalıcı olarak sil"
              accessibilityState={{ disabled: deleteAccountConfirmText !== "SIL" || deletingAccount }}
            >
              <Ionicons name="trash-outline" size={16} color="#fff" />
              <Text style={styles.saveLabel}>
                {deletingAccount ? "Siliniyor..." : "Hesabı Sil"}
              </Text>
            </AnimatedPressable>
          </View>
        </Sheet.Body>
      </Sheet>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>, windowHeight: number) {
  const { colors } = t;
  return StyleSheet.create({
    notificationScroll: { maxHeight: Math.max(180, windowHeight * 0.85 - 140) },
    screen: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1 },
    content: { padding: 20, gap: 16, paddingBottom: 40 },
    center: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: colors.background,
      padding: 20,
    },
    mutedText: { color: colors.muted, lineHeight: 22 },
    errorText: { color: colors.primary, fontWeight: "600" },
    formError: { color: colors.primary, fontWeight: "600", fontSize: 13 },
    backButton: { flexDirection: "row", alignItems: "center", paddingVertical: 8, gap: 4 },
    backLabel: { color: colors.primary, fontWeight: "700", fontSize: 15 },
    headerBlock: { alignItems: "center", gap: 8, paddingBottom: 4 },
    avatarWrap: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      borderRadius: AVATAR_SIZE / 2,
    },
    avatarImage: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      borderRadius: AVATAR_SIZE / 2,
      backgroundColor: colors.surface,
    },
    avatarFallback: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      borderRadius: AVATAR_SIZE / 2,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.background,
    },
    headerName: { color: colors.text, fontSize: 20, fontWeight: "700" },
    headerEmail: { color: colors.muted, fontSize: 13 },
    label: { color: colors.text, fontWeight: "600", fontSize: 14 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: colors.text,
      fontSize: 15,
    },
    infoRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    infoLabel: { color: colors.muted, fontSize: 14 },
    infoValue: { color: colors.text, fontWeight: "600", fontSize: 14 },
    actionRow: { flexDirection: "row", gap: 10, justifyContent: "flex-end" },
    actionsColumn: { gap: 8, marginTop: 4 },
    cancelButton: {
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    cancelLabel: { color: colors.muted, fontWeight: "600" },
    saveButton: {
      backgroundColor: colors.primary,
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    saveLabel: { color: "#fff", fontWeight: "700" },
    disabled: { opacity: 0.55 },
    editButton: {
      alignSelf: "flex-end",
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.primary,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    editLabel: { color: colors.primary, fontWeight: "700", fontSize: 13 },
    linkRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 10,
    },
    linkLabel: { color: colors.text, fontWeight: "600", flex: 1 },
    linkValue: { color: colors.muted, fontWeight: "600", fontSize: 13 },
    preferenceList: { gap: 10 },
    preferenceRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 8,
    },
    preferenceInfo: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    preferenceTitle: { color: colors.text, fontWeight: "600", fontSize: 14, flex: 1 },
    dangerLinkRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 10,
    },
    dangerLinkLabel: { color: colors.primary, fontWeight: "700", flex: 1 },
    memberRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 8,
      gap: 10,
    },
    memberAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surface },
    memberAvatarFallback: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    memberName: { color: colors.text, fontWeight: "600", flex: 1 },
    specialDateRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderLeftWidth: 4,
      gap: 12,
    },
    specialDateInfo: { flex: 1, gap: 2 },
    specialDateHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
    specialDateTitle: { color: colors.text, fontWeight: "700", fontSize: 14 },
    specialDateDate: { color: colors.muted, fontSize: 12, marginLeft: 22 },
    counterBadge: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 8,
      minWidth: 56,
    },
    counterNumber: { color: colors.secondary, fontWeight: "800", fontSize: 20 },
    counterLabel: { color: colors.muted, fontSize: 11, fontWeight: "600" },
    addDateButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.primary,
      borderStyle: "dashed",
    },
    addDateLabel: { color: colors.primary, fontWeight: "700", fontSize: 14 },
    inviteButton: {
      backgroundColor: colors.primary,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
    },
    inviteLabel: { color: "#fff", fontWeight: "700" },
    segmentRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4,
    },
    segment: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    segmentActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    segmentLabel: { color: colors.secondary, fontWeight: "600", fontSize: 13 },
    segmentLabelActive: { color: "#fff" },
    deleteAccountWarning: {
      color: colors.text,
      lineHeight: 22,
      marginBottom: 4,
    },
    deleteAccountButton: {
      backgroundColor: colors.primary,
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
  });
}
