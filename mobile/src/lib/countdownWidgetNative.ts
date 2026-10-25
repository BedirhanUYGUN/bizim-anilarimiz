import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { createCountdownWidgetController, type CountdownWidgetBridge } from "./countdownWidget";

function optionalBridge(): CountdownWidgetBridge | null {
  if (Platform.OS !== "android") return null;
  try { return requireOptionalNativeModule<CountdownWidgetBridge>("DarlingCountdownWidget"); }
  catch { return null; }
}

export const countdownWidget = createCountdownWidgetController({
  native: optionalBridge(),
  preferences: AsyncStorage,
});

export function countdownWidgetTimeZone(candidate?: string): string {
  if (candidate) {
    try { new Intl.DateTimeFormat("en", { timeZone: candidate }).format(); return candidate; }
    catch { /* Fall back to the device zone without a network request. */ }
  }
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; }
  catch { return "UTC"; }
}
