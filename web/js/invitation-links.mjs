const ORIGIN = "https://bizimanilarimiz.example.com";

/** Fragments stay in the client: no invitation API call or external redirect. */
export function parseInvitationLocation(value, now = Date.now()) {
  if (typeof value !== "string" || value.length > 2048 || value.trim() !== value) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.origin !== ORIGIN || url.username || url.password || url.port || url.search ||
    !["/invite", "/invite.html"].includes(url.pathname)) return null;
  const params = new URLSearchParams(url.hash.slice(1));
  if (params.getAll("code").length !== 1 || params.getAll("expires").length > 1 ||
    params.getAll("app").length > 1 || (params.has("app") && params.get("app") !== "preview") ||
    [...params.keys()].some((key) => key !== "code" && key !== "expires" && key !== "app")) return null;
  const code = params.get("code") ?? "";
  if (!/^[A-Z0-9]{10}$/.test(code)) return null;
  const rawExpiry = params.get("expires");
  const expiresAt = rawExpiry === null ? null : Number(rawExpiry);
  if (rawExpiry !== null && (!/^\d{13}$/.test(rawExpiry) || !Number.isSafeInteger(expiresAt))) return null;
  return expiresAt !== null && expiresAt <= now ? { status: "expired" }
    : { status: "valid", code, expiresAt, ...(params.has("app") ? { app: "preview" } : {}) };
}

export function buildOpenAppLink(invitation) {
  if (invitation.status !== "valid" || !/^[A-Z0-9]{10}$/.test(invitation.code)) throw new Error("Geçersiz davet.");
  const params = new URLSearchParams({ code: invitation.code });
  if (invitation.expiresAt !== null) params.set("expires", String(invitation.expiresAt));
  return `${invitation.app === "preview" ? "bizimanilarimiz-test" : "bizimanilarimiz"}://pairing#${params.toString()}`;
}
