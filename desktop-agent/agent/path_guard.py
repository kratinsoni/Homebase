"""Decides which files the agent may touch.

The server never sends real Windows paths. It sends paths that start with the name of a folder
the user shared, e.g. "work/reports/q3.txt". PathGuard turns that into the real path
(D:\\Work\\reports\\q3.txt) and refuses anything that would end up outside the shared folders.

Every path from the server is treated as hostile: the AI can be tricked, and the server can be
compromised. Nothing here trusts the server to have checked anything.
"""

import os
import re
from dataclasses import dataclass
from pathlib import Path

MAX_PATH_CHARS = 1024

# Windows treats these as devices, in any folder and with any extension ("NUL.txt" is still NUL).
_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
    *(f"COM{i}" for i in "123456789¹²³"),
    *(f"LPT{i}" for i in "123456789¹²³"),
}
# Characters Windows does not allow in names. ":" would also open alternate data streams
# ("file.txt:hidden") and drive letters ("C:"); "*" and "?" are wildcards.
_BAD_CHARS = re.compile(r'[<>:"|?*\x00-\x1f]')
FOLDER_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")


class PathNotAllowed(Exception):
    """The path is outside the shared folders, malformed, or needs a permission the folder lacks."""


@dataclass(frozen=True)
class SharedFolder:
    name: str     # what the AI sees, e.g. "work"
    path: Path    # the real folder, e.g. D:\Work
    writable: bool


@dataclass(frozen=True)
class Resolved:
    folder: SharedFolder
    real: Path     # the real path, after following links
    root: Path     # the real path of the shared folder

    @property
    def is_root(self) -> bool:
        return _same(self.real, self.root)

    @property
    def display(self) -> str:
        """The path as the AI should see it, e.g. "work/reports/q3.txt"."""
        return to_display(self.folder, self.root, self.real)


def _norm(p: Path | str) -> str:
    return os.path.normcase(os.path.normpath(str(p)))


def _same(a: Path, b: Path) -> bool:
    return _norm(a) == _norm(b)


def is_inside(path: Path | str, root: Path | str) -> bool:
    path_n, root_n = _norm(path), _norm(root)
    try:
        return os.path.commonpath([path_n, root_n]) == root_n
    except ValueError:  # different drives
        return False


def to_display(folder: SharedFolder, root: Path, real: Path) -> str:
    rel = os.path.relpath(real, root)
    return folder.name if rel == "." else f"{folder.name}/{Path(rel).as_posix()}"


def check_segment(segment: str) -> None:
    if segment == "..":
        raise PathNotAllowed('".." is not allowed in paths.')
    if _BAD_CHARS.search(segment):
        raise PathNotAllowed(f'"{segment}" contains a character that is not allowed.')
    if segment != segment.rstrip(" ."):
        raise PathNotAllowed(f'"{segment}" ends with a space or a dot.')
    if segment.split(".")[0].strip().upper() in _RESERVED_NAMES:
        raise PathNotAllowed(f'"{segment}" is a reserved Windows name.')


class PathGuard:
    def __init__(self, folders: list[SharedFolder]):
        self._folders = {f.name.lower(): f for f in folders}

    @property
    def folders(self) -> list[SharedFolder]:
        return list(self._folders.values())

    def resolve(self, path: str, *, write: bool = False, allow_root: bool = True) -> Resolved:
        """Turn "work/reports/q3.txt" into the real path, or raise PathNotAllowed.

        write: the operation changes something, so the folder must be writable.
        allow_root: False for operations that must not hit the shared folder itself (delete, move).
        """
        if not isinstance(path, str) or not path.strip():
            raise PathNotAllowed("A path is required.")
        if len(path) > MAX_PATH_CHARS:
            raise PathNotAllowed("The path is too long.")

        cleaned = path.strip().replace("\\", "/")
        if cleaned.startswith("/"):
            raise PathNotAllowed("Absolute paths are not allowed. Start with a shared folder name.")

        segments = [s for s in cleaned.split("/") if s not in ("", ".")]
        if not segments:
            raise PathNotAllowed("A path is required.")
        for segment in segments:
            check_segment(segment)

        folder = self._folders.get(segments[0].lower())
        if folder is None:
            names = ", ".join(sorted(f.name for f in self._folders.values())) or "none"
            raise PathNotAllowed(f'"{segments[0]}" is not a shared folder. Shared folders: {names}.')
        if write and not folder.writable:
            raise PathNotAllowed(f'"{folder.name}" is read-only.')

        root = Path(os.path.realpath(folder.path))
        # realpath follows symlinks and junctions, so a link inside the folder that points
        # elsewhere resolves to where it really points, and fails the check below.
        real = Path(os.path.realpath(root.joinpath(*segments[1:])))
        if not is_inside(real, root):
            raise PathNotAllowed("The path leads outside the shared folder.")

        resolved = Resolved(folder=folder, real=real, root=root)
        if not allow_root and resolved.is_root:
            raise PathNotAllowed(f'This cannot be done to the shared folder "{folder.name}" itself.')
        return resolved
