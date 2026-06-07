// S-019: Inline script CSP 'unsafe-inline' bagimliligini kaldirmak icin
// dis kaynak olarak tasindi. Auth callback redirect (Supabase magic link
// donus URL'i) icin tum sorgu + hash parametrelerini koruyarak yonlendirir.
import { getAuthLandingRedirect } from "./auth-callback-utils.mjs";

const redirectTo = getAuthLandingRedirect(
  window.location.search,
  window.location.hash,
);
if (redirectTo) {
  window.location.replace(redirectTo);
}
