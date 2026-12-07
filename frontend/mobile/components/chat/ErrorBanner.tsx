import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeOutDown } from "react-native-reanimated";

import { enterDown } from "@/lib/motion";
import { useTheme } from "@/lib/theme";

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const t = useTheme();
  return (
    <Animated.View entering={enterDown()} exiting={FadeOutDown.duration(160)} style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
      <View className="flex-row items-center gap-2.5 rounded-2xl border border-red-200 bg-red-50 py-2.5 pl-3.5 pr-2.5 dark:border-red-900/60 dark:bg-red-950/50">
        <Ionicons name="alert-circle" size={18} color={t.danger} />
        <Text className="flex-1 text-[14px] leading-[19px] text-red-700 dark:text-red-300">{message}</Text>
        <Pressable hitSlop={10} onPress={onDismiss} accessibilityLabel="Dismiss error">
          <Ionicons name="close" size={18} color={t.danger} />
        </Pressable>
      </View>
    </Animated.View>
  );
}
