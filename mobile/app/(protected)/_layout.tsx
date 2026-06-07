import { Redirect, Stack } from "expo-router";

import { useAuth } from "../../src/context/AuthContext";

export default function ProtectedGroupLayout() {
  const { status } = useAuth();

  if (status === "hydrating" || status === "idle") {
    return null;
  }
  if (status === "unauthenticated" || status === "error") {
    return <Redirect href="/(auth)/auth" />;
  }
  if (status === "recovering") {
    return <Redirect href="/(auth)/reset-password" />;
  }
  // "authenticated" or "refreshing" — render protected stack
  return <Stack screenOptions={{ headerShown: false }} />;
}
