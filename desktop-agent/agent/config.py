"""Settings and shared folders, stored in %APPDATA%\\Homebase\\agent.json.

Secrets (tokens) are not kept here: see token_store.py.
The file is read again for every tool call, so folder changes apply without a restart.
"""

import json
import os
import platform
import socket
from dataclasses import dataclass, field
from pathlib import Path

from agent.path_guard import FOLDER_NAME_RE, PathGuard, SharedFolder


def app_dir() -> Path:
    # HOMEBASE_AGENT_HOME lets tests and a second agent instance use their own folder.
    override = os.getenv("HOMEBASE_AGENT_HOME")
    base = Path(override) if override else Path(os.getenv("APPDATA", Path.home())) / "Homebase"
    base.mkdir(parents=True, exist_ok=True)
    return base


def config_path() -> Path:
    return app_dir() / "agent.json"


class ConfigError(Exception):
    pass


@dataclass
class Config:
    server_url: str = "http://localhost:8000"
    device_name: str = field(default_factory=socket.gethostname)
    folders: list[SharedFolder] = field(default_factory=list)
    # Ask in a popup on this PC before a delete or move, on top of the approval in Homebase.
    confirm_on_pc: bool = True

    @property
    def os_name(self) -> str:
        return f"{platform.system()} {platform.release()}"

    @property
    def ws_url(self) -> str:
        base = self.server_url.rstrip("/")
        if base.startswith("https://"):
            return "wss://" + base[len("https://"):] + "/ws/device"
        if base.startswith("http://"):
            return "ws://" + base[len("http://"):] + "/ws/device"
        raise ConfigError(f"The server URL must start with http:// or https:// (got {self.server_url!r}).")

    def guard(self) -> PathGuard:
        return PathGuard(self.folders)

    def add_folder(self, name: str, path: str, writable: bool) -> SharedFolder:
        if not FOLDER_NAME_RE.match(name):
            raise ConfigError("A folder name may use letters, digits, - and _ (up to 32 characters).")
        if any(f.name.lower() == name.lower() for f in self.folders):
            raise ConfigError(f'A folder named "{name}" is already shared.')
        real = Path(path).expanduser().resolve()
        if not real.is_dir():
            raise ConfigError(f'"{real}" is not a folder.')
        folder = SharedFolder(name=name, path=real, writable=writable)
        self.folders.append(folder)
        return folder

    def set_writable(self, name: str, writable: bool) -> None:
        self.folders = [
            SharedFolder(f.name, f.path, writable) if f.name.lower() == name.lower() else f
            for f in self.folders
        ]

    def remove_folder(self, name: str) -> None:
        before = len(self.folders)
        self.folders = [f for f in self.folders if f.name.lower() != name.lower()]
        if len(self.folders) == before:
            raise ConfigError(f'No shared folder named "{name}".')


def load() -> Config:
    path = config_path()
    if not path.exists():
        return Config()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise ConfigError(f"Could not read {path}: {e}") from e
    cfg = Config()
    cfg.server_url = raw.get("server_url", cfg.server_url)
    cfg.device_name = raw.get("device_name", cfg.device_name)
    cfg.confirm_on_pc = bool(raw.get("confirm_on_pc", True))
    cfg.folders = [
        SharedFolder(name=f["name"], path=Path(f["path"]), writable=bool(f.get("writable", False)))
        for f in raw.get("folders", [])
        if FOLDER_NAME_RE.match(str(f.get("name", ""))) and f.get("path")
    ]
    return cfg


def save(cfg: Config) -> None:
    data = {
        "server_url": cfg.server_url,
        "device_name": cfg.device_name,
        "confirm_on_pc": cfg.confirm_on_pc,
        "folders": [{"name": f.name, "path": str(f.path), "writable": f.writable} for f in cfg.folders],
    }
    path = config_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, path)
