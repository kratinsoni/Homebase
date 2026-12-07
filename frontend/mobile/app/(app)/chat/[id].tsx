import Ionicons from "@expo/vector-icons/Ionicons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Animated, { ZoomOut } from "react-native-reanimated";

import { ApprovalCard } from "@/components/chat/ApprovalCard";
import { RenameDialog } from "@/components/chat/RenameDialog";
import { AttachmentStrip } from "@/components/chat/AttachmentStrip";
import { ChatHeader } from "@/components/chat/ChatHeader";
import { Composer } from "@/components/chat/Composer";
import { EmptyChat } from "@/components/chat/EmptyChat";
import { ErrorBanner } from "@/components/chat/ErrorBanner";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { TypingIndicator, type Activity } from "@/components/chat/TypingIndicator";
import { PressableScale } from "@/components/ui/PressableScale";
import { Skeleton } from "@/components/ui/Skeleton";
import { chatApi, type ChatMessage, type Document, type ToolCall } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { haptic } from "@/lib/haptics";
import { popIn } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import { useChatSocket, type ServerEvent } from "@/lib/useChatSocket";
import { setCachedTitle, useRenameConversation } from "@/lib/useConversations";
import { useDocumentUpload, useDocuments } from "@/lib/useDocuments";

type Approval = { approval_id: string; calls: ToolCall[] };

type Row =
  | { kind: "message"; message: ChatMessage; showAvatar: boolean }
  | { kind: "streaming"; message: ChatMessage; showAvatar: boolean }
  | { kind: "typing"; showAvatar: boolean };

const THINKING: Activity = { icon: "sparkles", text: "Thinking…" };
const toolLabel = (name: string) => name.replace(/[_-]+/g, " ");

