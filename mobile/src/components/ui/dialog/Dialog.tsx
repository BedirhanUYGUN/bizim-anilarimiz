import { Modal, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, ZoomIn, ZoomOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Palette } from "../../../constants/theme";
import { elevation, opacity, radius, spacing, zIndex } from "../../../constants/theme";
import { useThemedStyles } from "../../../context/ThemeContext";
import { Button } from "../Button";

type Tone = "default" | "danger";

type Action = {
  label: string;
  onPress: () => void;
};

type Props = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  tone?: Tone;
  primaryAction: Action;
  secondaryAction?: Action;
};

export function Dialog({
  isOpen,
  onClose,
  title,
  description,
  tone = "default",
  primaryAction,
  secondaryAction,
}: Props) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={isOpen} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View
        style={[
          styles.backdrop,
          {
            paddingTop: spacing.lg + insets.top,
            paddingBottom: spacing.lg + insets.bottom,
          },
        ]}
        entering={FadeIn.duration(180)}
        exiting={FadeOut.duration(180)}
        accessibilityViewIsModal
      >
        <Animated.View
          style={[styles.card, elevation.level3]}
          entering={ZoomIn.springify().damping(18).stiffness(200)}
          exiting={ZoomOut.duration(150)}
          accessibilityRole="alert"
        >
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {description ? <Text style={styles.description}>{description}</Text> : null}
          <View style={styles.actions}>
            {secondaryAction ? (
              <Button
                label={secondaryAction.label}
                onPress={() => {
                  secondaryAction.onPress();
                  onClose();
                }}
                variant="ghost"
                size="md"
                style={styles.actionBtn}
              />
            ) : null}
            <Button
              label={primaryAction.label}
              onPress={() => {
                primaryAction.onPress();
                onClose();
              }}
              variant={tone === "danger" ? "danger" : "primary"}
              size="md"
              style={styles.actionBtn}
            />
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const makeStyles = (t: Palette) => {
  const { colors } = t;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: `rgba(0,0,0,${opacity.overlay})`,
      justifyContent: "center",
      alignItems: "center",
      padding: spacing.lg,
      zIndex: zIndex.dialog,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      width: "100%",
      maxWidth: 360,
      gap: spacing.md,
    },
    title: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text,
    },
    description: {
      fontSize: 15,
      color: colors.muted,
      lineHeight: 22,
    },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: spacing.sm,
      marginTop: spacing.xs,
    },
    actionBtn: {
      flex: 0,
    },
  });
};
