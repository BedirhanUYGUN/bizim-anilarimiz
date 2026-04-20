import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { zIndex } from "../../../constants/theme";
import { Toast, type ToastItem } from "./Toast";
import { toastStore } from "./toastStore";

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    const unsub = toastStore.subscribe(setItems);
    return () => { unsub(); };
  }, []);

  if (items.length === 0) return null;

  return (
    <View style={[styles.host, { top: insets.top + 8 }]} pointerEvents="none">
      {items.map((item) => (
        <Toast key={item.id} {...item} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: zIndex.toast,
  },
});
