import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { IconButton } from "@/components/ui/IconButton";
import type { Document } from "@/lib/api";
import { formatBytes, timeAgo } from "@/lib/format";
import { enterDown, popIn, stagger } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import type { Upload } from "@/lib/useDocuments";

import { FileIcon } from "./FileIcon";

function StatusBadge({ status }: { status: Document["status"] }) {
  const t = useTheme();
  if (status === "processing") {
    return (
      <View style={[styles.badge, { backgroundColor: t.elevated }]}>
        <ActivityIndicator size="small" color={t.muted} style={{ transform: [{ scale: 0.7 }] }} />
        <Text style={[styles.badgeText, { color: t.muted }]}>Reading</Text>
      </View>
    );
  }
  if (status === "failed") {
    return (
      <Animated.View entering={FadeIn} style={[styles.badge, { backgroundColor: t.dark ? "#2A1517" : "#FDECEC" }]}>
        <Ionicons name="alert-circle" size={14} color={t.danger} />
        <Text style={[styles.badgeText, { color: t.danger }]}>Failed</Text>
      </Animated.View>
    );
  }
  return (
    <Animated.View entering={popIn()} style={[styles.badge, { backgroundColor: t.dark ? "#10291A" : "#E8F7EE" }]}>
      <Ionicons name="checkmark-circle" size={14} color={t.success} />
      <Text style={[styles.badgeText, { color: t.success }]}>Ready</Text>
    </Animated.View>
  );
}

export function DocumentRow({ doc, index, onDelete }: { doc: Document; index: number; onDelete: () => void }) {
  const t = useTheme();
  const meta = [
    formatBytes(doc.size_bytes),
    doc.status === "ready" ? `${doc.chunk_count} passage${doc.chunk_count === 1 ? "" : "s"}` : null,
    timeAgo(doc.created_at),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Animated.View
      entering={index < 12 ? enterDown(stagger(index)) : FadeIn}
      exiting={FadeOut.duration(180)}
      style={[styles.row, { backgroundColor: t.surface, borderColor: t.line }]}
    >
      <FileIcon filename={doc.filename} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text numberOfLines={1} className="text-[15px] font-semibold text-ink dark:text-ink-dark">
          {doc.filename}
        </Text>
        <View style={styles.metaRow}>
          <StatusBadge status={doc.status} />
          <Text numberOfLines={1} className="shrink text-[12.5px] text-muted dark:text-muted-dark">
            {meta}
          </Text>
        </View>
        {doc.status === "failed" && !!doc.error && (
          <Text numberOfLines={2} style={{ color: t.danger, fontSize: 12.5, lineHeight: 17 }}>
            {doc.error}
          </Text>
        )}
      </View>
      <IconButton
        icon="trash-outline"
        accessibilityLabel={`Delete ${doc.filename}`}
        onPress={onDelete}
        filled={false}
        size={36}
        color={t.faint}
      />
    </Animated.View>
  );
}

/** A file that is still being sent to the server. */
export function UploadRow({ upload }: { upload: Upload }) {
  const t = useTheme();
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.set(withTiming(upload.progress, { duration: 200 }));
  }, [progress, upload.progress]);

  const bar = useAnimatedStyle(() => ({ width: `${Math.max(4, progress.value * 100)}%` }));
  const done = upload.progress >= 1;

  return (
    <Animated.View entering={enterDown()} style={[styles.row, { backgroundColor: t.surface, borderColor: t.line }]}>
      <FileIcon filename={upload.name} />
      <View style={{ flex: 1, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text numberOfLines={1} className="flex-1 text-[15px] font-semibold text-ink dark:text-ink-dark">
            {upload.name}
          </Text>
          <Text className="text-[12px] font-medium text-muted dark:text-muted-dark">
            {done ? "Saving…" : `${Math.round(upload.progress * 100)}%`}
          </Text>
        </View>
        <View style={[styles.track, { backgroundColor: t.elevated }]}>
          <Animated.View style={[styles.fill, { backgroundColor: t.brand }, bar]} />
        </View>
      </View>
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
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  badgeText: { fontSize: 11.5, fontWeight: "600" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  track: { height: 5, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 3 },
});
