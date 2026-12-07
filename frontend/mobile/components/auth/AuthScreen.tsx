import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View, type TextInputInstance } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AuroraBackground } from "@/components/ui/AuroraBackground";
import { Button } from "@/components/ui/Button";
import { Logo } from "@/components/ui/Logo";
import { TextField } from "@/components/ui/TextField";
import { useAuth } from "@/lib/auth";
import { haptic } from "@/lib/haptics";
import { useTheme } from "@/lib/theme";
import { enterDown, layoutSpring } from "@/lib/motion";

type Mode = "login" | "register";

const COPY = {
  login: {
    title: "Welcome back",
    subtitle: "Sign in to pick up where you left off.",
    action: "Sign in",
    switchText: "New to Homebase?",
    switchAction: "Create an account",
    switchTo: "/register",
  },
  register: {
    title: "Create your account",
    subtitle: "Your own AI agent, a tap away.",
    action: "Create account",
    switchText: "Already have an account?",
    switchAction: "Sign in",
    switchTo: "/login",
  },
} as const;

const enter = (i: number) => enterDown(80 + i * 70);

export function AuthScreen({ mode }: { mode: Mode }) {
  const { login, register } = useAuth();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const copy = COPY[mode];

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);

  const canSubmit = email.trim().length > 0 && password.length > 0;

  async function onSubmit() {
    if (!canSubmit || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") await login(email.trim(), password);
      else await register(email.trim(), password);
      haptic.success();
    } catch (e: any) {
      haptic.error();
      setError(e?.message ?? (mode === "login" ? "Sign in failed" : "Sign up failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <AuroraBackground />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 24,
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 24,
          }}
        >
          <Animated.View entering={enterDown()} style={{ marginBottom: 32, alignItems: "flex-start" }}>
            <Logo size={60} glow />
          </Animated.View>

          <Animated.View entering={enter(1)}>
            <Text className="text-[32px] font-bold tracking-tight text-ink dark:text-ink-dark">{copy.title}</Text>
          </Animated.View>
          <Animated.View entering={enter(2)}>
            <Text className="mb-9 mt-2 text-base text-muted dark:text-muted-dark">{copy.subtitle}</Text>
          </Animated.View>

          <Animated.View entering={enter(3)} style={{ gap: 16 }}>
            <TextField
              label="Email"
              icon="mail-outline"
              placeholder="you@example.com"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="next"
              submitBehavior="submit"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
            <TextField
              ref={passwordRef}
              label="Password"
              icon="lock-closed-outline"
              placeholder={mode === "register" ? "Choose a strong password" : "Your password"}
              password
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              textContentType={mode === "register" ? "newPassword" : "password"}
              returnKeyType="go"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={onSubmit}
            />
          </Animated.View>

          {error && (
            <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
              <View className="mt-4 flex-row items-center gap-2 rounded-2xl bg-red-50 px-4 py-3 dark:bg-red-950/60">
                <Ionicons name="alert-circle" size={18} color={t.danger} />
                <Text className="flex-1 text-sm text-red-700 dark:text-red-300">{error}</Text>
              </View>
            </Animated.View>
          )}

          <Animated.View entering={enter(4)} layout={layoutSpring} style={{ marginTop: 28 }}>
            <Button title={copy.action} onPress={onSubmit} loading={busy} disabled={!canSubmit} />
          </Animated.View>

          <Animated.View
            entering={enter(5)}
            style={{ marginTop: 32, flexDirection: "row", justifyContent: "center", gap: 4 }}
          >
            <Text className="text-[15px] text-muted dark:text-muted-dark">{copy.switchText}</Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                haptic.select();
                router.replace(copy.switchTo);
              }}
            >
              <Text className="text-[15px] font-semibold text-brand-600 dark:text-brand-400">{copy.switchAction}</Text>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
