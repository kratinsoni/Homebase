import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useTheme } from "@/lib/theme";

type OrbProps = { size: number; colors: readonly [string, string]; top: number; left: number; duration: number; drift: number };

function Orb({ size, colors, top, left, duration, drift }: OrbProps) {
  const p = useSharedValue(0);

  useEffect(() => {
    p.set(withRepeat(withTiming(1, { duration, easing: Easing.inOut(Easing.sin) }), -1, true));
  }, [p, duration]);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: (p.value - 0.5) * drift },
      { translateY: (0.5 - p.value) * drift * 0.7 },
      { scale: 1 + p.value * 0.12 },
    ],
  }));

  return (
    <Animated.View style={[{ position: "absolute", top, left, width: size, height: size }, style]}>
      <LinearGradient
        colors={colors}
        start={{ x: 0.2, y: 0 }}
        end={{ x: 0.8, y: 1 }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    </Animated.View>
  );
}

/** Slowly drifting color glows behind the auth screens. */
export function AuroraBackground() {
  const t = useTheme();
  const a = t.dark ? 0.32 : 0.22;
  const alpha = (hex: string) =>
    `${hex}${Math.round(a * 255)
      .toString(16)
      .padStart(2, "0")}`;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: t.canvas, overflow: "hidden" }]}>
      <Orb size={340} colors={[alpha("#8B7BFF"), "#8B7BFF00"]} top={-120} left={-90} duration={7000} drift={60} />
      <Orb size={300} colors={[alpha("#EC4899"), "#EC489900"]} top={40} left={180} duration={9000} drift={80} />
      <Orb size={260} colors={["#38BDF800", alpha("#38BDF8")]} top={380} left={-120} duration={11000} drift={70} />
    </View>
  );
}
