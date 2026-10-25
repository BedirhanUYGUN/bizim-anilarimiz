export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_HINT = "En az 8 karakter, en fazla 72 UTF-8 bayt.";

export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

/** New credentials follow the backend's Unicode length and bcrypt byte limit. */
export function newPasswordError(password: string): string | null {
  if (Array.from(password).length < PASSWORD_MIN_LENGTH) return "Şifre en az 8 karakter olmalı.";
  if (utf8ByteLength(password) > PASSWORD_MAX_BYTES) {
    return "Şifre çok uzun. En fazla 72 UTF-8 bayt kullan; Türkçe harf ve emojiler birden fazla bayt olabilir.";
  }
  return null;
}

/** Existing credentials must not be subjected to a new-password policy. */
export function loginPasswordError(password: string): string | null {
  if (!password) return "Şifreni gir.";
  if (Array.from(password).length > 72) return "Şifre en fazla 72 karakter olabilir.";
  return null;
}
