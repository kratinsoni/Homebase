import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform } from "react-native";

import { useToast } from "@/components/ui/Toast";
import {
  ApiError,
  DOCUMENT_EXTENSIONS,
  DOCUMENT_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  documentsApi,
  type Document,
} from "@/lib/api";
import { extensionOf } from "@/lib/format";
import { haptic } from "@/lib/haptics";

export const DOCUMENTS_KEY = ["documents"] as const;

/**
 * The user's documents. While any of them is still being read by the worker,
 * the list refreshes every few seconds so the status updates on its own.
 *
 * Pass `notify` on one mounted screen to get a toast when a document finishes.
 */
export function useDocuments({ notify = false }: { notify?: boolean } = {}) {
  const toast = useToast();
  const query = useQuery({
    queryKey: DOCUMENTS_KEY,
    queryFn: documentsApi.list,
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === "processing") ? 2500 : false),
  });

  // Toast when a document moves from "processing" to "ready" or "failed"
  const previous = useRef<Map<string, Document["status"]> | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const before = previous.current;
    previous.current = new Map(query.data.map((d) => [d.id, d.status]));
    if (!notify || !before) return;

    for (const d of query.data) {
      if (before.get(d.id) !== "processing") continue;
      if (d.status === "ready") {
        haptic.success();
        toast(`${d.filename} is ready`, "success");
      } else if (d.status === "failed") {
        haptic.error();
        toast(`Couldn't read ${d.filename}`, "error");
      }
    }
  }, [query.data, notify, toast]);

  return query;
}

/**
 * Deletes a document after asking the user. The row disappears right away,
 * and comes back with an error toast if the server refuses.
 */
export function useDeleteDocument() {
  const toast = useToast();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (doc: Document) => documentsApi.remove(doc.id),
    onMutate: async (doc) => {
      await queryClient.cancelQueries({ queryKey: DOCUMENTS_KEY });
      const before = queryClient.getQueryData<Document[]>(DOCUMENTS_KEY);
      queryClient.setQueryData<Document[]>(DOCUMENTS_KEY, (list) => list?.filter((d) => d.id !== doc.id));
      return { before };
    },
    onSuccess: (_data, doc) => {
      haptic.success();
      toast(`Deleted ${doc.filename}`, "success");
    },
    onError: (e: any, doc, ctx) => {
      // 404: it's already gone, so keep it removed
      if (e instanceof ApiError && e.status === 404) return;
      if (ctx?.before) queryClient.setQueryData(DOCUMENTS_KEY, ctx.before);
      haptic.error();
      toast(e?.message ?? `Couldn't delete ${doc.filename}`, "error");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY }),
  });

  const confirmDelete = useCallback(
    (doc: Document) => {
      const message = "Homebase will no longer be able to search it. This can't be undone.";
      if (Platform.OS === "web") {
        if (globalThis.confirm?.(`Delete ${doc.filename}?\n\n${message}`)) mutation.mutate(doc);
        return;
      }
      haptic.warning();
      Alert.alert(`Delete ${doc.filename}?`, message, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => mutation.mutate(doc) },
      ]);
    },
    [mutation],
  );

  return confirmDelete;
}

export type Upload = { key: string; name: string; progress: number };

/** Opens the system file picker and uploads the chosen files, tracking progress. */
export function useDocumentUpload({ onUploaded }: { onUploaded?: (doc: Document) => void } = {}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [uploads, setUploads] = useState<Upload[]>([]);

  const uploadOne = useCallback(
    async (asset: DocumentPicker.DocumentPickerAsset) => {
      const name = asset.name;
      if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(extensionOf(name))) {
        haptic.error();
        toast(`${name}: use PDF, DOCX, TXT or MD`, "error");
        return;
      }
      if (asset.size != null && asset.size > MAX_UPLOAD_BYTES) {
        haptic.error();
        toast(`${name} is larger than 20 MB`, "error");
        return;
      }

      const key = `${Date.now()}-${name}`;
      setUploads((u) => [...u, { key, name, progress: 0 }]);
      try {
        const doc = await documentsApi.upload(
          { uri: asset.uri, name, mimeType: asset.mimeType, file: asset.file },
          (progress) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress } : x))),
        );
        // Show it right away, then let polling pick up the status changes
        queryClient.setQueryData<Document[]>(DOCUMENTS_KEY, (list) => [doc, ...(list ?? []).filter((d) => d.id !== doc.id)]);
        void queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY });
        onUploaded?.(doc);
      } catch (e: any) {
        haptic.error();
        toast(e?.message ?? `Couldn't upload ${name}`, "error");
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    },
    [onUploaded, queryClient, toast],
  );

  const pick = useCallback(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: DOCUMENT_MIME_TYPES,
      multiple: true,
      copyToCacheDirectory: true,
      base64: false, // web: keep the File object instead of reading it all into memory
    });
    if (result.canceled) return;
    await Promise.all(result.assets.map(uploadOne));
  }, [uploadOne]);

  return { pick, uploads, uploading: uploads.length > 0 };
}
