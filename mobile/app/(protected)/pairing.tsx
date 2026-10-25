import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Share, StyleSheet, Switch, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { ErrorBanner } from "../../src/components/ErrorBanner";
import { FloatingHearts } from "../../src/components/animated/FloatingHearts";
import { GlassmorphicCard } from "../../src/components/animated/GlassmorphicCard";
import { SkeletonLoader } from "../../src/components/animated/SkeletonLoader";
import { Button } from "../../src/components/ui/Button";
import { TextField } from "../../src/components/ui/TextField";
import { Divider } from "../../src/components/ui/Divider";
import { useToast } from "../../src/components/ui/toast/useToast";
import { useDialog } from "../../src/components/ui/dialog/DialogProvider";
import { buildInvitationLink, shouldCheckInvitation } from "../../src/lib/invitationLinks";
import { pendingInvitation } from "../../src/lib/pendingInvitation";
import type { Palette } from "../../src/constants/theme";
import { spacing } from "../../src/constants/theme";
import { useTheme, useThemedStyles } from "../../src/context/ThemeContext";
import { useAuth } from "../../src/context/AuthContext";
import { extractDetail } from "../../src/utils/extractDetail";
import { isValidEmail } from "../../src/utils/validation";
import {
  useCoupleQuery,
  useCreateInvite,
  useRedeemInvite,
  useRecoverInvite,
  useRestorableCouple,
  useRestoreCouple,
} from "../../src/hooks/useCouple";

// Backend invite kodu sabit 10 alfanumerik karakter.
const INVITE_CODE_LENGTH = 10;
const INVITE_CODE_PATTERN = /^[A-Z0-9]{10}$/;

function formatExpiry(iso: string): string {
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return "süresi doldu";
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `${diffMin} dakika sonra geçersiz olacak`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} saat sonra geçersiz olacak`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} gün sonra geçersiz olacak`;
}

