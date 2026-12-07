import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { ZoomOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ModelPicker } from "@/components/settings/ModelPicker";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { PressableScale } from "@/components/ui/PressableScale";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { settingsApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { haptic } from "@/lib/haptics";
import { defaultModelFor } from "@/lib/models";
import { gradients, useTheme } from "@/lib/theme";
import { enterDown, popIn } from "@/lib/motion";

const PROVIDERS: { id: string; name: string; color: string; letter: string }[] = [
  { id: "gemini", name: "Gemini", color: "#4285F4", letter: "G" },
  { id: "openai", name: "OpenAI", color: "#10A37F", letter: "O" },
  { id: "groq", name: "Groq", color: "#F55036", letter: "Q" },
  { id: "openrouter", name: "OpenRouter", color: "#6467F2", letter: "R" },
];

function Section({ title, children, index }: { title: string; children: ReactNode; index: number }) {
  return (
    <Animated.View entering={enterDown(60 + index * 70)} style={{ marginTop: 28 }}>
      <Text className="mb-2.5 ml-1 text-[13px] font-semibold uppercase tracking-wider text-muted dark:text-muted-dark">
        {title}
      </Text>
      {children}
    </Animated.View>
  );
}

function ProviderCard({ p, selected, onPress }: { p: (typeof PROVIDERS)[number]; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      feedback="select"
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[
        styles.provider,
        {
          backgroundColor: selected ? t.brandSoft : t.surface,
          borderColor: selected ? t.brand : t.line,
        },
      ]}
    >
      <View style={[styles.providerMark, { backgroundColor: `${p.color}22` }]}>
        <Text style={{ color: p.color, fontWeight: "800", fontSize: 16 }}>{p.letter}</Text>
      </View>
      <Text className="text-[15px] font-semibold text-ink dark:text-ink-dark">{p.name}</Text>
      {selected && (
        <Animated.View entering={popIn()} exiting={ZoomOut.duration(120)} style={styles.check}>
          <Ionicons name="checkmark-circle" size={22} color={t.brand} />
        </Animated.View>
      )}
    </PressableScale>
  );
}

