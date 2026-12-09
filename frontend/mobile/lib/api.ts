const API_URL = process.env.EXPO_PUBLIC_API_URL;

let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function errorText(body: any, status: number): string {
  if (typeof body?.detail === "string") return body.detail;
  if (Array.isArray(body?.detail)) return body.detail.map((d: any) => d.msg).join(", ");
  return `Request failed (${status})`;
}

type Options = { method?: string; body?: unknown; form?: Record<string, string> };

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: string | undefined;

  if (options.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  if (authToken) headers["Authorization"] = `Bearer ${authToken}`;

  const res = await fetch(`${API_URL}${path}`, { method: options.method ?? "GET", headers, body });

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401 && authToken) onUnauthorized?.();
    throw new ApiError(res.status, errorText(data, res.status));
  }
  return data as T;
}

export function getAuthToken() {
  return authToken;
}


// --- the endpoints that the app uses ---

export type User = { id: string; email: string };
export type Conversation = { id: string; title: string };
export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; created_at: string };
export type ModelSettings = { provider: string; model: string; api_key: string };
export type ToolCall = { id: string; name: string; args: Record<string, unknown> };
export type PendingApproval = { id: string; payload: { calls: ToolCall[] }; created_at: string };

export const authApi = {
  login: (email: string, password: string) =>
    api<{ access_token: string }>("/auth/login", {
      method: "POST",
      form: { username: email, password },
    }),
  register: (email: string, password: string) =>
    api<User>("/auth/register", { method: "POST", body: { email, password } }),
  me: () => api<User>("/auth/me"),
};

export const chatApi = {
  conversations: () => api<Conversation[]>("/conversations"),
  createConversation: (title = "") =>
    api<Conversation>("/conversations", { method: "POST", body: { title } }),
  remove: (id: string) => api<void>(`/conversations/${id}`, { method: "DELETE" }),
  rename: (id: string, title: string) =>
    api<Conversation>(`/conversations/${id}/name`, { method: "PATCH", body: { title } }),
  messages: (id: string) => api<ChatMessage[]>(`/conversations/${id}/messages`),
  pendingApprovals: (id: string) =>
    api<PendingApproval[]>(`/conversations/${id}/approvals/pending`),
};

// --- documents (uploaded files the agent can search) ---

export type DocumentStatus = "processing" | "ready" | "failed";
export type Document = {
  id: string;
  filename: string;
  size_bytes: number;
  status: DocumentStatus;
  chunk_count: number;
  error: string | null;
  created_at: string;
};

/** A file picked on the device. On web, `file` holds the browser File object. */
export type UploadFile = { uri: string; name: string; mimeType?: string; file?: Blob };

// Keep in sync with ALLOWED_EXTENSIONS and MAX_UPLOAD_BYTES in backend/worker/src/worker/documents.py
export const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"] as const;
// Filter for the system file picker. It is loose on purpose: Android often reports
// .md files as "application/octet-stream", so the extension is checked after picking.
export const DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/*",
  "application/octet-stream",
];
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/**
 * Upload with XMLHttpRequest, not fetch: fetch can't report upload progress.
 * `onProgress` gets a number from 0 to 1.
 */
function uploadDocument(file: UploadFile, onProgress?: (p: number) => void): Promise<Document> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    if (file.file) {
      form.append("file", file.file, file.name); // web
    } else {
      // React Native reads the file from `uri` when it sends the request
      form.append("file", { uri: file.uri, name: file.name, type: file.mimeType || "application/octet-stream" } as any);
    }

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/documents`);
    if (authToken) xhr.setRequestHeader("Authorization", `Bearer ${authToken}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as Document);
      if (xhr.status === 401 && authToken) onUnauthorized?.();
      reject(new ApiError(xhr.status, errorText(data, xhr.status)));
    };
    xhr.onerror = () => reject(new ApiError(0, "Upload failed. Check your connection."));
    xhr.ontimeout = () => reject(new ApiError(0, "Upload timed out."));
    xhr.send(form);
  });
}

export const documentsApi = {
  list: () => api<Document[]>("/documents"),
  upload: uploadDocument,
  remove: (id: string) => api<void>(`/documents/${id}`, { method: "DELETE" }),
};

export const settingsApi = {
  // 404 means "no settings yet": return null instead of an error
  get: async (): Promise<ModelSettings | null> => {
    try {
      return await api<ModelSettings>("/me/model");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  save: (s: { provider: string; model: string; api_key: string }) =>
    api<ModelSettings>("/me/model", { method: "PUT", body: s }),
  update: (s: { provider?: string; model?: string }) =>
    api<ModelSettings>("/me/model", { method: "PATCH", body: s }),
};
// --- devices (the user's PCs running the Homebase desktop agent) ---

export type PairedDevice = { id: string; name: string; os: string | null; online: boolean };

/** Pairing codes look like "ABCD-1234" (backend/worker/src/worker/devices.py). */
export const PAIRING_CODE_LENGTH = 8;

export const devicesApi = {
  list: () => api<PairedDevice[]>("/device/"),
  // The code goes in the path; the server ignores the dash and the case
  pair: (code: string) =>
    api<{ status: string; device_id: string }>(`/device/pairing/${encodeURIComponent(code)}`, { method: "POST" }),
  unpair: (id: string) => api<void>(`/device/${id}`, { method: "DELETE" }),
};
