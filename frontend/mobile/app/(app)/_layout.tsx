import { Stack } from "expo-router";

import { useTheme } from "@/lib/theme";

// Every screen draws its own header, so the native one is hidden
export default function AppLayout() {
  const t = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: t.canvas },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="home" />
      <Stack.Screen name="chat/[id]" />
      <Stack.Screen name="documents" />
      <Stack.Screen name="devices" />
      <Stack.Screen name="settings" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
    </Stack>
  );
}
