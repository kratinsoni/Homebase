import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RenameDialog } from "@/components/chat/RenameDialog";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IconButton } from "@/components/ui/IconButton";
import { Logo } from "@/components/ui/Logo";
import { PressableScale } from "@/components/ui/PressableScale";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { chatApi, settingsApi, type Conversation } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { haptic } from "@/lib/haptics";
import { enterDown, enterUp, layoutSpring, popIn, stagger } from "@/lib/motion";
import { accentFor, gradients, useTheme } from "@/lib/theme";
import { useDeleteConversations, useRenameConversation } from "@/lib/useConversations";
import { useDevices } from "@/lib/useDevices";
import { useDocuments } from "@/lib/useDocuments";

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Up late";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

type RowProps = {
  item: Conversation;
  index: number;
  /** Selection mode is on: a tap selects instead of opening the chat */
  selecting: boolean;
  selected: boolean;
  onPress: () => void;
  onLongPress: () => void;
};

function ConversationRow({ item, index, selecting, selected, onPress, onLongPress }: RowProps) {
  const t = useTheme();
  const colors = accentFor(item.id);
  const title = item.title || "New chat";

  return (
    <Animated.View entering={index < 12 ? enterDown(stagger(index)) : FadeIn}>
      <PressableScale
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityHint={selecting ? undefined : "Long press to select"}
        accessibilityActions={[{ name: "longpress", label: "Select" }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === "longpress" && onLongPress()}
        scaleTo={0.98}
        feedback="select"
        style={[
          styles.row,
          { backgroundColor: selected ? t.brandSoft : t.surface, borderColor: selected ? t.brand : t.line },
        ]}
      >
        <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.rowAvatar}>
          {item.title ? (
            <Text style={styles.rowInitial}>{item.title.trim().charAt(0).toUpperCase()}</Text>
          ) : (
            <Ionicons name="chatbubble-ellipses" size={20} color="#FFFFFF" />
          )}
        </LinearGradient>
        <View className="flex-1">
          <Text numberOfLines={1} className="text-[16px] font-semibold text-ink dark:text-ink-dark">
            {title}
          </Text>
          <Text numberOfLines={1} className="mt-0.5 text-[13px] text-muted dark:text-muted-dark">
            {item.title ? "Continue the conversation" : "No messages yet"}
          </Text>
        </View>
        {selecting ? (
          <Ionicons
            name={selected ? "checkmark-circle" : "ellipse-outline"}
            size={24}
            color={selected ? t.brand : t.faint}
          />
        ) : (
          <Ionicons name="chevron-forward" size={18} color={t.faint} />
        )}
      </PressableScale>
    </Animated.View>
  );
}

function ListSkeleton() {
  return (
    <View style={{ gap: 10 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} className="flex-row items-center gap-3 rounded-[20px] bg-surface p-3.5 dark:bg-surface-dark">
          <Skeleton width={46} height={46} radius={15} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width={`${70 - i * 8}%`} height={14} />
            <Skeleton width="40%" height={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

function EmptyState() {
  const float = useSharedValue(0);
  useEffect(() => {
    float.set(withRepeat(withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.sin) }), -1, true));
  }, [float]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: -5 * float.value }] }));

  return (
    <Animated.View entering={enterDown()} style={{ alignItems: "center", paddingTop: 48, paddingHorizontal: 24 }}>
      <Animated.View style={style}>
        <Logo size={76} glow />
      </Animated.View>
      <Text className="mt-8 text-center text-[22px] font-bold tracking-tight text-ink dark:text-ink-dark">
        No conversations yet
      </Text>
      <Text className="mt-2 text-center text-[15px] leading-[21px] text-muted dark:text-muted-dark">
        Tap “New chat” to start talking with your agent.
      </Text>
    </Animated.View>
  );
}

