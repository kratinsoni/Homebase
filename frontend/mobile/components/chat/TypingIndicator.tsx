import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";

import { Logo } from "@/components/ui/Logo";
import { enterDown } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

export type Activity = { icon: keyof typeof Ionicons.glyphMap; text: string };

function Dot({ delay, color }: { delay: number; color: string }) {
  const y = useSharedValue(0);

  useEffect(() => {
    const ease = Easing.inOut(Easing.quad);
    y.set(
      withDelay(
        delay,
        withRepeat(
          withSequence(withTiming(-3, { duration: 280, easing: ease }), withTiming(0, { duration: 280, easing: ease }), withTiming(0, { duration: 320 })),
          -1,
        ),
      ),
    );
  }, [delay, y]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }], opacity: 0.45 + (-y.value / 5) * 0.55 }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

/** The assistant is working: avatar, bouncing dots, and what it is doing right now. */
export function TypingIndicator({ activity, showAvatar }: { activity: Activity; showAvatar: boolean }) {
  const t = useTheme();

  return (
    <Animated.View entering={enterDown()} exiting={FadeOut.duration(120)} style={styles.wrap}>
      {showAvatar && (
        <View style={styles.header}>
          <Logo size={26} />
          <Text className="text-[14px] font-semibold text-ink dark:text-ink-dark">Homebase</Text>
        </View>
      )}
      <View style={styles.row}>
        <View style={[styles.bubble, { backgroundColor: t.surface, borderColor: t.line }]}>
          <Dot delay={0} color={t.brand} />
          <Dot delay={140} color={t.brand} />
          <Dot delay={280} color={t.brand} />
        </View>
        {/* key: animate again each time the activity text changes */}
        <Animated.View key={activity.text} entering={FadeIn.duration(250)} style={styles.activity}>
          <Ionicons name={activity.icon} size={14} color={t.muted} />
          <Text numberOfLines={1} className="shrink text-[13px] font-medium text-muted dark:text-muted-dark">
            {activity.text}
          </Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingVertical: 6, gap: 10 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  activity: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
});
