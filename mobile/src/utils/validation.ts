import { newPasswordError } from "../lib/passwordPolicy";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function isValidPassword(password: string): boolean {
  return newPasswordError(password) === null;
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

export function isValidLatitude(value: number): boolean {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLongitude(value: number): boolean {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

export function hasCoordinatePair(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  return latitude != null && longitude != null && isValidLatitude(latitude) && isValidLongitude(longitude);
}

export function parseCoordinatePair(
  latitude: unknown,
  longitude: unknown,
): { latitude: number; longitude: number } | null {
  if (typeof latitude !== "string" || typeof longitude !== "string") return null;
  if (!latitude.trim() || !longitude.trim()) return null;

  const parsedLatitude = Number(latitude);
  const parsedLongitude = Number(longitude);
  if (!hasCoordinatePair(parsedLatitude, parsedLongitude)) return null;

  return { latitude: parsedLatitude, longitude: parsedLongitude };
}

export function isFutureDate(value: string): boolean {
  if (!isValidDateString(value)) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(value + "T00:00:00");
  return target > today;
}

export function getRelationshipStartDateError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isValidDateString(trimmed)) {
    return "Geçersiz başlangıç tarihi. YYYY-MM-DD kullanın.";
  }
  if (isFutureDate(trimmed)) {
    return "İlişki başlangıç tarihi gelecekte olamaz.";
  }
  return null;
}

export function isAtLeastOneHourFromNow(d: Date): boolean {
  return d.getTime() > Date.now() + 60 * 60 * 1000;
}
