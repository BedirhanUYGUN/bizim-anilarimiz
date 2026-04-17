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

export function uploadFile(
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
