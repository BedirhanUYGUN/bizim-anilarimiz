export const INVITATION_WEB_ORIGIN = "https://bizimanilarimiz.example.com";
const APP_SCHEMES = new Set(["bizimanilarimiz:", "bizimanilarimiz-test:"]);
const INVITATION_CODE = /^[A-Z0-9]{10}$/;

export type InvitationLink =
  | { status: "valid"; code: string; expiresAt: number | null }
  | { status: "expired" };

function readUrl(value: string): URL | null {
  if (value.length > 2048 || value !== value.trim()) return null;
  try {
    const url = new URL(value);
    return url.username || url.password || url.port ? null : url;
  } catch {
    return null;
  }
}

function trustedRoute(url: URL, route: string): boolean {
  if (url.origin === INVITATION_WEB_ORIGIN) return url.pathname === `/${route}.html` || url.pathname === `/${route}`;
  return APP_SCHEMES.has(url.protocol) && (
    (url.hostname === route && (url.pathname === "" || url.pathname === "/")) ||
    (url.hostname === "" && url.pathname === `/${route}`)
  );
}

export function isInvitationCode(code: string): boolean {
  return typeof code === "string" && INVITATION_CODE.test(code);
}

export function shouldCheckInvitation(
  state: { code: string | null; expiresAt: number; active: boolean; paired: boolean },
  now = Date.now(),
): boolean {
  return state.active && !state.paired && isInvitationCode(state.code ?? "") && state.expiresAt > now;
}

export function parseInvitationLink(value: string, now = Date.now()): InvitationLink | null {
  const url = readUrl(value);
  if (!url || url.search || !(url.origin === INVITATION_WEB_ORIGIN
    ? (url.pathname === "/invite.html" || url.pathname === "/invite") : trustedRoute(url, "pairing"))) return null;
  const params = new URLSearchParams(url.hash.slice(1));
  if (params.getAll("code").length !== 1 || params.getAll("expires").length > 1) return null;
  const channel = params.get("app");
  if (params.getAll("app").length > 1 || (channel !== null && (url.origin !== INVITATION_WEB_ORIGIN || channel !== "preview"))) return null;
  if (Array.from(params.keys()).some((key) => key !== "code" && key !== "expires" && key !== "app")) return null;
  const code = params.get("code") ?? "";
  if (!isInvitationCode(code)) return null;
  const rawExpiry = params.get("expires");
  const expiresAt = rawExpiry === null ? null : Number(rawExpiry);
  if (rawExpiry !== null && (!/^\d{13}$/.test(rawExpiry) || !Number.isSafeInteger(expiresAt))) return null;
  if (expiresAt !== null && expiresAt <= now) return { status: "expired" };
  return { status: "valid", code, expiresAt };
}

export function buildInvitationLink(code: string, expiresAt?: number | null): string {
  if (!isInvitationCode(code)) throw new Error("Davet kodu 10 harf veya rakam olmalı.");
  const params = new URLSearchParams({ code });
  if (process.env.EXPO_PUBLIC_APP_VARIANT === "preview") params.set("app", "preview");
  if (expiresAt != null) {
    if (!Number.isSafeInteger(expiresAt) || expiresAt < 1_000_000_000_000) throw new Error("Davet süresi geçersiz.");
    params.set("expires", String(expiresAt));
  }
  return `${INVITATION_WEB_ORIGIN}/invite.html#${params.toString()}`;
}

export function parseAccountLink(value: string): { kind: "reset-password" | "verify-email"; token: string } | null {
  const url = readUrl(value);
  if (!url) return null;
  const kind = trustedRoute(url, "reset-password") ? "reset-password"
    : trustedRoute(url, "verify-email") ? "verify-email" : null;
  if (!kind) return null;
  const query = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const tokens = [...query.getAll("token"), ...fragment.getAll("token")];
  if (tokens.length !== 1 || !/^[A-Za-z0-9_-]{1,512}$/.test(tokens[0])) return null;
  if ([...query.keys(), ...fragment.keys()].some((key) => key !== "token")) return null;
  return { kind, token: tokens[0] };
}
