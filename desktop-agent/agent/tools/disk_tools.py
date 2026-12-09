"""The file tools the server can call. The names and arguments match
backend/worker/src/worker/tools/builtin/desktop_tools.py.

Every function is synchronous (it runs in a thread), takes the PathGuard and the call's arguments,
and returns text for the AI. Problems are raised as ToolError or PathNotAllowed, whose messages
are shown to the AI as they are.
"""

import contextlib
import fnmatch
import os
import shutil
import stat
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from send2trash import send2trash

from agent.path_guard import PathGuard, Resolved, is_inside, to_display

READ_MAX_BYTES = 200_000
WRITE_MAX_CHARS = 2_000_000
LIST_MAX_ENTRIES = 500
SEARCH_MAX_RESULTS = 200
SEARCH_MAX_SECONDS = 90  # the worker waits 120s for search_files
_HIDDEN = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 0x2) | getattr(stat, "FILE_ATTRIBUTE_SYSTEM", 0x4)


class ToolError(Exception):
    pass


def _arg(args: dict[str, Any], name: str) -> str:
    value = args.get(name)
    if not isinstance(value, str):
        raise ToolError(f'"{name}" must be a string.')
    return value


def _size(n: float) -> str:
    if n < 1024:
        return f"{int(n)} B"
    for unit in ("KB", "MB", "GB"):
        n /= 1024
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}"
    return ""


def _time(ts: float) -> str:
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M")


def _is_link(entry: os.DirEntry) -> bool:
    return entry.is_symlink() or entry.is_junction()


def _is_hidden(entry: os.DirEntry) -> bool:
    if entry.name.startswith("."):
        return True
    attrs = getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0)
    return bool(attrs & _HIDDEN)


def _need_existing(p: Resolved) -> None:
    if not p.real.exists():
        raise ToolError(f'"{p.display}" does not exist.')


def _need_dir(p: Resolved) -> None:
    _need_existing(p)
    if not p.real.is_dir():
        raise ToolError(f'"{p.display}" is a file, not a folder.')


# ---- read-only tools ----

def list_roots(guard: PathGuard, args: dict[str, Any]) -> str:
    if not guard.folders:
        return "No folders are shared. Ask the user to share a folder in the desktop agent."
    lines = []
    for f in sorted(guard.folders, key=lambda f: f.name.lower()):
        missing = "" if f.path.is_dir() else ", currently missing"
        lines.append(f"{f.name} ({'writable' if f.writable else 'read-only'}{missing})")
    return "\n".join(lines)


