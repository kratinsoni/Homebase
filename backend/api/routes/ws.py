import asyncio
import contextlib
import json
import logging
import secrets
import time
import uuid

import jwt
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from services.approvals import decide_approval
from services.auth import ALGORITHM
from services.chat import start_chat_task
from worker.config.settings import settings
from worker.db.models import Conversation, User, Device
from worker.db.session import SessionLocal
from worker.devices import (
    DEVICE_RESULT_TTL_S,
    device_cmd_key,
    device_result_key,
    hash_token,
    mark_device_offline,
    mark_device_online,
)
from worker.events import conversation_stream_key

router = APIRouter(tags=["websocket"])
logger = logging.getLogger(__name__)


async def authenticate(ws: WebSocket) -> User | None:
    try:
        msg = await asyncio.wait_for(ws.receive_json(), timeout=10)
    except (asyncio.TimeoutError, WebSocketDisconnect, ValueError):
        return None
    if msg.get("type") != "auth":
        return None
    try:
        payload = jwt.decode(msg.get("token", ""), settings.jwt_secret, algorithms=[ALGORITHM])
    except jwt.InvalidTokenError:
        return None
    async with SessionLocal() as session:
        return await session.get(User, payload.get("sub"))

def bearer_token(ws: WebSocket) -> str | None:
    """Read the device token from the Authorization header, never the URL (URLs end up in access logs)."""
    scheme, _, token = ws.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()

async def authenticate_ws_device(token: str | None, session: AsyncSession) -> Device | None:
    if not token:
        return None

    incoming_hash = hash_token(token.strip())
    result = await session.execute(select(Device).where(Device.token_hash == incoming_hash))
    device = result.scalar_one_or_none()

    if not device or not device.token_hash:
        return None
    if not secrets.compare_digest(device.token_hash, incoming_hash):
        return None
    return device

@router.websocket("/ws/conversations/{conversation_id}")
async def conversation_ws(ws: WebSocket, conversation_id: str):
    await ws.accept()

    user = await authenticate(ws)
    if user is None:
        await ws.close(code=4401, reason="Unauthorized")
        return

    async with SessionLocal() as session:
        conversation = await session.get(Conversation, conversation_id)
    if conversation is None or conversation.user_id != user.id:
        await ws.close(code=4404, reason="Conversation not found")
        return

    send_lock = asyncio.Lock()

    async def send(obj: dict):
        async with send_lock:
            await ws.send_json(obj)

    await send({"type": "ready"})

    redis = ws.app.state.redis
    key = conversation_stream_key(conversation_id)

    async def forward_events():
        # "$" = only events added after this read starts. Redis resolves it
        # with its own IDs, so it doesn't depend on this process's clock
        # matching Redis's clock. After the first event, last_id holds a real ID.
        last_id = "$"
        try:
            while True:
                result = await redis.xread({key: last_id}, block=15_000, count=100)
                for _stream, entries in result or []:
                    for event_id, fields in entries:
                        last_id = event_id
                        await send({"id": event_id, "type": fields["type"], **json.loads(fields["data"])})
        except asyncio.CancelledError:
            raise
        except Exception:
            # Without this, a crash here is silent: the socket stays open and
            # "Online" but never delivers another event. Close it so the
            # client reconnects and reloads history.
            logger.exception("Event forwarding failed for conversation %s", conversation_id)
            with contextlib.suppress(Exception):
                await ws.close(code=1011)

    async def receive_commands():
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == "message":
                text = (msg.get("text") or "").strip()
                if not text:
                    continue
                async with SessionLocal() as session:
                    try:
                        task_id = await start_chat_task(session, user, conversation_id, text)
                    except HTTPException as e:
                        await send({"type": "error", "message": e.detail})
                        continue
                await send({"type": "accepted", "task_id": task_id})
            elif msg.get("type") == "approval":
                async with SessionLocal() as session:
                    try:
                        task_id = await decide_approval(session, user, conversation_id, msg.get("approval_id", ""), bool(msg.get("approved")))
                    except HTTPException as e:
                        await send({"type": "error", "message": e.detail})
                        continue
                await send({"type": "accepted", "task_id": task_id})
            else:
                await send({"type": "error", "message": f"Unknown message type: {msg.get('type')}"})

    forward = asyncio.create_task(forward_events())
    try:
        await receive_commands()
    except WebSocketDisconnect:
        pass
    finally:
        forward.cancel()

