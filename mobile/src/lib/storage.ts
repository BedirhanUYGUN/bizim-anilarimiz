import { supabase } from "./supabase";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";

/**
 * Build a display URL for a Supabase storage object.
 * Tries the public URL first; callers should handle onError
 * and fall back to a signed URL via getSignedUrl() if needed.
 */
export function getPublicUrl(storagePath: string): string {
  if (!storagePath) return "";
  if (storagePath.startsWith("http")) return storagePath;
  return `${SUPABASE_URL}/storage/v1/object/public/${storagePath}`;
}

/**
 * Get a short-lived signed URL for a private storage object.
 * storagePath format: "bucket-name/path/to/file"
 * Returns null if signing fails.
 */
export async function getSignedUrl(storagePath: string): Promise<string | null> {
  if (!storagePath) return null;
  if (storagePath.startsWith("http")) return storagePath;

  const slashIdx = storagePath.indexOf("/");
  if (slashIdx === -1) return null;

  const bucket = storagePath.slice(0, slashIdx);
  const path = storagePath.slice(slashIdx + 1);

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, 3600);

  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
