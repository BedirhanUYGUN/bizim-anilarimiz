import Constants from "expo-constants";
import { Platform } from "react-native";

import { api } from "../api/client";

type NotificationsModule = typeof import("expo-notifications");
type NotificationResponse = import("expo-notifications").NotificationResponse;
type Notification = import("expo-notifications").Notification;
type Subscription = import("expo-notifications").Subscription;

// Expo Go SDK 53+ artık remote push'u desteklemiyor; modülü import etmek bile
// load-time warning üretiyor. Bu yüzden Expo Go'da hiç yüklemiyoruz.
const isExpoGo = Constants.executionEnvironment === "storeClient";
const pushNotificationsEnabled =
  (process.env.EXPO_PUBLIC_PUSH_NOTIFICATIONS_ENABLED ?? "").trim().toLowerCase() === "true";

let cachedModule: NotificationsModule | null = null;

function getEasProjectId(): string | undefined {
  const envProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  if (envProjectId) return envProjectId;

  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId;
}

function loadNotifications(): NotificationsModule | null {
  if (!pushNotificationsEnabled) return null;
  if (isExpoGo) return null;
  if (cachedModule) return cachedModule;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  cachedModule = require("expo-notifications") as NotificationsModule;
  cachedModule.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  return cachedModule;
}

export async function registerForPushNotifications(): Promise<string | null> {
  const Notifications = loadNotifications();
  if (!Notifications) return null;

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") {
    return null;
  }

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Varsayılan",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  let token: string;
  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: getEasProjectId(),
    });
    token = tokenData.data;
  } catch (error) {
    if (__DEV__) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Push notification registration skipped: ${message}`);
    }
    return null;
  }

  try {
    await api.registerDevice({
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      app_version: "0.1.0",
    });
  } catch {
    // Don't block app startup
  }

  return token;
}

export function addNotificationResponseListener(
  callback: (response: NotificationResponse) => void,
): Subscription | null {
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  return Notifications.addNotificationResponseReceivedListener(callback);
}

export function addNotificationReceivedListener(
  callback: (notification: Notification) => void,
): Subscription | null {
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  return Notifications.addNotificationReceivedListener(callback);
}

export async function getExpoPushToken(): Promise<string | null> {
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return null;
    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: getEasProjectId(),
    });
    return tokenData.data;
  } catch {
    return null;
  }
}
