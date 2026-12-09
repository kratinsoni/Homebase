import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState } from "react";
import { Keyboard, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DeviceRow } from "@/components/devices/DeviceRow";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/Skeleton";
import type { PairedDevice } from "@/lib/api";
import { enterDown } from "@/lib/motion";
import { gradients, useTheme } from "@/lib/theme";
import {
  formatPairingCode,
  isCompletePairingCode,
  useDevices,
  usePairDevice,
  useUnpairDevice,
} from "@/lib/useDevices";

const STEPS = [
  "Open Homebase Desktop Agent on your PC.",
  "Choose the folders Homebase may use.",
  "Enter the pairing code it shows.",
];

export default function Devices() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState("");
  const [toUnpair, setToUnpair] = useState<PairedDevice | null>(null);

  const devices = useDevices({ live: true });
  const pair = usePairDevice({
    onPaired: () => {
      setCode("");
      Keyboard.dismiss();
    },
  });
  const unpair = useUnpairDevice();

  const list = devices.data ?? [];
  const complete = isCompletePairingCode(code);
  const submit = () => {
    if (complete && !pair.isPending) pair.mutate(code);
  };

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <View style={[styles.bar, { paddingTop: insets.top + 6, backgroundColor: t.canvas, borderBottomColor: t.line }]}>
        <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={() => router.back()} />
        <Text className="text-[17px] font-bold text-ink dark:text-ink-dark">Your PC</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={devices.isRefetching && !devices.isLoading}
            onRefresh={() => void devices.refetch()}
            tintColor={t.brand}
            colors={[t.brand]}
            progressBackgroundColor={t.surface}
          />
        }
      >
        <Animated.View entering={enterDown()}>
          <LinearGradient
            colors={t.dark ? ["#1B1934", "#14141C"] : ["#EEF0FF", "#FFFFFF"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.hero, { borderColor: t.line }]}
          >
            <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.heroIcon}>
              <Ionicons name="desktop" size={22} color="#FFFFFF" />
            </LinearGradient>
            <Text className="mt-4 text-[20px] font-bold tracking-tight text-ink dark:text-ink-dark">
              Work with files on your PC
            </Text>
            <Text className="mt-1.5 text-[14.5px] leading-[20px] text-muted dark:text-muted-dark">
              Pair your computer and Homebase can read files in the folders you share. Any change needs your
              approval first.
            </Text>

            <View style={{ marginTop: 16, gap: 10 }}>
              {STEPS.map((step, i) => (
                <View key={step} style={styles.step}>
                  <View style={[styles.stepNumber, { backgroundColor: t.brandSoft }]}>
                    <Text style={{ color: t.brand, fontSize: 12.5, fontWeight: "700" }}>{i + 1}</Text>
                  </View>
                  <Text className="flex-1 text-[14px] leading-[19px] text-ink dark:text-ink-dark">{step}</Text>
                </View>
              ))}
            </View>

            <TextInput
              value={code}
              onChangeText={(text) => setCode(formatPairingCode(text))}
              onSubmitEditing={submit}
              placeholder="ABCD-1234"
              placeholderTextColor={t.faint}
              selectionColor={t.brand}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              maxLength={9}
              returnKeyType="go"
              accessibilityLabel="Pairing code"
              style={[
                styles.codeInput,
                { color: t.ink, backgroundColor: t.surface, borderColor: complete ? t.brand : t.line },
              ]}
            />
            <Button
              title="Pair PC"
              icon="link-outline"
              loading={pair.isPending}
              disabled={!complete}
              onPress={submit}
              style={{ marginTop: 12 }}
            />
          </LinearGradient>
        </Animated.View>

        <View style={styles.sectionRow}>
          <Text className="text-[13px] font-semibold uppercase tracking-wider text-muted dark:text-muted-dark">
            Paired PCs
          </Text>
          {list.length > 0 && (
            <Text className="text-[13px] text-muted dark:text-muted-dark">
              {list.filter((d) => d.online).length} of {list.length} online
            </Text>
          )}
        </View>

        {devices.isLoading ? (
          <View className="flex-row items-center gap-3 rounded-[20px] bg-surface p-3.5 dark:bg-surface-dark">
            <Skeleton width={46} height={46} radius={15} />
            <View style={{ flex: 1, gap: 8 }}>
              <Skeleton width="55%" height={14} />
              <Skeleton width="35%" height={11} />
            </View>
          </View>
        ) : devices.isError ? (
          <View className="items-center pt-6">
            <Ionicons name="cloud-offline-outline" size={32} color={t.faint} />
            <Text className="mt-3 text-[15px] text-muted dark:text-muted-dark">Couldn’t load your PCs.</Text>
            <Text
              className="mt-3 text-[15px] font-semibold text-brand-600 dark:text-brand-400"
              onPress={() => void devices.refetch()}
            >
              Try again
            </Text>
          </View>
        ) : list.length === 0 ? (
          <Animated.View entering={FadeIn.delay(150)} className="items-center px-6 pt-6">
            <Ionicons name="desktop-outline" size={32} color={t.faint} />
            <Text className="mt-3 text-center text-[15px] text-muted dark:text-muted-dark">
              No PCs paired yet. Enter a code above to connect one.
            </Text>
          </Animated.View>
        ) : (
          <View style={{ gap: 10 }}>
            {list.map((device, i) => (
              <DeviceRow key={device.id} device={device} index={i} onUnpair={() => setToUnpair(device)} />
            ))}
          </View>
        )}
      </ScrollView>

      <ConfirmDialog
        visible={toUnpair !== null}
        title={`Unpair ${toUnpair?.name ?? "this PC"}?`}
        message="Homebase will no longer reach files on this PC. To use it again, pair it with a new code."
        confirmLabel="Unpair"
        destructive
        onCancel={() => setToUnpair(null)}
        onConfirm={() => {
          if (toUnpair) unpair.mutate(toUnpair);
          setToUnpair(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    zIndex: 1,
  },
  hero: { padding: 20, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth },
  heroIcon: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  step: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepNumber: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  codeInput: {
    marginTop: 18,
    height: 60,
    borderRadius: 16,
    borderWidth: 1.5,
    textAlign: "center",
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: 4,
    fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
  },
  sectionRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginTop: 26,
    marginBottom: 10,
    marginHorizontal: 4,
  },
});
