import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { memo, useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";

import { Logo } from "@/components/ui/Logo";
import { useToast } from "@/components/ui/Toast";
import type { ChatMessage } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import { enterDown } from "@/lib/motion";
import { gradients, useTheme } from "@/lib/theme";

import { Markdown } from "./Markdown";

type Props = {
  message: ChatMessage;
  /** Play the "new message" animation (only for messages that arrive while the screen is open) */
  animate: boolean;
  /** First assistant message in a row: show the avatar and name */
  showAvatar: boolean;
  streaming?: boolean;
};

function Caret() {
  const t = useTheme();
  const o = useSharedValue(1);
  useEffect(() => {
    o.set(withRepeat(withSequence(withTiming(0.2, { duration: 450 }), withTiming(1, { duration: 450 })), -1));
  }, [o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[styles.caret, { backgroundColor: t.brand }, style]} />;
}

function useCopy(text: string) {
  const toast = useToast();
  return async () => {
    await Clipboard.setStringAsync(text);
    haptic.success();
    toast("Copied to clipboard", "success");
  };
}

export const MessageBubble = memo(function MessageBubble({ message, animate, showAvatar, streaming }: Props) {
  const t = useTheme();
  const copy = useCopy(message.content);

  if (message.role === "user") {
    return (
      <Animated.View entering={animate ? enterDown() : undefined} style={styles.userRow}>
        <Pressable onLongPress={copy} delayLongPress={300} style={styles.userPress}>
          <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.userBubble}>
            <Text selectable style={styles.userText}>
              {message.content}
            </Text>
          </LinearGradient>
        </Pressable>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={animate || streaming ? FadeIn.duration(280) : undefined} style={styles.botWrap}>
      {showAvatar && (
        <View style={styles.botHeader}>
          <Logo size={26} />
          <Text className="text-[14px] font-semibold text-ink dark:text-ink-dark">Homebase</Text>
        </View>
      )}
      <Pressable onLongPress={copy} delayLongPress={300}>
        <Markdown text={message.content} />
      </Pressable>
      {streaming ? (
        <Caret />
      ) : (
        <View style={styles.actions}>
          <Pressable
            onPress={copy}
            hitSlop={8}
            accessibilityLabel="Copy message"
            style={({ pressed }) => [styles.action, { backgroundColor: pressed ? t.elevated : "transparent" }]}
          >
            <Ionicons name="copy-outline" size={15} color={t.muted} />
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  userRow: { alignItems: "flex-end", paddingLeft: 48, paddingVertical: 6 },
  userPress: { maxWidth: "100%" },
  userBubble: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 22,
    borderBottomRightRadius: 6,
  },
  userText: { color: "#FFFFFF", fontSize: 16, lineHeight: 23 },
  botWrap: { paddingVertical: 6, paddingRight: 8 },
  botHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  actions: { flexDirection: "row", marginTop: 6, marginLeft: -6 },
  action: { padding: 6, borderRadius: 8 },
  caret: { width: 9, height: 9, borderRadius: 5, marginTop: 8 },
});
