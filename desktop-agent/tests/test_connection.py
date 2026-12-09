import asyncio
import json
import time
from http import HTTPStatus

import pytest
from websockets.asyncio.server import serve

from agent import connection
from agent.tools import disk_tools


def slow_tool(guard, args):
    time.sleep(2)  # runs in a thread; pings must still be answered meanwhile
    return "slow done"


async def with_server(script, monkeypatch, guard):
    """Run the agent against a fake server whose behaviour is `script(ws, inbox)`."""
    monkeypatch.setitem(disk_tools.TOOLS, "slow", slow_tool)
    done = asyncio.get_running_loop().create_future()

    async def handler(ws):
        assert ws.request.headers["Authorization"] == "Bearer tok"
        try:
            done.set_result(await script(ws))
        except Exception as e:
            done.set_exception(e)

    async with serve(handler, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        agent = asyncio.create_task(connection.run("tok", f"ws://127.0.0.1:{port}", lambda: guard))
        try:
            return await asyncio.wait_for(done, timeout=10)
        finally:
            agent.cancel()


async def recv(ws, timeout=5):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout))


def call(call_id, tool, args=None, expires_in=60):
    return json.dumps({"type": "tool_call", "call_id": call_id, "tool": tool,
                       "args": args or {}, "expires_at": time.time() + expires_in})


def test_tool_call_round_trip(monkeypatch, guard):
    async def script(ws):
        await ws.send(call("c1", "read_file", {"path": "work/reports/q3.txt"}))
        return await recv(ws)

    reply = asyncio.run(with_server(script, monkeypatch, guard))
    assert reply == {"type": "tool_result", "call_id": "c1", "ok": True, "output": "q3 numbers"}


def test_ping_is_answered_while_a_slow_tool_runs(monkeypatch, guard):
    async def script(ws):
        await ws.send(call("slow1", "slow"))
        await asyncio.sleep(0.2)
        await ws.send(json.dumps({"type": "ping"}))
        return [await recv(ws), await recv(ws)]

    first, second = asyncio.run(with_server(script, monkeypatch, guard))
    assert first == {"type": "pong"}
    assert second["call_id"] == "slow1" and second["output"] == "slow done"


def test_refusals_are_sent_as_errors(monkeypatch, guard):
    async def script(ws):
        await ws.send(call("c1", "read_file", {"path": "work/../outside/secret.txt"}))
        await ws.send(call("c2", "format_disk"))
        await ws.send(call("c3", "write_file", {"path": "photos/x.txt", "content": "x"}))
        return {m["call_id"]: m for m in [await recv(ws) for _ in range(3)]}

    replies = asyncio.run(with_server(script, monkeypatch, guard))
    assert not any(r["ok"] for r in replies.values())
    assert ".." in replies["c1"]["error"]
    assert "Unknown tool" in replies["c2"]["error"]
    assert "read-only" in replies["c3"]["error"]


def test_duplicate_and_expired_calls_are_not_run(monkeypatch, guard, dirs):
    async def script(ws):
        await ws.send(call("dup", "write_file", {"path": "work/a.txt", "content": "1"}))
        await ws.send(call("dup", "write_file", {"path": "work/a.txt", "content": "2"}))
        await ws.send(call("old", "write_file", {"path": "work/b.txt", "content": "x"}, expires_in=-1))
        await ws.send(call("last", "list_roots"))
        got = []
        with pytest.raises(TimeoutError):
            while True:
                got.append(await recv(ws, timeout=1.5))
        return got

    replies = asyncio.run(with_server(script, monkeypatch, guard))
    assert sorted(r["call_id"] for r in replies) == ["dup", "last"]
    assert (dirs / "Work" / "a.txt").read_text() == "1"
    assert not (dirs / "Work" / "b.txt").exists()


def test_rejected_token_raises_unpaired(guard):
    async def go():
        def refuse(conn, request):
            return conn.respond(HTTPStatus.FORBIDDEN, "Unauthorized\n")

        async with serve(lambda ws: None, "127.0.0.1", 0, process_request=refuse) as server:
            port = server.sockets[0].getsockname()[1]
            await asyncio.wait_for(connection.run("tok", f"ws://127.0.0.1:{port}", lambda: guard), 5)

    with pytest.raises(connection.Unpaired):
        asyncio.run(go())


def test_reconnects_after_the_server_drops_the_socket(monkeypatch, guard):
    monkeypatch.setattr(connection, "BACKOFF_START_S", 0.1)
    connects = 0

    async def go():
        nonlocal connects
        second = asyncio.get_running_loop().create_future()

        async def handler(ws):
            nonlocal connects
            connects += 1
            if connects == 1:
                await ws.close(4002, "Liveness check failed")
            else:
                await ws.send(json.dumps({"type": "ping"}))
                second.set_result(await recv(ws))

        async with serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            agent = asyncio.create_task(connection.run("tok", f"ws://127.0.0.1:{port}", lambda: guard))
            try:
                return await asyncio.wait_for(second, 10)
            finally:
                agent.cancel()

    assert asyncio.run(go()) == {"type": "pong"}
    assert connects == 2


async def run_with_confirm(monkeypatch, guard, answer, msgs):
    asked = []

    async def confirm(tool, args, expires_at):
        asked.append(tool)
        return answer

    monkeypatch.setattr(disk_tools, "send2trash", lambda p: p.unlink())
    done = asyncio.get_running_loop().create_future()

    async def handler(ws):
        for m in msgs:
            await ws.send(m)
        done.set_result([await recv(ws) for _ in msgs])

    async with serve(handler, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        agent = asyncio.create_task(connection.run("tok", f"ws://127.0.0.1:{port}", lambda: guard, confirm=confirm))
        try:
            return await asyncio.wait_for(done, 10), asked
        finally:
            agent.cancel()


def test_declined_on_pc_is_not_run(monkeypatch, guard, dirs):
    msgs = [call("d1", "delete", {"path": "work/reports/q3.txt"})]
    replies, asked = asyncio.run(run_with_confirm(monkeypatch, guard, False, msgs))
    assert asked == ["delete"]
    assert replies[0]["ok"] is False and "declined" in replies[0]["error"]
    assert (dirs / "Work" / "reports" / "q3.txt").exists()


def test_allowed_on_pc_runs_and_reads_are_not_asked(monkeypatch, guard, dirs):
    msgs = [call("r1", "list_roots"),
            call("d1", "delete", {"path": "work/reports/q3.txt"})]
    replies, asked = asyncio.run(run_with_confirm(monkeypatch, guard, True, msgs))
    assert asked == ["delete"]
    assert all(r["ok"] for r in replies)
    assert not (dirs / "Work" / "reports" / "q3.txt").exists()
