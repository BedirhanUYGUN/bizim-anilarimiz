import { useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";

import { colors } from "../constants/theme";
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

function formatDateDMY(d: Date): string {
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
}

function toISODate(d: Date): string {
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${year}-${month}-${day}`;
}

export function BucketItemForm({ initialValues, onSubmit, onCancel, submitLabel }: Props) {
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

  function handleDateChange(_event: any, selected?: Date) {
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
      />

      <View style={styles.typeRow}>
        <AnimatedPressable
          style={[styles.typePill, type === "place" && styles.typePillActive]}
          onPress={() => setType("place")}
        >
          <Text style={[styles.typePillText, type === "place" && styles.typePillTextActive]}>
            Mekân
          </Text>
        </AnimatedPressable>
        <AnimatedPressable
          style={[styles.typePill, type === "activity" && styles.typePillActive]}
          onPress={() => setType("activity")}
        >
          <Text style={[styles.typePillText, type === "activity" && styles.typePillTextActive]}>
            Aktivite
          </Text>
        </AnimatedPressable>
      </View>

      <TextInput
        style={[styles.input, styles.textarea]}
        placeholder="Açıklama (opsiyonel)"
        placeholderTextColor={colors.muted}
        value={description}
        onChangeText={setDescription}
        multiline
      />

      {/* Date picker */}
      <View style={styles.dateRow}>
        <AnimatedPressable
          style={styles.dateButton}
          onPress={() => setShowDatePicker(true)}
        >
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
          <Text style={targetDate ? styles.dateText : styles.datePlaceholder}>
            {targetDate ? formatDateDMY(targetDate) : "Hedef tarih seç (opsiyonel)"}
          </Text>
        </AnimatedPressable>
        {targetDate ? (
          <AnimatedPressable onPress={handleClearDate} style={styles.dateClear}>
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
            minimumDate={new Date()}
          />
          {Platform.OS === "ios" ? (
            <AnimatedPressable onPress={() => setShowDatePicker(false)} style={styles.pickerDone}>
              <Text style={styles.pickerDoneText}>Tamam</Text>
            </AnimatedPressable>
          ) : null}
        </View>
      ) : null}

      {/* Location picker */}
      <LocationPicker value={location} onChange={setLocation} />

      {formError ? <Text style={styles.formError}>{formError}</Text> : null}

      <View style={styles.actionRow}>
        <AnimatedPressable style={styles.cancelButton} onPress={onCancel}>
          <Text style={styles.cancelLabel}>İptal</Text>
        </AnimatedPressable>
        <AnimatedPressable style={styles.submitButton} onPress={handleSubmit}>
          <Text style={styles.submitLabel}>{submitLabel}</Text>
        </AnimatedPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: 12,
  },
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
  textarea: {
    minHeight: 80,
    textAlignVertical: "top",
  },
  typeRow: {
    flexDirection: "row",
    gap: 10,
  },
  typePill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    backgroundColor: "#fff",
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
  // Date picker
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dateButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#fff",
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
  // Actions
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  cancelButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  cancelLabel: {
    color: colors.muted,
    fontWeight: "600",
  },
  submitButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  submitLabel: {
    color: "#fff",
    fontWeight: "700",
  },
  formError: {
    color: colors.primary,
    fontWeight: "600",
    fontSize: 13,
  },
});
