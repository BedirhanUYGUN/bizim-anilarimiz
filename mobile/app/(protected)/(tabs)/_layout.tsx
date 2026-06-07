import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { elevation } from "../../../src/constants/theme";
import { useTheme } from "../../../src/context/ThemeContext";

const BAR_HEIGHT = 64;
const BAR_SIDE_INSET = 18;
const BAR_RADIUS = 28;

function FloatingTabBackground({
  bottomOffset,
  styles,
  effectiveMode,
}: {
  bottomOffset: number;
  styles: ReturnType<typeof makeStyles>;
  effectiveMode: "light" | "dark";
}) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFillObject}>
      <View
        style={[
          styles.floatingShadow,
          {
            left: BAR_SIDE_INSET,
            right: BAR_SIDE_INSET,
            bottom: bottomOffset,
            height: BAR_HEIGHT,
          },
        ]}
      >
        <View style={styles.floatingClip}>
          <BlurView
            intensity={50}
            tint={effectiveMode === "dark" ? "dark" : "light"}
            style={StyleSheet.absoluteFillObject}
          />
          <View style={styles.floatingTint} />
        </View>
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const themeCtx = useTheme();
  const { colors, effectiveMode } = themeCtx;
  const styles = useMemo(() => makeStyles(themeCtx), [themeCtx]);
  const insets = useSafeAreaInsets();
  const bottomOffset = Math.max(14, insets.bottom + 6);
  const tabBarHeight = BAR_HEIGHT + bottomOffset;
  const topInset = insets.top + 4;

  return (
    <View style={[styles.root, { paddingTop: topInset }]}>
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: tabBarHeight,
          backgroundColor: "transparent",
          borderTopWidth: 0,
          elevation: 0,
          paddingTop: 8,
          paddingBottom: bottomOffset + 6,
          paddingHorizontal: BAR_SIDE_INSET + 6,
        },
        tabBarItemStyle: {
          paddingVertical: 4,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarBackground: () => (
          <FloatingTabBackground
            bottomOffset={bottomOffset}
            styles={styles}
            effectiveMode={effectiveMode}
          />
        ),
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          title: "Akış",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="home-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: "Harita",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="map-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="bucket"
        options={{
          title: "Yapılacaklar",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="checkbox-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="dashboard"
        options={{
          title: "Panel",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="heart-outline" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
    </View>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  const { colors, glass, effectiveMode } = t;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.background,
    },
    floatingShadow: {
      position: "absolute",
      borderRadius: BAR_RADIUS,
      backgroundColor: glass.background,
      ...elevation.level3,
    },
    floatingClip: {
      flex: 1,
      borderRadius: BAR_RADIUS,
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glass.border,
    },
    floatingTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        effectiveMode === "dark"
          ? "rgba(36, 27, 24, 0.45)"
          : "rgba(255, 253, 251, 0.55)",
    },
  });
}
