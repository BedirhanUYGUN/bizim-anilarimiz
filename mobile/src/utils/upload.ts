import * as FileSystem from "expo-file-system/legacy";

import { supabase } from "../lib/supabase";

export type UploadErrorCode =
  | "network"
  | "timeout"
  | "too_large"
  | "unsupported_type"
  | "unauthorized"
  | "not_found"
  | "expired"
  | "verify_failed"
  | "unknown";

export class UploadError extends Error {
  code: UploadErrorCode;
  status?: number;
  constructor(code: UploadErrorCode, message: string, status?: number) {
    super(message);
    this.name = "UploadError";
    this.code = code;
    this.status = status;
  }
}

function parseSupabaseError(status: number, responseText: string): UploadError {
  let body: { statusCode?: string; error?: string; message?: string } = {};
  try {
    body = JSON.parse(responseText);
  } catch {
    // non-JSON response
  }
  const rawMessage = body.message ?? body.error ?? responseText ?? "";
  const lower = rawMessage.toLowerCase();

  if (status === 413 || lower.includes("too large") || lower.includes("exceeded")) {
    return new UploadError("too_large", "Dosya çok büyük.", status);
  }
  if (status === 400 && (lower.includes("mime") || lower.includes("content-type"))) {
    return new UploadError("unsupported_type", "Desteklenmeyen dosya türü.", status);
  }
  if (status === 401 || status === 403 || lower.includes("policy") || lower.includes("unauthorized")) {
    return new UploadError("unauthorized", "Yetki hatası. Lütfen tekrar giriş yap.", status);
  }
  if (status === 404 || lower.includes("not found")) {
    return new UploadError("not_found", "Yükleme bağlantısı geçersiz, tekrar dene.", status);
  }
  if (lower.includes("expired") || lower.includes("signature")) {
    return new UploadError("expired", "Yükleme süresi doldu, tekrar dene.", status);
  }
  return new UploadError("unknown", rawMessage || `Yükleme başarısız (HTTP ${status}).`, status);
}

// M-013: XHR + blob() yolu RN üzerinde tüm dosyayı RAM'e yükler ve düşük
// belleğe sahip cihazlarda crash riski yaratır. 20 MB üstü dosyalarda
// FileSystem.uploadAsync ile streaming PUT kullan; progress event yine
// onProgress callback'i tetikler. (Eski eşik 50 MB idi; orta boy videolar
// da RAM baskısı yaratabildiğinden 20 MB'a çekildi.)
const STREAM_UPLOAD_THRESHOLD_BYTES = 20 * 1024 * 1024;

async function uploadViaFileSystem(
  uri: string,
  uploadUrl: string,
  contentType: string,
  onProgress?: (pct: number) => void,
): Promise<void> {
  try {
    const task = FileSystem.createUploadTask(
      uploadUrl,
      uri,
      {
        httpMethod: "PUT",
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: {
          "Content-Type": contentType,
        },
      },
      onProgress
        ? (event) => {
            if (event.totalBytesExpectedToSend > 0) {
              onProgress(event.totalBytesSent / event.totalBytesExpectedToSend);
            }
          }
        : undefined,
    );
    const result = await task.uploadAsync();
    if (!result) {
      throw new UploadError("unknown", "Yükleme yanıtı boş.");
    }
    if (result.status >= 200 && result.status < 300) {
      return;
    }
    throw parseSupabaseError(result.status, result.body ?? "");
  } catch (err) {
    if (err instanceof UploadError) throw err;
    if (err instanceof Error) {
      const lower = err.message.toLowerCase();
      if (lower.includes("network") || lower.includes("connection")) {
        throw new UploadError("network", "Ağ hatası.");
      }
      if (lower.includes("timeout")) {
        throw new UploadError("timeout", "Zaman aşımı.");
      }
      throw new UploadError("unknown", err.message);
    }
    throw new UploadError("unknown", "Bilinmeyen yükleme hatası.");
  }
}

function uploadViaXhr(
  uri: string,
  uploadUrl: string,
  contentType: string,
  onProgress?: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    fetch(uri)
      .then((r) => r.blob())
      .then((blob) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", uploadUrl);
        xhr.setRequestHeader("Content-Type", contentType);
        xhr.timeout = 120_000;

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && onProgress) {
            onProgress(event.loaded / event.total);
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(parseSupabaseError(xhr.status, xhr.responseText));
          }
        };
        xhr.onerror = () => reject(new UploadError("network", "Ağ hatası."));
        xhr.ontimeout = () => reject(new UploadError("timeout", "Zaman aşımı."));
        xhr.onabort = () => reject(new UploadError("network", "Yükleme iptal edildi."));

        xhr.send(blob);
      })
      .catch((err) => {
        reject(
          err instanceof UploadError
            ? err
            : new UploadError("unknown", err instanceof Error ? err.message : "Dosya okunamadı."),
        );
      });
  });
}

export async function uploadFile(
  uri: string,
  uploadUrl: string,
  contentType: string,
  onProgress?: (pct: number) => void,
  contentLength?: number,
): Promise<void> {
  // Eğer caller boyutu biliyorsa eşiğe göre seç; bilmiyorsa file:// URI'leri
  // FileSystem ile boyutunu öğrenip karar ver. Olası FileSystem hatasında
  // XHR yoluna düş (geriye dönük uyum).
  let size = contentLength;
  if (size == null && uri.startsWith("file://")) {
    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (info.exists && typeof info.size === "number") {
        size = info.size;
      }
    } catch {
      // Boyut alınamadıysa XHR fallback'ine düş.
    }
  }
  if (size != null && size >= STREAM_UPLOAD_THRESHOLD_BYTES) {
    return uploadViaFileSystem(uri, uploadUrl, contentType, onProgress);
  }
  return uploadViaXhr(uri, uploadUrl, contentType, onProgress);
}

export async function verifyUpload(bucket: string, storagePath: string): Promise<void> {
  const normalized = storagePath.startsWith(`${bucket}/`)
    ? storagePath.slice(bucket.length + 1)
    : storagePath;
  const parts = normalized.split("/");
  const fileName = parts.pop();
  if (!fileName) {
    throw new UploadError("verify_failed", "Geçersiz dosya yolu.");
  }
  const folder = parts.join("/");

  const { data, error } = await supabase.storage.from(bucket).list(folder, {
    limit: 1,
    search: fileName,
  });
  if (error) {
    throw new UploadError("verify_failed", error.message);
  }
  if (!data || data.length === 0) {
    throw new UploadError("not_found", "Dosya sunucuda bulunamadı.");
  }
}
