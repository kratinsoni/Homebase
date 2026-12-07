import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeOutDown } from "react-native-reanimated";

import { Button } from "@/components/ui/Button";
import type { ToolCall } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import { enterDown, layoutSpring } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

import { MONO } from "./Markdown";

function formatValue(v: unknown) {
  if (typeof v === "string") return v;
  return JSON.stringify(v, null, 2);
}

function ToolCallRow({ call }: { call: ToolCall }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const entries = Object.entries(call.args ?? {});

  return (
    <View className="rounded-2xl bg-elevated p-3 dark:bg-elevated-dark">
      <View className="flex-row items-center gap-2">
        <View className="h-7 w-7 items-center justify-center rounded-lg bg-surface dark:bg-surface-dark">
          <Ionicons name="construct" size={14} color={t.brand} />
        </View>
        <Text className="flex-1 text-[14px] font-semibold text-ink dark:text-ink-dark" style={{ fontFamily: MONO }}>
          {call.name}
        </Text>
      </View>

      {entries.length === 0 ? (
        <Text className="mt-2 text-[13px] text-muted dark:text-muted-dark">No parameters</Text>
      ) : (
        <Pressable onPress={() => setOpen((o) => !o)} className="mt-2.5 gap-1.5">
          {entries.map(([k, v]) => (
            <View key={k} className="flex-row gap-2">
              <Text className="text-[12px] text-muted dark:text-muted-dark" style={{ fontFamily: MONO, minWidth: 64 }}>
                {k}
              </Text>
              <Text
                numberOfLines={open ? undefined : 3}
                className="flex-1 text-[13px] leading-[18px] text-ink dark:text-ink-dark"
                style={{ fontFamily: MONO }}
              >
                {formatValue(v)}
              </Text>
            </View>
          ))}
        </Pressable>
      )}
    </View>
  );
}

/** Asks the user to approve or deny the tool calls the agent wants to make. */
export function ApprovalCard({ calls, onAnswer }: { calls: ToolCall[]; onAnswer: (approved: boolean) => void }) {
  const t = useTheme();

  return (
    <Animated.View
      entering={enterDown()}
      exiting={FadeOutDown.duration(180)}
      layout={layoutSpring}
      style={[styles.card, { backgroundColor: t.surface, borderColor: t.dark ? "#4A3510" : "#FDE7B0", shadowColor: t.shadow }]}
    >
      <View className="mb-3 flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/40">
          <Ionicons name="shield-checkmark" size={20} color={t.warning} />
        </View>
        <View className="flex-1">
          <Text className="text-[16px] font-bold text-ink dark:text-ink-dark">Approval needed</Text>
          <Text className="text-[13px] text-muted dark:text-muted-dark">
            The agent wants to run {calls.length === 1 ? "this action" : `${calls.length} actions`}
          </Text>
        </View>
      </View>

      <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={{ gap: 8 }} nestedScrollEnabled>
        {calls.map((c) => (
          <ToolCallRow key={c.id} call={c} />
        ))}
      </ScrollView>

      <View style={styles.buttons}>
        <Button
          title="Deny"
          icon="close"
          variant="secondary"
          size="md"
          style={{ flex: 1 }}
          onPress={() => {
            haptic.warning();
            onAnswer(false);
          }}
        />
        <Button
          title="Approve"
          icon="checkmark"
          size="md"
          style={{ flex: 1 }}
          onPress={() => {
            haptic.success();
            onAnswer(true);
          }}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginBottom: 4,
    padding: 16,
    borderRadius: 24,
    borderWidth: 1,
    shadowOpacity: 0.12,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  buttons: { flexDirection: "row", gap: 10, marginTop: 14 },
});
