export const PASSWORD_HINT = "En az 8 karakter, en fazla 72 UTF-8 bayt.";

export function newPasswordError(password) {
  if (Array.from(password).length < 8) return "Şifre en az 8 karakter olmalı.";
  let bytes = 0;
  for (const character of password) {
    const point = character.codePointAt(0);
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes <= 72 ? null : "Şifre çok uzun. En fazla 72 UTF-8 bayt kullan; Türkçe harf ve emojiler birden fazla bayt olabilir.";
}
