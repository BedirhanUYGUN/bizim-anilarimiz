import { ApiError } from "../api/client";

/**
 * Extracts a human-readable error message from an ApiError or generic Error.
 * Returns null if err is null/undefined.
 */
export function extractDetail(err: Error | null | undefined): string | null {
  if (!err) return null;
  return err instanceof ApiError ? err.detail : err.message;
}
