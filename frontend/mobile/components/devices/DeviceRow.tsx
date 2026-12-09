import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { IconButton } from "@/components/ui/IconButton";
import type { PairedDevice } from "@/lib/api";
import { enterDown, layoutSpring, popIn, stagger } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

function StatusBadge({ online }: { online: boolean }) {
  const t = useTheme();
  const color = online ? t.success : t.muted;
  return (
    <Animated.View
      key={online ? "on" : "off"}
      entering={popIn()}
      style={[styles.badge, { backgroundColor: online ? (t.dark ? "#10291A" : "#E8F7EE") : t.elevated }]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.badgeText, { color }]}>{online ? "Online" : "Offline"}</Text>
    </Animated.View>
  );
}

export function DeviceRow({ device, index, onUnpair }: { device: PairedDevice; index: number; onUnpair: () => void }) {
  const t = useTheme();
  const laptop = /mac|darwin/i.test(device.os ?? "");

  return (
    <Animated.View
      entering={index < 12 ? enterDown(stagger(index)) : FadeIn}
      exiting={FadeOut.duration(180)}
      layout={layoutSpring}
      style={[styles.row, { backgroundColor: t.surface, borderColor: t.line }]}
    >
      <View style={[styles.icon, { backgroundColor: t.brandSoft }]}>
        <Ionicons name={laptop ? "laptop-outline" : "desktop-outline"} size={22} color={t.brand} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <Text numberOfLines={1} className="text-[15px] font-semibold text-ink dark:text-ink-dark">
          {device.name}
        </Text>
        <View style={styles.metaRow}>
          <StatusBadge online={device.online} />
          {!!device.os && (
            <Text numberOfLines={1} className="shrink text-[12.5px] text-muted dark:text-muted-dark">
              {device.os}
            </Text>
          )}
        </View>
        {!device.online && (
          <Text className="text-[12.5px] leading-[17px] text-muted dark:text-muted-dark">
            Start Homebase Desktop Agent on this PC to use it.
          </Text>
        )}
      </View>
      <IconButton
        icon="unlink-outline"
        accessibilityLabel={`Unpair ${device.name}`}
        onPress={onUnpair}
        filled={false}
        size={36}
        color={t.faint}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 11.5, fontWeight: "600" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 7 },
});
