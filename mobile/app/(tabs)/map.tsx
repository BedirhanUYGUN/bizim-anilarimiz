import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";

import { api, ApiError } from "../../src/api/client";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { colors } from "../../src/constants/theme";
import type { MemoryMapPoint } from "../../src/types/api";

let MapView: React.ComponentType<any> | null = null;
let Marker: React.ComponentType<any> | null = null;
let Callout: React.ComponentType<any> | null = null;

try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
  Callout = maps.Callout;
} catch {
  // react-native-maps not installed yet
}

const ISTANBUL_REGION = {
  latitude: 41.0082,
  longitude: 28.9784,
  latitudeDelta: 0.1,
  longitudeDelta: 0.1,
};

export default function MapScreen() {
  const { focusLat, focusLng } = useLocalSearchParams<{ focusLat?: string; focusLng?: string }>();
  const [pins, setPins] = useState<MemoryMapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const mapRef = useRef<any>(null);
  const focusApplied = useRef(false);

  const loadPins = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.getMemoryMap();
      setPins(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Harita verileri yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPins();
  }, [loadPins]);

  // Request user location as fallback
  useEffect(() => {
    if (focusLat && focusLng) return;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        setUserLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      }
    })();
  }, [focusLat, focusLng]);

  // Calculate region: focus params > pins > user location > Istanbul
  function getRegion() {
    if (focusLat && focusLng) {
      return {
        latitude: parseFloat(focusLat),
        longitude: parseFloat(focusLng),
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      };
    }
    if (pins.length > 0) {
      const lats = pins.map((p) => p.latitude);
      const lngs = pins.map((p) => p.longitude);
      const minLat = Math.min(...lats);
      const maxLat = Math.max(...lats);
      const minLng = Math.min(...lngs);
      const maxLng = Math.max(...lngs);
      return {
        latitude: (minLat + maxLat) / 2,
        longitude: (minLng + maxLng) / 2,
        latitudeDelta: Math.max((maxLat - minLat) * 1.3, 0.02),
        longitudeDelta: Math.max((maxLng - minLng) * 1.3, 0.02),
      };
    }
    if (userLocation) {
      return { ...userLocation, latitudeDelta: 0.05, longitudeDelta: 0.05 };
    }
    return ISTANBUL_REGION;
  }

  // Animate to correct region when data loads
  useEffect(() => {
    if (!mapRef.current || loading) return;
    if (focusLat && focusLng && !focusApplied.current) {
      focusApplied.current = true;
      mapRef.current.animateToRegion(getRegion(), 500);
    } else if (!focusLat && pins.length > 0) {
      mapRef.current.animateToRegion(getRegion(), 500);
    }
  }, [pins, loading, focusLat, focusLng]);

  // Fallback when react-native-maps is not installed
  if (!MapView || !Marker || !Callout) {
    return (
      <View style={styles.screen}>
        <View style={styles.fallback}>
          <Ionicons name="map" size={48} color={colors.secondary} />
          <Text style={styles.fallbackTitle}>Anı Haritası</Text>
          <Text style={styles.fallbackText}>
            Harita kütüphanesi yüklü değil. Yüklemek için:
          </Text>
          <Text style={styles.codeText}>npx expo install react-native-maps</Text>
          {loading ? (
            <ActivityIndicator size="large" color={colors.primary} />
          ) : error ? (
            <ErrorBanner message={error} onRetry={loadPins} />
          ) : pins.length === 0 ? (
            <EmptyState
              icon="map-outline"
              title="Haritada henüz anı yok"
              description="Konumlu bir anı oluşturarak haritayı doldurun."
              actionLabel="Anı Oluştur"
              onAction={() => router.push("/create-memory")}
            />
          ) : (
            <>
              <Text style={styles.mutedText}>{pins.length} konumlu anı bulundu.</Text>
              {pins.map((pin) => (
                <View key={pin.memory_id} style={styles.pinRow}>
                  <Text style={styles.pinCaption}>
                    <Ionicons name="location" size={14} color={colors.primary} />{" "}
                    {pin.caption || "Anı"}
                  </Text>
                  <Text style={styles.pinCoord}>
                    {pin.latitude.toFixed(4)}, {pin.longitude.toFixed(4)}
                  </Text>
                </View>
              ))}
            </>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {error ? (
        <View style={styles.errorBannerContainer}>
          <ErrorBanner message={error} onRetry={loadPins} />
        </View>
      ) : null}
      {!error && !loading && pins.length === 0 ? (
        <View style={styles.emptyOverlay}>
          <EmptyState
            icon="map-outline"
            title="Haritada henüz anı yok"
            description="Konumlu bir anı oluşturarak haritayı doldurun."
            actionLabel="Anı Oluştur"
            onAction={() => router.push("/create-memory")}
          />
        </View>
      ) : (
        <MapView
          ref={mapRef}
          style={styles.map}
          initialRegion={getRegion()}
          showsUserLocation
          showsMyLocationButton
        >
          {pins.map((pin) => (
            <Marker
              key={pin.memory_id}
              coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
              pinColor={colors.primary}
            >
              <Callout onPress={() => router.push(`/memory-detail?id=${pin.memory_id}`)}>
                <View style={styles.callout}>
                  <Text style={styles.calloutTitle}>{pin.caption || "Ani"}</Text>
                  <Text style={styles.calloutDate}>
                    {new Date(pin.happened_at).toLocaleDateString()}
                  </Text>
                  <Text style={styles.calloutAction}>Detay &gt;</Text>
                </View>
              </Callout>
            </Marker>
          ))}
        </MapView>
      )}
      {loading ? (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : null}
      {!loading && !error && pins.length > 0 ? (
        <View style={styles.pinCount}>
          <Ionicons name="location" size={14} color={colors.text} />
          <Text style={styles.pinCountText}>{pins.length} anı</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  map: { flex: 1 },
  // Callout
  callout: { padding: 8, minWidth: 120 },
  calloutTitle: { color: colors.text, fontWeight: "700", fontSize: 14 },
  calloutDate: { color: colors.muted, fontSize: 12, marginTop: 2 },
  calloutAction: { color: colors.primary, fontWeight: "700", fontSize: 12, marginTop: 4 },
  // Pin count badge
  pinCount: {
    position: "absolute",
    top: 16,
    right: 16,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  pinCountText: { color: colors.text, fontWeight: "700", fontSize: 13 },
  // Loading overlay
  loadingOverlay: {
    position: "absolute",
    top: 16,
    left: 16,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  // Error banner on map
  errorBannerContainer: {
    padding: 16,
  },
  // Empty overlay on map
  emptyOverlay: {
    flex: 1,
    justifyContent: "center",
  },
  mutedText: { color: colors.muted },
  // Fallback
  fallback: {
    flex: 1,
    padding: 24,
    gap: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  fallbackTitle: {
    color: colors.secondary,
    fontSize: 24,
    fontWeight: "800",
  },
  fallbackText: {
    color: colors.muted,
    textAlign: "center",
    lineHeight: 22,
  },
  codeText: {
    fontFamily: "monospace",
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.secondary,
    fontSize: 13,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pinRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pinCaption: { color: colors.text, fontWeight: "600" },
  pinCoord: { color: colors.muted, fontSize: 12 },
});
