import json
import secrets

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from services.auth import get_current_user
from services.device import revoke_device_token
from worker.config.settings import settings
from worker.db.models import Device, User
from worker.db.session import get_session
from worker.devices import generate_pending_hash, generate_pairing_code, save_pairing_code, find_device_by_code, \
    hash_token, device_cmd_key, device_online_key

from redis.asyncio import Redis

r = Redis.from_url(settings.redis_url, decode_responses=True)

router = APIRouter(tags=["devices"], prefix="/device")

class DeviceIn(BaseModel):
    name: str
    os: str

class DeviceOut(BaseModel):
    name: str
    id: str
    pending_token: str

class GenerateCodeIn(BaseModel):
    id: str
    pending_token: str

class ClaimTokenIn(BaseModel):
    pending_token: str

class PairedDeviceOut(BaseModel):
    id: str
    name: str
    os: str | None
    online: bool


def split_device_name(stored: str) -> tuple[str, str | None]:
    """register_device stores "Name: <name> | OS: <os>"; the app shows the two parts separately."""
    if stored.startswith("Name: ") and " | OS: " in stored:
        name, os_name = stored[len("Name: "):].split(" | OS: ", 1)
        return name, os_name
    return stored, None


@router.get("/", response_model=list[PairedDeviceOut])
async def list_devices(session: AsyncSession = Depends(get_session), user: User = Depends(get_current_user)):
    """The user's paired PCs, and whether each one is connected right now."""
    devices = (await session.scalars(
        select(Device).where(Device.user_id == user.id, Device.token_hash.is_not(None)).order_by(Device.name)
    )).all()
    online = await r.mget([device_online_key(d.id) for d in devices]) if devices else []
    out = []
    for device, connection in zip(devices, online):
        name, os_name = split_device_name(device.name)
        out.append(PairedDeviceOut(id=device.id, name=name, os=os_name, online=connection is not None))
    return out


@router.delete("/{device_id}", status_code=204)
async def unpair_device(device_id: str, session: AsyncSession = Depends(get_session),
                        user: User = Depends(get_current_user)):
    """Unpair a PC: its token stops working, and a connected PC is disconnected right away."""
    device = await session.get(Device, device_id)
    if not device or device.user_id != user.id:
        raise HTTPException(status_code=404, detail="Device not found.")
    await revoke_device_token(device.id)
    # The token is only checked when the PC connects, so tell an open connection to close.
    # The PC then reconnects, is refused, and shows a new pairing code.
    cmd_key = device_cmd_key(device.id)
    await r.rpush(cmd_key, json.dumps({"type": "kick"}))
    await r.expire(cmd_key, 60)

@router.post("/", response_model=DeviceOut)
async def register_device(body: DeviceIn, session: AsyncSession = Depends(get_session)):
    """Register a device."""
    if not body.name or not body.os:
        raise HTTPException(status_code=400, detail="This field cannot be blank.")

    device = Device(name=f"Name: {body.name} | OS: {body.os}")
    session.add(device)

    await session.flush()

    pending_token_hash, pending_token = generate_pending_hash()

    device.pending_token_hash = pending_token_hash

    await session.commit()

    return DeviceOut(name=device.name, id=device.id, pending_token=pending_token)

@router.post("/generate")
async def generate_code_for_connection(
    body: GenerateCodeIn, session: AsyncSession = Depends(get_session)
):
    device = await session.get(Device, body.id)
    if not device or not device.pending_token_hash:
        raise HTTPException(status_code=404, detail="Device not found or already paired.")

    if not secrets.compare_digest(hash_token(body.pending_token), device.pending_token_hash):
        raise HTTPException(status_code=401, detail="Invalid pending token.")

    pairing_code = generate_pairing_code()
    await save_pairing_code(pairing_code, device.id, r)
    return {"pairing_code": pairing_code}

@router.post("/pairing/{code}")
async def pair_device(code, session: AsyncSession = Depends(get_session), user: User = Depends(get_current_user)):

    if not code.strip():
        raise HTTPException(status_code=400, detail="Please provide a valid code.")

    user = await session.get(User, user.id)

    if not user:
        raise HTTPException(status_code=404, detail="User does not exist.")

    device_id = await find_device_by_code(code, r)

    if not device_id:
        raise HTTPException(status_code=404, detail="Device is not up for pairing")

    device = await session.get(Device, device_id)

    if not device:
        raise HTTPException(status_code=404, detail="Device does not exist.")

    raw_device_token = f"dev_{secrets.token_urlsafe(32)}"
    device.user_id = user.id
    device.token_hash = hash_token(raw_device_token)

    await session.commit()

    await r.set(f"paired_token:{device.id}", raw_device_token, ex=600)

    return {"status": "paired", "device_id": device.id}

@router.post("/{device_id}/claim-token")
async def claim_device_token(device_id: str, body: ClaimTokenIn, session: AsyncSession = Depends(get_session)):
    device = await session.get(Device, device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device does not exist.")

    if not body.pending_token:
        raise HTTPException(status_code=400, detail="Please provide a valid pending token.")

    if not device.pending_token_hash:
        if device.token_hash:
            raise HTTPException(status_code=400, detail="Token already claimed.")


        raise HTTPException(status_code=400, detail="Device is not paired")

    if not secrets.compare_digest(hash_token(body.pending_token), device.pending_token_hash):
        raise HTTPException(status_code=400, detail="Invalid pending token.")

    if not device.token_hash:
        # The user has not entered the pairing code yet: tell the PC to keep polling.
        return JSONResponse(status_code=202, content={"status": "pending"})

    raw_device_token = await r.getdel(f"paired_token:{device.id}")

    if not raw_device_token:
        # Still paired in DB, but claim window expired before PC polled.
        # Either let the PC request a new pairing code or re-stage a token if still unpaired.
        raise HTTPException(
            status_code=410,
            detail="Pairing token window expired. Generate a new pairing code.",
        )

    device.pending_token_hash = None
    await session.commit()

    return {"status": "paired", "device_token": raw_device_token}

