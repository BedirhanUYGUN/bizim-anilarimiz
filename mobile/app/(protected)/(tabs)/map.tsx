import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AnimatedPressable } from "../../../src/components/AnimatedPressable";
import { EmptyState } from "../../../src/components/EmptyState";
import { ErrorBanner } from "../../../src/components/ErrorBanner";
import { Button } from "../../../src/components/ui/Button";
import { useToast } from "../../../src/components/ui/toast/useToast";
import { ARCHIVED_MEMORY_LABEL } from "../../../src/constants/archivedMemory";
import { useTheme } from "../../../src/context/ThemeContext";
import type { Palette } from "../../../src/constants/theme";
import { extractDetail } from "../../../src/utils/extractDetail";
import { hasCoordinatePair, parseCoordinatePair } from "../../../src/utils/validation";
import { withDeadline } from "../../../src/utils/retry";
import { useMemoryMapQuery, useMemoriesQuery } from "../../../src/hooks/useMemories";
import { mapsConfigured } from "../../../src/lib/maps";
import { getPrivateCacheEpoch } from "../../../src/lib/relationshipCache";
import { useBucketListQuery } from "../../../src/hooks/useBucketList";
import { useCoupleQuery } from "../../../src/hooks/useCouple";
import { useAuth } from "../../../src/context/AuthContext";
import { useReverseGeocode } from "../../../src/hooks/useReverseGeocode";
import type { BucketItem, MemoryMapPoint } from "../../../src/types/api";

// ─── Harita kütüphaneleri — lazy require (Expo Go uyumluluğu) ─────────────────

let MapView: React.ComponentType<any> | null = null;
let Marker: React.ComponentType<any> | null = null;
let ClusterMapView: React.ComponentType<any> | null = null;

try {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
} catch {
  // react-native-maps henüz yüklü değil
}

try {
  const clustering = require("react-native-map-clustering");
  ClusterMapView = clustering.default ?? clustering;
} catch {
  // react-native-map-clustering henüz yüklü değil — MapView'e fallback
}

// ─── Tipler ───────────────────────────────────────────────────────────────────

type Coordinate = { latitude: number; longitude: number };
type Region = Coordinate & { latitudeDelta: number; longitudeDelta: number };
type LayerMode = "memories" | "buckets" | "all";

type SelectedItem =
  | { kind: "memory"; pin: MemoryMapPoint }
  | { kind: "bucket"; item: BucketItem }
  | null;

// ─── Sabitler ─────────────────────────────────────────────────────────────────

const TURKEY_FALLBACK_REGION: Region = {
  latitude: 39.0,
  longitude: 35.0,
  latitudeDelta: 8,
  longitudeDelta: 12,
};

// ─── Yardımcı fonksiyonlar ────────────────────────────────────────────────────

function pinsBoundingRegion(pins: MemoryMapPoint[]): Region {
  // reduce yerine spread kullanmak çok büyük dizilerde "Maximum call stack" riski
  // yaratır. reduce her zaman güvenli ve dizi boyutundan bağımsız çalışır.
  const minLat = pins.reduce((acc, p) => Math.min(acc, p.latitude), pins[0].latitude);
  const maxLat = pins.reduce((acc, p) => Math.max(acc, p.latitude), pins[0].latitude);
  const minLng = pins.reduce((acc, p) => Math.min(acc, p.longitude), pins[0].longitude);
  const maxLng = pins.reduce((acc, p) => Math.max(acc, p.longitude), pins[0].longitude);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * 1.3, 0.02),
    longitudeDelta: Math.max((maxLng - minLng) * 1.3, 0.02),
  };
}

// ─── BucketItem bottom card için reverse-geocode yardımcı bileşeni ────────────

type BucketLocationProps = {
  latitude: number | null | undefined;
  longitude: number | null | undefined;
  textStyle: object;
};

function BucketBottomCardLocation({ latitude, longitude, textStyle }: BucketLocationProps) {
  const geo = useReverseGeocode(latitude, longitude);
  if (!hasCoordinatePair(latitude, longitude)) return null;
  const text = geo.address ?? (geo.loading ? "Konum çözümleniyor…" : "Konum");
  return <Text style={textStyle} numberOfLines={1}>{text}</Text>;
}

