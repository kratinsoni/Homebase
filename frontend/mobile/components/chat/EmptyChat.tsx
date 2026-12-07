import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect } from "react";
import { Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { Logo } from "@/components/ui/Logo";
import { PressableScale } from "@/components/ui/PressableScale";
import { enterDown } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

const SUGGESTIONS: { icon: keyof typeof Ionicons.glyphMap; title: string; prompt: string }[] = [
  { icon: "calendar-outline", title: "Plan my week", prompt: "Help me plan my week. Ask me what I need to get done." },
  { icon: "bulb-outline", title: "Brainstorm ideas", prompt: "Let's brainstorm ideas for a weekend side project." },
  { icon: "mail-outline", title: "Draft an email", prompt: "Help me draft a short, friendly email." },
  { icon: "school-outline", title: "Explain a topic", prompt: "Explain a complex topic to me in simple terms." },
];

/** Shown in a chat with no messages: a friendly hello and a few starter prompts. */
export function EmptyChat({ onPick, disabled }: { onPick: (prompt: string) => void; disabled: boolean }) {
  const t = useTheme();
  const float = useSharedValue(0);

  useEffect(() => {
    float.set(withRepeat(withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.sin) }), -1, true));
  }, [float]);

  const floatStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -4 * float.value }] }));

  return (
    <View className="flex-1 items-center justify-center px-6 pb-6">
      <Animated.View entering={enterDown()} style={floatStyle}>
        <Logo size={72} glow />
      </Animated.View>

      <Animated.View entering={enterDown(80)} style={{ alignItems: "center" }}>
        <Text className="mt-7 text-center text-[26px] font-bold tracking-tight text-ink dark:text-ink-dark">
          How can I help today?
        </Text>
        <Text className="mt-2 text-center text-[15px] leading-[21px] text-muted dark:text-muted-dark">
          Ask anything. I can use tools, and I’ll check with you before I take an action.
        </Text>
      </Animated.View>

      <View className="mt-8 w-full flex-row flex-wrap justify-between gap-y-3">
        {SUGGESTIONS.map((s, i) => (
          <Animated.View key={s.title} entering={enterDown(160 + i * 60)} style={{ width: "48.5%" }}>
            <PressableScale
              onPress={() => onPick(s.prompt)}
              disabled={disabled}
              style={{
                backgroundColor: t.surface,
                borderColor: t.line,
                borderWidth: 1,
                borderRadius: 20,
                padding: 14,
                gap: 10,
                opacity: disabled ? 0.5 : 1,
              }}
            >
              <View className="h-9 w-9 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-900/40">
                <Ionicons name={s.icon} size={18} color={t.brand} />
              </View>
              <Text className="text-[14px] font-semibold text-ink dark:text-ink-dark">{s.title}</Text>
            </PressableScale>
          </Animated.View>
        ))}
      </View>
    </View>
  );
}
