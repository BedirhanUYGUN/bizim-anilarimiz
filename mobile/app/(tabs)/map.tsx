import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { api } from "../../src/api/client";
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
  const [pins, setPins] = useState<MemoryMapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    loadPins();
  }, []);

  async function loadPins() {
    try {
      setLoading(true);
      setError("");
      const data = await api.getMemoryMap();
      setPins(data);
    } catch {
      setError("Harita verileri yuklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  // Calculate region from pins or use default
  function getRegion() {
    if (pins.length === 0) return ISTANBUL_REGION;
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

  // Fallback when react-native-maps is not installed
  if (!MapView || !Marker || !Callout) {
    return (
      <View style={styles.screen}>
        <View style={styles.fallback}>
          <Text style={styles.fallbackTitle}>Ani Haritasi</Text>
          <Text style={styles.fallbackText}>
            Harita kutuphanesi yuklu degil. Yuklemek icin:
          </Text>
          <Text style={styles.codeText}>npx expo install react-native-maps</Text>
          {loading ? (
            <Text style={styles.mutedText}>Veriler yukleniyor...</Text>
          ) : error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : (
            <Text style={styles.mutedText}>{pins.length} konumlu ani bulundu.</Text>
          )}
          {pins.map((pin) => (
            <View key={pin.memory_id} style={styles.pinRow}>
              <Text style={styles.pinCaption}>{pin.caption || "Ani"}</Text>
              <Text style={styles.pinCoord}>
                {pin.latitude.toFixed(4)}, {pin.longitude.toFixed(4)}
              </Text>
            </View>
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      <MapView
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
            <Callout>
              <View style={styles.callout}>
                <Text style={styles.calloutTitle}>{pin.caption || "Ani"}</Text>
                <Text style={styles.calloutDate}>
                  {new Date(pin.happened_at).toLocaleDateString()}
                </Text>
              </View>
            </Callout>
          </Marker>
        ))}
      </MapView>
      {loading ? (
        <View style={styles.loadingOverlay}>
          <Text style={styles.mutedText}>Yukleniyor...</Text>
        </View>
      ) : null}
      <View style={styles.pinCount}>
        <Text style={styles.pinCountText}>{pins.length} ani</Text>
      </View>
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
  // Error
  errorBanner: {
    backgroundColor: "#fef2f2",
    padding: 10,
    alignItems: "center",
  },
  errorText: { color: colors.primary, fontWeight: "600" },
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