export default function Settings() {
  const { user, logout } = useAuth();
  const t = useTheme();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["modelSettings"], queryFn: settingsApi.get });

  const [provider, setProvider] = useState("gemini");
  const [model, setModel] = useState(() => defaultModelFor("gemini"));
  const [apiKey, setApiKey] = useState("");

  // Fill the form when the saved settings arrive (adjusting state while rendering)
  const [seen, setSeen] = useState<typeof settings.data>(undefined);
  if (settings.data !== seen) {
    setSeen(settings.data);
    if (settings.data) {
      setProvider(settings.data.provider);
      setModel(settings.data.model);
    }
  }

  // A model ID only works with its own provider, so switching provider also switches the model:
  // back to the saved one, or else to that provider's suggested default.
  function chooseProvider(id: string) {
    if (id === provider) return;
    setProvider(id);
    setModel(settings.data?.provider === id ? settings.data.model : defaultModelFor(id));
  }

  const save = useMutation({
    mutationFn: () => {
      const hasSaved = !!settings.data;
      if (hasSaved && !apiKey) {
        return settingsApi.update({ provider, model: model.trim() }); // keep the old key
      }
      return settingsApi.save({ provider, model: model.trim(), api_key: apiKey.trim() });
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["modelSettings"], data);
      setApiKey("");
      haptic.success();
      toast("Settings saved", "success");
    },
    onError: (e: any) => {
      haptic.error();
      toast(e?.message ?? "Save failed", "error");
    },
  });

  const providerChanged = !!settings.data && settings.data.provider !== provider;
  const needsKey = !settings.data || providerChanged;
  const canSave = !!model.trim() && (!needsKey || !!apiKey.trim());

  function confirmLogout() {
    if (Platform.OS === "web") return void logout();
    Alert.alert("Log out?", "You'll need to sign in again to see your chats.", [
      { text: "Cancel", style: "cancel" },
      { text: "Log out", style: "destructive", onPress: () => void logout() },
    ]);
  }

  const email = user?.email ?? "";
  const initial = (email.charAt(0) || "?").toUpperCase();
  const version = Constants.expoConfig?.version ?? "1.0.0";

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <View style={[styles.bar, { paddingTop: Platform.OS === "ios" ? 14 : insets.top + 8, borderBottomColor: t.line }]}>
        <View style={{ width: 40 }} />
        <Text className="text-[17px] font-bold text-ink dark:text-ink-dark">Settings</Text>
        <IconButton icon="close" accessibilityLabel="Close settings" onPress={() => router.back()} size={36} />
      </View>

      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
        >
          {/* Profile */}
          <Animated.View entering={enterDown()}>
            <View className="flex-row items-center gap-3.5 rounded-3xl border border-line bg-surface p-4 dark:border-line-dark dark:bg-surface-dark">
              <LinearGradient colors={gradients.brandVivid} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.profileAvatar}>
                <Text style={styles.profileInitial}>{initial}</Text>
              </LinearGradient>
              <View className="flex-1">
                <Text numberOfLines={1} className="text-[17px] font-semibold text-ink dark:text-ink-dark">
                  {email.split("@")[0] || "Account"}
                </Text>
                <Text numberOfLines={1} className="mt-0.5 text-[14px] text-muted dark:text-muted-dark">
                  {email}
                </Text>
              </View>
            </View>
          </Animated.View>

          {settings.isLoading ? (
            <View style={{ marginTop: 28, gap: 12 }}>
              <Skeleton width={120} height={12} />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Skeleton height={64} radius={18} />
                </View>
                <View style={{ flex: 1 }}>
                  <Skeleton height={64} radius={18} />
                </View>
              </View>
              <Skeleton height={54} radius={16} />
              <Skeleton height={54} radius={16} />
            </View>
          ) : (
            <>
              <Section title="Provider" index={1}>
                <View style={styles.grid}>
                  {PROVIDERS.map((p) => (
                    <View key={p.id} style={{ width: "48.5%" }}>
                      <ProviderCard p={p} selected={provider === p.id} onPress={() => chooseProvider(p.id)} />
                    </View>
                  ))}
                </View>
              </Section>

              <Section title="Model" index={2}>
                <View style={{ gap: 16 }}>
                  <ModelPicker
                    provider={provider}
                    providerName={PROVIDERS.find((p) => p.id === provider)?.name ?? provider}
                    value={model}
                    onChange={setModel}
                  />
                  <TextField
                    label="API key"
                    icon="key-outline"
                    password
                    placeholder={settings.data && !providerChanged ? `Saved: ${settings.data.api_key}` : "Paste your API key"}
                    value={apiKey}
                    onChangeText={setApiKey}
                    hint={
                      providerChanged
                        ? "You switched provider, so a new key is needed."
                        : settings.data
                          ? "Leave empty to keep the saved key."
                          : "Stored securely on the server. Only you can use it."
                    }
                  />
                </View>

                <Button
                  title="Save changes"
                  icon="checkmark"
                  style={{ marginTop: 20 }}
                  loading={save.isPending}
                  disabled={!canSave}
                  onPress={() => save.mutate()}
                />
              </Section>
            </>
          )}

          <Section title="Account" index={3}>
            <View className="overflow-hidden rounded-3xl border border-line bg-surface dark:border-line-dark dark:bg-surface-dark">
              <PressableScale onPress={confirmLogout} scaleTo={0.98} style={styles.listRow}>
                <View className="h-9 w-9 items-center justify-center rounded-xl bg-red-50 dark:bg-red-950/50">
                  <Ionicons name="log-out-outline" size={19} color={t.danger} />
                </View>
                <Text className="flex-1 text-[16px] font-medium text-red-600 dark:text-red-400">Log out</Text>
                <Ionicons name="chevron-forward" size={17} color={t.faint} />
              </PressableScale>
            </View>
          </Section>

          <Text className="mt-8 text-center text-[12px] text-muted dark:text-muted-dark">Homebase · v{version}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  profileAvatar: { width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center" },
  profileInitial: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  provider: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1.5,
    minHeight: 64,
  },
  providerMark: { width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  check: { position: "absolute", top: 8, right: 8 },
  listRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
});
