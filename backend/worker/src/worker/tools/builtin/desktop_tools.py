"""Tools the agent uses to work with files on the user's paired PC.

The agent runs here in the worker, but the PC is connected to the API process over a WebSocket,
so every call goes through Redis:

    worker  RPUSH device:cmd:{device_id}      {"call_id", "tool", "args", "expires_at"}
    API     pops it and sends it to the PC over the WebSocket
    PC      checks the path against its allowed folders, runs the tool, replies with a tool_result
    API     RPUSH device:result:{call_id}     {"ok", "output" | "error"}
    worker  BLPOP device:result:{call_id}

Paths are never absolute: they start with the name of a folder the user allowed on the PC,
for example "work/reports/q3.txt". The PC enforces this; the server is not trusted to.
"""

import json
import time
import uuid
from typing import Any

from langchain_core.tools import BaseTool, tool
from redis.asyncio import Redis

from worker.devices import device_cmd_key, device_online_key, device_result_key

DEFAULT_TIMEOUT_S = 60
SEARCH_TIMEOUT_S = 120  # the worker's Redis socket_timeout must stay above this, or BLPOP fails early
MAX_OUTPUT_CHARS = 50_000

# Tools that change files on the PC: pass these to build_graph(extra_risky=...) so they need approval.
DESKTOP_RISKY_TOOLS = {"pc_write_file", "pc_make_dir", "pc_move", "pc_delete"}


def create_desktop_tools(r: Redis, device_id: str) -> list[BaseTool]:

    async def call_device(name: str, args: dict[str, Any], timeout: int = DEFAULT_TIMEOUT_S) -> str:
        if not await r.exists(device_online_key(device_id)):
            return "Error: the user's PC is offline. Ask them to start the desktop agent."

        call_id = uuid.uuid4().hex
        command = {
            "type": "tool_call",
            "call_id": call_id,
            "tool": name,
            "args": args,
            # The PC must drop a command that arrives after this, so a write or delete never runs
            # after the agent was already told it failed.
            "expires_at": time.time() + timeout,
        }
        cmd_key = device_cmd_key(device_id)
        await r.rpush(cmd_key, json.dumps(command))
        await r.expire(cmd_key, timeout)

        res = await r.blpop([device_result_key(call_id)], timeout=timeout)
        if res is None:
            return f"Error: the PC did not respond within {timeout} seconds."

        try:
            data = json.loads(res[1])
        except json.JSONDecodeError:
            return "Error: the PC sent an invalid response."

        if not data.get("ok"):
            return f"Error: {data.get('error') or 'unknown error on the PC'}"

        output = str(data.get("output", ""))
        if len(output) > MAX_OUTPUT_CHARS:
            output = output[:MAX_OUTPUT_CHARS] + f"\n... [truncated, {len(output) - MAX_OUTPUT_CHARS} more characters]"
        return output

    @tool
    async def pc_list_roots() -> str:
        """List the folders on the user's PC that you are allowed to use, and whether each one is
        read-only or writable. Call this first: every other pc_ tool takes paths that start with one
        of these folder names."""
        return await call_device("list_roots", {})

    @tool
    async def pc_list_dir(path: str) -> str:
        """List the files and subfolders in a folder on the user's PC.
        path: a folder name from pc_list_roots, optionally followed by a subfolder, e.g. "work" or "work/reports"."""
        return await call_device("list_dir", {"path": path})

    @tool
    async def pc_read_file(path: str) -> str:
        """Read a text file on the user's PC. Large files are cut off.
        path: e.g. "work/reports/q3.txt"."""
        return await call_device("read_file", {"path": path})

    @tool
    async def pc_search_files(path: str, pattern: str) -> str:
        """Find files on the user's PC by name, searching a folder and all its subfolders.
        path: the folder to search in, e.g. "work".
        pattern: a glob pattern for the file name, e.g. "*.pdf" or "invoice*"."""
        return await call_device("search_files", {"path": path, "pattern": pattern}, timeout=SEARCH_TIMEOUT_S)

    @tool
    async def pc_file_info(path: str) -> str:
        """Get the size, type and last modified time of a file or folder on the user's PC.
        path: e.g. "work/reports/q3.txt"."""
        return await call_device("file_info", {"path": path})

    @tool
    async def pc_write_file(path: str, content: str) -> str:
        """Write a text file on the user's PC, replacing it if it already exists. Needs the user's approval.
        path: e.g. "work/notes/todo.txt". The folder must be writable."""
        return await call_device("write_file", {"path": path, "content": content})

    @tool
    async def pc_make_dir(path: str) -> str:
        """Create a folder (and any missing parent folders) on the user's PC. Needs the user's approval.
        path: e.g. "work/2026/invoices"."""
        return await call_device("make_dir", {"path": path})

    @tool
    async def pc_move(source: str, destination: str) -> str:
        """Move or rename a file or folder on the user's PC. Needs the user's approval.
        Both paths must be inside allowed folders, e.g. "work/draft.txt" -> "work/final.txt"."""
        return await call_device("move", {"source": source, "destination": destination})

    @tool
    async def pc_delete(path: str) -> str:
        """Move a file or folder on the user's PC to the Recycle Bin. Needs the user's approval.
        path: e.g. "work/old/draft.txt"."""
        return await call_device("delete", {"path": path})

    return [
        pc_list_roots,
        pc_list_dir,
        pc_read_file,
        pc_search_files,
        pc_file_info,
        pc_write_file,
        pc_make_dir,
        pc_move,
        pc_delete,
    ]
