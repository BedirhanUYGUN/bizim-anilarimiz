import { useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";

import type { Palette } from "../constants/theme";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { formatDateDMY } from "../utils/dateMask";
import { AnimatedPressable } from "./AnimatedPressable";
import { LocationPicker } from "./LocationPicker";

type Coordinate = {
  latitude: number;
  longitude: number;
};

type Props = {
  initialValues?: {
    title?: string;
    type?: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  onSubmit: (data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) => void;
  onCancel: () => void;
  submitLabel: string;
};

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value + "T00:00:00");
  return isNaN(d.getTime()) ? null : d;
}

function toISODate(d: Date): string {
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${year}-${month}-${day}`;
}

export function BucketItemForm({ initialValues, onSubmit, onCancel, submitLabel }: Props) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const [title, setTitle] = useState(initialValues?.title ?? "");
  const [type, setType] = useState<"place" | "activity">(initialValues?.type ?? "place");
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [targetDate, setTargetDate] = useState<Date | null>(parseDate(initialValues?.target_date));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [location, setLocation] = useState<Coordinate | null>(
    initialValues?.latitude != null && initialValues?.longitude != null
      ? { latitude: initialValues.latitude, longitude: initialValues.longitude }
      : null,
  );
  const [formError, setFormError] = useState("");

  function handleSubmit() {
    setFormError("");
    if (!title.trim()) {
      setFormError("Başlık gerekli.");
      return;
    }
    onSubmit({
      title: title.trim(),
      type,
      description: description.trim() || null,
      target_date: targetDate ? toISODate(targetDate) : null,
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
    });
  }

  function handleDateChange(_event: unknown, selected?: Date) {
    if (Platform.OS === "android") {
      setShowDatePicker(false);
    }
    if (selected) {
      setTargetDate(selected);
    }
  }

  function handleClearDate() {
    setTargetDate(null);
    setShowDatePicker(false);
  }

  return (
    <View style={styles.form}>
      <TextInput
        style={styles.input}
        placeholder="Başlık *"
        placeholderTextColor={colors.muted}
        value={title}
        onChangeText={setTitle}
        maxLength={160}
        accessibilityLabel="Başlık"
        accessibilityHint="Hedefin başlığını giriniz, en fazla 160 karakter"
      />

      <View style={styles.typeRow}>
        <AnimatedPressable
          style={[styles.typePill, type === "place" && styles.typePillActive]}
          onPress={() => setType("place")}
          accessibilityRole="button"
          accessibilityLabel="Mekân türü"
          accessibilityState={{ selected: type === "place" }}
        >
          <Text style={[styles.typePillText, type === "place" && styles.typePillTextActive]}>
            Mekân
          </Text>
        </AnimatedPressable>
        <AnimatedPressable
          style={[styles.typePill, type === "activity" && styles.typePillActive]}
          onPress={() => setType("activity")}
          accessibilityRole="button"
          accessibilityLabel="Aktivite türü"
          accessibilityState={{ selected: type === "activity" }}
        >
          <Text style={[styles.typePillText, type === "activity" && styles.typePillTextActive]}>
            Aktivite
          </Text>
        </AnimatedPressable>
      </View>

      <TextInput
        style={[styles.input, styles.textarea]}
        placeholder="Açıklama (opsiyonel) — link ekleyebilirsin"
        placeholderTextColor={colors.muted}
        value={description}
        onChangeText={setDescription}
        multiline
        autoCapitalize="sentences"
        keyboardType="default"
        maxLength={2000}
        accessibilityLabel="Açıklama"
        accessibilityHint="İsteğe bağlı, en fazla 2000 karakter"
      />

      {/* Date picker */}
      <View style={styles.dateRow}>
        <AnimatedPressable
          style={styles.dateButton}
          onPress={() => setShowDatePicker(true)}
          accessibilityRole="button"
          accessibilityLabel={
            targetDate ? `Hedef tarih: ${formatDateDMY(toISODate(targetDate))}` : "Hedef tarih seç"
          }
        >
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
          <Text style={targetDate ? styles.dateText : styles.datePlaceholder}>
            {targetDate ? formatDateDMY(toISODate(targetDate)) : "Hedef tarih seç (opsiyonel)"}
          </Text>
        </AnimatedPressable>
        {targetDate ? (
          <AnimatedPressable
            onPress={handleClearDate}
            style={styles.dateClear}
            accessibilityRole="button"
            accessibilityLabel="Tarihi temizle"
          >
            <Ionicons name="close-circle" size={22} color={colors.muted} />
          </AnimatedPressable>
        ) : null}
      </View>

      {showDatePicker ? (
        <View style={styles.pickerContainer}>
          <DateTimePicker
            value={targetDate ?? new Date()}
            mode="date"
            display={Platform.OS === "ios" ? "inline" : "default"}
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

      {/* Location picker */}
      <LocationPicker value={location} onChange={setLocation} />

      {formError ? (
        <Text style={styles.formError} accessibilityLiveRegion="polite">
          {formError}
        </Text>
      ) : null}

      <View style={styles.actionRow}>
        <AnimatedPressable
          style={styles.cancelButton}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="İptal"
        >
          <Text style={styles.cancelLabel}>İptal</Text>
        </AnimatedPressable>
        <AnimatedPressable
          style={styles.submitButton}
          onPress={handleSubmit}
          accessibilityRole="button"
          accessibilityLabel={submitLabel}
        >
          <Text style={styles.submitLabel}>{submitLabel}</Text>
        </AnimatedPressable>
      </View>
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    form: {
      gap: 12,
      width: "100%",
      alignSelf: "stretch",
    },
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
    textarea: {
      minHeight: 80,
      textAlignVertical: "top",
    },
    typeRow: {
      flexDirection: "row",
      gap: 12,
      alignSelf: "stretch",
    },
    typePill: {
      flex: 1,
      minHeight: 48,
      paddingVertical: 14,
      paddingHorizontal: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface,
    },
    typePillActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    typePillText: {
      color: colors.text,
      fontWeight: "600",
    },
    typePillTextActive: {
      color: "#fff",
    },
    dateRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      alignSelf: "stretch",
    },
    dateButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    dateText: {
      color: colors.text,
      fontSize: 15,
      fontWeight: "600",
    },
    datePlaceholder: {
      color: colors.muted,
      fontSize: 15,
    },
    dateClear: {
      padding: 4,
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
    actionRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 8,
      alignSelf: "stretch",
    },
    cancelButton: {
      flex: 1,
      minHeight: 52,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    cancelLabel: {
      color: colors.text,
      fontWeight: "600",
      fontSize: 15,
    },
    submitButton: {
      flex: 1,
      minHeight: 52,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 14,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    submitLabel: {
      color: "#fff",
      fontWeight: "700",
      fontSize: 15,
    },
    formError: {
      color: colors.primary,
      fontWeight: "600",
      fontSize: 13,
    },
  });
};
