"""The agent's main loop, shared by the command line and the window.

run_agent() pairs if needed, then stays connected. AgentService runs it on a background thread
with its own asyncio loop so the window stays responsive, and reports what happens through a
queue that the window reads.
"""

import asyncio
import concurrent.futures
import contextlib
import logging
import queue
import threading
import time
from typing import Any, Callable

import httpx

from agent import config, connection, pairing
from agent.connection import Confirm
from agent.token_store import TokenStore

log = logging.getLogger("agent")

# Statuses: starting, pairing, connecting, connected, disconnected, offline, paused, error
StatusFn = Callable[[str, str], None]  # (status, detail)


async def get_token(cfg: config.Config, store: TokenStore, on_status: StatusFn,
                    show_code: Callable[[str], None]) -> str:
    if store.device_token:
        return store.device_token
    log.info("This PC is not paired yet.")
    delay = 2.0
    while True:
        try:
            on_status("pairing", "")
            return await pairing.pair(cfg, store, show_code)
        except (httpx.HTTPError, pairing.PairingError) as e:
            log.warning("Pairing failed: %s. Retrying in %.0f s", e, delay)
            on_status("offline", f"Cannot reach {cfg.server_url}")
            await asyncio.sleep(delay)
            delay = min(delay * 2, 60)


async def run_agent(on_status: StatusFn = lambda s, d: None,
                    show_code: Callable[[str], None] = lambda c: None,
                    confirm: Confirm | None = None) -> None:
    cfg = config.load()
    ws_url = cfg.ws_url
    store = TokenStore(cfg.server_url)
    if not cfg.folders:
        log.warning("No folders are shared yet, so the AI cannot see any files.")

    def load_guard():
        return config.load().guard()  # reread so folder changes apply without a restart

    while True:
        token = await get_token(cfg, store, on_status, show_code)
        try:
            await connection.run(token, ws_url, load_guard,
                                 on_status=lambda s: on_status(s, cfg.server_url), confirm=confirm)
        except connection.Unpaired:
            log.warning("The server no longer accepts this PC's token (it was unpaired). Pairing again.")
            store.clear()


class AgentService:
    """Runs run_agent() on a background thread. Every method is safe to call from the UI thread.

    Events put on `events`:
        ("status", status, detail)
        ("code", pairing_code)
        ("confirm", tool, args, expires_at, future)   the UI must set_result(True/False) on future
    """

    def __init__(self, events: queue.Queue):
        self.events = events
        self.paused = False
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="agent-loop", daemon=True)
        self._task: asyncio.Task | None = None

    # ---- called from the UI thread ----

    def start(self) -> None:
        if not self._thread.is_alive():
            self._thread.start()
        self.paused = False
        self._call(self._start)

    def pause(self) -> None:
        self.paused = True
        self._call(self._stop, then=lambda: self._emit("status", "paused", ""))

    def restart(self) -> None:
        """After the server URL changes."""
        self.paused = False
        self._call(self._stop, then=self._start)

    def unpair(self) -> None:
        def forget():
            TokenStore(config.load().server_url).clear()
            self._start()
        self.paused = False
        self._call(self._stop, then=forget)

    def shutdown(self) -> None:
        if self._thread.is_alive():
            fut = asyncio.run_coroutine_threadsafe(self._stop(), self._loop)
            try:
                fut.result(timeout=3)
            except Exception:
                pass
            self._loop.call_soon_threadsafe(self._loop.stop)

    # ---- runs on the agent thread ----

    def _call(self, fn: Callable[[], Any], then: Callable[[], Any] | None = None) -> None:
        async def go():
            result = fn()
            if asyncio.iscoroutine(result):
                await result
            if then:
                then()
        asyncio.run_coroutine_threadsafe(go(), self._loop)

    def _emit(self, *event: Any) -> None:
        self.events.put(event)

    def _start(self) -> None:
        if self._task and not self._task.done():
            return
        self._emit("status", "starting", "")
        self._task = self._loop.create_task(self._main())

    async def _stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
        self._task = None

    async def _main(self) -> None:
        try:
            await run_agent(
                on_status=lambda s, d: self._emit("status", s, d),
                show_code=lambda code: self._emit("code", code),
                confirm=self._confirm,
            )
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.exception("The agent stopped")
            self._emit("status", "error", str(e))

    async def _confirm(self, tool: str, args: dict[str, Any], expires_at: float | None) -> bool:
        if not config.load().confirm_on_pc:
            return True
        fut: concurrent.futures.Future[bool] = concurrent.futures.Future()
        self._emit("confirm", tool, args, expires_at, fut)
        wait = (expires_at - time.time()) if expires_at else 60
        try:
            return await asyncio.wait_for(asyncio.wrap_future(fut), timeout=max(wait, 0))
        except TimeoutError:
            return False
        finally:
            # Tells the dialog to close. The user may have answered at the same moment.
            with contextlib.suppress(concurrent.futures.InvalidStateError):
                fut.set_result(False)
