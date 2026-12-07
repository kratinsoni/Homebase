import { type ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { haptic } from "@/lib/haptics";
import { pressSpring } from "@/lib/motion";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = Omit<PressableProps, "style" | "children"> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** How small the element gets while pressed */
  scaleTo?: number;
  /** Haptic feedback on press in */
  feedback?: keyof typeof haptic | false;
};

/** A Pressable that shrinks a little when touched, then eases back without a rebound. */
export function PressableScale({
  children,
  style,
  scaleTo = 0.96,
  feedback = "light",
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}: Props) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      style={[style, animated]}
      onPressIn={(e) => {
        scale.set(withSpring(scaleTo, pressSpring));
        if (feedback) haptic[feedback]();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.set(withSpring(1, pressSpring));
        onPressOut?.(e);
      }}
    >
      {children}
    </AnimatedPressable>
  );
}
