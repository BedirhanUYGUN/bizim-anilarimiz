import { useEffect, useRef } from "react";
import { Redirect, Stack, useSegments } from "expo-router";

import { useAuth } from "../../src/context/AuthContext";

export default function ProtectedGroupLayout() {
  const { status, pendingInvite, invitationReady } = useAuth();
  const routedIntent = useRef<string | null>(null);
  const segments = useSegments();
  const intent = pendingInvite ? `${pendingInvite.code}:${pendingInvite.receivedAt}` : null;
  const onPairing = segments.some((segment) => segment === "pairing");
  useEffect(() => {
    if (!intent) routedIntent.current = null;
    else if (onPairing) routedIntent.current = intent;
  }, [intent, onPairing]);

  if (status === "hydrating" || status === "idle") {
    return null;
  }
  if (status === "unauthenticated" || status === "error") {
    return <Redirect href="/(auth)/auth" />;
  }
  if (status === "recovering") {
    return <Redirect href="/(auth)/reset-password" />;
  }
  if (!invitationReady) return null;
  if (intent && routedIntent.current !== intent && !onPairing) return <Redirect href="/(protected)/pairing" />;
  // "authenticated" or "refreshing" — render protected stack
  return <Stack screenOptions={{ headerShown: false }} />;
}
