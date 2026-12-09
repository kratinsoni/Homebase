import os
import subprocess
from pathlib import Path

import pytest

from agent.path_guard import PathGuard, SharedFolder


def make_junction(link: Path, target: Path) -> None:
    """A directory junction: like a symlink, but Windows lets anyone create one."""
    if os.name == "nt":
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True, capture_output=True)
    else:
        link.symlink_to(target, target_is_directory=True)


@pytest.fixture
def dirs(tmp_path: Path):
    """work/ (writable), photos/ (read-only), and outside/ which is not shared."""
    work, photos, outside = tmp_path / "Work", tmp_path / "Photos", tmp_path / "outside"
    for d in (work, photos, outside):
        d.mkdir()
    (work / "reports").mkdir()
    (work / "reports" / "q3.txt").write_text("q3 numbers", encoding="utf-8")
    (photos / "cat.jpg").write_bytes(b"\xff\xd8\x00\x00jpeg")
    (outside / "secret.txt").write_text("do not read", encoding="utf-8")
    return tmp_path


@pytest.fixture
def guard(dirs: Path) -> PathGuard:
    return PathGuard([
        SharedFolder("work", dirs / "Work", writable=True),
        SharedFolder("photos", dirs / "Photos", writable=False),
    ])
