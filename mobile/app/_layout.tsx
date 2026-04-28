import { useEffect, useRef } from "react";
import { Platform, AppState, type AppStateStatus } from "react-native";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import type { Subscription } from "expo-notifications";
import * as NavigationBar from "expo-navigation-bar";
import {
  Fraunces_400Regular,
  Fraunces_400Regular_Italic,
  Fraunces_600SemiBold,
} from "@expo-google-fonts/fraunces";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
} from "@expo-google-fonts/inter";

import { AuthProvider, useAuth } from "../src/context/AuthContext";
import {
  registerForPushNotifications,
  addNotificationResponseListener,
} from "../src/lib/notifications";
import { DialogProvider } from "../src/components/ui/dialog/DialogProvider";
import { SheetProvider } from "../src/components/ui/sheet/SheetProvider";
import { ToastHost } from "../src/components/ui/toast/ToastHost";

SplashScreen.preventAutoHideAsync().catch(() => {
  /* ignore — splash may already be hidden */
});

function AppContent() {
  const { session, passwordRecoveryMode } = useAuth();
  const responseListener = useRef<Subscription | null>(null);
  const pushRegistered = useRef(false);

  useEffect(() => {
    if (passwordRecoveryMode) {
      router.replace("/reset-password");
    }
  }, [passwordRecoveryMode]);

  // Register for push when user is authenticated (once per login).
  // Skip during password recovery — user is mid-reset, not a normal login.
  useEffect(() => {
    if (session && !passwordRecoveryMode && !pushRegistered.current) {
      pushRegistered.current = true;
      registerForPushNotifications();
    }
    if (!session) {
      pushRegistered.current = false;
    }
  }, [session, passwordRecoveryMode]);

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
        <Stack.Screen name="forgot-password" />
        <Stack.Screen name="reset-password" />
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
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_400Regular,
    Fraunces_400Regular_Italic,
    Fraunces_600SemiBold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });

  const uiReady = fontsLoaded || Boolean(fontError);

  useEffect(() => {
    if (uiReady) {
      SplashScreen.hideAsync().catch(() => {
        /* ignore — splash may already be hidden */
      });
    }
  }, [uiReady]);

  // Android sticky-immersive: sistem nav bar gizli, alttan kaydırınca geçici overlay olarak görünür.
  useEffect(() => {
    if (Platform.OS !== "android") return;

    async function applyImmersive() {
      try {
        await NavigationBar.setBehaviorAsync("overlay-swipe");
        await NavigationBar.setVisibilityAsync("hidden");
        await NavigationBar.setPositionAsync("absolute");
        await NavigationBar.setBackgroundColorAsync("#00000000");
      } catch {
        /* OEM/API uyumsuzluğu — sessiz fallback */
      }
    }

    applyImmersive();

    // Uygulama foreground'a döndüğünde nav bar gizliliğini yeniden uygula.
    function handleAppStateChange(nextState: AppStateStatus) {
      if (nextState === "active") {
        applyImmersive();
      }
    }

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SheetProvider>
        <AuthProvider>
          <DialogProvider>
            {uiReady ? <AppContent /> : null}
            <ToastHost />
          </DialogProvider>
        </AuthProvider>
      </SheetProvider>
    </GestureHandlerRootView>
  );
}
