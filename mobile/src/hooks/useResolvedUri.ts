import { useCallback, useEffect, useState } from "react";

import { getPublicUrl, getSignedUrl } from "../lib/storage";

/**
 * Resolves a Supabase storage path to a displayable image URI.
 * Tries public URL first, falls back to signed URL if public fails.
 */
export function useResolvedUri(storagePath: string | null): {
  uri: string | null;
  onError: () => void;
} {
  const publicUri = storagePath ? getPublicUrl(storagePath) : null;
  const [resolvedUri, setResolvedUri] = useState<string | null>(
    publicUri?.startsWith("http") ? publicUri : null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!storagePath || resolvedUri) return;
    let cancelled = false;
    getSignedUrl(storagePath).then((url) => {
      if (!cancelled && url) setResolvedUri(url);
    });
    return () => { cancelled = true; };
  }, [storagePath, resolvedUri]);

  const onError = useCallback(() => {
    if (failed || !storagePath) return;
    setFailed(true);
    getSignedUrl(storagePath).then((url) => {
      if (url) {
        setFailed(false);
        setResolvedUri(url);
      }
    });
  }, [failed, storagePath]);

  const uri = resolvedUri && !failed ? resolvedUri : null;

  return { uri, onError };
}
