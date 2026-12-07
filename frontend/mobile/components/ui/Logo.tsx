import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, View } from "react-native";

import { gradients } from "@/lib/theme";

/** The app mark: a gradient tile with a sparkle. Also used as the assistant avatar. */
export function Logo({ size = 64, glow = false }: { size?: number; glow?: boolean }) {
  const radius = size * 0.32;
  return (
    <View
      style={
        glow && {
          shadowColor: "#6D5EF2",
          shadowOpacity: 0.55,
          shadowRadius: size * 0.4,
          shadowOffset: { width: 0, height: size * 0.12 },
          elevation: 10,
          borderRadius: radius,
        }
      }
    >
      <LinearGradient
        colors={gradients.brandVivid}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.tile, { width: size, height: size, borderRadius: radius }]}
      >
        <Ionicons name="sparkles" size={size * 0.5} color="#FFFFFF" />
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center" },
});
