import * as FileSystem from "expo-file-system/legacy";
import { api } from "../api/client";
import { compressImage } from "./imageCompression";
import { retryWithBackoff } from "./retry";
import { UploadError, uploadFile } from "./upload";
import type { SubmissionAsset } from "./memorySubmission";

/** Native file uploads keep binary bytes outside the JS heap. */
export async function uploadMemoryAsset(asset: SubmissionAsset, getScope: () => string | null, progress: (message: string) => void) {
  const scope = getScope();
  function assertScope() { if (!scope || getScope() !== scope) throw new Error("Oturum veya partner değişti."); }
  assertScope();
  progress(`${asset.fileName} hazırlanıyor…`);
  let uri = asset.uri; let mimeType = asset.mimeType; let name = asset.fileName;
  if (asset.type === "photo") {
    const compressed = await compressImage(uri, mimeType);
    assertScope(); uri = compressed.uri;
    if (compressed.mimeType !== mimeType) {
      mimeType = compressed.mimeType;
      name = name.replace(/\.[^.]+$/, "") + (mimeType === "image/png" ? ".png" : ".jpg");
    }
  }
  const info = await FileSystem.getInfoAsync(uri);
  assertScope();
  if (!info.exists) throw new Error("Taslak dosyası cihazda bulunamadı.");
  const size = typeof info.size === "number" ? info.size : asset.fileSize ?? 0;
  const presign = await api.createUploadPresign({ file_name: name, content_type: mimeType, folder: "memories", content_length: size });
  assertScope();
  await retryWithBackoff(() => {
    assertScope();
    return uploadFile(uri, presign.upload_url, mimeType, (value) => {
      if (getScope() === scope) progress(`${asset.fileName} · %${Math.round(value * 100)}`);
    }, size);
  }, { maxAttempts: 3, shouldRetry: (error) => error instanceof UploadError &&
    (error.code === "network" || error.code === "timeout") && getScope() === scope });
  assertScope();
  return { storage_path: presign.storage_path, media_type: asset.type };
}
