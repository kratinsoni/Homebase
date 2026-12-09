"""First-run pairing, using the server's /device endpoints:

1. POST /device/                    register this PC, get an id and a pending token
2. POST /device/generate            get a code to show the user (valid 10 minutes)
3. the user types the code into the Homebase web app
4. POST /device/{id}/claim-token    poll: 202 while waiting, 200 with the device token once paired
"""

import asyncio
import logging
import time
from typing import Callable

import httpx

from agent.config import Config
from agent.token_store import TokenStore

log = logging.getLogger(__name__)

CLAIM_POLL_S = 2.0
CODE_LIFETIME_S = 9 * 60  # the server keeps a code for 10 minutes; get a new one a little early
MAX_RESTARTS = 3


class PairingError(Exception):
    pass


async def pair(cfg: Config, store: TokenStore, show_code: Callable[[str], None]) -> str:
    """Pair this PC with a user account and return the device token. Blocks until paired."""
    restarts = 0
    async with httpx.AsyncClient(base_url=cfg.server_url.rstrip("/"), timeout=15) as http:
        while True:
            if not (store.device_id and store.pending_token):
                await _register(http, cfg, store)

            code = await _generate_code(http, store)
            if code is None:
                # The server no longer knows this registration (deleted, or paired and claimed already).
                restarts += 1
                if restarts > MAX_RESTARTS:
                    raise PairingError("The server keeps rejecting this device's registration.")
                store.clear()
                continue

            show_code(code)
            outcome = await _wait_for_claim(http, store)
            if outcome == "paired":
                return store.device_token or ""
            if outcome == "restart":
                restarts += 1
                if restarts > MAX_RESTARTS:
                    raise PairingError("The server keeps rejecting this device's registration.")
                store.clear()
            # outcome == "new_code": loop and show a fresh code


async def _register(http: httpx.AsyncClient, cfg: Config, store: TokenStore) -> None:
    r = await http.post("/device/", json={"name": cfg.device_name, "os": cfg.os_name})
    _raise_for_unexpected(r, {200})
    body = r.json()
    store.save_registration(body["id"], body["pending_token"])
    log.info("Registered this PC as device %s", body["id"])


async def _generate_code(http: httpx.AsyncClient, store: TokenStore) -> str | None:
    r = await http.post("/device/generate", json={"id": store.device_id, "pending_token": store.pending_token})
    if r.status_code in (401, 404):
        return None
    _raise_for_unexpected(r, {200})
    return r.json()["pairing_code"]


async def _wait_for_claim(http: httpx.AsyncClient, store: TokenStore) -> str:
    deadline = time.monotonic() + CODE_LIFETIME_S
    while time.monotonic() < deadline:
        r = await http.post(f"/device/{store.device_id}/claim-token", json={"pending_token": store.pending_token})
        if r.status_code == 202:
            await asyncio.sleep(CLAIM_POLL_S)
            continue
        if r.status_code == 200:
            store.save_device_token(r.json()["device_token"])
            log.info("Paired")
            return "paired"
        if r.status_code == 410:
            log.warning("Paired, but the token was not collected in time. Showing a new code.")
            return "new_code"
        if r.status_code in (400, 404):
            log.warning("Server rejected the claim (%s): %s", r.status_code, r.text)
            return "restart"
        _raise_for_unexpected(r, set())
    log.info("The pairing code expired. Showing a new one.")
    return "new_code"


def _raise_for_unexpected(r: httpx.Response, ok: set[int]) -> None:
    if r.status_code not in ok:
        raise PairingError(f"{r.request.method} {r.request.url.path} returned {r.status_code}: {r.text[:200]}")
