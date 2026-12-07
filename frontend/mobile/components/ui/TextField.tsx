import Ionicons from "@expo/vector-icons/Ionicons";
import { forwardRef, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { useTheme } from "@/lib/theme";

type Props = TextInputProps & {
  label?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  hint?: string;
  /** Adds an eye button that shows or hides the text */
  password?: boolean;
};

/** A text input with a label, an icon and an animated focus ring. */
export const TextField = forwardRef<TextInputInstance, Props>(function TextField(
  { label, icon, hint, password, onFocus, onBlur, style, ...rest },
  ref,
) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);

  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(focused ? 1 : 0, { duration: 180 }));
  }, [focused, progress]);
  const ring = useAnimatedStyle(() => ({
    borderColor: interpolateColor(progress.value, [0, 1], [t.line, t.brand]),
    backgroundColor: interpolateColor(progress.value, [0, 1], [t.elevated, t.surface]),
  }));

  return (
    <View>
      {label && <Text className="mb-2 ml-1 text-[13px] font-semibold text-muted dark:text-muted-dark">{label}</Text>}
      <Animated.View style={[styles.field, ring]}>
        {icon && <Ionicons name={icon} size={19} color={focused ? t.brand : t.muted} />}
        <TextInput
          {...rest}
          ref={ref}
          placeholderTextColor={t.faint}
          selectionColor={t.brand}
          secureTextEntry={password && hidden}
          autoCapitalize={password ? "none" : rest.autoCapitalize}
          autoCorrect={password ? false : rest.autoCorrect}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.input, { color: t.ink }, style]}
        />
        {password && (
          <Pressable hitSlop={10} onPress={() => setHidden((h) => !h)}>
            <Ionicons name={hidden ? "eye-outline" : "eye-off-outline"} size={20} color={t.muted} />
          </Pressable>
        )}
      </Animated.View>
      {hint && <Text className="ml-1 mt-2 text-xs leading-4 text-muted dark:text-muted-dark">{hint}</Text>}
    </View>
  );
});

const styles = StyleSheet.create({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 54,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: 14 },
});