export default function Home() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<Conversation | null>(null);
  const rename = useRenameConversation();
  const remove = useDeleteConversations();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const conversations = useQuery({ queryKey: ["conversations"], queryFn: chatApi.conversations });
  const settings = useQuery({ queryKey: ["modelSettings"], queryFn: settingsApi.get });
  const documents = useDocuments();
  const docCount = documents.data?.length ?? 0;
  const docsProcessing = !!documents.data?.some((d) => d.status === "processing");
  const devices = useDevices();
  const pcCount = devices.data?.length ?? 0;
  const pcOnline = !!devices.data?.some((d) => d.online);

  const newChat = useMutation({
    mutationFn: () => chatApi.createConversation(),
    onSuccess: (conv) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      router.push(`/chat/${conv.id}`);
    },
    onError: (e: any) => toast(e?.message ?? "Could not create a chat", "error"),
  });

  // Collapsing header: the big title scrolls away and a small one fades in at the top
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const compactTitle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [40, 80], [0, 1], "clamp"),
    transform: [{ translateY: interpolate(scrollY.value, [40, 80], [6, 0], "clamp") }],
  }));
  const barBorder = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [0, 60], [0, 1], "clamp") }));
  const bigTitle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 60], [1, 0], "clamp"),
    transform: [{ scale: interpolate(scrollY.value, [-100, 0], [1.08, 1], "clamp") }],
  }));

  const name = user?.email?.split("@")[0] ?? "";
  const initial = (name.charAt(0) || "?").toUpperCase();
  const q = query.trim().toLowerCase();
  const all = conversations.data ?? [];
  const list = q ? all.filter((c) => (c.title || "new chat").toLowerCase().includes(q)) : all;

  // Selection mode is on while at least one chat is selected.
  // Only chats still in the list count (one may have been deleted elsewhere).
  const selectedChats = all.filter((c) => selected.has(c.id));
  const selecting = selectedChats.length > 0;
  const allSelected = list.length > 0 && list.every((c) => selected.has(c.id));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const clearSelection = useCallback(() => setSelected(new Set()), []);

  // Android back button leaves selection mode instead of leaving the screen
  useFocusEffect(
    useCallback(() => {
      if (!selecting) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        clearSelection();
        return true;
      });
      return () => sub.remove();
    }, [selecting, clearSelection]),
  );

  const header = (
    <View style={{ paddingTop: 4 }}>
      <Animated.View style={[bigTitle, { transformOrigin: "left" }]}>
        <Text className="text-[15px] font-medium text-muted dark:text-muted-dark">
          {greeting()}
          {name ? `, ${name}` : ""}
        </Text>
        <Text className="mt-0.5 text-[34px] font-bold tracking-tight text-ink dark:text-ink-dark">Chats</Text>
      </Animated.View>

      {settings.data === null && (
        <Animated.View entering={enterDown()} style={{ marginTop: 18 }}>
          <PressableScale onPress={() => router.push("/settings")} scaleTo={0.98}>
            <LinearGradient colors={gradients.brandVivid} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.banner}>
              <View style={styles.bannerIcon}>
                <Ionicons name="key" size={20} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.bannerTitle}>Connect your AI model</Text>
                <Text style={styles.bannerText}>Add a provider and API key to start chatting.</Text>
              </View>
              <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
            </LinearGradient>
          </PressableScale>
        </Animated.View>
      )}

      <Animated.View entering={FadeIn} style={styles.pills}>
        {settings.data && (
          <PressableScale
            onPress={() => router.push("/settings")}
            feedback="select"
            style={[styles.pill, styles.modelPill, { backgroundColor: t.surface, borderColor: t.line }]}
          >
            <View style={[styles.modelDot, { backgroundColor: t.success }]} />
            <Text numberOfLines={1} className="shrink text-[13px] font-medium text-ink dark:text-ink-dark">
              {settings.data.model}
            </Text>
            <Text className="text-[13px] capitalize text-muted dark:text-muted-dark">· {settings.data.provider}</Text>
            <Ionicons name="chevron-down" size={13} color={t.muted} />
          </PressableScale>
        )}
        <PressableScale
          onPress={() => router.push("/documents")}
          feedback="select"
          accessibilityLabel="Documents"
          style={[styles.pill, { backgroundColor: t.surface, borderColor: t.line }]}
        >
          <Ionicons name="library-outline" size={14} color={t.brand} />
          <Text className="text-[13px] font-medium text-ink dark:text-ink-dark">Documents</Text>
          {docCount > 0 && (
            <Text className="text-[13px] text-muted dark:text-muted-dark">
              · {docsProcessing ? "reading…" : docCount}
            </Text>
          )}
          <Ionicons name="chevron-forward" size={13} color={t.muted} />
        </PressableScale>
        <PressableScale
          onPress={() => router.push("/devices")}
          feedback="select"
          accessibilityLabel={pcCount > 0 ? `Your PC, ${pcOnline ? "online" : "offline"}` : "Connect your PC"}
          style={[styles.pill, { backgroundColor: t.surface, borderColor: t.line }]}
        >
          {pcCount > 0 ? (
            <View style={[styles.modelDot, { backgroundColor: pcOnline ? t.success : t.faint }]} />
          ) : (
            <Ionicons name="desktop-outline" size={14} color={t.brand} />
          )}
          <Text className="text-[13px] font-medium text-ink dark:text-ink-dark">
            {pcCount > 0 ? "Your PC" : "Connect PC"}
          </Text>
          {pcCount > 0 && (
            <Text className="text-[13px] text-muted dark:text-muted-dark">· {pcOnline ? "online" : "offline"}</Text>
          )}
          <Ionicons name="chevron-forward" size={13} color={t.muted} />
        </PressableScale>
      </Animated.View>

      {all.length > 3 && (
        <View style={[styles.search, { backgroundColor: t.elevated }]}>
          <Ionicons name="search" size={17} color={t.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search chats"
            placeholderTextColor={t.faint}
            selectionColor={t.brand}
            returnKeyType="search"
            style={[styles.searchInput, { color: t.ink }]}
          />
          {!!query && <Ionicons name="close-circle" size={17} color={t.faint} onPress={() => setQuery("")} />}
        </View>
      )}

      {all.length > 0 && (
        <Text className="mb-2.5 ml-1 mt-6 text-[13px] font-semibold uppercase tracking-wider text-muted dark:text-muted-dark">
          {q ? `${list.length} result${list.length === 1 ? "" : "s"}` : "Recent"}
        </Text>
      )}
      {all.length === 0 && <View style={{ height: 16 }} />}
    </View>
  );

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      {/* Top bar */}
      <View style={[styles.bar, { paddingTop: insets.top + 6, backgroundColor: t.canvas }]}>
        {selecting ? (
          <Animated.View key="selecting" entering={FadeIn.duration(150)} style={styles.selectBar}>
            <IconButton icon="close" accessibilityLabel="Cancel selection" onPress={clearSelection} />
            <Text style={[styles.compactTitle, styles.selectTitle, { color: t.ink }]} accessibilityLiveRegion="polite">
              {selectedChats.length} selected
            </Text>
            <Text
              onPress={() => setSelected(allSelected ? new Set() : new Set(list.map((c) => c.id)))}
              accessibilityRole="button"
              className="px-1 py-2 text-[15px] font-semibold text-brand-600 dark:text-brand-400"
            >
              {allSelected ? "Deselect all" : "Select all"}
            </Text>
          </Animated.View>
        ) : (
          <>
            <PressableScale onPress={() => router.push("/settings")} accessibilityLabel="Account and settings" scaleTo={0.9}>
              <LinearGradient colors={gradients.brand} style={styles.avatar}>
                <Text style={styles.avatarText}>{initial}</Text>
              </LinearGradient>
            </PressableScale>
            <Animated.Text style={[styles.compactTitle, { color: t.ink }, compactTitle]}>Chats</Animated.Text>
            <IconButton icon="settings-outline" accessibilityLabel="Settings" onPress={() => router.push("/settings")} />
          </>
        )}
        <Animated.View style={[styles.barBorder, { backgroundColor: t.line }, barBorder]} />
      </View>

      <Animated.FlatList
        data={conversations.isLoading ? [] : list}
        keyExtractor={(c) => c.id}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        itemLayoutAnimation={layoutSpring}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 110 }}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={conversations.isRefetching && !conversations.isLoading}
            onRefresh={() => void conversations.refetch()}
            tintColor={t.brand}
            colors={[t.brand]}
            progressBackgroundColor={t.surface}
          />
        }
        ListEmptyComponent={
          conversations.isLoading ? (
            <ListSkeleton />
          ) : conversations.isError ? (
            <View className="items-center pt-12">
              <Ionicons name="cloud-offline-outline" size={40} color={t.faint} />
              <Text className="mt-3 text-[15px] text-muted dark:text-muted-dark">Couldn’t load your chats.</Text>
              <Text className="mt-3 text-[15px] font-semibold text-brand-600 dark:text-brand-400" onPress={() => conversations.refetch()}>
                Try again
              </Text>
            </View>
          ) : q ? (
            <Text className="pt-10 text-center text-[15px] text-muted dark:text-muted-dark">No chats match “{query}”.</Text>
          ) : (
            <EmptyState />
          )
        }
        renderItem={({ item, index }) => (
          <ConversationRow
            item={item}
            index={index}
            selecting={selecting}
            selected={selected.has(item.id)}
            onPress={() => (selecting ? toggle(item.id) : router.push(`/chat/${item.id}`))}
            onLongPress={() => {
              haptic.medium();
              toggle(item.id);
            }}
          />
        )}
      />

      <RenameDialog
        visible={!!renaming}
        initialTitle={renaming?.title ?? ""}
        onCancel={() => setRenaming(null)}
        onSave={(title) => {
          if (renaming) rename.mutate({ id: renaming.id, title });
          setRenaming(null);
          clearSelection();
        }}
      />

      <ConfirmDialog
        visible={confirmingDelete}
        title={selectedChats.length === 1 ? "Delete this chat?" : `Delete ${selectedChats.length} chats?`}
        message={`${selectedChats.length === 1 ? "Its" : "Their"} messages are deleted too. This can’t be undone.`}
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => {
          remove.mutate(selectedChats.map((c) => c.id));
          setConfirmingDelete(false);
          clearSelection();
        }}
      />

      {selecting ? (
        /* Actions for the selected chats */
        <Animated.View
          key="actions"
          entering={enterUp()}
          style={[
            styles.actionBar,
            { bottom: insets.bottom + 16, backgroundColor: t.surface, borderColor: t.line, shadowColor: t.shadow },
          ]}
        >
          <Button
            title="Rename"
            icon="pencil"
            variant="secondary"
            size="md"
            disabled={selectedChats.length !== 1}
            onPress={() => setRenaming(selectedChats[0])}
            style={{ flex: 1 }}
          />
          <Button
            title={selectedChats.length > 1 ? `Delete (${selectedChats.length})` : "Delete"}
            icon="trash-outline"
            variant="danger"
            size="md"
            onPress={() => setConfirmingDelete(true)}
            style={{ flex: 1 }}
          />
        </Animated.View>
      ) : (
        /* Floating "New chat" button */
        <Animated.View key="fab" entering={popIn(250)} style={[styles.fabWrap, { bottom: insets.bottom + 20 }]}>
          <PressableScale
            onPress={() => newChat.mutate()}
            disabled={newChat.isPending}
            feedback="medium"
            scaleTo={0.93}
            style={[styles.fabShadow, { shadowColor: t.brand }]}
          >
            <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fab}>
              {newChat.isPending ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Ionicons name="create-outline" size={20} color="#FFFFFF" />
              )}
              <Text style={styles.fabText}>New chat</Text>
            </LinearGradient>
          </PressableScale>
        </Animated.View>
      )}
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
    zIndex: 1,
  },
  barBorder: { position: "absolute", left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  compactTitle: { fontSize: 17, fontWeight: "700" },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowAvatar: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  rowInitial: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
  banner: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 22 },
  bannerIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  bannerTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  bannerText: { color: "rgba(255,255,255,0.85)", fontSize: 13, marginTop: 2 },
  pills: { marginTop: 12, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modelPill: { maxWidth: "100%", flexShrink: 1 },
  modelDot: { width: 7, height: 7, borderRadius: 4 },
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
  fabWrap: { position: "absolute", right: 20 },
  selectBar: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  selectTitle: { flex: 1 },
  actionBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    gap: 10,
    padding: 10,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.15,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  fabShadow: {
    borderRadius: 999,
    shadowOpacity: 0.4,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  fab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 56,
    paddingHorizontal: 22,
    borderRadius: 999,
  },
  fabText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
