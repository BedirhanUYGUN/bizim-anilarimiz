import { Redirect } from "expo-router";

import { useAuth } from "../src/context/AuthContext";

/**
 * Root index — immediately redirects based on auth status.
 * Route guards in (auth)/_layout.tsx and (protected)/_layout.tsx
 * handle all subsequent navigation decisions.
 */
export default function IndexScreen() {
  const { status, isAuthenticated, isBooting, invitationReady, pendingInvite } = useAuth();

  // While auth is hydrating, stay put — splash screen covers the app.
  if (isBooting || !invitationReady) {
    return null;
  }
  if (status === "recovering") return <Redirect href="/(auth)/reset-password" />;

  if (isAuthenticated) {
    return <Redirect href={pendingInvite ? "/(protected)/pairing" : "/(protected)/(tabs)/feed"} />;
  }

  return <Redirect href="/(auth)/auth" />;
}