// ─── Ana ekran ────────────────────────────────────────────────────────────────

export default function MapScreen() {
  const privateCacheEpoch = getPrivateCacheEpoch();
  const tabBarHeight = useBottomTabBarHeight();
  const insets = useSafeAreaInsets();
  const { focusLat, focusLng } = useLocalSearchParams<{ focusLat?: string; focusLng?: string }>();
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const toast = useToast();

  // ─── Veri sorguları ────────────────────────────────────────────────────────

  const mapQuery = useMemoryMapQuery();
  const memoriesQuery = useMemoriesQuery();
  const bucketQuery = useBucketListQuery();
  const coupleQuery = useCoupleQuery();
  const { session } = useAuth();

  const pins = useMemo(() => mapQuery.data ?? [], [mapQuery.data]);
  const memories = useMemo(() => memoriesQuery.memories, [memoriesQuery.memories]);
  const bucketItems = useMemo(() => bucketQuery.items, [bucketQuery.items]);
  const members = useMemo(() => coupleQuery.data?.members ?? [], [coupleQuery.data?.members]);
  const currentUserId = session?.user.id ?? null;

  const mapError = extractDetail(mapQuery.error) ?? "";

  // ─── O(1) memory lookup — pin render'ında memories.find() baskısını önler ──
  const memoryById = useMemo(() => {
    const m = new Map<string, (typeof memories)[number]>();
    memories.forEach((mem) => m.set(mem.id, mem));
    return m;
  }, [memories]);

  // ─── Konum pin'i olan bucket öğeleri ──────────────────────────────────────

  const targetPins = useMemo(
    () =>
      bucketItems.filter(
        (item) =>
          item.latitude != null &&
          item.longitude != null &&
          item.status !== "archived",
      ),
    [bucketItems],
  );

  // ─── Yıl filtresi ─────────────────────────────────────────────────────────

  const years = useMemo(() => {
    const set = new Set(pins.map((p) => new Date(p.happened_at).getFullYear()));
    return Array.from(set).sort((a, b) => b - a);
  }, [pins]);

  const [selectedYear, setSelectedYear] = useState<number | "all">("all");

  const visiblePins = useMemo(
    () =>
      selectedYear === "all"
        ? pins
        : pins.filter((p) => new Date(p.happened_at).getFullYear() === selectedYear),
    [pins, selectedYear],
  );

  // ─── Katman toggle ─────────────────────────────────────────────────────────

  const [layerMode, setLayerMode] = useState<LayerMode>("memories");

  const showMemories = layerMode === "memories" || layerMode === "all";
  const showBuckets = layerMode === "buckets" || layerMode === "all";
  const focusCoordinate = useMemo(() => parseCoordinatePair(focusLat, focusLng), [focusLat, focusLng]);

  // ─── UI state ──────────────────────────────────────────────────────────────

  const [userLocation, setUserLocation] = useState<Coordinate | null>(null);
  const [locating, setLocating] = useState(false);
  const locationRun = useRef(0);
  const [selectedItem, setSelectedItem] = useState<SelectedItem>(null);
  const [draftPin, setDraftPin] = useState<Coordinate | null>(null);
  const [visibleCenter, setVisibleCenter] = useState<Coordinate | null>(null);
  const mapRef = useRef<any>(null);
  const focusApplied = useRef(false);
  const slideAnim = useRef(new Animated.Value(200)).current;
  const draftSlideAnim = useRef(new Animated.Value(200)).current;

  useLayoutEffect(() => {
    setSelectedItem(null);
    setDraftPin(null);
    locationRun.current += 1;
    setLocating(false);
  }, [coupleQuery.data?.id, privateCacheEpoch]);

  // ─── Animasyon yardımcıları ────────────────────────────────────────────────

  const showBottomCard = useCallback(
    (item: NonNullable<SelectedItem>) => {
      setDraftPin(null);
      setSelectedItem(item);
      slideAnim.setValue(200);
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 80,
        friction: 12,
      }).start();
    },
    [slideAnim],
  );

  const hideBottomCard = useCallback(() => {
    Animated.timing(slideAnim, {
      toValue: 200,
      duration: 200,
      useNativeDriver: true,
    }).start(() => setSelectedItem(null));
  }, [slideAnim]);

  const showDraftCard = useCallback(
    (coord: Coordinate) => {
      setSelectedItem(null);
      setDraftPin(coord);
      draftSlideAnim.setValue(200);
      Animated.spring(draftSlideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 80,
        friction: 12,
      }).start();
    },
    [draftSlideAnim],
  );

  const hideDraftCard = useCallback(() => {
    Animated.timing(draftSlideAnim, {
      toValue: 200,
      duration: 200,
      useNativeDriver: true,
    }).start(() => setDraftPin(null));
  }, [draftSlideAnim]);

  // ─── Konum izni ────────────────────────────────────────────────────────────

  const locate = useCallback(async (askPermission: boolean) => {
    const run = ++locationRun.current;
    const epoch = getPrivateCacheEpoch();
    const current = () => run === locationRun.current && epoch === getPrivateCacheEpoch();
    setLocating(true);
    try {
      const permission = askPermission
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (!current()) return;
      if (permission.status !== "granted") {
        if (askPermission) toast.show({ tone: "info", title: "Konum izni verilmedi.", description: "Haritayı ve kayıtlı anılarını kullanmaya devam edebilirsin." });
        return;
      }
      const loc = await withDeadline(
        () => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        8000, "Konum bulunamadı. Haritadan bir nokta seçebilir veya yeniden deneyebilirsin.",
      );
      if (!current()) return;
      const point = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
      setUserLocation(point);
      if (askPermission) mapRef.current?.animateToRegion({ ...point, latitudeDelta: 0.05, longitudeDelta: 0.05 }, 300);
    } catch (error) {
      if (current() && askPermission) toast.show({ tone: "info", title: error instanceof Error ? error.message : "Konum bulunamadı." });
    } finally {
      if (current()) setLocating(false);
    }
  }, [toast]);

  useEffect(() => {
    // Never prompt on tab entry; already granted location is optional enrichment.
    if (!focusCoordinate) void locate(false);
    return () => { locationRun.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCoordinate]);

  // ─── initialRegion ─────────────────────────────────────────────────────────

  const initialRegion = useMemo<Region>(() => {
    if (focusCoordinate) {
      return { ...focusCoordinate, latitudeDelta: 0.01, longitudeDelta: 0.01 };
    }
    if (userLocation) {
      return { ...userLocation, latitudeDelta: 0.05, longitudeDelta: 0.05 };
    }
    if (pins.length > 0) return pinsBoundingRegion(pins);
    return TURKEY_FALLBACK_REGION;
  }, [focusCoordinate, pins, userLocation]);

  // ─── Deep-link focus ───────────────────────────────────────────────────────

  useEffect(() => {
    if (!mapRef.current) return;
    if (focusCoordinate && !focusApplied.current) {
      focusApplied.current = true;
      mapRef.current.animateToRegion(initialRegion, 500);
    }
  }, [focusCoordinate, initialRegion]);

  // ─── Olay yöneticileri ─────────────────────────────────────────────────────

  const handleMapPress = useCallback(() => {
    if (selectedItem) hideBottomCard();
    if (draftPin) hideDraftCard();
  }, [selectedItem, draftPin, hideBottomCard, hideDraftCard]);

  const handleLongPress = useCallback(
    (event: { nativeEvent: { coordinate: Coordinate } }) => {
      const coord = event.nativeEvent.coordinate;
      if (!coord) return;
      showDraftCard(coord);
    },
    [showDraftCard],
  );

  const handleRegionChangeComplete = useCallback((region: Region) => {
    setVisibleCenter({ latitude: region.latitude, longitude: region.longitude });
  }, []);

  const handleCreateFromDraft = useCallback(() => {
    if (!draftPin) return;
    const lat = draftPin.latitude;
    const lng = draftPin.longitude;
    hideDraftCard();
    router.push(`/(protected)/create-memory?lat=${lat}&lng=${lng}`);
  }, [draftPin, hideDraftCard]);

  // FAB: cihaz konumu öncelikli, yoksa viewport merkezi, yoksa initialRegion
  const handleCreateFromUserLocation = useCallback(() => {
    const target = userLocation ?? visibleCenter ?? initialRegion;
    router.push(`/(protected)/create-memory?lat=${target.latitude}&lng=${target.longitude}`);
  }, [userLocation, visibleCenter, initialRegion]);

  // ─── Yardımcı: pin rengi (memory) ─────────────────────────────────────────

  const memoryPinColor = useCallback(
    (pin: MemoryMapPoint, isSelected: boolean): string => {
      if (isSelected) return colors.secondary;
      const fullMemory = memoryById.get(pin.memory_id);
      if (fullMemory) {
        return fullMemory.author_id === currentUserId ? colors.primary : colors.heartPink;
      }
      return colors.primary;
    },
    [memoryById, currentUserId, colors],
  );

  // ─── Harita bileşeni seçimi (clustering varsa kullan) ─────────────────────

  const ActiveMapView = ClusterMapView ?? MapView;

  // ─── Harita anahtarı ya da kütüphanesi yoksa fallback render ───────────────

  if (!mapsConfigured || !MapView || !Marker || !ActiveMapView) {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={[styles.fallback, { paddingTop: insets.top + 24, paddingBottom: tabBarHeight + 24 }]}>
          <Ionicons name="map" size={48} color={colors.secondary} />
          <Text style={styles.fallbackTitle}>Anı Haritası</Text>
          {mapsConfigured ? (
            <>
              <Text style={styles.fallbackText}>
                Harita kütüphanesi yüklü değil. Yüklemek için:
              </Text>
              <Text style={styles.codeText}>npx expo install react-native-maps</Text>
            </>
          ) : (
            <Text style={styles.fallbackText}>
              Harita bu sürümde kapalı. Açmak için Google Maps anahtarı ekleyip uygulamayı yeniden derle.
            </Text>
          )}
          {mapQuery.isLoading ? (
            <ActivityIndicator size="large" color={colors.primary} />
          ) : mapQuery.isError ? (
            <ErrorBanner message={mapError} onRetry={() => void mapQuery.refetch()} />
          ) : pins.length === 0 ? (
            <EmptyState
              icon="map-outline"
              title="Haritada henüz anı yok"
              description="Konumlu bir anı oluşturarak haritayı doldurun."
              actionLabel="Anı Oluştur"
              onAction={() => router.push("/(protected)/create-memory")}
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
        </ScrollView>
      </View>
    );
  }

  const ready = !mapQuery.isLoading;
  const showEmptyHint =
    ready && !mapQuery.isError && pins.length === 0 && targetPins.length === 0;

  // ─── Memory bottom card için full memory lookup ────────────────────────────

  const selectedMemory =
    selectedItem?.kind === "memory"
      ? (memoryById.get(selectedItem.pin.memory_id) ?? null)
      : null;

  const selectedMemoryFirstPhoto =
    selectedMemory?.media.find((m) => m.media_type === "photo") ?? null;
  const selectedMemoryThumbnail = selectedMemoryFirstPhoto
    ? (selectedMemoryFirstPhoto.thumbnail_url ?? selectedMemoryFirstPhoto.url ?? null)
    : null;

  const selectedMemoryAuthor =
    selectedMemory != null
      ? (members.find((m) => m.id === selectedMemory.author_id) ?? null)
      : null;

  // Bucket bottom card
  const selectedBucketItem =
    selectedItem?.kind === "bucket" ? selectedItem.item : null;
  const selectedBucketAuthor =
    selectedBucketItem != null
      ? (members.find((m) => m.id === selectedBucketItem.created_by) ?? null)
      : null;

  // ─── Cluster render callback ────────────────────────────────────────────────

  const renderCluster = (cluster: {
    id?: unknown;
    geometry?: { coordinates?: [number, number] };
    onPress?: () => void;
    properties?: { point_count?: number };
  }) => {
    // Defansif guard: react-native-map-clustering cluster shape'i farklı
    // versiyonlarda değişebilir; erişim öncesi varlık kontrolü yapılır.
    const coordinates = cluster.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return null;
    const [lng, lat] = coordinates;
    const count = cluster.properties?.point_count ?? 0;
    return (
      <Marker
        key={`cluster-${String(cluster.id ?? "")}`}
        coordinate={{ latitude: lat, longitude: lng }}
        onPress={cluster.onPress}
      >
        <View style={styles.clusterBubble}>
          <Text style={styles.clusterText}>{count}</Text>
        </View>
      </Marker>
    );
  };

  return (
    <View style={styles.screen}>
      {/* ─── Hata banner'ı ─────────────────────────────────────────── */}
      {mapQuery.isError ? (
        <View style={styles.errorBannerContainer}>
          <ErrorBanner message={mapError} onRetry={() => void mapQuery.refetch()} />
        </View>
      ) : null}

      {/* ─── Harita ────────────────────────────────────────────────── */}
      {ready ? (
        <ActiveMapView
          ref={mapRef}
          style={styles.map}
          initialRegion={initialRegion}
          showsUserLocation={userLocation !== null}
          showsMyLocationButton={false}
          toolbarEnabled={false}
          onPress={handleMapPress}
          onLongPress={handleLongPress}
          onRegionChangeComplete={handleRegionChangeComplete}
          clusterColor={colors.primary}
          clusterTextColor="#fff"
          renderCluster={renderCluster}
        >
          {/* Anı pin'leri */}
          {showMemories
            ? visiblePins.map((pin) => {
                const isSelected =
                  selectedItem?.kind === "memory" &&
                  selectedItem.pin.memory_id === pin.memory_id;
                return (
                  <Marker
                    key={pin.memory_id}
                    coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
                    pinColor={memoryPinColor(pin, isSelected)}
                    onPress={() => showBottomCard({ kind: "memory", pin })}
                    tracksViewChanges={false}
                  />
                );
              })
            : null}

          {/* Yapılacaklar (bucket) pin'leri */}
          {showBuckets
            ? targetPins.map((item) => {
                const isSelected =
                  selectedItem?.kind === "bucket" &&
                  selectedItem.item.id === item.id;
                return (
                  <Marker
                    key={`bucket-${item.id}`}
                    coordinate={{
                      latitude: item.latitude as number,
                      longitude: item.longitude as number,
                    }}
                    onPress={() => showBottomCard({ kind: "bucket", item })}
                    tracksViewChanges={isSelected}
                  >
                    <View
                      style={[
                        styles.bucketPinContainer,
                        isSelected ? styles.bucketPinSelected : null,
                      ]}
                    >
                      {item.status === "completed" ? (
                        <Ionicons name="checkmark-circle" size={22} color="#fff" />
                      ) : (
                        <Ionicons name="flag" size={18} color="#fff" />
                      )}
                    </View>
                  </Marker>
                );
              })
            : null}

          {/* Draft pin */}
          {draftPin ? (
            <Marker
              key="draft-pin"
              coordinate={draftPin}
              pinColor={colors.accent}
              tracksViewChanges={false}
            />
          ) : null}
        </ActiveMapView>
      ) : (
        <View style={styles.initialLoader}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}

      {/* ─── Üst kontrol satırı ─────────────────────────────────────── */}
      {ready && !mapQuery.isError ? (
        <View
          style={[styles.topControls, { paddingTop: insets.top + 12 }]}
          pointerEvents="box-none"
        >
          {/* Katman toggle */}
          <View style={styles.layerToggle}>
            {(["memories", "buckets", "all"] as LayerMode[]).map((mode) => {
              const label =
                mode === "memories"
                  ? "Anılar"
                  : mode === "buckets"
                  ? "Hedefler"
                  : "Hepsi";
              const active = layerMode === mode;
              return (
                <Pressable
                  key={mode}
                  style={[styles.layerChip, active ? styles.layerChipActive : null]}
                  onPress={() => setLayerMode(mode)}
                >
                  <Text
                    style={[
                      styles.layerChipText,
                      active ? styles.layerChipTextActive : null,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Yıl filtresi — sadece anı katmanı gösteriliyorsa ve birden fazla yıl varsa */}
          {showMemories && years.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.yearScroll}
              contentContainerStyle={styles.yearScrollContent}
              pointerEvents="box-none"
            >
              <Pressable
                style={[
                  styles.yearChip,
                  selectedYear === "all" ? styles.yearChipActive : null,
                ]}
                onPress={() => setSelectedYear("all")}
              >
                <Text
                  style={[
                    styles.yearChipText,
                    selectedYear === "all" ? styles.yearChipTextActive : null,
                  ]}
                >
                  Hepsi
                </Text>
              </Pressable>
              {years.map((yr) => (
                <Pressable
                  key={yr}
                  style={[
                    styles.yearChip,
                    selectedYear === yr ? styles.yearChipActive : null,
                  ]}
                  onPress={() => setSelectedYear(yr)}
                >
                  <Text
                    style={[
                      styles.yearChipText,
                      selectedYear === yr ? styles.yearChipTextActive : null,
                    ]}
                  >
                    {yr}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}

      {/* ─── Boş ipucu banner'ı ─────────────────────────────────────── */}
      {showEmptyHint ? (
        <View style={styles.hintBanner} pointerEvents="none">
          <Ionicons name="information-circle-outline" size={16} color={colors.secondary} />
          <Text style={styles.hintText}>
            Bir noktaya uzun bas veya{" "}
            <Text style={styles.hintAccent}>+</Text> ile anı bırak
          </Text>
        </View>
      ) : null}

      {/* ─── FAB ────────────────────────────────────────────────────── */}
      {ready && !draftPin && !selectedItem ? (
        <View style={[styles.locateAction, { bottom: tabBarHeight + 16 }]}>
          <Button label={locating ? "Konum aranıyor..." : "Konumum"} icon="locate-outline" loading={locating} variant="secondary" onPress={() => void locate(true)} />
        </View>
      ) : null}
      {ready && !draftPin && !selectedItem ? (
        <AnimatedPressable
          style={[styles.fab, { bottom: tabBarHeight + 16 }]}
          onPress={handleCreateFromUserLocation}
          accessibilityLabel="Görünen konumdan anı oluştur"
        >
          <Ionicons name="add" size={28} color="#fff" />
        </AnimatedPressable>
      ) : null}

      {/* ─── Memory bottom card ─────────────────────────────────────── */}
      {selectedItem?.kind === "memory" ? (
        <Animated.View
          style={[
            styles.bottomCard,
            { bottom: tabBarHeight, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View style={styles.bottomCardHandle} />
          <View style={styles.bottomCardHeader}>
            {selectedMemoryThumbnail ? (
              <Image
                source={{ uri: selectedMemoryThumbnail }}
                style={styles.thumbnail}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
              />
            ) : (
              <View style={styles.thumbnailFallback}>
                <Ionicons name="image-outline" size={28} color={colors.muted} />
              </View>
            )}
            <View style={styles.bottomCardInfo}>
              <Text style={styles.bottomCardTitle} numberOfLines={2}>
                {selectedItem.pin.caption || "Anı"}
              </Text>
              <View style={styles.bottomCardMeta}>
                <Ionicons name="calendar-outline" size={14} color={colors.muted} />
                <Text style={styles.bottomCardDate}>
                  {new Date(selectedItem.pin.happened_at).toLocaleDateString("tr-TR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </Text>
              </View>
              {selectedMemory?.archived ? (
                <View style={styles.bottomCardMeta}>
                  <Ionicons name="lock-closed-outline" size={14} color={colors.muted} />
                  <Text style={[styles.bottomCardDate, styles.archivedLabel]}>{ARCHIVED_MEMORY_LABEL}</Text>
                </View>
              ) : null}
              {selectedMemoryAuthor ? (
                <View style={styles.authorRow}>
                  {selectedMemoryAuthor.avatar_url ? (
                    <Image
                      source={{ uri: selectedMemoryAuthor.avatar_url }}
                      style={styles.authorAvatar}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.authorAvatarFallback}>
                      <Ionicons name="person" size={10} color={colors.muted} />
                    </View>
                  )}
                  <Text style={styles.authorName} numberOfLines={1}>
                    {selectedMemoryAuthor.full_name ?? "Üye"}
                  </Text>
                </View>
              ) : null}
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
              router.push(`/(protected)/memory-detail?id=${selectedItem.pin.memory_id}`);
            }}
          >
            <Ionicons name="eye-outline" size={18} color="#fff" />
            <Text style={styles.bottomCardButtonText}>Anıyı Görüntüle</Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* ─── Bucket bottom card ─────────────────────────────────────── */}
      {selectedItem?.kind === "bucket" ? (
        <Animated.View
          style={[
            styles.bottomCard,
            { bottom: tabBarHeight, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View style={styles.bottomCardHandle} />
          <View style={styles.bottomCardHeader}>
            <View
              style={[
                styles.bucketCardIcon,
                selectedBucketItem?.status === "completed"
                  ? styles.bucketCardIconCompleted
                  : null,
              ]}
            >
              {selectedBucketItem?.status === "completed" ? (
                <Ionicons name="checkmark-circle" size={28} color="#fff" />
              ) : (
                <Ionicons name="flag" size={24} color="#fff" />
              )}
            </View>
            <View style={styles.bottomCardInfo}>
              <View style={styles.bucketTypeRow}>
                <Text style={styles.bucketTypeChip}>
                  {selectedBucketItem?.type === "place" ? "Mekân" : "Aktivite"}
                </Text>
              </View>
              <Text style={styles.bottomCardTitle} numberOfLines={2}>
                {selectedBucketItem?.title ?? ""}
              </Text>
              {selectedBucketItem?.target_date ? (
                <View style={styles.bottomCardMeta}>
                  <Ionicons name="calendar-outline" size={14} color={colors.muted} />
                  <Text style={styles.bottomCardDate}>
                    {selectedBucketItem.target_date}
                  </Text>
                </View>
              ) : null}
              {selectedBucketItem?.latitude != null &&
              selectedBucketItem.longitude != null ? (
                <View style={styles.bottomCardMeta}>
                  <Ionicons name="location-outline" size={14} color={colors.muted} />
                  <BucketBottomCardLocation
                    latitude={selectedBucketItem.latitude}
                    longitude={selectedBucketItem.longitude}
                    textStyle={styles.bottomCardCoord}
                  />
                </View>
              ) : null}
              {selectedBucketAuthor ? (
                <View style={styles.authorRow}>
                  {selectedBucketAuthor.avatar_url ? (
                    <Image
                      source={{ uri: selectedBucketAuthor.avatar_url }}
                      style={styles.authorAvatar}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.authorAvatarFallback}>
                      <Ionicons name="person" size={10} color={colors.muted} />
                    </View>
                  )}
                  <Text style={styles.authorName} numberOfLines={1}>
                    {selectedBucketAuthor.full_name ?? "Üye"}
                  </Text>
                </View>
              ) : null}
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
            style={[styles.bottomCardButton, styles.bottomCardButtonAccent]}
            onPress={() => {
              hideBottomCard();
              router.push("/(protected)/(tabs)/bucket");
            }}
          >
            <Ionicons name="list-outline" size={18} color="#fff" />
            <Text style={styles.bottomCardButtonText}>Yapılacaklara Git</Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* ─── Draft bottom card ──────────────────────────────────────── */}
      {draftPin ? (
        <Animated.View
          style={[
            styles.bottomCard,
            { bottom: tabBarHeight, transform: [{ translateY: draftSlideAnim }] },
          ]}
        >
          <View style={styles.bottomCardHandle} />
          <View style={styles.bottomCardHeader}>
            <View style={styles.bottomCardInfo}>
              <Text style={styles.bottomCardTitle}>Buraya anı bırak</Text>
              <View style={styles.bottomCardMeta}>
                <Ionicons name="location-outline" size={14} color={colors.muted} />
                <Text style={styles.bottomCardCoord}>
                  {draftPin.latitude.toFixed(4)}, {draftPin.longitude.toFixed(4)}
                </Text>
              </View>
              <Text style={styles.draftHint}>
                Konumu değiştirmek için haritada başka bir noktaya uzun bas.
              </Text>
            </View>
            <AnimatedPressable
              style={styles.bottomCardClose}
              onPress={hideDraftCard}
              hitSlop={12}
              accessibilityLabel="Vazgeç"
            >
              <Ionicons name="close" size={20} color={colors.muted} />
            </AnimatedPressable>
          </View>
          <AnimatedPressable
            style={styles.bottomCardButton}
            onPress={handleCreateFromDraft}
          >
            <Ionicons name="add-circle-outline" size={18} color="#fff" />
            <Text style={styles.bottomCardButtonText}>Buradan anı oluştur</Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

// ─── Tema-aware stil fabrikası ─────────────────────────────────────────────────

function makeStyles(t: Palette) {
  const { colors } = t;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    locateAction: { position: "absolute", left: 16, minHeight: 48 },
    map: { flex: 1 },
    initialLoader: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },

    // ─── Üst kontroller ───────────────────────────────────────────
    topControls: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      gap: 8,
      // paddingTop, insets.top + 12 olarak ekran içinde inline style ile uygulanır
    },
    layerToggle: {
      flexDirection: "row",
      alignSelf: "center",
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 4,
      gap: 2,
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 6,
      elevation: 4,
    },
    layerChip: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 16,
    },
    layerChipActive: {
      backgroundColor: colors.primary,
    },
    layerChipText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.muted,
    },
    layerChipTextActive: {
      color: "#fff",
    },
    yearScroll: {
      flexGrow: 0,
    },
    yearScrollContent: {
      paddingHorizontal: 16,
      gap: 8,
    },
    yearChip: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    yearChipActive: {
      backgroundColor: colors.secondary,
      borderColor: colors.secondary,
    },
    yearChipText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.muted,
    },
    yearChipTextActive: {
      color: "#fff",
    },

    // ─── Cluster baloncuğu ────────────────────────────────────────
    clusterBubble: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: "#fff",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.2,
      shadowRadius: 4,
      elevation: 4,
    },
    clusterText: {
      color: "#fff",
      fontWeight: "800",
      fontSize: 14,
    },

    // ─── Bucket pin ───────────────────────────────────────────────
    bucketPinContainer: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: "#fff",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.2,
      shadowRadius: 4,
      elevation: 4,
    },
    bucketPinSelected: {
      backgroundColor: colors.secondary,
    },

    // ─── Bottom card ──────────────────────────────────────────────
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
      fontSize: 17,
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
    archivedLabel: {
      flex: 1,
    },
    bottomCardCoord: {
      color: colors.muted,
      fontSize: 12,
      flex: 1,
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
    bottomCardButtonAccent: {
      backgroundColor: colors.secondary,
    },
    bottomCardButtonText: {
      color: "#fff",
      fontWeight: "700",
      fontSize: 15,
    },

    // ─── Thumbnail ────────────────────────────────────────────────
    thumbnail: {
      width: 60,
      height: 60,
      borderRadius: 12,
      backgroundColor: colors.border,
    },
    thumbnailFallback: {
      width: 60,
      height: 60,
      borderRadius: 12,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },

    // ─── Author satırı ────────────────────────────────────────────
    authorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    authorAvatar: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.background,
    },
    authorAvatarFallback: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    authorName: {
      fontSize: 12,
      color: colors.muted,
      flex: 1,
    },

    // ─── Bucket card spesifik ─────────────────────────────────────
    bucketCardIcon: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    bucketCardIconCompleted: {
      backgroundColor: "#3aaf6e",
    },
    bucketTypeRow: {
      flexDirection: "row",
    },
    bucketTypeChip: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      backgroundColor: colors.background,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
    },

    // ─── Draft card ───────────────────────────────────────────────
    draftHint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
    },

    // ─── Hint banner ──────────────────────────────────────────────
    hintBanner: {
      position: "absolute",
      top: 80,
      left: 16,
      right: 16,
      backgroundColor: colors.surface,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: colors.border,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.08,
      shadowRadius: 6,
      elevation: 3,
    },
    hintText: {
      flex: 1,
      color: colors.secondary,
      fontSize: 13,
      lineHeight: 18,
    },
    hintAccent: {
      color: colors.primary,
      fontWeight: "800",
    },

    // ─── FAB ──────────────────────────────────────────────────────
    fab: {
      position: "absolute",
      right: 24,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.primary,
      justifyContent: "center",
      alignItems: "center",
      elevation: 4,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
    },

    // ─── Hata banner container ────────────────────────────────────
    errorBannerContainer: {
      padding: 16,
    },

    // ─── Fallback ekran ───────────────────────────────────────────
    mutedText: { color: colors.muted },
    fallback: {
      flexGrow: 1,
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
}
