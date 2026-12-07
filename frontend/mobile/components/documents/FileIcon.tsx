import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, Text, View } from "react-native";

import { extensionOf } from "@/lib/format";

const KINDS: Record<string, { color: string; label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  ".pdf": { color: "#E5484D", label: "PDF", icon: "document-text" },
  ".docx": { color: "#3E7BFA", label: "DOC", icon: "document-text" },
  ".md": { color: "#8B5CF6", label: "MD", icon: "logo-markdown" },
  ".txt": { color: "#64748B", label: "TXT", icon: "reader" },
};

export function fileKind(filename: string) {
  return KINDS[extensionOf(filename)] ?? { color: "#64748B", label: "FILE", icon: "document" as const };
}

/** A small tinted tile that shows the file type. */
export function FileIcon({ filename, size = 46 }: { filename: string; size?: number }) {
  const kind = fileKind(filename);
  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: size * 0.32, backgroundColor: `${kind.color}1F` },
      ]}
    >
      <Ionicons name={kind.icon} size={size * 0.42} color={kind.color} />
      <Text style={[styles.label, { color: kind.color, fontSize: Math.max(8, size * 0.19) }]}>{kind.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center", gap: 1 },
  label: { fontWeight: "800", letterSpacing: 0.4 },
});
