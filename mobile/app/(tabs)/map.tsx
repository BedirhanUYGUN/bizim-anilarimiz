import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";

import { api, ApiError } from "../../src/api/client";
import { AnimatedPressable } from "../../src/components/AnimatedPressable";
import { EmptyState } from "../../src/components/EmptyState";
import { ErrorBanner } from "../../src/components/ErrorBanner";
import { colors } from "../../src/constants/theme";
import type { MemoryMapPoint } from "../../src/types/api";

let MapView: React.ComponentType<any> | null = null;
let Marker: React.ComponentType<any> | null = null;

try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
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
  const tabBarHeight = useBottomTabBarHeight();
  const { focusLat, focusLng } = useLocalSearchParams<{ focusLat?: string; focusLng?: string }>();
  const [pins, setPins] = useState<MemoryMapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [selectedPin, setSelectedPin] = useState<MemoryMapPoint | null>(null);
  const mapRef = useRef<any>(null);
  const focusApplied = useRef(false);
  const slideAnim = useRef(new Animated.Value(200)).current;

  const showBottomCard = useCallback((pin: MemoryMapPoint) => {
    setSelectedPin(pin);
    slideAnim.setValue(200);
    Animated.spring(slideAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 80,
      friction: 12,
    }).start();
  }, [slideAnim]);

  const hideBottomCard = useCallback(() => {
    Animated.timing(slideAnim, {
      toValue: 200,
      duration: 200,
      useNativeDriver: true,
    }).start(() => setSelectedPin(null));
  }, [slideAnim]);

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
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted") {
          const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          setUserLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
        }
      } catch {
        // Location services disabled or unavailable — silently fall back to default region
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
  if (!MapView || !Marker) {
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
          onPress={() => { if (selectedPin) hideBottomCard(); }}
        >
          {pins.map((pin) => (
            <Marker
              key={pin.memory_id}
              coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
              pinColor={selectedPin?.memory_id === pin.memory_id ? colors.secondary : colors.primary}
              onPress={() => showBottomCard(pin)}
            />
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
      {selectedPin ? (
        <Animated.View
          style={[
            styles.bottomCard,
            { bottom: tabBarHeight, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View style={styles.bottomCardHandle} />
          <View style={styles.bottomCardHeader}>
            <View style={styles.bottomCardInfo}>
              <Text style={styles.bottomCardTitle} numberOfLines={2}>
                {selectedPin.caption || "Anı"}
              </Text>
              <View style={styles.bottomCardMeta}>
                <Ionicons name="calendar-outline" size={14} color={colors.muted} />
                <Text style={styles.bottomCardDate}>
                  {new Date(selectedPin.happened_at).toLocaleDateString("tr-TR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </Text>
              </View>
              <View style={styles.bottomCardMeta}>
                <Ionicons name="location-outline" size={14} color={colors.muted} />
                <Text style={styles.bottomCardCoord}>
                  {selectedPin.latitude.toFixed(4)}, {selectedPin.longitude.toFixed(4)}
                </Text>
              </View>
            </View>
            <AnimatedPressable
              style={styles.bottomCardClose}
              onPress={hideBottomCard}
              hitSlop={12}
            >
              <Ionicons name="close" size={20} color={colors.muted} />
            </AnimatedPressable>
          </View>
          <AnimatedPressable
            style={styles.bottomCardButton}
            onPress={() => {
              hideBottomCard();
              router.push(`/memory-detail?id=${selectedPin.memory_id}`);
            }}
          >
            <Ionicons name="eye-outline" size={18} color="#fff" />
            <Text style={styles.bottomCardButtonText}>Anıyı Görüntüle</Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  map: { flex: 1 },
  // Bottom card
  bottomCard: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 32,
    gap: 14,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 16,
  },
  bottomCardHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: "center",
  },
  bottomCardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  bottomCardInfo: {
    flex: 1,
    gap: 6,
  },
  bottomCardTitle: {
    color: colors.text,
    fontWeight: "700",
    fontSize: 18,
  },
  bottomCardMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  bottomCardDate: {
    color: colors.muted,
    fontSize: 13,
  },
  bottomCardCoord: {
    color: colors.muted,
    fontSize: 12,
  },
  bottomCardClose: {
    padding: 4,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  bottomCardButton: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  bottomCardButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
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
