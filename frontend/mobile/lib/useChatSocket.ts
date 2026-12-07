import { useCallback, useEffect, useRef, useState } from "react";

import { getAuthToken } from "./api";

// https://... → wss://...   and   http://... → ws://...
const WS_URL = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/^http/, "ws");

export type ServerEvent = { type: string; [key: string]: any };
export type SocketStatus = "connecting" | "ready" | "closed";

export function useChatSocket(
  conversationId: string,
  onEvent: (event: ServerEvent) => void,
  onFatalClose: (code: number) => void,
) {
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  const onFatalRef = useRef(onFatalClose);
  onEventRef.current = onEvent;
  onFatalRef.current = onFatalClose;

  const [status, setStatus] = useState<SocketStatus>("connecting");

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      setStatus("connecting");
      const ws = new WebSocket(`${WS_URL}/ws/conversations/${conversationId}`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "auth", token: getAuthToken() }));
      };

      ws.onmessage = (e) => {
        const event: ServerEvent = JSON.parse(e.data);
        if (event.type === "ready") {
          attempt = 0;
          setStatus("ready");
        }
        onEventRef.current(event);
      };

      ws.onclose = (e) => {
        wsRef.current = null;
        setStatus("closed");
        if (stopped) return;                          // the screen closed it
        if (e.code === 4401 || e.code === 4404) {     // do not retry these
          onFatalRef.current(e.code);
          return;
        }
        const delay = Math.min(1000 * 2 ** attempt, 10_000);
        attempt += 1;
        timer = setTimeout(connect, delay);
      };
    }

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [conversationId]);

  const send = useCallback((obj: object): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }, []);

  return { status, send };
}