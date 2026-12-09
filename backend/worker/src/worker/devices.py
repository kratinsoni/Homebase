import hashlib
import secrets
import string
from redis.asyncio import Redis

ALPHABET = string.ascii_uppercase + string.digits

TTL_CODE = 60*10

# The PC answers a ping every 15s, so a key that is not refreshed for 45s means the PC is gone
# even if its socket was never closed cleanly.
DEVICE_ONLINE_TTL_S = 45

# A result the worker never picks up (it already timed out) is deleted after this.
DEVICE_RESULT_TTL_S = 120

# Delete the online key only if it still belongs to this connection, so a stale connection closing
# cannot mark a PC offline that has already reconnected.
_DELETE_IF_OWNER = """
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0
"""

def device_online_key(device_id: str) -> str:
    return f"device:online:{device_id}"

def device_cmd_key(device_id: str) -> str:
    return f"device:cmd:{device_id}"

def device_result_key(call_id: str) -> str:
    return f"device:result:{call_id}"

async def mark_device_online(r: Redis, device_id: str, connection_id: str) -> None:
    """Called when the PC connects and on every pong: the key expires if the PC stops answering."""
    await r.set(device_online_key(device_id), connection_id, ex=DEVICE_ONLINE_TTL_S)

async def mark_device_offline(r: Redis, device_id: str, connection_id: str) -> None:
    await r.eval(_DELETE_IF_OWNER, 1, device_online_key(device_id), connection_id)

def generate_pending_hash():
    token = secrets.token_urlsafe(32)

    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()

    return token_hash, token

def generate_pairing_code(group_size: int = 4, groups: int = 2) -> str:
    raw = "".join(secrets.choice(ALPHABET) for _ in range(group_size * groups))
    return "-".join(
        raw[i : i + group_size] for i in range(0, len(raw), group_size)
    )

def normalize_code(code: str) -> str:
    return code.upper().replace("-", "").strip()

async def save_pairing_code(code: str, device_id: str, r: Redis) -> None:
    key = f"pairingcode:{normalize_code(code)}"
    await r.set(key, device_id, ex=TTL_CODE)

async def find_device_by_code(submitted_code: str, r: Redis) -> str | None:
    key = f"pairingcode:{normalize_code(submitted_code)}"
    # Atomically fetches device_id and deletes the key so it cannot be reused
    return await r.getdel(key)

def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()