import { Modal, StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { Image } from "react-native";

import { colors, zIndex } from "../../constants/theme";
import { IconButton } from "./IconButton";

type Props = {
  uri: string | null;
  isOpen: boolean;
  onClose: () => void;
};

export function ImageViewer({ uri, isOpen, onClose }: Props) {
  const translateY = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = savedScale.value * e.scale;
    })
    .onEnd(() => {
      if (scale.value < 1) {
        scale.value = withSpring(1);
      }
      savedScale.value = scale.value;
    });

  const panGesture = Gesture.Pan()
    .onUpdate((e) => {
      translateY.value = e.translationY;
      const progress = Math.min(Math.abs(e.translationY) / 300, 1);
      opacity.value = 1 - progress * 0.6;
    })
    .onEnd((e) => {
      if (Math.abs(e.translationY) > 120) {
        opacity.value = withTiming(0, { duration: 180 });
        translateY.value = withTiming(e.translationY > 0 ? 600 : -600, { duration: 220 }, () => {
          runOnJS(onClose)();
          translateY.value = 0;
          opacity.value = 1;
          scale.value = 1;
          savedScale.value = 1;
        });
      } else {
        translateY.value = withSpring(0);
        opacity.value = withSpring(1);
      }
    });

  const composed = Gesture.Simultaneous(pinchGesture, panGesture);

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
    opacity: opacity.value,
  }));

  return (
    <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose}>
      <Animated.View
        style={styles.backdrop}
        entering={FadeIn.duration(160)}
        exiting={FadeOut.duration(180)}
      >
        <IconButton
          icon="close"
          size="md"
          variant="tinted"
          tone="neutral"
          onPress={onClose}
          style={styles.closeBtn}
        />
        {uri ? (
          <GestureDetector gesture={composed}>
            <Animated.View style={[styles.imageWrapper, imageStyle]}>
              <Image
                source={{ uri }}
                style={styles.image}
                resizeMode="contain"
                onError={onClose}
              />
            </Animated.View>
          </GestureDetector>
        ) : null}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
    width: "92%",
    height: "75%",
  },
});
