export function parseAuthCallback(search = "", hash = "") {
  const normalizedSearch = search.startsWith("?") ? search.slice(1) : search;
  const normalizedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const searchParams = new URLSearchParams(normalizedSearch);
  const hashParams = new URLSearchParams(normalizedHash);

  return {
    type: searchParams.get("type") || hashParams.get("type"),
    code: searchParams.get("code") || hashParams.get("code"),
    accessToken: searchParams.get("access_token") || hashParams.get("access_token"),
    refreshToken: searchParams.get("refresh_token") || hashParams.get("refresh_token"),
    error: searchParams.get("error") || hashParams.get("error"),
    errorCode: searchParams.get("error_code") || hashParams.get("error_code"),
    errorDescription: searchParams.get("error_description") || hashParams.get("error_description"),
  };
}

export function hasAuthCallback(search = "", hash = "") {
  const parsed = parseAuthCallback(search, hash);
  return Boolean(
    parsed.type ||
      parsed.code ||
      parsed.accessToken ||
      parsed.refreshToken ||
      parsed.error ||
      parsed.errorCode ||
      parsed.errorDescription,
  );
}

export function getAuthLandingRedirect(search = "", hash = "") {
  if (!hasAuthCallback(search, hash)) return null;

  const parsed = parseAuthCallback(search, hash);
  const suffix = `${search || ""}${hash || ""}`;
  if (parsed.type === "recovery") {
    return `/reset-password${suffix}`;
  }

  return `/auth-confirm${suffix}`;
}
