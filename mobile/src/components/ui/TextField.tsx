import { useCallback, useState } from "react";
import { StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { colors, motion, radius, spacing } from "../../constants/theme";

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  label?: string;
  placeholder?: string;
  error?: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  multiline?: boolean;
  secureTextEntry?: boolean;
  keyboardType?: TextInputProps["keyboardType"];
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoCorrect?: boolean;
  editable?: boolean;
};

export function TextField({
  value,
  onChangeText,
  label,
  placeholder,
  error,
  icon,
  multiline = false,
  secureTextEntry = false,
  keyboardType,
  autoCapitalize,
  autoCorrect,
  editable = true,
}: Props) {
  const [focused, setFocused] = useState(false);
  const borderAnim = useSharedValue(0);

  const handleFocus = useCallback(() => {
    setFocused(true);
    borderAnim.value = withTiming(1, { duration: motion.duration.fast });
  }, [borderAnim]);

  const handleBlur = useCallback(() => {
    setFocused(false);
    borderAnim.value = withTiming(0, { duration: motion.duration.fast });
  }, [borderAnim]);

  const animBorderStyle = useAnimatedStyle(() => ({
    borderColor: error
      ? colors.errorBorder
      : borderAnim.value === 1
        ? colors.primary
        : colors.border,
  }));

  return (
    <View style={styles.wrapper}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Animated.View style={[styles.inputContainer, animBorderStyle, error ? styles.errorBorder : null]}>
        {icon ? (
          <Ionicons name={icon} size={18} color={focused ? colors.primary : colors.muted} style={styles.icon} />
        ) : null}
        <TextInput
          style={[styles.input, multiline && styles.multiline, icon && styles.inputWithIcon]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          multiline={multiline}
          editable={editable}
          onFocus={handleFocus}
          onBlur={handleBlur}
          textAlignVertical={multiline ? "top" : "center"}
        />
      </Animated.View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing.xs,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text,
    marginBottom: 2,
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: "#fff",
  },
  errorBorder: {
    borderColor: colors.errorBorder,
  },
  icon: {
    marginLeft: spacing.md,
  },
  input: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    color: colors.text,
    fontSize: 15,
  },
  inputWithIcon: {
    paddingLeft: spacing.sm,
  },
  multiline: {
    minHeight: 80,
    textAlignVertical: "top",
  },
  errorText: {
    fontSize: 12,
    color: "#b42318",
    fontWeight: "600",
  },
});
