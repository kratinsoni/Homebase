import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { gradients, useTheme } from "@/lib/theme";

import { PressableScale } from "./PressableScale";

type Variant = "primary" | "secondary" | "ghost" | "danger";

type Props = {
  title: string;
  onPress?: () => void;
  variant?: Variant;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  size?: "md" | "lg";
  style?: StyleProp<ViewStyle>;
};

export function Button({
  title,
  onPress,
  variant = "primary",
  icon,
  loading,
  disabled,
  size = "lg",
  style,
}: Props) {
  const t = useTheme();
  const inactive = disabled || loading;
  const height = size === "lg" ? 54 : 44;

  const textColor =
    variant === "primary" ? "#FFFFFF" : variant === "danger" ? t.danger : variant === "ghost" ? t.brand : t.ink;

  const content = (
    <View style={[styles.row, { height }]}>
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={size === "lg" ? 19 : 17} color={textColor} />}
          <Text style={[styles.label, { color: textColor, fontSize: size === "lg" ? 16 : 15 }]}>{title}</Text>
        </>
      )}
    </View>
  );

  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      feedback={variant === "primary" ? "medium" : "light"}
      style={[
        styles.base,
        variant === "primary" && {
          shadowColor: t.brand,
          shadowOpacity: inactive ? 0 : t.dark ? 0.45 : 0.3,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 8 },
          elevation: inactive ? 0 : 6,
        },
        variant === "secondary" && { backgroundColor: t.elevated },
        variant === "danger" && { backgroundColor: t.dark ? "#2A1517" : "#FDECEC" },
        { opacity: disabled && !loading ? 0.5 : 1 },
        style,
      ]}
    >
      {variant === "primary" ? (
        <LinearGradient
          colors={gradients.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gradient}
        >
          {content}
        </LinearGradient>
      ) : (
        content
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: 16 },
  gradient: { borderRadius: 16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 20,
  },
  label: { fontWeight: "600", letterSpacing: 0.2 },
});
