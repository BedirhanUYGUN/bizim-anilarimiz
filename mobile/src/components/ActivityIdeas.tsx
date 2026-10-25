import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { Palette } from "../constants/theme";
import { useThemedStyles } from "../context/ThemeContext";
import { ACTIVITY_IDEA_FILTERS, filterActivityIdeas, type ActivityIdea, type ActivityIdeaTag } from "../data/activityIdeas";
import { AnimatedPressable } from "./AnimatedPressable";

const PAGE_SIZE = 6;

export function ActivityIdeas({ onChoose }: { onChoose: (idea: ActivityIdea) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [filters, setFilters] = useState<ActivityIdeaTag[]>([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const ideas = filterActivityIdeas(filters);

  function toggleFilter(tag: ActivityIdeaTag) {
    setFilters((current) => current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag]);
    setVisibleCount(PAGE_SIZE);
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.heading} accessibilityRole="header">Birlikte ne yapalım?</Text>
      <Text style={styles.description}>Küçük bir fikir seç; eklemeden önce başlığını, tarihini ve ayrıntılarını düzenleyebilirsin.</Text>
      <View style={styles.filters}>
        {ACTIVITY_IDEA_FILTERS.map(({ tag, label }) => (
          <AnimatedPressable key={tag} style={[styles.chip, filters.includes(tag) && styles.chipSelected]}
            onPress={() => toggleFilter(tag)} accessibilityRole="button" accessibilityLabel={`Filtre: ${label}`}
            accessibilityState={{ selected: filters.includes(tag) }}>
            <Text style={[styles.chipText, filters.includes(tag) && styles.chipTextSelected]}>{label}</Text>
          </AnimatedPressable>
        ))}
      </View>
      <Text style={styles.note} accessibilityLiveRegion="polite">{ideas.length} fikir · Seçili filtrelerin hepsine uyanlar</Text>
      {filters.length > 0 ? (
        <AnimatedPressable style={styles.clear} accessibilityRole="button" accessibilityLabel="Fikir filtrelerini temizle"
          onPress={() => { setFilters([]); setVisibleCount(PAGE_SIZE); }}>
          <Text style={styles.actionText}>Filtreleri temizle</Text>
        </AnimatedPressable>
      ) : null}
      {ideas.length === 0 ? (
        <Text style={styles.description}>Bu filtrelerle fikir bulunamadı. Bir filtreyi kaldırabilir ya da hepsini temizleyebilirsin.</Text>
      ) : ideas.slice(0, visibleCount).map((idea) => (
        <View key={idea.id} style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">{idea.title}</Text>
          <Text style={styles.note}>Yaklaşık {idea.minutes} dk</Text>
          <Text style={styles.description}>{idea.description}</Text>
          <AnimatedPressable style={styles.choose} onPress={() => onChoose(idea)} accessibilityRole="button"
            accessibilityLabel={`Hedef olarak düzenle: ${idea.title}`} accessibilityHint="Formu doldurur; Ekle düğmesine basana kadar kayıt oluşturmaz">
            <Text style={styles.actionText}>Hedef olarak düzenle</Text>
          </AnimatedPressable>
        </View>
      ))}
      {ideas.length > visibleCount ? (
        <AnimatedPressable style={styles.choose} onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}
          accessibilityRole="button" accessibilityLabel="Daha fazla fikir göster">
          <Text style={styles.actionText}>Daha fazla fikir ({ideas.length - visibleCount})</Text>
        </AnimatedPressable>
      ) : null}
      <Text style={styles.note}>Fikirler cihazda hazırdır. Süre ve bütçe tahmindir; koşullarınıza göre değiştirebilirsiniz.</Text>
    </View>
  );
}

const makeStyles = ({ colors }: Palette) => StyleSheet.create({
  panel: { gap: 12 },
  heading: { color: colors.text, fontSize: 20, lineHeight: 28, fontWeight: "700" },
  description: { color: colors.text, fontSize: 15, lineHeight: 22 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text, fontSize: 14, fontWeight: "600" },
  chipTextSelected: { color: "#fff" },
  note: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  clear: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingVertical: 10, paddingHorizontal: 8 },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surface, padding: 16, gap: 8 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700", lineHeight: 23 },
  choose: { minHeight: 48, alignItems: "center", justifyContent: "center", padding: 12, borderWidth: 1,
    borderColor: colors.primary, borderRadius: 14 },
  actionText: { color: colors.primary, fontSize: 15, lineHeight: 22, fontWeight: "700" },
});
