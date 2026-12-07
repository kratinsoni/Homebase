import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/lib/theme";

import { PressableScale } from "./PressableScale";

type Props = {
  icon: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  size?: number;
  color?: string;
  /** Draws a round filled background */
  filled?: boolean;
  disabled?: boolean;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
};

export function IconButton({ icon, onPress, size = 40, color, filled = true, disabled, accessibilityLabel, style }: Props) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      scaleTo={0.88}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.base,
        { width: size, height: size, borderRadius: size / 2 },
        filled && { backgroundColor: t.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.line },
        disabled && { opacity: 0.4 },
        style,
      ]}
    >
      <Ionicons name={icon} size={size * 0.5} color={color ?? t.ink} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: "center", justifyContent: "center" },
});