def list_dir(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"))
    _need_dir(p)

    dirs, files = [], []
    with os.scandir(p.real) as it:
        for entry in it:
            if _is_link(entry):
                continue  # a link could lead outside the shared folder
            if entry.is_dir(follow_symlinks=False):
                dirs.append(f"{entry.name}/")
            else:
                st = entry.stat(follow_symlinks=False)
                files.append(f"{entry.name}  ({_size(st.st_size)}, modified {_time(st.st_mtime)})")

    entries = sorted(dirs, key=str.lower) + sorted(files, key=str.lower)
    if not entries:
        return f'"{p.display}" is empty.'
    out = [f"{p.display}: {len(dirs)} folders, {len(files)} files", *entries[:LIST_MAX_ENTRIES]]
    if len(entries) > LIST_MAX_ENTRIES:
        out.append(f"... and {len(entries) - LIST_MAX_ENTRIES} more")
    return "\n".join(out)


def read_file(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"))
    _need_existing(p)
    if not p.real.is_file():
        raise ToolError(f'"{p.display}" is not a file.')

    size = p.real.stat().st_size
    with open(p.real, "rb") as fh:
        data = fh.read(READ_MAX_BYTES)
    if b"\x00" in data[:8192]:
        raise ToolError(f'"{p.display}" is a binary file ({_size(size)}); only text files can be read.')

    text = data.decode("utf-8-sig", errors="replace")
    if size > READ_MAX_BYTES:
        text += f"\n... [cut off: showing the first {_size(READ_MAX_BYTES)} of {_size(size)}]"
    return text


def search_files(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"))
    pattern = _arg(args, "pattern").strip().lower()
    if not pattern or "/" in pattern or "\\" in pattern:
        raise ToolError('"pattern" must be a file name pattern such as "*.pdf", without folders.')
    _need_dir(p)

    deadline = time.monotonic() + SEARCH_MAX_SECONDS
    matches: list[str] = []
    stopped = ""
    stack = [p.real]
    while stack and not stopped:
        try:
            it = os.scandir(stack.pop())
        except OSError:
            continue  # no permission, or removed while searching
        with it:
            for entry in it:
                if time.monotonic() > deadline:
                    stopped = "time limit reached"
                    break
                try:
                    # Skip links (they could lead outside the folder) and hidden/system items.
                    if _is_link(entry) or _is_hidden(entry):
                        continue
                    is_dir = entry.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                if is_dir:
                    stack.append(Path(entry.path))
                if fnmatch.fnmatch(entry.name.lower(), pattern):
                    matches.append(to_display(p.folder, p.root, Path(entry.path)) + ("/" if is_dir else ""))
                    if len(matches) >= SEARCH_MAX_RESULTS:
                        stopped = f"stopped after {SEARCH_MAX_RESULTS} results"
                        break

    note = f" ({stopped})" if stopped else ""
    if not matches:
        return f'No files matching "{pattern}" in "{p.display}".{note}'
    return "\n".join([f'{len(matches)} matches for "{pattern}" in "{p.display}"{note}',
                      *sorted(matches, key=str.lower)])


def file_info(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"))
    _need_existing(p)
    st = p.real.stat()
    lines = [f"path: {p.display}"]
    if p.real.is_dir():
        with os.scandir(p.real) as it:
            lines += ["type: folder", f"items: {sum(1 for _ in it)}"]
    else:
        lines += ["type: file", f"size: {_size(st.st_size)} ({st.st_size} bytes)"]
    lines += [
        f"modified: {_time(st.st_mtime)}",
        f"created: {_time(getattr(st, 'st_birthtime', st.st_ctime))}",
        f"folder is {'writable' if p.folder.writable else 'read-only'}",
    ]
    return "\n".join(lines)


# ---- tools that change files (the server asks the user to approve these) ----

def write_file(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"), write=True, allow_root=False)
    content = _arg(args, "content")
    if len(content) > WRITE_MAX_CHARS:
        raise ToolError(f"The content is too large (over {WRITE_MAX_CHARS} characters).")
    if p.real.is_dir():
        raise ToolError(f'"{p.display}" is a folder.')
    if not p.real.parent.is_dir():
        raise ToolError(f'The folder for "{p.display}" does not exist. Create it with pc_make_dir first.')

    existed = p.real.exists()
    # Write to a temporary file and swap it in, so a failure never leaves a half-written file.
    fd, tmp = tempfile.mkstemp(dir=p.real.parent, prefix=".homebase-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            fh.write(content)
        os.replace(tmp, p.real)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    return f'{"Replaced" if existed else "Created"} "{p.display}" ({_size(len(content.encode("utf-8")))}).'


def make_dir(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"), write=True, allow_root=False)
    if p.real.is_dir():
        return f'"{p.display}" already exists.'
    if p.real.exists():
        raise ToolError(f'"{p.display}" exists and is a file.')
    p.real.mkdir(parents=True)
    return f'Created folder "{p.display}".'


def move(guard: PathGuard, args: dict[str, Any]) -> str:
    src = guard.resolve(_arg(args, "source"), write=True, allow_root=False)
    dst = guard.resolve(_arg(args, "destination"), write=True, allow_root=False)
    _need_existing(src)
    if dst.real.exists():
        raise ToolError(f'"{dst.display}" already exists. Choose another name or delete it first.')
    if not dst.real.parent.is_dir():
        raise ToolError(f'The folder for "{dst.display}" does not exist. Create it with pc_make_dir first.')
    if src.real.is_dir() and is_inside(dst.real, src.real):
        raise ToolError("A folder cannot be moved into itself.")
    shutil.move(src.real, dst.real)
    return f'Moved "{src.display}" to "{dst.display}".'


def delete(guard: PathGuard, args: dict[str, Any]) -> str:
    p = guard.resolve(_arg(args, "path"), write=True, allow_root=False)
    _need_existing(p)
    send2trash(p.real)
    return f'Moved "{p.display}" to the Recycle Bin.'


ToolFn = Callable[[PathGuard, dict[str, Any]], str]

TOOLS: dict[str, ToolFn] = {
    "list_roots": list_roots,
    "list_dir": list_dir,
    "read_file": read_file,
    "search_files": search_files,
    "file_info": file_info,
    "write_file": write_file,
    "make_dir": make_dir,
    "move": move,
    "delete": delete,
}

WRITE_TOOLS = {"write_file", "make_dir", "move", "delete"}
