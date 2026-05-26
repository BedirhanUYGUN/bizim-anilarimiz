import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, ApiError } from "../src/api/client";
import { AnimatedCounter } from "../src/components/animated/AnimatedCounter";
import { SkeletonLoader } from "../src/components/animated/SkeletonLoader";
import { AnimatedPressable } from "../src/components/AnimatedPressable";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { GlassmorphicCard } from "../src/components/animated/GlassmorphicCard";
import { colors } from "../src/constants/theme";
import { isValidDateString } from "../src/utils/validation";
import type { Couple, Profile, SpecialDate } from "../src/types/api";

const TZ_REGEX = /^[A-Za-z]+\/[A-Za-z_]+$/;

function daysSince(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + "T00:00:00");
  return Math.floor((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
}

function categoryIcon(category: string): keyof typeof Ionicons.glyphMap {
  switch (category) {
    case "anniversary": return "heart";
    case "birthday": return "gift";
    default: return "star";
  }
}

function categoryColor(category: string): string {
  switch (category) {
    case "anniversary": return colors.primary;
    case "birthday": return colors.accent;
    default: return colors.secondary;
  }
}

export default function ProfileScreen() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [couple, setCouple] = useState<Couple | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Edit state
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState("");
  const [timezone, setTimezone] = useState("");
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profileFormError, setProfileFormError] = useState("");

  // Couple edit state
  const [editingCouple, setEditingCouple] = useState(false);
  const [relationshipStart, setRelationshipStart] = useState("");
  const [coupleFormError, setCoupleFormError] = useState("");

  // Special dates
  const [specialDates, setSpecialDates] = useState<SpecialDate[]>([]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const [p, c, sd] = await Promise.all([
        api.getMe(),
        api.getCouple().catch((err) => {
          if (err instanceof ApiError && err.status === 404) return null;
          throw err;
        }),
        api.listSpecialDates().catch(() => [] as SpecialDate[]),
      ]);
      setProfile(p);
      setCouple(c);
      setSpecialDates(sd);
      setFullName(p.full_name ?? "");
      setTimezone(p.timezone);
      setNotificationEnabled(p.notification_enabled);
      if (c) {
        setRelationshipStart(c.relationship_start_date ?? "");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Profil yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleSaveProfile() {
    setProfileFormError("");

    if (timezone.trim() && !TZ_REGEX.test(timezone.trim())) {
      setProfileFormError("Geçersiz saat dilimi formatı. Örn: Europe/Istanbul");
      return;
    }

    try {
      setSaving(true);
      const updated = await api.updateMe({
        full_name: fullName.trim() || null,
        timezone: timezone.trim() || null,
        notification_enabled: notificationEnabled,
      });
      setProfile(updated);
      setEditing(false);
    } catch (err) {
      setProfileFormError(err instanceof ApiError ? err.detail : "Profil güncellenemedi.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCouple() {
    setCoupleFormError("");

    if (relationshipStart.trim() && !isValidDateString(relationshipStart.trim())) {
      setCoupleFormError("Geçersiz başlangıç tarihi. YYYY-MM-DD kullanın.");
      return;
    }

    try {
      setSaving(true);
      const updated = await api.updateCouple({
        relationship_start_date: relationshipStart.trim() || null,
      });
      setCouple(updated);
      setEditingCouple(false);
    } catch (err) {
      setCoupleFormError(err instanceof ApiError ? err.detail : "İlişki bilgileri güncellenemedi.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={[styles.center, styles.content]} edges={["top", "bottom"]}>
        <SkeletonLoader variant="circle" height={64} />
        <SkeletonLoader variant="card" style={{ marginTop: 16 }} />
        <SkeletonLoader variant="card" style={{ marginTop: 12 }} />
      </SafeAreaView>
    );
  }

  if (error && !profile) {
    return (
      <SafeAreaView style={styles.center} edges={["top", "bottom"]}>
        <ErrorBanner message={error} onRetry={loadData} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={20}
      >
      <AnimatedPressable onPress={() => router.back()} style={styles.backButton}>
        <Ionicons name="chevron-back" size={20} color={colors.primary} />
        <Text style={styles.backLabel}>Geri</Text>
      </AnimatedPressable>

      <View style={styles.headerRow}>
        <Ionicons name="person-circle" size={40} color={colors.primary} />
        <Text style={styles.heading}>Profil</Text>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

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
            <Text style={styles.label}>Saat Dilimi</Text>
            <TextInput
              style={styles.input}
              value={timezone}
              onChangeText={setTimezone}
              placeholder="Europe/Istanbul"
              placeholderTextColor={colors.muted}
            />
            <View style={styles.toggleRow}>
              <Text style={styles.label}>Bildirimler</Text>
              <AnimatedPressable
                style={[styles.toggle, notificationEnabled && styles.toggleActive]}
                onPress={() => setNotificationEnabled(!notificationEnabled)}
              >
                <Ionicons
                  name={notificationEnabled ? "notifications" : "notifications-off"}
                  size={14}
                  color="#fff"
                />
                <Text style={styles.toggleText}>
                  {notificationEnabled ? "Açık" : "Kapalı"}
                </Text>
              </AnimatedPressable>
            </View>
            {profileFormError ? <Text style={styles.formError}>{profileFormError}</Text> : null}
            <View style={styles.actionRow}>
              <AnimatedPressable style={styles.cancelButton} onPress={() => { setEditing(false); setProfileFormError(""); }}>
                <Text style={styles.cancelLabel}>İptal</Text>
              </AnimatedPressable>
              <AnimatedPressable
                style={[styles.saveButton, saving && styles.disabled]}
                onPress={handleSaveProfile}
                disabled={saving}
              >
                <Ionicons name="save-outline" size={16} color="#fff" />
                <Text style={styles.saveLabel}>{saving ? "Kaydediliyor..." : "Kaydet"}</Text>
              </AnimatedPressable>
            </View>
          </>
        ) : (
          <>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>İsim</Text>
              <Text style={styles.infoValue}>{profile?.full_name || "Belirtilmemiş"}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>E-posta</Text>
              <Text style={styles.infoValue}>{profile?.email || "—"}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Saat Dilimi</Text>
              <Text style={styles.infoValue}>{profile?.timezone}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Bildirimler</Text>
              <Text style={styles.infoValue}>
                {profile?.notification_enabled ? "Açık" : "Kapalı"}
              </Text>
            </View>
            <AnimatedPressable style={styles.editButton} onPress={() => setEditing(true)}>
              <Ionicons name="create-outline" size={14} color={colors.primary} />
              <Text style={styles.editLabel}>Düzenle</Text>
            </AnimatedPressable>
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
                <AnimatedPressable style={styles.cancelButton} onPress={() => { setEditingCouple(false); setCoupleFormError(""); }}>
                  <Text style={styles.cancelLabel}>İptal</Text>
                </AnimatedPressable>
                <AnimatedPressable
                  style={[styles.saveButton, saving && styles.disabled]}
                  onPress={handleSaveCouple}
                  disabled={saving}
                >
                  <Ionicons name="save-outline" size={16} color="#fff" />
                  <Text style={styles.saveLabel}>{saving ? "Kaydediliyor..." : "Kaydet"}</Text>
                </AnimatedPressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Durum</Text>
                <Text style={styles.infoValue}>{couple.status === "active" ? "Aktif" : couple.status}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>İlişki Başlangıcı</Text>
                <Text style={styles.infoValue}>{couple.relationship_start_date || "Belirtilmemiş"}</Text>
              </View>
              {couple.members.map((m) => (
                <View key={m.id} style={styles.memberRow}>
                  <Ionicons name="person" size={16} color={colors.text} />
                  <Text style={styles.memberName}>{m.full_name || "İsimsiz"}</Text>
                  <Text style={styles.mutedText}>{m.timezone}</Text>
                </View>
              ))}
              <AnimatedPressable style={styles.editButton} onPress={() => setEditingCouple(true)}>
                <Ionicons name="create-outline" size={14} color={colors.primary} />
                <Text style={styles.editLabel}>Düzenle</Text>
              </AnimatedPressable>
            </>
          )}
        </GlassmorphicCard>
      ) : null}

      {couple ? (
        <GlassmorphicCard title="Özel Günler ve Sayaçlar">
          {specialDates.length === 0 ? (
            <Text style={styles.mutedText}>Henüz özel gün eklenmemiş.</Text>
          ) : (
            specialDates.map((sd) => {
              const elapsed = daysSince(sd.event_date);
              return (
                <View
                  key={sd.id}
                  style={[styles.specialDateRow, { borderLeftColor: categoryColor(sd.category) }]}
                >
                  <View style={styles.specialDateInfo}>
                    <View style={styles.specialDateHeader}>
                      <Ionicons name={categoryIcon(sd.category)} size={16} color={categoryColor(sd.category)} />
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
          <AnimatedPressable style={styles.addDateButton} onPress={() => router.push("/special-dates")}>
            <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
            <Text style={styles.addDateLabel}>Özel Gün Ekle / Yönet</Text>
          </AnimatedPressable>
        </GlassmorphicCard>
      ) : null}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background, padding: 20 },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  formError: { color: colors.primary, fontWeight: "600", fontSize: 13 },
  backButton: { flexDirection: "row", alignItems: "center", paddingVertical: 8, gap: 4 },
  backLabel: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  label: { color: colors.text, fontWeight: "600", fontSize: 14 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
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
  toggleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  toggle: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  toggleActive: { backgroundColor: colors.primary },
  toggleText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  actionRow: { flexDirection: "row", gap: 10, justifyContent: "flex-end" },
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
  disabled: { opacity: 0.6 },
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
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
    gap: 8,
  },
  memberName: { color: colors.text, fontWeight: "600", flex: 1 },
  // Special dates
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
  specialDateInfo: {
    flex: 1,
    gap: 2,
  },
  specialDateHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  specialDateTitle: {
    color: colors.text,
    fontWeight: "700",
    fontSize: 14,
  },
  specialDateDate: {
    color: colors.muted,
    fontSize: 12,
    marginLeft: 22,
  },
  counterBadge: {
    alignItems: "center",
    backgroundColor: colors.background,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minWidth: 56,
  },
  counterNumber: {
    color: colors.secondary,
    fontWeight: "800",
    fontSize: 20,
  },
  counterLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "600",
  },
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
  addDateLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 14,
  },
});
