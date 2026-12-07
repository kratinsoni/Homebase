import { useEffect } from "react";
import { type DimensionValue } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useTheme } from "@/lib/theme";

/** A soft pulsing block that stands in for content while it loads. */
export function Skeleton({
  width = "100%",
  height = 14,
  radius = 8,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
}) {
  const t = useTheme();
  const pulse = useSharedValue(0.45);

  useEffect(() => {
    pulse.set(withRepeat(withTiming(1, { duration: 850, easing: Easing.inOut(Easing.ease) }), -1, true));
  }, [pulse]);

  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: t.elevated }, style]} />;
}
