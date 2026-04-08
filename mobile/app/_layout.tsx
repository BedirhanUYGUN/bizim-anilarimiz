import { useEffect, useRef } from "react";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import type { Subscription } from "expo-notifications";

import { AuthProvider, useAuth } from "../src/context/AuthContext";
import {
  registerForPushNotifications,
  addNotificationResponseListener,
} from "../src/lib/notifications";

function AppContent() {
  const { session } = useAuth();
  const responseListener = useRef<Subscription | null>(null);
  const pushRegistered = useRef(false);

  // Register for push when user is authenticated (once per login)
  useEffect(() => {
    if (session && !pushRegistered.current) {
      pushRegistered.current = true;
      registerForPushNotifications();
    }
    if (!session) {
      pushRegistered.current = false;
    }
  }, [session]);

  // Handle notification taps (navigate to relevant screen)
  useEffect(() => {
    responseListener.current = addNotificationResponseListener((response) => {
      const data = response.notification.request.content.data as Record<string, string> | undefined;
      if (data?.type === "think_of_you") {
        router.push("/(tabs)/dashboard");
      }
    });

    return () => {
      responseListener.current?.remove();
    };
  }, []);

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="auth" />
        <Stack.Screen name="pairing" />
        <Stack.Screen name="create-memory" />
        <Stack.Screen name="special-dates" />
        <Stack.Screen name="capsules" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="memory-detail" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </GestureHandlerRootView>
  );
}
