import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/context/AuthContext";

export default function AuthGroupLayout() {
  const { status, pendingInvite, invitationReady } = useAuth();

  if (status === "hydrating" || status === "idle") {
    return null;
  }
  if (status === "authenticated") {
    if (!invitationReady) return null;
    return <Redirect href={pendingInvite ? "/(protected)/pairing" : "/(protected)/(tabs)/feed"} />;
  }
  // "recovering": reset-password lives under (auth), so no redirect needed.
  // "unauthenticated", "error": show auth screens.
  return <Stack screenOptions={{ headerShown: false }} />;
}
