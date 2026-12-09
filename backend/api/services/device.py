from worker.db.models import Device
from worker.db.session import SessionLocal


async def revoke_device_token(device_id: str) -> None:
    # Open a fresh session so background cleanup never collides with request sessions
    async with SessionLocal() as session:
        device = await session.get(Device, device_id)
        if device:
            device.token_hash = None
            device.user_id = None
            await session.commit()