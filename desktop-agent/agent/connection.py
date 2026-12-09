"""The WebSocket connection to the server (/ws/device).

Server -> PC   {"type": "ping"}
               {"type": "tool_call", "call_id", "tool", "args", "expires_at"}
               {"type": "error", "detail"}
PC -> server   {"type": "pong"}
               {"type": "tool_result", "call_id", "ok": true, "output"} or {..., "ok": false, "error"}

The server drops the PC if a pong is more than 5 seconds late, so the read loop never waits on a
tool: each tool call runs in its own task, and the file work itself runs in a thread.
"""

import asyncio
import json
import logging
import random
import time
from collections import OrderedDict
from typing import Any, Awaitable, Callable

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidStatus

from agent.path_guard import PathGuard, PathNotAllowed
from agent.tools.disk_tools import TOOLS, WRITE_TOOLS, ToolError

log = logging.getLogger(__name__)
audit = logging.getLogger("agent.audit")

MAX_PARALLEL_TOOLS = 4
SEEN_CALL_IDS = 500
MAX_MESSAGE_BYTES = 8 * 1024 * 1024  # write_file content can be large
BACKOFF_START_S = 1.0
BACKOFF_MAX_S = 60.0

# Tools that can lose data: when a confirm callback is given, the user is asked on the PC first.
CONFIRM_TOOLS = {"delete", "move"}

# confirm(tool, args, expires_at) -> True to run the tool. It must answer before expires_at.
Confirm = Callable[[str, dict[str, Any], float | None], Awaitable[bool]]


class Unpaired(Exception):
    """The server rejected the device token: it was revoked, or the device was deleted."""


async def run(token: str, ws_url: str, load_guard: Callable[[], PathGuard],
              on_status: Callable[[str], None] = lambda s: None, confirm: Confirm | None = None) -> None:
    """Stay connected and serve tool calls. Returns only by raising Unpaired."""
    backoff = BACKOFF_START_S
    while True:
        on_status("connecting")
        try:
            async with connect(
                ws_url,
                additional_headers={"Authorization": f"Bearer {token}"},
                open_timeout=15,
                max_size=MAX_MESSAGE_BYTES,
            ) as ws:
                backoff = BACKOFF_START_S
                log.info("Connected to %s", ws_url)
                on_status("connected")
                await _serve(ws, load_guard, confirm)
        except InvalidStatus as e:
            # The server refuses an unknown or revoked token before accepting the socket (HTTP 403).
            if e.response.status_code in (401, 403):
                on_status("unpaired")
                raise Unpaired() from e
            log.warning("Server refused the connection: HTTP %s", e.response.status_code)
        except ConnectionClosed as e:
            code = e.rcvd.code if e.rcvd else None
            reason = e.rcvd.reason if e.rcvd else ""
            log.info("Disconnected (code %s%s)", code, f": {reason}" if reason else "")
        except (OSError, TimeoutError, InvalidHandshake) as e:
            log.warning("Cannot reach the server: %s", e or type(e).__name__)

        on_status("disconnected")
        delay = backoff * random.uniform(0.5, 1.0)
        log.info("Reconnecting in %.0f s", delay)
        await asyncio.sleep(delay)
        backoff = min(backoff * 2, BACKOFF_MAX_S)


