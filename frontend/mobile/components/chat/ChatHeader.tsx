import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton } from "@/components/ui/IconButton";
import type { SocketStatus } from "@/lib/useChatSocket";
import { useTheme } from "@/lib/theme";

function StatusDot({ color, pulse }: { color: string; pulse: boolean }) {
  const p = useSharedValue(0);

  useEffect(() => {
    p.set(pulse ? withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1) : 0);
  }, [p, pulse]);

  const ring = useAnimatedStyle(() => ({ opacity: 0.6 * (1 - p.value), transform: [{ scale: 1 + p.value * 1.6 }] }));

  return (
    <View style={styles.dotWrap}>
      <Animated.View style={[styles.dot, styles.ring, { backgroundColor: color }, ring]} />
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

type Props = { title: string; status: SocketStatus; busy: boolean; onRename?: () => void };

export function ChatHeader({ title, status, busy, onRename }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();

  const label = status === "ready" ? (busy ? "Working…" : "Online") : status === "connecting" ? "Connecting…" : "Reconnecting…";
  const color = status === "ready" ? t.success : status === "connecting" ? t.warning : t.faint;

  return (
    <View
      style={[
        styles.bar,
        { paddingTop: insets.top + 6, backgroundColor: t.canvas, borderBottomColor: t.line },
      ]}
    >
      <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={() => router.back()} />
      <Pressable
        style={styles.center}
        onPress={onRename}
        disabled={!onRename}
        accessibilityRole="button"
        accessibilityLabel={`${title}. Rename chat`}
      >
        {/* key: a new title (for example, the one the agent picks) fades in */}
        <Animated.View key={title} entering={FadeIn.duration(250)} style={styles.titleWrap}>
          <Text numberOfLines={1} className="text-[16px] font-semibold text-ink dark:text-ink-dark">
            {title}
          </Text>
        </Animated.View>
        <View style={styles.statusRow}>
          <StatusDot color={color} pulse={status === "ready" || busy} />
          <Text className="text-[12px] font-medium text-muted dark:text-muted-dark">{label}</Text>
        </View>
      </Pressable>
      {onRename ? (
        <IconButton icon="pencil" accessibilityLabel="Rename chat" onPress={onRename} />
      ) : (
        <View style={{ width: 40 }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  center: { flex: 1, alignItems: "center", paddingHorizontal: 8 },
  titleWrap: { maxWidth: "100%" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  dotWrap: { width: 8, height: 8, alignItems: "center", justifyContent: "center" },
  dot: { width: 7, height: 7, borderRadius: 4 },
  ring: { position: "absolute" },
});
