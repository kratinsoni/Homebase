import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/Toast";

import { ApiError, chatApi, type Conversation } from "./api";
import { haptic } from "./haptics";

// Keep in sync with the title[:200] cut in backend/api/routes/chat.py
export const MAX_TITLE_LENGTH = 200;

/** Puts a new title into the cached chat list, so every screen shows it at once. */
export function setCachedTitle(queryClient: QueryClient, id: string, title: string) {
  let found = false;
  queryClient.setQueryData<Conversation[]>(["conversations"], (list) =>
    list?.map((c) => {
      if (c.id !== id) return c;
      found = true;
      return { ...c, title };
    }),
  );
  // The list is not loaded yet, or this chat is not in it: fetch it
  if (!found) queryClient.invalidateQueries({ queryKey: ["conversations"] });
}

/** Renames a chat. The new title shows at once and goes back if the server refuses it. */
export function useRenameConversation() {
  const queryClient = useQueryClient();
  const toast = useToast();

  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => chatApi.rename(id, title),
    onMutate: async ({ id, title }) => {
      await queryClient.cancelQueries({ queryKey: ["conversations"] });
      const previous = queryClient.getQueryData<Conversation[]>(["conversations"]);
      setCachedTitle(queryClient, id, title);
      return { previous };
    },
    onError: (e: any, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["conversations"], ctx.previous);
      toast(e?.message ?? "Could not rename the chat", "error");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["conversations"] }),
  });
}

/**
 * Deletes one or more chats. They leave the list at once. Chats the server
 * could not delete come back when the list reloads, and a toast says so.
 */
export function useDeleteConversations() {
  const queryClient = useQueryClient();
  const toast = useToast();

  return useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => chatApi.remove(id)));
      // 404 = already gone, which is what we wanted
      const failed = results.filter(
        (r) => r.status === "rejected" && !(r.reason instanceof ApiError && r.reason.status === 404),
      );
      return { deleted: ids.length - failed.length, failed: failed.length };
    },
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: ["conversations"] });
      const gone = new Set(ids);
      queryClient.setQueryData<Conversation[]>(["conversations"], (list) => list?.filter((c) => !gone.has(c.id)));
    },
    onSuccess: ({ deleted, failed }, ids) => {
      for (const id of ids) {
        queryClient.removeQueries({ queryKey: ["messages", id] });
        queryClient.removeQueries({ queryKey: ["approvals", id] });
      }
      if (failed === 0) {
        haptic.success();
        toast(deleted === 1 ? "Chat deleted" : `${deleted} chats deleted`, "success");
      } else {
        haptic.error();
        toast(failed === ids.length ? "Could not delete" : `${failed} of ${ids.length} could not be deleted`, "error");
      }
    },
    onError: (e: any) => toast(e?.message ?? "Could not delete", "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["conversations"] }),
  });
}