function formatExpiryAbsolute(iso: string): string {
  return new Date(iso).toLocaleString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatArchivedAt(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "az önce arşivlendi";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dakika önce arşivlendi`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} saat önce arşivlendi`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} gün önce arşivlendi`;
  const formatted = new Date(iso).toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return `${formatted} tarihinde arşivlendi`;
}

export default function PairingScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { signOut } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const receivedInvitation = useSyncExternalStore(pendingInvitation.subscribe, pendingInvitation.getSnapshot);

  // ─── Queries ────────────────────────────────────────────────────────────────

  const coupleQuery = useCoupleQuery();
  const couple = coupleQuery.data ?? null;

  const restorableQuery = useRestorableCouple();
  const restorable = restorableQuery.data ?? null;

  // ─── Mutations ──────────────────────────────────────────────────────────────

  const createInviteMutation = useCreateInvite();
  const redeemInviteMutation = useRedeemInvite();
  const recoverInviteMutation = useRecoverInvite();
  const restoreCoupleMutation = useRestoreCouple();

  // ─── UI state ───────────────────────────────────────────────────────────────

  const [inviteeEmail, setInviteeEmail] = useState("");
  const [attachExistingMemories, setAttachExistingMemories] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteExpiresAt, setInviteExpiresAt] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const [redeemCode, setRedeemCode] = useState("");
  const [redeemError, setRedeemError] = useState<string | null>(null);

  const [showRecover, setShowRecover] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoveredCode, setRecoveredCode] = useState<string | null>(null);
  const [recoveredExpiresAt, setRecoveredExpiresAt] = useState<string | null>(null);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [watchPaused, setWatchPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(Date.now);
  const restoreConfirming = useRef(false);
  const outgoingCode = inviteCode ?? recoveredCode;
  const outgoingExpiry = new Date(inviteExpiresAt ?? recoveredExpiresAt ?? "").getTime();
  const refetchCouple = coupleQuery.refetch;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const incoming = receivedInvitation.invitation;
    if (incoming) {
      setRedeemCode(incoming.code);
      setShowRecover(false);
    } else if (receivedInvitation.notice === "expired") {
      setRedeemCode("");
    }
  }, [receivedInvitation.invitation, receivedInvitation.notice]);

  useEffect(() => {
    // Only the sender's active waiting screen polls, for at most two minutes.
    // A manual refresh remains available afterwards; no background requests.
    const deadline = Math.min(outgoingExpiry, Date.now() + 120_000);
    if (!shouldCheckInvitation({ code: outgoingCode, expiresAt: deadline, active: appActive, paired: Boolean(couple) })) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setWatchPaused(false);
    async function check() {
      if (stopped) return;
      setCurrentTime(Date.now());
      if (Date.now() >= deadline) { setWatchPaused(true); return; }
      try {
        const result = await refetchCouple();
        if (stopped || result.data) { stopped = true; return; }
      } catch {
        // The query exposes its error banner; keep the bounded retry available.
      } finally {
        if (!stopped) timer = setTimeout(() => { void check(); }, Math.min(5000, Math.max(0, deadline - Date.now())));
      }
    }
    void check();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [appActive, couple, outgoingCode, outgoingExpiry, refetchCouple]);

  async function copyCode(code: string) {
    try {
      await Clipboard.setStringAsync(code);
      toast.show({ tone: "success", title: "Davet kodu kopyalandı." });
    } catch {
      toast.show({ tone: "error", title: "Kod kopyalanamadı. Görünen kodu elle paylaşabilirsin." });
    }
  }

  async function shareInvite(code: string, expiry: string | null) {
    const expiresAt = expiry ? new Date(expiry).getTime() : null;
    if (expiresAt !== null && expiresAt <= Date.now()) {
      toast.show({ tone: "info", title: "Davetin süresi doldu. Yeni kod oluştur." });
      return;
    }
    try {
      const link = buildInvitationLink(code, expiresAt);
      await Share.share({ title: "Bizim Anılarımız daveti", message: `Birlikte anılar biriktirelim. Daveti açıp kendi hesabınla kabul edebilirsin:\n${link}` });
    } catch {
      toast.show({ tone: "error", title: "Paylaşım açılamadı. Davet kodunu kopyalayabilirsin." });
    }
  }

  function inviteActions(code: string, expiry: string | null) {
    const expired = expiry !== null && new Date(expiry).getTime() <= currentTime;
    return (
      <View style={styles.inviteActions}>
        <Button label="Kodu Kopyala" onPress={() => void copyCode(code)} variant="ghost" icon="copy-outline" disabled={expired} />
        <Button label="Daveti Paylaş" onPress={() => void shareInvite(code, expiry)} icon="share-social-outline" disabled={expired} />
        <Text style={styles.body}>
          {expired ? "Bu kodun süresi doldu. Yeni davet oluştur." : watchPaused ? "Otomatik kontrol tamamlandı. Kabul durumunu Yenile ile kontrol edebilirsin." : "Partnerinin kabulünü bu ekran açıkken kısa süre kontrol ediyoruz."}
        </Text>
        <Button label="Kabul Durumunu Yenile" onPress={() => { void refetchCouple(); }} variant="ghost" icon="refresh-outline" loading={coupleQuery.isFetching} />
      </View>
    );
  }

  // ─── Handlers ───────────────────────────────────────────────────────────────

  function handleCreateInvite() {
    setCreateError(null);
    const trimmed = inviteeEmail.trim();
    if (!trimmed) {
      setCreateError("Partnerinin e-posta adresini gir.");
      return;
    }
    if (!isValidEmail(trimmed)) {
      setCreateError("Geçerli bir e-posta adresi gir.");
      return;
    }
    createInviteMutation.mutate(
      { invitee_email: trimmed, attach_existing_memories: attachExistingMemories },
      {
        onSuccess: (result) => {
          setInviteCode(result.code);
          setInviteExpiresAt(result.expires_at);
          toast.show({
            tone: "success",
            title: "Davet kodu oluşturuldu.",
            description: formatExpiry(result.expires_at),
          });
        },
        onError: (err) => {
          // Backend somut Türkçe hata mesajı dönüyor (örn. "Kendinize davet
          // gönderemezsiniz."). Banner üzerinden göster — jenerik mesaj yerine.
          setCreateError(extractDetail(err) ?? "Davet kodu oluşturulamadı.");
        },
      },
    );
  }

  function handleRedeemCodeChange(raw: string) {
    // Backend kod formatı: tam 10 alfanumerik karakter (büyük harf). Kullanıcı
    // küçük yazsa bile otomatik büyüt; geçersiz karakterleri ele.
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, INVITE_CODE_LENGTH);
    setRedeemCode(cleaned);
    if (redeemError) setRedeemError(null);
  }

  function handleRedeemInvite() {
    setRedeemError(null);
    const code = redeemCode.trim();
    if (!code) {
      setRedeemError("Partnerinden aldığın davet kodunu gir.");
      return;
    }
    if (!INVITE_CODE_PATTERN.test(code)) {
      setRedeemError(`Davet kodu ${INVITE_CODE_LENGTH} karakter olmalı (harf veya rakam).`);
      return;
    }
    redeemInviteMutation.mutate(code, {
      onSuccess: () => {
        void pendingInvitation.clear(code);
        toast.show({ tone: "success", title: "Eşleşme tamamlandı!" });
        setRedeemCode("");
        // M-005: kullanıcıyı feed'e yönlendir; "Eşleşme Tamamlandı" kartında
        // takılmasın diye otomatik gitsin.
        router.replace("/(protected)/(tabs)/feed");
      },
      onError: (err) => {
        setRedeemError(extractDetail(err) ?? "Kod kullanılamadı.");
        if (/süresi dolmuş|geçersiz/i.test(extractDetail(err) ?? "")) void pendingInvitation.clear(code);
      },
    });
  }

  function handleRecoverInvite() {
    setRecoverError(null);
    const trimmed = recoverEmail.trim();
    if (!trimmed) {
      setRecoverError("E-posta adresini gir.");
      return;
    }
    if (!isValidEmail(trimmed)) {
      setRecoverError("Geçerli bir e-posta adresi gir.");
      return;
    }
    recoverInviteMutation.mutate(trimmed, {
      onSuccess: (result) => {
        setRecoveredCode(result.code);
        setRecoveredExpiresAt(result.expires_at);
        toast.show({
          tone: "info",
          title: "Davet kodun bulundu.",
          description: formatExpiry(result.expires_at),
        });
      },
      onError: (err) => {
        setRecoverError(extractDetail(err) ?? "Bu e-posta için aktif davet bulunamadı.");
        setRecoveredCode(null);
        setRecoveredExpiresAt(null);
      },
    });
  }

  async function handleRestoreCouple() {
    if (restoreConfirming.current || restoreCoupleMutation.isPending) return;
    restoreConfirming.current = true;
    const confirmed = await dialog.confirm({
      title: "Bağlantıyı geri yükle",
      description: "Eski ortak arşiviniz yeniden açılacak. Ayrılık döneminde ikinizin oluşturduğu solo anılar da ortak alana taşınacak. Arşiv öncesinden kalan kişisel anılarınız özel kalır. Bu kapsamla devam etmek istiyor musun?",
      confirmLabel: "Geri Yükle",
      cancelLabel: "Vazgeç",
    });
    restoreConfirming.current = false;
    if (!confirmed) return;
    restoreCoupleMutation.mutate(undefined, {
      onError: (err) => {
        toast.show({
          tone: "error",
          title: extractDetail(err) ?? "Bağlantı geri yüklenemedi.",
        });
      },
    });
  }

  async function handleSignOut() {
    await signOut();
  }

  // ─── Loading state ───────────────────────────────────────────────────────────

  if (coupleQuery.isLoading) {
    return (
      <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
        <FloatingHearts count={3} maxOpacity={0.08} />
        <SkeletonLoader variant="card" />
      </SafeAreaView>
    );
  }

  // If couple already exists, show a paired confirmation card instead of
  // the pairing form. The layout guard handles unauthenticated redirect.
  if (couple !== null && couple !== undefined) {
    return (
      <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
        <FloatingHearts count={3} maxOpacity={0.08} />
        <KeyboardAwareScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          bottomOffset={spacing.bottomOffset}
        >
          <GlassmorphicCard title="Eşleşme Tamamlandı">
            <Text style={styles.body}>
              Partnerinizle başarıyla eşleşildi. Anılarınızı birlikte oluşturabilirsiniz.
            </Text>
            <Button
              label="Akışa Git"
              onPress={() => router.replace("/(protected)/(tabs)/feed")}
              variant="primary"
              size="md"
              fullWidth
              icon="arrow-forward-outline"
            />
          </GlassmorphicCard>
          <Button
            label="Oturumu Kapat"
            onPress={handleSignOut}
            variant="ghost"
            size="md"
            icon="log-out-outline"
            style={styles.centeredBtn}
          />
        </KeyboardAwareScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <FloatingHearts count={3} maxOpacity={0.08} />
      <KeyboardAwareScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        bottomOffset={spacing.bottomOffset}
      >

      {receivedInvitation.notice === "expired" ? (
        <ErrorBanner message="Davet bağlantısının süresi dolmuş. Gönderenden yeni bir kod iste." />
      ) : receivedInvitation.notice === "storage-error" ? (
        <Text style={styles.body}>Davet bu cihazda kaydedilemedi. Görünen kodla bu ekranda devam edebilirsin.</Text>
      ) : null}

      {receivedInvitation.invitation ? (
        <GlassmorphicCard title="Bir davetle geldin">
          <Text style={styles.body}>Kodun aşağıda hazır. Kendi hesabınla Kodu Kullan dediğinde sunucu davetin alıcısını ve süresini kontrol eder; otomatik eşleşme yapılmaz.</Text>
          <Button label="Bu Davetten Vazgeç" variant="ghost" onPress={() => { void pendingInvitation.clear(); setRedeemCode(""); }} />
        </GlassmorphicCard>
      ) : null}

      {restorable !== null && restorable.restorable ? (
        <GlassmorphicCard title="Eski bağlantını geri yükle">
          <Text style={styles.body}>
            {restorable.partner?.full_name ?? "Eski partnerin"}
            {" ile olan bağlantın arşivlendi."}
          </Text>
          {restorable.archived_at ? (
            <Text style={styles.archivedAt}>{formatArchivedAt(restorable.archived_at)}</Text>
          ) : null}
          <Button
            label="Geri Yükle"
            onPress={handleRestoreCouple}
            loading={restoreCoupleMutation.isPending}
            variant="primary"
            size="md"
            fullWidth
            icon="refresh-outline"
          />
        </GlassmorphicCard>
      ) : null}

      {restorable !== null &&
      !restorable.restorable &&
      restorable.reason !== null &&
      restorable.reason !== "no_archived_couple" ? (
        <View style={styles.noticeContainer}>
          <Text style={styles.noticeText}>
            {restorable.reason === "partner_re_paired"
              ? "Eski partnerin başka biriyle eşleşmiş, geri yüklenemez."
              : "Şu an başka biriyle eşleşmişsin. Önce o bağlantıyı arşivle."}
          </Text>
        </View>
      ) : null}

      {!showRecover ? (
        <>
          <GlassmorphicCard title="Çift Eşleşme">
            <Text style={styles.body}>
              Partnerinin e-postasını girerek davet kodu oluştur veya sana verilen kodu gir.
            </Text>

            <TextField
              value={inviteeEmail}
              onChangeText={(text) => {
                setInviteeEmail(text);
                if (createError) setCreateError(null);
              }}
              placeholder="Partnerinin e-postası"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              icon="mail-outline"
            />

            <View style={styles.toggleRow}>
              <View style={styles.toggleTextGroup}>
                <Text style={styles.toggleLabel}>
                  Mevcut solo anılarımı partnerimle paylaşmak istiyorum
                </Text>
                <Text style={styles.toggleHint}>
                  Aktif değilse solo anıların yalnız sana özel kalır.
                </Text>
              </View>
              <Switch
                value={attachExistingMemories}
                onValueChange={setAttachExistingMemories}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={colors.surface}
              />
            </View>

            {createError ? (
              <ErrorBanner message={createError} onRetry={handleCreateInvite} />
            ) : null}

            <Button
              label="Davet Kodu Üret"
              onPress={handleCreateInvite}
              loading={createInviteMutation.isPending}
              variant="primary"
              size="md"
              fullWidth
              icon="gift-outline"
            />

            {inviteCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodu:</Text>
                <Text style={styles.code}>{inviteCode}</Text>
                <Text style={styles.codeHint}>Bu kodu partnerine gönder.</Text>
                {inviteExpiresAt ? (
                  <>
                    <Text style={styles.codeExpiry}>{formatExpiry(inviteExpiresAt)}</Text>
                    <Text style={styles.codeExpiryAbs}>
                      Son kullanma: {formatExpiryAbsolute(inviteExpiresAt)}
                    </Text>
                  </>
                ) : null}
                {inviteActions(inviteCode, inviteExpiresAt)}
              </View>
            ) : null}

            <Divider />

            <TextField
              label="Davet kodu"
              value={redeemCode}
              onChangeText={handleRedeemCodeChange}
              placeholder="ABCDE12345"
              autoCapitalize="characters"
              autoCorrect={false}
              icon="key-outline"
              maxLength={INVITE_CODE_LENGTH}
            />

            {redeemError ? (
              <ErrorBanner message={redeemError} onRetry={handleRedeemInvite} />
            ) : null}

            <Button
              label="Kodu Kullan"
              onPress={handleRedeemInvite}
              loading={redeemInviteMutation.isPending}
              variant="secondary"
              size="md"
              fullWidth
              icon="key-outline"
            />
          </GlassmorphicCard>

          <Button
            label="Kodumu Unuttum"
            onPress={() => setShowRecover(true)}
            variant="ghost"
            size="md"
            icon="help-circle-outline"
            style={styles.centeredBtn}
          />
        </>
      ) : (
        <>
          <GlassmorphicCard title="Kodumu Unuttum">
            <Text style={styles.body}>
              Kayıt olduğun e-posta adresini gir, sana ait aktif davet kodunu bulalım.
            </Text>

            <TextField
              value={recoverEmail}
              onChangeText={(text) => {
                setRecoverEmail(text);
                if (recoverError) setRecoverError(null);
              }}
              placeholder="E-posta adresin"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              icon="mail-outline"
            />

            {recoverError ? (
              <ErrorBanner message={recoverError} onRetry={handleRecoverInvite} />
            ) : null}

            <Button
              label="Kodumu Bul"
              onPress={handleRecoverInvite}
              loading={recoverInviteMutation.isPending}
              variant="primary"
              size="md"
              fullWidth
              icon="search-outline"
            />

            {recoveredCode ? (
              <View style={styles.codeContainer}>
                <Text style={styles.codeLabel}>Davet Kodun:</Text>
                <Text style={styles.code}>{recoveredCode}</Text>
                {recoveredExpiresAt ? (
                  <>
                    <Text style={styles.codeExpiry}>{formatExpiry(recoveredExpiresAt)}</Text>
                    <Text style={styles.codeExpiryAbs}>
                      Son kullanma: {formatExpiryAbsolute(recoveredExpiresAt)}
                    </Text>
                  </>
                ) : null}
                  {inviteActions(recoveredCode, recoveredExpiresAt)}
              </View>
            ) : null}
          </GlassmorphicCard>

          <Button
            label="Eşleşmeye Dön"
            onPress={() => {
              setShowRecover(false);
              setRecoveredCode(null);
              setRecoveredExpiresAt(null);
              setRecoverError(null);
            }}
            variant="ghost"
            size="md"
            icon="arrow-back-outline"
            style={styles.centeredBtn}
          />
        </>
      )}

      <Button
        label="Oturumu Kapat"
        onPress={handleSignOut}
        variant="ghost"
        size="md"
        icon="log-out-outline"
        style={styles.centeredBtn}
      />
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    inviteActions: { alignSelf: "stretch", gap: 10, marginTop: 12 },
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 24,
    justifyContent: "center",
    gap: 18,
  },
  body: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  codeContainer: {
    alignItems: "center",
    gap: 4,
    paddingVertical: 8,
  },
  codeLabel: {
    fontSize: 13,
    color: colors.muted,
  },
  code: {
    color: colors.secondary,
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: 4,
  },
  codeHint: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: "italic",
  },
  codeExpiry: {
    fontSize: 13,
    color: colors.primary,
    fontWeight: "600",
    marginTop: 4,
  },
  codeExpiryAbs: {
    fontSize: 12,
    color: colors.muted,
  },
  centeredBtn: {
    alignSelf: "center",
  },
  archivedAt: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: "italic",
  },
  noticeContainer: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  noticeText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  toggleTextGroup: {
    flex: 1,
    gap: 3,
  },
  toggleLabel: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  toggleHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  });
};