PING_INTERVAL = 15.0
MAX_MISSED_PONGS = 3
PONG_TIMEOUT = 5.0
CMD_POLL_TIMEOUT_S = 10

@router.websocket("/ws/device")
async def device_ws(ws: WebSocket):

    async with SessionLocal() as session:
        device = await authenticate_ws_device(bearer_token(ws), session)
        if not device:
            await ws.close(code=4001, reason="Unauthorized")
            return
    await ws.accept()

    redis = ws.app.state.redis
    connection_id = uuid.uuid4().hex
    await mark_device_online(redis, device.id, connection_id)

    missed_pongs = 0
    pong_event = asyncio.Event()

    async def reader_loop() -> None:
        nonlocal missed_pongs
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                await ws.send_json({"type": "error", "detail": "Message must be valid JSON."})
                continue
            if not isinstance(msg, dict):
                await ws.send_json({"type": "error", "detail": "Message must be a JSON object."})
                continue
            if msg.get("type") == "pong":
                missed_pongs = 0
                pong_event.set()
                await mark_device_online(redis, device.id, connection_id)
            elif msg.get("type") == "tool_result":
                call_id = msg.get("call_id")
                if not isinstance(call_id, str) or not call_id:
                    await ws.send_json({"type": "error", "detail": "tool_result needs a call_id."})
                    continue
                result_key = device_result_key(call_id)
                # The TTL cleans up replies that arrive after the worker stopped waiting.
                async with redis.pipeline(transaction=True) as pipe:
                    pipe.rpush(result_key, json.dumps(msg))
                    pipe.expire(result_key, DEVICE_RESULT_TTL_S)
                    await pipe.execute()

    async def forward_loop() -> None:
        cmd_key = device_cmd_key(device.id)
        while True:
            # BLPOP must time out before the API Redis client's socket_timeout (30s),
            # or the idle read raises TimeoutError and drops the PC.
            popped = await redis.blpop([cmd_key], timeout=CMD_POLL_TIMEOUT_S)
            if not popped:
                continue
            _key, raw_payload = popped
            try:
                command = json.loads(raw_payload)
            except json.JSONDecodeError:
                logger.warning("Dropping invalid command for device %s", device.id)
                continue
            if command.get("type") == "kick":
                # The user unpaired this PC (routes/devices.py): its token is already revoked.
                with contextlib.suppress(Exception):
                    await ws.close(code=4003, reason="Device unpaired")
                return
            # The worker has already reported a timeout for an expired command: never run it.
            if command.get("expires_at", 0) < time.time():
                continue
            try:
                await ws.send_json(command)
            except Exception:
                # The socket is gone: put the command back so a reconnecting PC can still run it.
                await redis.lpush(cmd_key, raw_payload)
                raise


    async def heartbeat_loop() -> None:
        nonlocal missed_pongs
        while True:
            await asyncio.sleep(PING_INTERVAL)
            pong_event.clear()
            try:
                await ws.send_json({"type": "ping"})
            except Exception:
                missed_pongs += 1
            else:
                try:
                    await asyncio.wait_for(pong_event.wait(), timeout=PONG_TIMEOUT)
                except asyncio.TimeoutError:
                    missed_pongs += 1

            if missed_pongs >= MAX_MISSED_PONGS:
                # Only drop the connection: the PC may just be asleep or offline and will reconnect
                # with the same token. Revoking is reserved for an explicit unpair by the user.
                with contextlib.suppress(Exception):
                    await ws.close(code=4002, reason="Liveness check failed")
                return

    reader_task = asyncio.create_task(reader_loop())
    heartbeat_task = asyncio.create_task(heartbeat_loop())
    forward_task = asyncio.create_task(forward_loop())

    try:
        done, pending = await asyncio.wait(
            {reader_task, heartbeat_task, forward_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        for task in done:
            exc = task.exception()
            if exc and not isinstance(exc, WebSocketDisconnect):
                raise exc
    except WebSocketDisconnect:
        # Normal disconnect: the token stays valid so the PC can reconnect
        pass
    finally:
        for task in (reader_task, heartbeat_task, forward_task):
            if not task.done():
                task.cancel()
        with contextlib.suppress(Exception):
            await mark_device_offline(redis, device.id, connection_id)
