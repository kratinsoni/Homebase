"""Device id and tokens, kept in Windows Credential Manager (through keyring), never in a plain file.

Entries are stored per server URL, so pointing the agent at another server starts a fresh pairing.
"""

import contextlib
import os

import keyring
from keyring.errors import PasswordDeleteError

_DEVICE_ID = "device_id"
_PENDING_TOKEN = "pending_token"
_DEVICE_TOKEN = "device_token"


class TokenStore:
    def __init__(self, server_url: str):
        prefix = os.getenv("HOMEBASE_AGENT_KEYRING_PREFIX", "homebase-agent")
        self._service = f"{prefix}:{server_url.rstrip('/')}"

    def _get(self, key: str) -> str | None:
        return keyring.get_password(self._service, key)

    def _set(self, key: str, value: str | None) -> None:
        if value is None:
            with contextlib.suppress(PasswordDeleteError):
                keyring.delete_password(self._service, key)
        else:
            keyring.set_password(self._service, key, value)

    @property
    def device_id(self) -> str | None:
        return self._get(_DEVICE_ID)

    @property
    def pending_token(self) -> str | None:
        return self._get(_PENDING_TOKEN)

    @property
    def device_token(self) -> str | None:
        return self._get(_DEVICE_TOKEN)

    def save_registration(self, device_id: str, pending_token: str) -> None:
        self._set(_DEVICE_ID, device_id)
        self._set(_PENDING_TOKEN, pending_token)
        self._set(_DEVICE_TOKEN, None)

    def save_device_token(self, token: str) -> None:
        self._set(_DEVICE_TOKEN, token)
        self._set(_PENDING_TOKEN, None)  # no longer needed once paired

    def clear(self) -> None:
        for key in (_DEVICE_ID, _PENDING_TOKEN, _DEVICE_TOKEN):
            self._set(key, None)
