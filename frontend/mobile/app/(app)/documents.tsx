import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState } from "react";
import { RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DocumentRow, UploadRow } from "@/components/documents/DocumentRow";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import type { Document } from "@/lib/api";
import { enterDown, layoutSpring } from "@/lib/motion";
import { gradients, useTheme } from "@/lib/theme";
import { useDeleteDocument, useDocumentUpload, useDocuments, type Upload } from "@/lib/useDocuments";

type Row = { kind: "upload"; upload: Upload } | { kind: "doc"; doc: Document };

function ListSkeleton() {
  return (
    <View style={{ gap: 10 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} className="flex-row items-center gap-3 rounded-[20px] bg-surface p-3.5 dark:bg-surface-dark">
          <Skeleton width={46} height={46} radius={15} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width={`${65 - i * 10}%`} height={14} />
            <Skeleton width="40%" height={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

export default function Documents() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [query, setQuery] = useState("");

  const documents = useDocuments({ notify: true });
  const confirmDelete = useDeleteDocument();
  const { pick, uploads, uploading } = useDocumentUpload({
    onUploaded: (doc) => toast(`Uploaded ${doc.filename}. Reading it now…`, "info"),
  });

  const all = documents.data ?? [];
  const q = query.trim().toLowerCase();
  const filtered = q ? all.filter((d) => d.filename.toLowerCase().includes(q)) : all;
  const readyCount = all.filter((d) => d.status === "ready").length;

  const rows: Row[] = [
    ...uploads.map((upload) => ({ kind: "upload" as const, upload })),
    ...filtered.map((doc) => ({ kind: "doc" as const, doc })),
  ];

  const header = (
    <View>
      <Animated.View entering={enterDown()}>
        <LinearGradient
          colors={t.dark ? ["#1B1934", "#14141C"] : ["#EEF0FF", "#FFFFFF"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, { borderColor: t.line }]}
        >
          <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.heroIcon}>
            <Ionicons name="library" size={22} color="#FFFFFF" />
          </LinearGradient>
          <Text className="mt-4 text-[20px] font-bold tracking-tight text-ink dark:text-ink-dark">
            Give your agent something to read
          </Text>
          <Text className="mt-1.5 text-[14.5px] leading-[20px] text-muted dark:text-muted-dark">
            Upload notes, reports or contracts. In any chat, ask about them and Homebase will search them for the
            answer.
          </Text>
          <Button
            title={uploading ? "Uploading…" : "Upload documents"}
            icon="cloud-upload-outline"
            disabled={uploading}
            onPress={() => void pick()}
            style={{ marginTop: 18 }}
          />
          <Text className="mt-3 text-center text-[12px] text-muted dark:text-muted-dark">
            PDF, DOCX, TXT or Markdown · up to 20 MB each
          </Text>
        </LinearGradient>
      </Animated.View>

      {all.length > 5 && (
        <View style={[styles.search, { backgroundColor: t.elevated }]}>
          <Ionicons name="search" size={17} color={t.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search documents"
            placeholderTextColor={t.faint}
            selectionColor={t.brand}
            returnKeyType="search"
            style={[styles.searchInput, { color: t.ink }]}
          />
          {!!query && <Ionicons name="close-circle" size={17} color={t.faint} onPress={() => setQuery("")} />}
        </View>
      )}

      {(all.length > 0 || uploads.length > 0) && (
        <View style={styles.sectionRow}>
          <Text className="text-[13px] font-semibold uppercase tracking-wider text-muted dark:text-muted-dark">
            {q ? `${filtered.length} result${filtered.length === 1 ? "" : "s"}` : "Library"}
          </Text>
          {!q && all.length > 0 && (
            <Text className="text-[13px] text-muted dark:text-muted-dark">
              {readyCount} of {all.length} ready
            </Text>
          )}
        </View>
      )}
    </View>
  );

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <View style={[styles.bar, { paddingTop: insets.top + 6, backgroundColor: t.canvas, borderBottomColor: t.line }]}>
        <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={() => router.back()} />
        <Text className="text-[17px] font-bold text-ink dark:text-ink-dark">Documents</Text>
        <IconButton
          icon="add"
          accessibilityLabel="Upload documents"
          disabled={uploading}
          onPress={() => void pick()}
        />
      </View>

      <Animated.FlatList
        data={documents.isLoading ? [] : rows}
        keyExtractor={(r) => (r.kind === "upload" ? `upload-${r.upload.key}` : r.doc.id)}
        itemLayoutAnimation={layoutSpring}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={documents.isRefetching && !documents.isLoading}
            onRefresh={() => void documents.refetch()}
            tintColor={t.brand}
            colors={[t.brand]}
            progressBackgroundColor={t.surface}
          />
        }
        ListEmptyComponent={
          documents.isLoading ? (
            <View style={{ marginTop: 28 }}>
              <ListSkeleton />
            </View>
          ) : documents.isError ? (
            <View className="items-center pt-10">
              <Ionicons name="cloud-offline-outline" size={36} color={t.faint} />
              <Text className="mt-3 text-[15px] text-muted dark:text-muted-dark">Couldn’t load your documents.</Text>
              <Text
                className="mt-3 text-[15px] font-semibold text-brand-600 dark:text-brand-400"
                onPress={() => void documents.refetch()}
              >
                Try again
              </Text>
            </View>
          ) : q ? (
            <Text className="pt-8 text-center text-[15px] text-muted dark:text-muted-dark">
              No documents match “{query}”.
            </Text>
          ) : (
            <Animated.View entering={FadeIn.delay(150)} className="items-center px-6 pt-10">
              <Ionicons name="folder-open-outline" size={36} color={t.faint} />
              <Text className="mt-3 text-center text-[15px] text-muted dark:text-muted-dark">
                No documents yet. Your uploads will show here.
              </Text>
            </Animated.View>
          )
        }
        renderItem={({ item, index }) =>
          item.kind === "upload" ? (
            <UploadRow upload={item.upload} />
          ) : (
            <DocumentRow doc={item.doc} index={index - uploads.length} onDelete={() => confirmDelete(item.doc)} />
          )
        }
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
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 18,
    paddingHorizontal: 14,
    height: 42,
    borderRadius: 14,
  },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 0 },
  sectionRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginTop: 26,
    marginBottom: 10,
    marginHorizontal: 4,
  },
});