async def _serve(ws: ClientConnection, load_guard: Callable[[], PathGuard], confirm: Confirm | None = None) -> None:
    send_lock = asyncio.Lock()
    limit = asyncio.Semaphore(MAX_PARALLEL_TOOLS)
    seen: OrderedDict[str, None] = OrderedDict()
    running: set[asyncio.Task] = set()

    async def send(message: dict[str, Any]) -> None:
        async with send_lock:
            await ws.send(json.dumps(message))

    async def handle(msg: dict[str, Any]) -> None:
        reply = await _run_tool(msg, load_guard, limit, confirm)
        if reply is None:
            return
        try:
            await send(reply)
        except ConnectionClosed:
            log.warning("Could not send the result of %s: disconnected", msg.get("tool"))

    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except (json.JSONDecodeError, TypeError):
                log.warning("Ignoring a message that is not JSON")
                continue
            if not isinstance(msg, dict):
                continue

            kind = msg.get("type")
            if kind == "ping":
                await send({"type": "pong"})
            elif kind == "tool_call":
                call_id = msg.get("call_id")
                if not isinstance(call_id, str) or not call_id:
                    log.warning("Ignoring a tool call without a call_id")
                    continue
                # The server re-queues a command it failed to send, so the same call can arrive twice.
                if call_id in seen:
                    log.info("Ignoring repeated call %s", call_id)
                    continue
                seen[call_id] = None
                if len(seen) > SEEN_CALL_IDS:
                    seen.popitem(last=False)
                task = asyncio.create_task(handle(msg))
                running.add(task)
                task.add_done_callback(running.discard)
            elif kind == "error":
                log.warning("Server says: %s", msg.get("detail"))
    finally:
        for task in running:
            task.cancel()


def _expired(msg: dict[str, Any]) -> bool:
    expires_at = msg.get("expires_at")
    return isinstance(expires_at, (int, float)) and time.time() > expires_at


async def _run_tool(msg: dict[str, Any], load_guard: Callable[[], PathGuard],
                    limit: asyncio.Semaphore, confirm: Confirm | None = None) -> dict[str, Any] | None:
    call_id, tool, args = msg["call_id"], msg.get("tool"), msg.get("args") or {}

    def result(ok: bool, text: str) -> dict[str, Any]:
        return {"type": "tool_result", "call_id": call_id, "ok": ok, ("output" if ok else "error"): text}

    if not isinstance(tool, str) or tool not in TOOLS:
        return result(False, f"Unknown tool: {tool!r}")
    if not isinstance(args, dict):
        return result(False, "args must be an object")

    async with limit:
        # Checked after waiting for a slot too: the server has already told the AI that an expired
        # call failed, so running a write now would change files behind its back.
        if _expired(msg):
            audit.warning("SKIPPED %s %s: expired before it could run", tool, _describe(args))
            return None
        if confirm is not None and tool in CONFIRM_TOOLS:
            if not await confirm(tool, args, msg.get("expires_at")):
                audit.warning("DECLINED %s %s: the user said no on the PC", tool, _describe(args))
                return result(False, "The user declined this on their PC.")
            if _expired(msg):
                audit.warning("SKIPPED %s %s: approved on the PC after the server stopped waiting", tool, _describe(args))
                return None
        started = time.monotonic()
        try:
            guard = load_guard()
            output = await asyncio.to_thread(TOOLS[tool], guard, args)
            reply = result(True, output)
        except (PathNotAllowed, ToolError) as e:
            reply = result(False, str(e))
        except FileNotFoundError:
            reply = result(False, "The file or folder does not exist.")
        except PermissionError:
            reply = result(False, "Windows denied access to this file or folder (it may be open in another program).")
        except OSError as e:
            reply = result(False, f"The PC could not do this: {e.strerror or e}")
        except Exception:
            log.exception("Tool %s failed", tool)
            reply = result(False, "Unexpected error on the PC.")

    level = logging.WARNING if tool in WRITE_TOOLS else logging.INFO
    status = "OK" if reply["ok"] else f"REFUSED/FAILED: {reply['error']}"
    audit.log(level, "%s %s -> %s (%.2fs)", tool, _describe(args), status, time.monotonic() - started)
    return reply


def _describe(args: dict[str, Any]) -> str:
    """Arguments for the log, without file contents."""
    shown = {k: (f"<{len(v)} chars>" if k == "content" and isinstance(v, str) else v) for k, v in args.items()}
    return json.dumps(shown, ensure_ascii=False)[:300]
