/**
 * ISO "YYYY-MM-DD" → "GG.AA.YYYY" Türkçe format.
 * BucketItemCard ve BucketItemForm'da tekrar eden implementasyonun tek kaynağı.
 */
export function formatDateDMY(dateStr: string): string {
  return new Date(dateStr + "T00:00:00").toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function formatDateInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean);
  return parts.join(".");
}

export function isoToDisplayDate(value: string): string {
  if (!isValidIsoDate(value)) return value;
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

export function displayDateToIso(value: string): string | null {
  const formatted = formatDateInput(value);
  if (!/^\d{2}\.\d{2}\.\d{4}$/.test(formatted)) return null;

  const [day, month, year] = formatted.split(".");
  const iso = `${year}-${month}-${day}`;
  return isValidIsoDate(iso) ? iso : null;
}

export function isValidDisplayDate(value: string): boolean {
  return displayDateToIso(value) !== null;
}
