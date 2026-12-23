import * as FileSystem from "expo-file-system/legacy";

// Sunucu uzantı, içerik türü ve dosyanın ilk baytlarının birbirini tutmasını ister.
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

/** Sunucunun kabul ettiği karakterlerle, uzantısı içerik türüyle eşleşen ad. */
export function uploadFileName(name: string, mimeType: string): string {
  const base = name.replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 120);
  const extension = EXTENSIONS[mimeType];
  return `${base || "dosya"}${extension ? `.${extension}` : ""}`;
}

/**
 * Fotoğrafın türünü ilk baytlarından belirle; tanınmazsa null.
 *
 * Android seçici, kalite 1'in altındayken WebP/GIF kaynağı JPEG olarak yeniden
 * yazar ama `mimeType` alanında kaynağın türünü bırakır.
 */
export async function readImageType(uri: string): Promise<string | null> {
  let head: string;
  try {
    head = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64, position: 0, length: 12,
    });
  } catch {
    return null;
  }
  // İmzalar base64 karşılıklarıyla aranır; üç baytlık hizada oldukları için kesindir.
  if (head.startsWith("/9j/")) return "image/jpeg";
  if (head.startsWith("iVBORw0KGgo")) return "image/png";
  if (head.startsWith("R0lGOD")) return "image/gif";
  if (head.startsWith("UklGR") && head.slice(12, 16) === "RUJQ") return "image/webp";
  return null;
}
