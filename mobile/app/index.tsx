import { Redirect } from "expo-router";

import { useAuth } from "../src/context/AuthContext";

/**
 * Root index — immediately redirects based on auth status.
 * Route guards in (auth)/_layout.tsx and (protected)/_layout.tsx
 * handle all subsequent navigation decisions.
 */
export default function IndexScreen() {
  const { isAuthenticated, isBooting } = useAuth();

  // While auth is hydrating, stay put — splash screen covers the app.
  if (isBooting) {
    return null;
  }

  if (isAuthenticated) {
    return <Redirect href="/(protected)/(tabs)/feed" />;
  }

  return <Redirect href="/(auth)/auth" />;
}
