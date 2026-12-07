import Ionicons from "@expo/vector-icons/Ionicons";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { enterUp } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

type Kind = "success" | "error" | "info";
type ToastState = { id: number; text: string; kind: Kind };

const ToastContext = createContext<(text: string, kind?: Kind) => void>(() => {});

/** Shows short messages ("Copied", "Saved") at the top of the screen. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((text: string, kind: Kind = "info") => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), text, kind });
    timer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  const icon = toast?.kind === "success" ? "checkmark-circle" : toast?.kind === "error" ? "alert-circle" : "information-circle";
  const iconColor = toast?.kind === "success" ? t.success : toast?.kind === "error" ? t.danger : t.brand;

  return (
    <ToastContext.Provider value={show}>
      {children}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", paddingTop: insets.top + 8 }]}>
        {toast && (
          <Animated.View
            key={toast.id}
            entering={enterUp()}
            exiting={FadeOutUp.duration(200)}
            style={[
              styles.toast,
              {
                backgroundColor: t.dark ? "#262633" : "#16161F",
                shadowColor: "#000",
              },
            ]}
          >
            <Ionicons name={icon} size={18} color={iconColor} />
            <Text style={styles.text}>{toast.text}</Text>
          </Animated.View>
        )}
      </View>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

const styles = StyleSheet.create({
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    maxWidth: "88%",
  },
  text: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
});
