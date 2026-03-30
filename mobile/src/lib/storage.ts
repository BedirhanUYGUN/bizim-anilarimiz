const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";

export function getPublicUrl(storagePath: string): string {
  if (!storagePath) return "";
  if (storagePath.startsWith("http")) return storagePath;
  return `${SUPABASE_URL}/storage/v1/object/public/${storagePath}`;
}
