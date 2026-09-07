/**
 * E-posta baglantilarindaki tek kullanimlik token'i cozer.
 *
 * Baglantilar `https://.../reset-password.html?token=...` bicimindedir.
 * Token'in fragment'ta (#) gelmesi de kabul edilir: bazi e-posta istemcileri
 * ve yonlendiriciler sorgu dizesini fragment'a tasiyabiliyor.
 */
export function parseAuthCallback(search = "", hash = "") {
  const normalizedSearch = search.startsWith("?") ? search.slice(1) : search;
  const normalizedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const searchParams = new URLSearchParams(normalizedSearch);
  const hashParams = new URLSearchParams(normalizedHash);

  return {
    token: searchParams.get("token") || hashParams.get("token"),
    error: searchParams.get("error") || hashParams.get("error"),
  };
}

export function hasAuthCallback(search = "", hash = "") {
  const parsed = parseAuthCallback(search, hash);
  return Boolean(parsed.token || parsed.error);
}
