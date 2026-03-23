import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { colors } from "../constants/theme";
import { isValidDateString } from "../utils/validation";

type Props = {
  initialValues?: {
    title?: string;
    type?: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
  };
  onSubmit: (data: {
    title: string;
    type: "place" | "activity";
    description?: string | null;
    target_date?: string | null;
  }) => void;
  onCancel: () => void;
  submitLabel: string;
};

export function BucketItemForm({ initialValues, onSubmit, onCancel, submitLabel }: Props) {
  const [title, setTitle] = useState(initialValues?.title ?? "");
  const [type, setType] = useState<"place" | "activity">(initialValues?.type ?? "place");
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [targetDate, setTargetDate] = useState(initialValues?.target_date ?? "");
  const [formError, setFormError] = useState("");

  function handleSubmit() {
    setFormError("");
    if (!title.trim()) { setFormError("Başlık gerekli."); return; }
    if (targetDate.trim() && !isValidDateString(targetDate.trim())) {
      setFormError("Geçersiz tarih formatı. YYYY-MM-DD kullanın.");
      return;
    }
    onSubmit({
      title: title.trim(),
      type,
      description: description.trim() || null,
      target_date: targetDate.trim() || null,
    });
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
        <Pressable
          style={[styles.typePill, type === "place" && styles.typePillActive]}
          onPress={() => setType("place")}
        >
          <Text style={[styles.typePillText, type === "place" && styles.typePillTextActive]}>
            Mekân
          </Text>
        </Pressable>
        <Pressable
          style={[styles.typePill, type === "activity" && styles.typePillActive]}
          onPress={() => setType("activity")}
        >
          <Text style={[styles.typePillText, type === "activity" && styles.typePillTextActive]}>
            Aktivite
          </Text>
        </Pressable>
      </View>

      <TextInput
        style={[styles.input, styles.textarea]}
        placeholder="Açıklama (opsiyonel)"
        placeholderTextColor={colors.muted}
        value={description}
        onChangeText={setDescription}
        multiline
      />

      <TextInput
        style={styles.input}
        placeholder="Hedef tarih (YYYY-MM-DD)"
        placeholderTextColor={colors.muted}
        value={targetDate}
        onChangeText={setTargetDate}
      />

      {formError ? <Text style={styles.formError}>{formError}</Text> : null}

      <View style={styles.actionRow}>
        <Pressable style={styles.cancelButton} onPress={onCancel}>
          <Text style={styles.cancelLabel}>İptal</Text>
        </Pressable>
        <Pressable style={styles.submitButton} onPress={handleSubmit}>
          <Text style={styles.submitLabel}>{submitLabel}</Text>
        </Pressable>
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
