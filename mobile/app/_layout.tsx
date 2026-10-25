import { useEffect, useRef } from "react";
import { Platform, AppState, type AppStateStatus } from "react-native";
import { Stack, router, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import type { Subscription } from "expo-notifications";
import * as Notifications from "expo-notifications";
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
import { ThemeProvider, useTheme } from "../src/context/ThemeContext";
import {
  registerIfAlreadyGranted,
  addNotificationResponseListener,
  addNotificationReceivedListener,
} from "../src/lib/notifications";
import { getNotificationRoute } from "../src/lib/notificationRouting";
import { captureException, installGlobalErrorHandlers } from "../src/lib/observability";
import { queryClient } from "../src/lib/queryClient";
import { DialogProvider } from "../src/components/ui/dialog/DialogProvider";
import { SheetProvider } from "../src/components/ui/sheet/SheetProvider";
import { ToastHost } from "../src/components/ui/toast/ToastHost";
import { ErrorBanner } from "../src/components/ErrorBanner";
import { usePrivateQueryLifecycle } from "../src/hooks/usePrivateQueryLifecycle";
import { useMemoryDraftBoundary } from "../src/hooks/useMemoryDraft";
import { CountdownWidgetSync } from "../src/components/CountdownWidgetSync";

SplashScreen.preventAutoHideAsync().catch(() => {
  /* ignore — splash may already be hidden */
});

function AppContent({ fontsReady }: { fontsReady: boolean }) {
  const { status, isAuthenticated } = useAuth();
  const { effectiveMode, colors } = useTheme();
  const responseListener = useRef<Subscription | null>(null);
  const pushRegistered = useRef(false);
  const splashHidden = useRef(false);
  const { refresh: refreshPrivate, error: privateRefreshError } = usePrivateQueryLifecycle();
  useMemoryDraftBoundary();
  // İşlenen bildirim identifier'ını tutar; cold-start + hot-start çift yönlendirmeyi önler.
  const coldStartHandled = useRef<string | null>(null);

  // Hide splash only when both fonts are ready AND auth hydration is complete.
  const authBooting = status === "idle" || status === "hydrating";
  useEffect(() => {
    if (fontsReady && !authBooting && !splashHidden.current) {
      splashHidden.current = true;
      SplashScreen.hideAsync().catch(() => {
        /* ignore — splash may already be hidden */
      });
    }
  }, [fontsReady, authBooting]);

  // Register for push when user is authenticated (once per login).
  // Skip during password recovery — user is mid-reset, not a normal login.
  useEffect(() => {
    if (isAuthenticated && status !== "recovering" && !pushRegistered.current) {
      pushRegistered.current = true;
      registerIfAlreadyGranted().catch((error) => {
        captureException(error, { area: "push-registration" });
        if (__DEV__) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(`Push notification setup failed: ${message}`);
        }
      });
    }
    if (!isAuthenticated) {
      pushRegistered.current = false;
    }
  }, [isAuthenticated, status]);

  useEffect(() => {
    const listener = addNotificationReceivedListener(() => { void refreshPrivate("notification"); });
    return () => listener?.remove();
  }, [refreshPrivate]);

  // Handle notification taps (navigate to relevant screen).
  // Cold-start: uygulama kapalıyken bildirime tıklanıp açılmışsa
  // getLastNotificationResponseAsync() ile ilk response'u yakala.
  // addNotificationResponseListener ile sıcak açılış da yakalanır.
  // Çift yönlendirmeyi önlemek için işlenen response identifier'ı ref'te tutulur.
  useEffect(() => {
    function handleNotificationResponse(response: Notifications.NotificationResponse) {
      // Her unique identifier tek sefer işlenir (cold-start + hot-start yarışı kapatılır).
      const identifier = response.notification.request.identifier;
      if (coldStartHandled.current === identifier) return;
      coldStartHandled.current = identifier;
      const data = response.notification.request.content.data as Record<string, string> | undefined;
      const targetRoute = getNotificationRoute(data);
      if (targetRoute) {
        router.push(targetRoute as Href);
      }
    }

    // Cold-start: uygulama kapalıyken bildirime tıklanıp açılma
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          handleNotificationResponse(response);
        }
      })
      .catch(() => {
        // Sessizce geç — bildirim izni yoksa veya API mevcut değilse
      });

    // Hot-start / ön planda bildirim yanıtı
    responseListener.current = addNotificationResponseListener((response) => {
      handleNotificationResponse(response);
    });

    return () => {
      responseListener.current?.remove();
    };
  }, []);

  return (
    <>
      <StatusBar style={effectiveMode === "dark" ? "light" : "dark"} />
      <CountdownWidgetSync />
      {isAuthenticated && privateRefreshError ? (
        <ErrorBanner message={privateRefreshError} onRetry={() => void refreshPrivate("manual")} />
      ) : null}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(protected)" />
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

  const fontsReady = fontsLoaded || Boolean(fontError);

  useEffect(() => {
    installGlobalErrorHandlers();
    if (fontError) {
      captureException(fontError, { area: "fonts" });
    }
  }, [fontError]);

  // Keep Android system navigation visible so safe-area insets can protect content.
  useEffect(() => {
    if (Platform.OS !== "android") return;

    async function applyNavigationBar() {
      try {
        // Let the OS reserve the navigation area instead of overlaying content.
        await NavigationBar.setVisibilityAsync("visible");
      } catch (error) {
        captureException(error, { area: "navigation-bar" });
      }
    }

    applyNavigationBar();

    // Re-apply when returning to the foreground.
    function handleAppStateChange(nextState: AppStateStatus) {
      if (nextState === "active") {
        applyNavigationBar();
      }
    }

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <QueryClientProvider client={queryClient}>
            <ThemeProvider>
              <SheetProvider>
                <AuthProvider>
                  <DialogProvider>
                    <AppContent fontsReady={fontsReady} />
                    <ToastHost />
                  </DialogProvider>
                </AuthProvider>
              </SheetProvider>
            </ThemeProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
