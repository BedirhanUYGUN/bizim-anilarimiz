import { StyleSheet } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius } from "../../src/constants/theme";

function TabBarBackground() {
  return (
    <BlurView
      intensity={60}
      tint="light"
      style={StyleSheet.absoluteFillObject}
    />
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  // Gesture-nav cihazlarda insets.bottom > 0 — gesture çizgisinin üzerine binmesin.
  // 3-button immersive modda insets.bottom = 0 — minimum 8 px padding korunur.
  const tabPaddingBottom = Math.max(8, insets.bottom);
  const tabBarHeight = 70 + Math.max(0, insets.bottom);

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        tabBarStyle: {
          backgroundColor: "transparent",
          borderTopLeftRadius: radius.md,
          borderTopRightRadius: radius.md,
          borderTopWidth: 0,
          height: tabBarHeight,
          paddingBottom: tabPaddingBottom,
          paddingTop: 8,
          position: "absolute",
          shadowColor: "#000",
          shadowOpacity: 0.08,
          shadowOffset: { width: 0, height: -4 },
          shadowRadius: 12,
          elevation: 8,
          overflow: "hidden",
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarBackground: () => <TabBarBackground />,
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
          title: "Hedefler",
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
  );
}