function HistorySkeleton() {
  return (
    <View style={{ padding: 16, gap: 22 }}>
      <View style={{ alignItems: "flex-end" }}>
        <Skeleton width="60%" height={44} radius={20} />
      </View>
      <View style={{ gap: 8 }}>
        <Skeleton width={110} height={20} radius={10} />
        <Skeleton width="92%" />
        <Skeleton width="85%" />
        <Skeleton width="55%" />
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Skeleton width="45%" height={44} radius={20} />
      </View>
    </View>
  );
}

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { logout } = useAuth();
  const t = useTheme();
  const queryClient = useQueryClient();

  const history = useQuery({ queryKey: ["messages", id], queryFn: () => chatApi.messages(id) });
  const pending = useQuery({ queryKey: ["approvals", id], queryFn: () => chatApi.pendingApprovals(id) });
  const conversations = useQuery({ queryKey: ["conversations"], queryFn: chatApi.conversations, staleTime: 30_000 });
  const savedTitle = conversations.data?.find((c) => c.id === id)?.title ?? "";
  const title = savedTitle || "New chat";
  const rename = useRenameConversation();
  const [renaming, setRenaming] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState("");
  const [activity, setActivity] = useState<Activity | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [text, setText] = useState("");
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);

  // Documents added from this chat, shown above the composer until dismissed
  const documents = useDocuments({ notify: true });
  const [attachedIds, setAttachedIds] = useState<string[]>([]);
  const onUploaded = useCallback((doc: Document) => setAttachedIds((ids) => [...ids, doc.id]), []);
  const upload = useDocumentUpload({ onUploaded });
  const attached = attachedIds
    .map((docId) => documents.data?.find((d) => d.id === docId))
    .filter((d): d is Document => !!d);

  const listRef = useRef<FlatList<Row>>(null);
  const nearBottom = useRef(true);
  // Messages that arrived while this screen is open get an entrance animation
  const animateIds = useRef(new Set<string>());
  const streamed = useRef(false);

  // The server's history is the truth: use it each time it loads.
  // (State is adjusted while rendering, the React way to react to new data.)
  const [seenHistory, setSeenHistory] = useState<ChatMessage[] | undefined>(undefined);
  if (history.data !== seenHistory) {
    setSeenHistory(history.data);
    if (history.data) setMessages(history.data);
  }

  // A pending approval from the server (for example, after an app restart)
  const [seenPending, setSeenPending] = useState<typeof pending.data>(undefined);
  if (pending.data !== seenPending) {
    setSeenPending(pending.data);
    const first = pending.data?.[0];
    setApproval(first ? { approval_id: first.id, calls: first.payload.calls } : null);
  }

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  // Keyboard: keep the newest message visible, and drop the bottom safe-area padding
  useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(showEvt, () => {
      setKeyboardOpen(true);
      scrollToEnd();
    });
    const b = Keyboard.addListener(hideEvt, () => setKeyboardOpen(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, [scrollToEnd]);

  const reloadFromServer = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["messages", id] });
    queryClient.invalidateQueries({ queryKey: ["approvals", id] });
  }, [id, queryClient]);

  const handleEvent = useCallback(
    (e: ServerEvent) => {
      switch (e.type) {
        case "ready":
          reloadFromServer(); // after a reconnect, catch up with missed events
          break;
        case "status":
          setBusy(true);
          setActivity(THINKING);
          break;
        case "token":
          setActivity(null);
          streamed.current = true;
          setStreaming((s) => s + e.text);
          break;
        case "tool_call":
          setActivity(
            e.name === "search_documents"
              ? { icon: "library-outline", text: "Searching your documents…" }
              : { icon: "construct-outline", text: `Using ${toolLabel(e.name)}…` },
          );
          break;
        case "tool_result":
          setActivity({ icon: "checkmark-circle-outline", text: `${toolLabel(e.name)} finished` });
          break;
        case "approval_required":
          setStreaming("");
          setActivity(null);
          haptic.warning();
          setApproval({ approval_id: e.approval_id, calls: e.calls });
          break;
        case "message":
          // A reply that was not streamed has not been on screen yet: animate it in
          if (!streamed.current) animateIds.current.add(e.id);
          streamed.current = false;
          setStreaming("");
          setMessages((m) => [
            ...m,
            { id: e.id, role: "assistant", content: e.content, created_at: new Date().toISOString() },
          ]);
          break;
        case "title":
          // The agent named the chat after its first reply
          if (e.title) setCachedTitle(queryClient, id, e.title);
          break;
        case "error":
          haptic.error();
          setError(e.message ?? e.content ?? "Something went wrong.");
          if (!e.task_id) {
            // A rejected command, for example "Answer the pending approval first"
            setBusy(false);
            reloadFromServer(); // remove the optimistic message that the server did not save
          }
          break;
        case "done":
          setActivity(null);
          setBusy(false);
          streamed.current = false;
          if (e.state === "failed") setStreaming("");
          queryClient.invalidateQueries({ queryKey: ["conversations"] });
          break;
      }
    },
    [id, queryClient, reloadFromServer],
  );

  const { status, send } = useChatSocket(id, handleEvent, (code) => {
    if (code === 4401) void logout();
    else setError("This chat was not found.");
  });

  function sendText(raw: string) {
    const t = raw.trim();
    if (!t || busy || approval) return;
    if (!send({ type: "message", text: t })) {
      haptic.error();
      setError("Not connected. Please wait a moment and try again.");
      return;
    }
    const localId = `local-${Date.now()}`;
    animateIds.current.add(localId);
    nearBottom.current = true;
    setError(null);
    setText("");
    setBusy(true);
    setActivity(THINKING);
    setMessages((m) => [...m, { id: localId, role: "user", content: t, created_at: new Date().toISOString() }]);
  }

  function answer(approved: boolean) {
    if (!approval) return;
    if (!send({ type: "approval", approval_id: approval.approval_id, approved })) {
      setError("Not connected. Please wait a moment and try again.");
      return;
    }
    setError(null);
    setApproval(null);
    setBusy(true);
    setActivity(approved ? { icon: "play-circle-outline", text: "Continuing…" } : { icon: "close-circle-outline", text: "Cancelling…" });
  }

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distance = contentSize.height - layoutMeasurement.height - contentOffset.y;
    nearBottom.current = distance < 120;
    const jump = distance > 320;
    if (jump !== showJump) setShowJump(jump);
  }

  // Build the list: messages, then the growing reply or the "typing" row
  const rows: Row[] = messages.map((m, i) => ({
    kind: "message",
    message: m,
    showAvatar: m.role === "assistant" && messages[i - 1]?.role !== "assistant",
  }));
  const lastIsAssistant = messages[messages.length - 1]?.role === "assistant";
  if (streaming) {
    rows.push({
      kind: "streaming",
      message: { id: "streaming", role: "assistant", content: streaming, created_at: "" },
      showAvatar: !lastIsAssistant,
    });
  } else if (busy && !approval) {
    rows.push({ kind: "typing", showAvatar: !lastIsAssistant });
  }

  const isEmpty = !history.isLoading && rows.length === 0;

  return (
    <View className="flex-1 bg-canvas dark:bg-canvas-dark">
      <ChatHeader title={title} status={status} busy={busy} onRename={() => setRenaming(true)} />
      <RenameDialog
        visible={renaming}
        initialTitle={savedTitle}
        onCancel={() => setRenaming(false)}
        onSave={(newTitle) => {
          setRenaming(false);
          rename.mutate({ id, title: newTitle });
        }}
      />

      <KeyboardAvoidingView className="flex-1" behavior="padding">
        {history.isLoading ? (
          <View className="flex-1">
            <HistorySkeleton />
          </View>
        ) : isEmpty ? (
          <EmptyChat onPick={sendText} disabled={status !== "ready" || !!approval} />
        ) : (
          <View className="flex-1">
            <FlatList
              ref={listRef}
              data={rows}
              keyExtractor={(r) => (r.kind === "typing" ? "typing" : r.message.id)}
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              onScroll={onScroll}
              scrollEventThrottle={32}
              onContentSizeChange={() => nearBottom.current && scrollToEnd()}
              onLayout={() => scrollToEnd(false)}
              renderItem={({ item }) =>
                item.kind === "typing" ? (
                  <TypingIndicator activity={activity ?? THINKING} showAvatar={item.showAvatar} />
                ) : (
                  <MessageBubble
                    message={item.message}
                    showAvatar={item.showAvatar}
                    streaming={item.kind === "streaming"}
                    animate={animateIds.current.has(item.message.id)}
                  />
                )
              }
            />

            {showJump && (
              <Animated.View entering={popIn()} exiting={ZoomOut.duration(150)} style={styles.jump}>
                <PressableScale
                  onPress={() => scrollToEnd()}
                  accessibilityLabel="Scroll to newest message"
                  style={[styles.jumpBtn, { backgroundColor: t.surface, borderColor: t.line, shadowColor: t.shadow }]}
                >
                  <Ionicons name="arrow-down" size={18} color={t.ink} />
                </PressableScale>
              </Animated.View>
            )}
          </View>
        )}

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        {approval && <ApprovalCard calls={approval.calls} onAnswer={answer} />}

        <AttachmentStrip
          uploads={upload.uploads}
          documents={attached}
          onDismiss={(docId) => setAttachedIds((ids) => ids.filter((x) => x !== docId))}
        />

        <Composer
          onAttach={() => void upload.pick()}
          attaching={upload.uploading}
          value={text}
          onChangeText={setText}
          onSend={() => sendText(text)}
          busy={busy}
          locked={!!approval}
          keyboardOpen={keyboardOpen}
        />
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  jump: { position: "absolute", bottom: 12, alignSelf: "center" },
  jumpBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.15,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
});
