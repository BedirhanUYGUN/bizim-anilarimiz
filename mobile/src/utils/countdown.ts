// Backend `days_until` = event_date - today. Geçmiş tarihler için negatif,
// gelecek tarihler için pozitif. UI tarafında işareti normalize edip uygun
// Türkçe etikete çeviriyoruz (ör. yıldönümü için "X gündür").
export function formatCountdown(daysUntil: number): { value: number; suffix: string } {
  if (daysUntil > 0) return { value: daysUntil, suffix: " gün kaldı" };
  if (daysUntil < 0) return { value: -daysUntil, suffix: " gündür" };
  return { value: 0, suffix: "bugün" };
}
