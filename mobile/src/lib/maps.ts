import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * Android'de harita Google anahtarı ister; anahtarsız derlemede MapView hiç
 * oluşturulmaz. iOS Apple haritasını, Expo Go kendi anahtarını kullanır.
 */
export const mapsConfigured =
  Platform.OS !== "android" ||
  Constants.executionEnvironment === "storeClient" ||
  Constants.expoConfig?.extra?.googleMapsConfigured === true;
