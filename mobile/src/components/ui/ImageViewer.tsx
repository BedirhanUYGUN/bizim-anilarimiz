import { Modal, Pressable, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { zIndex } from "../../constants/theme";
import { IconButton } from "./IconButton";

type Props = {
  uri: string | null;
  isOpen: boolean;
  onClose: () => void;
};

export function ImageViewer({ uri, isOpen, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.max(1, savedScale.value * e.scale);
    })
    .onEnd(() => {
      if (scale.value < 1) {
        scale.value = withSpring(1);
        savedScale.value = 1;
      } else {
        savedScale.value = scale.value;
      }
    });

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <GestureHandlerRootView style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose}>
          <IconButton
            icon="close"
            size="md"
            variant="tinted"
            tone="neutral"
            onPress={onClose}
            style={{ ...styles.closeBtn, top: insets.top + 16 }}
          />
          {uri ? (
            <GestureDetector gesture={pinchGesture}>
              <Animated.View style={[styles.imageWrapper, imageStyle]}>
                <Pressable onPress={(e) => e.stopPropagation?.()}>
                  <Image source={{ uri }} style={styles.image} resizeMode="contain" />
                </Pressable>
              </Animated.View>
            </GestureDetector>
          ) : null}
        </Pressable>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: zIndex.viewer,
  },
  closeBtn: {
    position: "absolute",
    top: 52,
    right: 20,
    zIndex: zIndex.viewer + 1,
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  imageWrapper: {
    width: "100%",
    height: "100%",
    justifyContent: "center",
    alignItems: "center",
  },
  image: {
    width: 320,
    height: 480,
    maxWidth: "92%",
    maxHeight: "75%",
  },
});
