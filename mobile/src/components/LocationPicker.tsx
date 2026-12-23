import { useCallback, useRef, useState } from "react";
import {
  Modal,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";

import type { Palette } from "../constants/theme";
import { useTheme, useThemedStyles } from "../context/ThemeContext";
import { mapsConfigured } from "../lib/maps";
import { AnimatedPressable } from "./AnimatedPressable";

let MapView: React.ComponentType<any> | null = null;
let Marker: React.ComponentType<any> | null = null;

try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
} catch {
  // react-native-maps not available
}

type Coordinate = {
  latitude: number;
  longitude: number;
};

type Region = Coordinate & {
  latitudeDelta: number;
  longitudeDelta: number;
};

type Props = {
  value: Coordinate | null;
  onChange: (coord: Coordinate | null) => void;
};

const ISTANBUL_REGION: Region = {
  latitude: 41.0082,
  longitude: 28.9784,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

export function LocationPicker({ value, onChange }: Props) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  const [centerCoord, setCenterCoord] = useState<Coordinate>(
    value ?? { latitude: ISTANBUL_REGION.latitude, longitude: ISTANBUL_REGION.longitude },
  );
  const mapRef = useRef<any>(null);

  const handleOpen = useCallback(() => {
    setCenterCoord(
      value ?? { latitude: ISTANBUL_REGION.latitude, longitude: ISTANBUL_REGION.longitude },
    );
    setVisible(true);
  }, [value]);

  const handleConfirm = useCallback(() => {
    onChange(centerCoord);
    setVisible(false);
  }, [centerCoord, onChange]);

  const handleRemove = useCallback(() => {
    onChange(null);
  }, [onChange]);

  const handleRegionChange = useCallback((region: Region) => {
    setCenterCoord({ latitude: region.latitude, longitude: region.longitude });
  }, []);

  const initialRegion: Region = value
    ? { ...value, latitudeDelta: 0.02, longitudeDelta: 0.02 }
    : ISTANBUL_REGION;

  // Harita yokken yeni konum seçilemez; kayıtlı konum görünür ve kaldırılabilir.
  if (!mapsConfigured || !MapView || !Marker) {
    return (
      <View style={styles.fallback}>
        <Ionicons name="map-outline" size={20} color={colors.muted} />
        <Text style={styles.fallbackText}>
          {value ? `Kayıtlı konum: ${value.latitude.toFixed(4)}, ${value.longitude.toFixed(4)}. ` : ""}
          {mapsConfigured
            ? "Harita kütüphanesi yüklü değil. Konum eklemek için react-native-maps gerekli."
            : "Harita bu sürümde kapalı, haritadan konum seçilemez."}
        </Text>
        {value ? (
          <AnimatedPressable
            onPress={handleRemove}
            style={[styles.previewButton, styles.fallbackRemove]}
            accessibilityRole="button"
            accessibilityLabel="Konumu kaldır"
          >
            <Text style={styles.previewButtonLabel}>Kaldır</Text>
          </AnimatedPressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {value ? (
        <View style={styles.previewContainer}>
          <MapView
            style={styles.previewMap}
            initialRegion={{ ...value, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
            scrollEnabled={false}
            zoomEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
          >
            <Marker coordinate={value} pinColor={colors.primary} />
          </MapView>
          <View style={styles.previewOverlay}>
            <Text style={styles.coordText}>
              {value.latitude.toFixed(4)}, {value.longitude.toFixed(4)}
            </Text>
            <View style={styles.previewActions}>
              <AnimatedPressable onPress={handleOpen} style={styles.previewButton}>
                <Ionicons name="create-outline" size={16} color={colors.primary} />
                <Text style={styles.previewButtonLabel}>Değiştir</Text>
              </AnimatedPressable>
              <AnimatedPressable onPress={handleRemove} style={styles.previewButton}>
                <Ionicons name="trash-outline" size={16} color={colors.primary} />
                <Text style={styles.previewButtonLabel}>Kaldır</Text>
              </AnimatedPressable>
            </View>
          </View>
        </View>
      ) : (
        <AnimatedPressable onPress={handleOpen} style={styles.addButton}>
          <Ionicons name="location-outline" size={20} color={colors.primary} />
          <Text style={styles.addLabel}>Konum Ekle</Text>
        </AnimatedPressable>
      )}

      <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={styles.modalContainer} edges={["top", "bottom"]}>
          <View style={styles.modalHeader}>
            <AnimatedPressable onPress={() => setVisible(false)} style={styles.modalHeaderButton}>
              <Text style={styles.cancelText}>İptal</Text>
            </AnimatedPressable>
            <Text style={styles.modalTitle}>Konum Seç</Text>
            <AnimatedPressable onPress={handleConfirm} style={styles.modalHeaderButton}>
              <Text style={styles.confirmText}>Onayla</Text>
            </AnimatedPressable>
          </View>

          <Text style={styles.hint}>Haritayı kaydırarak konumu ayarlayın</Text>

          <View style={styles.mapWrapper}>
            <MapView
              ref={mapRef}
              style={styles.fullMap}
              initialRegion={initialRegion}
              onRegionChangeComplete={handleRegionChange}
              showsUserLocation
              showsMyLocationButton
            />

            {/* Fixed center pin — stays in the middle while user pans */}
            <View style={styles.centerPin} pointerEvents="none">
              <Ionicons name="location" size={40} color={colors.primary} />
              <View style={styles.pinDot} />
            </View>
          </View>

          <View style={styles.coordBar}>
            <Ionicons name="location" size={16} color={colors.primary} />
            <Text style={styles.coordBarText}>
              {centerCoord.latitude.toFixed(4)}, {centerCoord.longitude.toFixed(4)}
            </Text>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
  container: {},
  // Add button
  addButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderStyle: "dashed",
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  addLabel: {
    color: colors.primary,
    fontWeight: "700",
  },
  // Preview
  previewContainer: {
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewMap: {
    height: 140,
  },
  previewOverlay: {
    backgroundColor: colors.surface,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  coordText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
  },
  previewActions: {
    flexDirection: "row",
    gap: 12,
  },
  previewButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  previewButtonLabel: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 13,
  },
  // Modal
  modalContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  modalHeaderButton: {
    minWidth: 60,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text,
  },
  cancelText: {
    color: colors.muted,
    fontWeight: "600",
    fontSize: 15,
  },
  confirmText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: 15,
    textAlign: "right",
  },
  hint: {
    textAlign: "center",
    color: colors.muted,
    fontSize: 13,
    paddingVertical: 8,
    backgroundColor: colors.surface,
  },
  // Map with center pin
  mapWrapper: {
    flex: 1,
    position: "relative",
  },
  fullMap: {
    flex: 1,
  },
  centerPin: {
    position: "absolute",
    top: "50%",
    left: "50%",
    marginLeft: -20,
    marginTop: -40,
    alignItems: "center",
  },
  pinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.primary,
    marginTop: -10,
  },
  coordBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  coordBarText: {
    color: colors.text,
    fontWeight: "600",
    fontSize: 14,
  },
  // Fallback
  fallback: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  fallbackText: {
    color: colors.muted,
    fontSize: 13,
    flex: 1,
  },
  fallbackRemove: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
  },
  });
};
