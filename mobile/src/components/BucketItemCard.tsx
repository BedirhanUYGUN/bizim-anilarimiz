import { useMemo, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { Ionicons } from "@expo/vector-icons";

import { useTheme } from "../context/ThemeContext";
import { useReverseGeocode } from "../hooks/useReverseGeocode";
import { linkifyText } from "../utils/linkify";
import { todayLocalISO } from "../utils/todayLocalISO";
import { formatDateDMY } from "../utils/dateMask";
import { AnimatedPressable } from "./AnimatedPressable";
import { Chip } from "./ui/Chip";
import type { BucketItem, Couple } from "../types/api";

type Member = Couple["members"][number];

type Props = {
  item: BucketItem;
  members: Member[];
  onPress?: (item: BucketItem) => void;
  onComplete?: (item: BucketItem) => void;
  onArchive?: (item: BucketItem) => void;
  onDelete?: (item: BucketItem) => void;
  onUncomplete?: (item: BucketItem) => void;
};

export function BucketItemCard({
  item,
  members,
  onPress,
  onComplete,
  onArchive,
  onDelete,
  onUncomplete,
}: Props) {
  const theme = useTheme();
  const { colors } = theme;
  const ref = useRef<SwipeableMethods | null>(null);
  const styles = useMemo(() => makeStyles(theme), [theme]);

  // Lat/lng yoksa hook null/null ile çağrılır ve sessizce devre dışı kalır.
  const geo = useReverseGeocode(item.latitude, item.longitude);

  const author = members.find((m) => m.id === item.created_by) ?? null;
  const isPlanned = item.status === "planned";
  const isCompleted = item.status === "completed";
  const isOverdue =
    isPlanned && item.target_date != null && item.target_date < todayLocalISO();

  function close() {
    ref.current?.close();
  }

  function renderRightActions() {
    // Sola swipe → sağ tarafta açılan aksiyonlar (Arşivle + Sil)
    return (
      <View style={styles.rightActions}>
        <AnimatedPressable
          style={[styles.actionButton, styles.archiveAction]}
          onPress={() => {
            close();
            onArchive?.(item);
          }}
          accessibilityLabel={`${item.title} öğesini arşivle`}
        >
          <Ionicons name="archive-outline" size={20} color="#fff" />
          <Text style={styles.actionLabel}>Arşivle</Text>
        </AnimatedPressable>
        <AnimatedPressable
          style={[styles.actionButton, styles.deleteAction]}
          onPress={() => {
            close();
            onDelete?.(item);
          }}
          accessibilityLabel={`${item.title} öğesini sil`}
        >
          <Ionicons name="trash-outline" size={20} color="#fff" />
          <Text style={styles.actionLabel}>Sil</Text>
        </AnimatedPressable>
      </View>
    );
  }

  function renderLeftActions() {
    // Sağa swipe → sol tarafta açılan aksiyon (Tamamla)
    return (
      <View style={styles.leftActions}>
        <AnimatedPressable
          style={[styles.actionButton, styles.completeAction]}
          onPress={() => {
            close();
            onComplete?.(item);
          }}
          accessibilityLabel={`${item.title} öğesini tamamla`}
        >
          <Ionicons name="checkmark-circle" size={22} color="#fff" />
          <Text style={styles.actionLabel}>Tamamla</Text>
        </AnimatedPressable>
      </View>
    );
  }

  // Yalnızca planlı kartlar swipe edilebilir; tamamlanmış / arşivlenmiş kartlar
  // pasif geçmiş kayıtlarıdır.
  const swipeProps = isPlanned
    ? {
        renderLeftActions,
        renderRightActions,
        leftThreshold: 80,
        rightThreshold: 80,
        friction: 2,
      }
    : {};

  const hasLocation = item.latitude != null && item.longitude != null;
  const locationText = geo.address ?? (geo.loading ? "Konum çözümleniyor…" : "Konum");

  return (
    <ReanimatedSwipeable ref={ref} {...swipeProps}>
      <AnimatedPressable
        style={styles.card}
        onPress={() => onPress?.(item)}
        disabled={!isPlanned}
        accessibilityLabel={item.title}
      >
        <View style={styles.header}>
          {author?.avatar_url ? (
            <Image
              source={{ uri: author.avatar_url }}
              style={styles.avatar}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
            />
          ) : (
            <View style={styles.avatarFallback}>
              <Ionicons name="person" size={14} color={colors.muted} />
            </View>
          )}
          <Text style={styles.title} numberOfLines={2}>
            {item.title}
          </Text>
          <Chip
            label={item.type === "place" ? "Mekân" : "Aktivite"}
            icon={item.type === "place" ? "location" : "bicycle"}
            tone={item.type === "place" ? "primary" : "accent"}
            size="sm"
          />
        </View>

        {item.description ? (
          <Text style={styles.description} numberOfLines={3}>
            {linkifyText(item.description, styles.link)}
          </Text>
        ) : null}

        {(item.target_date || hasLocation) ? (
          <View style={styles.metaList}>
            {item.target_date ? (
              <View style={styles.metaRow}>
                <Ionicons name="calendar-outline" size={12} color={colors.muted} />
                <Text style={styles.metaText}>{formatDateDMY(item.target_date)}</Text>
              </View>
            ) : null}
            {hasLocation ? (
              <View style={styles.metaRow}>
                <Ionicons name="location-outline" size={12} color={colors.muted} />
                <Text style={styles.metaText} numberOfLines={1}>
                  {locationText}
                </Text>
              </View>
            ) : null}
            {isOverdue ? (
              <Chip label="Tarih geçti" icon="time-outline" tone="warning" size="sm" />
            ) : null}
          </View>
        ) : null}

        {isCompleted ? (
          <View style={styles.completedRow}>
            <Chip label="Tamamlandı" tone="success" size="sm" />
            <AnimatedPressable
              style={styles.undoButton}
              onPress={() => onUncomplete?.(item)}
              accessibilityLabel={`${item.title} hedefini geri al`}
            >
              <Ionicons name="arrow-undo-outline" size={14} color={colors.muted} />
              <Text style={styles.undoLabel}>Geri Al</Text>
            </AnimatedPressable>
          </View>
        ) : null}
      </AnimatedPressable>
    </ReanimatedSwipeable>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  const { colors } = t;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 8,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    avatar: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.background,
    },
    avatarFallback: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: "700",
      flex: 1,
    },
    description: {
      color: colors.muted,
      lineHeight: 22,
    },
    link: {
      color: colors.primary,
      fontWeight: "600",
      textDecorationLine: "underline",
    },
    metaList: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
    },
    metaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      flexShrink: 1,
    },
    metaText: {
      fontSize: 13,
      color: colors.muted,
      flexShrink: 1,
    },
    completedRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    undoButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 4,
      paddingHorizontal: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    undoLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.muted,
    },
    // Swipe actions
    leftActions: {
      justifyContent: "center",
      flexDirection: "row",
    },
    rightActions: {
      justifyContent: "center",
      flexDirection: "row",
    },
    actionButton: {
      width: 84,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      paddingVertical: 8,
    },
    completeAction: {
      backgroundColor: "#3aaf6e",
      borderTopLeftRadius: 18,
      borderBottomLeftRadius: 18,
    },
    archiveAction: {
      backgroundColor: colors.secondary,
    },
    deleteAction: {
      backgroundColor: colors.primary,
      borderTopRightRadius: 18,
      borderBottomRightRadius: 18,
    },
    actionLabel: {
      color: "#fff",
      fontSize: 12,
      fontWeight: "700",
    },
  });
}
