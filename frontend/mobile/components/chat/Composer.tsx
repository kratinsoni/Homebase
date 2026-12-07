import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PressableScale } from "@/components/ui/PressableScale";
import { spring } from "@/lib/motion";
import { gradients, useTheme } from "@/lib/theme";

type Props = {
  value: string;
  onChangeText: (t: string) => void;
  onSend: () => void;
  busy: boolean;
  locked: boolean;
  /** Space below the composer, for example while the keyboard is open */
  keyboardOpen: boolean;
  /** Shows an attach button that uploads a document */
  onAttach?: () => void;
  attaching?: boolean;
};

/** The message input at the bottom of the chat, with an animated send button. */
export function Composer({ value, onChangeText, onSend, busy, locked, keyboardOpen, onAttach, attaching }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [focused, setFocused] = useState(false);
  const canSend = !!value.trim() && !busy && !locked;

  const ready = useSharedValue(canSend ? 1 : 0);
  const focus = useSharedValue(0);

  useEffect(() => {
    ready.set(withSpring(canSend ? 1 : 0, spring));
  }, [canSend, ready]);

  useEffect(() => {
    focus.set(withTiming(focused ? 1 : 0, { duration: 180 }));
  }, [focused, focus]);

  const sendStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.86 + ready.value * 0.14 }, { rotate: `${(1 - ready.value) * -45}deg` }],
  }));
  const gradientStyle = useAnimatedStyle(() => ({ opacity: ready.value }));
  const pillStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(focus.value, [0, 1], [t.line, t.dark ? "#4C37C8" : "#A3A6FD"]),
  }));

  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 10) }}>
      <Animated.View style={[styles.pill, { backgroundColor: t.surface, shadowColor: t.shadow }, pillStyle]}>
        {onAttach && (
          <PressableScale
            onPress={onAttach}
            disabled={attaching}
            feedback="select"
            scaleTo={0.88}
            accessibilityLabel="Attach a document"
            style={[styles.attach, { opacity: attaching ? 0.5 : 1 }]}
          >
            {attaching ? (
              <ActivityIndicator size="small" color={t.muted} />
            ) : (
              <Ionicons name="attach" size={22} color={t.muted} style={{ transform: [{ rotate: "45deg" }] }} />
            )}
          </PressableScale>
        )}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={locked ? "Review the request above first" : "Message Homebase"}
          placeholderTextColor={t.faint}
          selectionColor={t.brand}
          editable={!locked}
          multiline
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { color: t.ink }]}
        />
        <PressableScale
          onPress={onSend}
          disabled={!canSend}
          feedback="medium"
          scaleTo={0.85}
          accessibilityLabel="Send message"
          style={[styles.send, { backgroundColor: t.elevated }]}
        >
          <Animated.View style={[StyleSheet.absoluteFill, gradientStyle]}>
            <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.sendFill} />
          </Animated.View>
          <Animated.View style={sendStyle}>
            {busy ? (
              <ActivityIndicator size="small" color={t.muted} />
            ) : (
              <Ionicons name="arrow-up" size={20} color={canSend ? "#FFFFFF" : t.faint} />
            )}
          </Animated.View>
        </PressableScale>
      </Animated.View>
      {!keyboardOpen && (
        <Text className="mt-2 text-center text-[11px] text-muted/70 dark:text-muted-dark/70">
          Homebase can make mistakes. Check important info.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "flex-end",
    borderRadius: 26,
    borderWidth: 1.5,
    paddingLeft: 6,
    paddingRight: 6,
    paddingVertical: 6,
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  input: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
    minHeight: 40,
    maxHeight: 140,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
  },
  attach: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  send: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  sendFill: { flex: 1 },
});
