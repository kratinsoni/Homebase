import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeOut } from "react-native-reanimated";

import { FileIcon } from "@/components/documents/FileIcon";
import { PressableScale } from "@/components/ui/PressableScale";
import type { Document } from "@/lib/api";
import { enterDown, layoutSpring } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import type { Upload } from "@/lib/useDocuments";

type Props = {
  uploads: Upload[];
  documents: Document[];
  onDismiss: (id: string) => void;
};

function Chip({ name, children, onDismiss }: { name: string; children: ReactNode; onDismiss?: () => void }) {
  const t = useTheme();
  return (
    <Animated.View
      entering={enterDown()}
      exiting={FadeOut.duration(150)}
      layout={layoutSpring}
      style={[styles.chip, { backgroundColor: t.surface, borderColor: t.line }]}
    >
      <FileIcon filename={name} size={30} />
      <View style={{ maxWidth: 150 }}>
        <Text numberOfLines={1} className="text-[13px] font-semibold text-ink dark:text-ink-dark">
          {name}
        </Text>
        {children}
      </View>
      {onDismiss && (
        <PressableScale onPress={onDismiss} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Hide ${name}`}>
          <Ionicons name="close" size={15} color={t.faint} />
        </PressableScale>
      )}
    </Animated.View>
  );
}

/** Files added from this chat, shown above the composer with their live status. */
export function AttachmentStrip({ uploads, documents, onDismiss }: Props) {
  const t = useTheme();
  if (uploads.length === 0 && documents.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 6, gap: 8 }}
    >
      {uploads.map((u) => (
        <Chip key={u.key} name={u.name}>
          <Text className="text-[11.5px] text-muted dark:text-muted-dark">
            Uploading {Math.round(u.progress * 100)}%
          </Text>
        </Chip>
      ))}
      {documents.map((d) => (
        <Chip key={d.id} name={d.filename} onDismiss={() => onDismiss(d.id)}>
          <View style={styles.status}>
            {d.status === "processing" ? (
              <>
                <ActivityIndicator size="small" color={t.muted} style={styles.spinner} />
                <Text className="text-[11.5px] text-muted dark:text-muted-dark">Reading…</Text>
              </>
            ) : d.status === "ready" ? (
              <>
                <Ionicons name="checkmark-circle" size={12} color={t.success} />
                <Text style={{ fontSize: 11.5, color: t.success }}>Ready to ask about</Text>
              </>
            ) : (
              <>
                <Ionicons name="alert-circle" size={12} color={t.danger} />
                <Text numberOfLines={1} style={{ fontSize: 11.5, color: t.danger }}>
                  {d.error || "Couldn't read this file"}
                </Text>
              </>
            )}
          </View>
        </Chip>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingLeft: 6,
    paddingRight: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  status: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 1 },
  spinner: { width: 12, height: 12, transform: [{ scale: 0.55 }] },
});
