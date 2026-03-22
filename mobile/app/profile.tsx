import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";

import { api } from "../src/api/client";
import { SectionCard } from "../src/components/SectionCard";
import { colors } from "../src/constants/theme";
import type { Couple, Profile } from "../src/types/api";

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

  // Couple edit state
  const [editingCouple, setEditingCouple] = useState(false);
  const [relationshipStart, setRelationshipStart] = useState("");
  const [anniversary, setAnniversary] = useState("");

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      setLoading(true);
      setError("");
      const [p, c] = await Promise.all([
        api.getMe(),
        api.getCouple().catch(() => null),
      ]);
      setProfile(p);
      setCouple(c);
      setFullName(p.full_name ?? "");
      setTimezone(p.timezone);
      setNotificationEnabled(p.notification_enabled);
      if (c) {
        setRelationshipStart(c.relationship_start_date ?? "");
        setAnniversary(c.anniversary_date ?? "");
      }
    } catch {
      setError("Profil yuklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveProfile() {
    try {
      setSaving(true);
      setError("");
      const updated = await api.updateMe({
        full_name: fullName.trim() || null,
        timezone: timezone.trim() || null,
        notification_enabled: notificationEnabled,
      });
      setProfile(updated);
      setEditing(false);
    } catch {
      setError("Profil guncellenemedi.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCouple() {
    try {
      setSaving(true);
      setError("");
      const updated = await api.updateCouple({
        relationship_start_date: relationshipStart.trim() || null,
        anniversary_date: anniversary.trim() || null,
      });
      setCouple(updated);
      setEditingCouple(false);
    } catch {
      setError("Iliski bilgileri guncellenemedi.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.mutedText}>Yukleniyor...</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()} style={styles.backButton}>
        <Text style={styles.backLabel}>Geri</Text>
      </Pressable>

      <Text style={styles.heading}>Profil</Text>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <SectionCard title="Kisisel Bilgiler">
        {editing ? (
          <>
            <Text style={styles.label}>Isim</Text>
            <TextInput
              style={styles.input}
              value={fullName}
              onChangeText={setFullName}
              placeholder="Adiniz"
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
              <Pressable
                style={[styles.toggle, notificationEnabled && styles.toggleActive]}
                onPress={() => setNotificationEnabled(!notificationEnabled)}
              >
                <Text style={styles.toggleText}>
                  {notificationEnabled ? "Acik" : "Kapali"}
                </Text>
              </Pressable>
            </View>
            <View style={styles.actionRow}>
              <Pressable style={styles.cancelButton} onPress={() => setEditing(false)}>
                <Text style={styles.cancelLabel}>Iptal</Text>
              </Pressable>
              <Pressable
                style={[styles.saveButton, saving && styles.disabled]}
                onPress={handleSaveProfile}
                disabled={saving}
              >
                <Text style={styles.saveLabel}>{saving ? "Kaydediliyor..." : "Kaydet"}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Isim</Text>
              <Text style={styles.infoValue}>{profile?.full_name || "Belirtilmemis"}</Text>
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
                {profile?.notification_enabled ? "Acik" : "Kapali"}
              </Text>
            </View>
            <Pressable style={styles.editButton} onPress={() => setEditing(true)}>
              <Text style={styles.editLabel}>Duzenle</Text>
            </Pressable>
          </>
        )}
      </SectionCard>

      {couple ? (
        <SectionCard title="Iliski Bilgileri">
          {editingCouple ? (
            <>
              <Text style={styles.label}>Iliski Baslangici (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                value={relationshipStart}
                onChangeText={setRelationshipStart}
                placeholder="2024-01-15"
                placeholderTextColor={colors.muted}
              />
              <Text style={styles.label}>Yildonumu (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                value={anniversary}
                onChangeText={setAnniversary}
                placeholder="2024-06-20"
                placeholderTextColor={colors.muted}
              />
              <View style={styles.actionRow}>
                <Pressable style={styles.cancelButton} onPress={() => setEditingCouple(false)}>
                  <Text style={styles.cancelLabel}>Iptal</Text>
                </Pressable>
                <Pressable
                  style={[styles.saveButton, saving && styles.disabled]}
                  onPress={handleSaveCouple}
                  disabled={saving}
                >
                  <Text style={styles.saveLabel}>{saving ? "Kaydediliyor..." : "Kaydet"}</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Durum</Text>
                <Text style={styles.infoValue}>{couple.status === "active" ? "Aktif" : couple.status}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Iliski Baslangici</Text>
                <Text style={styles.infoValue}>{couple.relationship_start_date || "Belirtilmemis"}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Yildonumu</Text>
                <Text style={styles.infoValue}>{couple.anniversary_date || "Belirtilmemis"}</Text>
              </View>
              {couple.members.map((m) => (
                <View key={m.id} style={styles.memberRow}>
                  <Text style={styles.memberName}>{m.full_name || "Isimsiz"}</Text>
                  <Text style={styles.mutedText}>{m.timezone}</Text>
                </View>
              ))}
              <Pressable style={styles.editButton} onPress={() => setEditingCouple(true)}>
                <Text style={styles.editLabel}>Duzenle</Text>
              </Pressable>
            </>
          )}
        </SectionCard>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  heading: { fontSize: 24, fontWeight: "800", color: colors.text },
  mutedText: { color: colors.muted, lineHeight: 22 },
  errorText: { color: colors.primary, fontWeight: "600" },
  backButton: { paddingVertical: 8 },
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
  },
  editLabel: { color: colors.primary, fontWeight: "700", fontSize: 13 },
  memberRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 6,
  },
  memberName: { color: colors.text, fontWeight: "600" },
});
