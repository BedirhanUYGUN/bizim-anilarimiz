import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { getPrivateCacheEpoch } from "../lib/relationshipCache";
import {
  useAcceptRestoreRequest,
  useCancelRestoreRequest,
  useCreateRestoreRequest,
  useDeclineRestoreRequest,
  useRestorableCouple,
  useRestoreCouple,
} from "../hooks/useCouple";
import type { Palette } from "../constants/theme";
import { useThemedStyles } from "../context/ThemeContext";
import { extractDetail } from "../utils/extractDetail";
import { ErrorBanner } from "./ErrorBanner";
import { GlassmorphicCard } from "./animated/GlassmorphicCard";
import { Button } from "./ui/Button";
import { useDialog } from "./ui/dialog/DialogProvider";
import { useToast } from "./ui/toast/useToast";

type RestoreAction = {
  confirm: Parameters<ReturnType<typeof useDialog>["confirm"]>[0];
  run: () => Promise<unknown>;
  success: string;
  failure: string;
};

function formatDateTime(iso: string): string {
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

/** Arşivlenen bağlantı ancak iki tarafın onayıyla yeniden açılır. */
export function RestoreConnectionCard() {
  const styles = useThemedStyles(makeStyles);
  const dialog = useDialog();
  const toast = useToast();

  const restorableQuery = useRestorableCouple();
  const restorable = restorableQuery.data ?? null;

  const createRequest = useCreateRestoreRequest();
  const acceptRequest = useAcceptRestoreRequest();
  const declineRequest = useDeclineRestoreRequest();
  const cancelRequest = useCancelRestoreRequest();
  const restoreCouple = useRestoreCouple();
  const busy = [createRequest, acceptRequest, declineRequest, cancelRequest, restoreCouple]
    .some((mutation) => mutation.isPending);

  const [actionError, setActionError] = useState<string | null>(null);
  // Onay penceresi ile istek arasındaki sürede ikinci dokunuşu da durdurur.
  const actionLock = useRef(false);

  async function perform({ confirm, run, success, failure }: RestoreAction) {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    const scope = getPrivateCacheEpoch();
    try {
      if (!await dialog.confirm(confirm) || getPrivateCacheEpoch() !== scope) return;
      setActionError(null);
      await run();
      toast.show({ tone: "success", title: success });
    } catch (err) {
      const detail = extractDetail(err instanceof Error ? err : null);
      // Uç henüz yoksa sunucu yalnız "Not Found" döner; kullanıcıya bir şey anlatmaz.
      setActionError(!detail || detail === "Not Found" ? failure : detail);
    } finally {
      actionLock.current = false;
    }
  }

  if (!restorable) {
    return restorableQuery.isError ? (
      <ErrorBanner
        message="Eski bağlantı bilgisi alınamadı."
        onRetry={() => void restorableQuery.refetch()}
      />
    ) : null;
  }

  if (!restorable.restorable) {
    if (restorable.reason === null || restorable.reason === "no_archived_couple") return null;
    return (
      <View style={styles.noticeContainer}>
        <Text style={styles.noticeText}>
          {restorable.reason === "partner_re_paired"
            ? "Eski partnerin başka biriyle eşleşmiş, geri yüklenemez."
            : "Şu an başka biriyle eşleşmişsin. Önce o bağlantıyı arşivle."}
        </Text>
      </View>
    );
  }

  const partnerName = restorable.partner?.full_name?.trim() || "Eski partnerin";
  const { request } = restorable;
  const errorBanner = actionError ? <ErrorBanner message={actionError} /> : null;

  if (request?.status === "pending" && request.direction === "incoming") {
    // Yanıt, onay penceresi açılırken ekranda görünen isteğe aittir. Veri arkada
    // yenilense de bu kimlik gider; istek değiştiyse sunucu 409 döner.
    const shownCoupleId = restorable.archived_couple_id;
    return (
      <GlassmorphicCard title={`${partnerName} yeniden bağlanmak istiyor`}>
        <Text style={styles.body}>
          Kabul edersen eski ortak arşiviniz yeniden açılır. Yanıt vermezsen bağlantı kurulmaz.
        </Text>
        <Text style={styles.meta}>Son yanıt tarihi: {formatDateTime(request.expires_at)}</Text>
        {errorBanner}
        <Button
          label="Kabul et"
          onPress={() => void perform({
            confirm: {
              title: "Yeniden bağlanılsın mı?",
              description: "Eski ortak arşiviniz ikinize de yeniden açılır. Kişisel anılarınız kişisel kalır.",
              confirmLabel: "Kabul et",
              cancelLabel: "Vazgeç",
            },
            run: () => acceptRequest.mutateAsync(shownCoupleId),
            success: "Bağlantınız yeniden açıldı.",
            failure: "İstek kabul edilemedi. Tekrar deneyebilirsin.",
          })}
          loading={acceptRequest.isPending}
          disabled={busy}
          fullWidth
          icon="heart-outline"
          style={styles.action}
        />
        <Button
          label="Reddet"
          onPress={() => void perform({
            confirm: {
              title: "İstek reddedilsin mi?",
              description: `Bağlantı kurulmaz. ${partnerName} 30 gün boyunca yeni istek gönderemez.`,
              danger: true,
              confirmLabel: "Reddet",
              cancelLabel: "Vazgeç",
            },
            run: () => declineRequest.mutateAsync(shownCoupleId),
            success: "İstek reddedildi.",
            failure: "İstek reddedilemedi. Tekrar deneyebilirsin.",
          })}
          loading={declineRequest.isPending}
          disabled={busy}
          variant="ghost"
          fullWidth
          icon="close-outline"
          style={styles.action}
        />
      </GlassmorphicCard>
    );
  }

  if (request?.status === "pending") {
    return (
      <GlassmorphicCard title="Yanıt bekleniyor">
        <Text style={styles.body}>
          {partnerName} için geri bağlanma isteği gönderdin. Kabul etmezse bağlantı kurulmaz.
        </Text>
        <Text style={styles.meta}>Son yanıt tarihi: {formatDateTime(request.expires_at)}</Text>
        {errorBanner}
        <Button
          label="İsteği geri çek"
          onPress={() => void perform({
            confirm: {
              title: "İstek geri çekilsin mi?",
              description: "Geri çekersen, isteği gönderdiğin günden itibaren 7 gün geçmeden yenisini gönderemezsin.",
              confirmLabel: "Geri çek",
              cancelLabel: "Vazgeç",
            },
            run: () => cancelRequest.mutateAsync(),
            success: "İstek geri çekildi.",
            failure: "İstek geri çekilemedi. Tekrar deneyebilirsin.",
          })}
          loading={cancelRequest.isPending}
          disabled={busy}
          variant="ghost"
          fullWidth
          icon="arrow-undo-outline"
          style={styles.action}
        />
      </GlassmorphicCard>
    );
  }

  const retryAfter = request?.status === "declined" ? request.retry_after : null;
  if (request?.status === "declined" && (!retryAfter || new Date(retryAfter).getTime() > Date.now())) {
    return (
      <GlassmorphicCard title="İsteğin reddedildi">
        <Text style={styles.body}>{partnerName} geri bağlanma isteğini kabul etmedi.</Text>
        <Text style={styles.meta}>
          {retryAfter
            ? `Yeniden istek gönderebileceğin tarih: ${formatDateTime(retryAfter)}`
            : "Bir süre yeni istek gönderemezsin."}
        </Text>
      </GlassmorphicCard>
    );
  }

  return (
    <GlassmorphicCard title={restorable.requires_consent ? "Eski bağlantına geri dön" : "Eski bağlantını geri yükle"}>
      <Text style={styles.body}>
        {partnerName}
        {" ile olan bağlantın arşivlendi."}
        {restorable.requires_consent ? " Yeniden açılması için onun onayı gerekiyor." : ""}
      </Text>
      {restorable.archived_at ? (
        <Text style={styles.archivedAt}>{formatArchivedAt(restorable.archived_at)}</Text>
      ) : null}
      {errorBanner}
      {restorable.requires_consent ? (
        <Button
          label="Geri bağlanma isteği gönder"
          onPress={() => void perform({
            confirm: {
              title: "İstek gönderilsin mi?",
              description: `${partnerName} e-posta alır ve isteğin 14 gün bekler. Kabul etmezse bağlantı kurulmaz. Kişisel anılarınız kişisel kalır.`,
              confirmLabel: "İstek gönder",
              cancelLabel: "Vazgeç",
            },
            run: () => createRequest.mutateAsync(),
            success: "Geri bağlanma isteğin gönderildi.",
            failure: "İstek şu an gönderilemiyor. Lütfen daha sonra tekrar dene.",
          })}
          loading={createRequest.isPending}
          disabled={busy}
          fullWidth
          icon="mail-outline"
          style={styles.action}
        />
      ) : (
        <Button
          label="Geri Yükle"
          onPress={() => void perform({
            confirm: {
              title: "Bağlantıyı geri yükle",
              description: "Eski ortak arşivin yeniden açılacak. Kişisel anılar ortak alana taşınmaz, kişisel kalır. Devam etmek istiyor musun?",
              confirmLabel: "Geri Yükle",
              cancelLabel: "Vazgeç",
            },
            run: () => restoreCouple.mutateAsync(),
            success: "Bağlantın geri yüklendi.",
            failure: "Bağlantı geri yüklenemedi.",
          })}
          loading={restoreCouple.isPending}
          disabled={busy}
          fullWidth
          icon="refresh-outline"
          style={styles.action}
        />
      )}
    </GlassmorphicCard>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    body: {
      color: colors.muted,
      fontSize: 15,
      lineHeight: 22,
    },
    meta: {
      color: colors.text,
      fontSize: 14,
      lineHeight: 20,
    },
    archivedAt: {
      fontSize: 13,
      color: colors.muted,
      fontStyle: "italic",
    },
    action: {
      minHeight: 48,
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
  });
};
