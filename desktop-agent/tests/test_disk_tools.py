import os

import pytest

from agent.path_guard import PathNotAllowed
from agent.tools import disk_tools as dt
from agent.tools.disk_tools import ToolError
from conftest import make_junction


@pytest.fixture
def trash(monkeypatch):
    """Record deletions instead of filling the real Recycle Bin."""
    trashed = []

    def fake_send2trash(path):
        trashed.append(path)
        if os.path.isdir(path):
            import shutil
            shutil.rmtree(path)
        else:
            os.remove(path)

    monkeypatch.setattr(dt, "send2trash", fake_send2trash)
    return trashed


def test_list_roots(guard):
    assert dt.list_roots(guard, {}) == "photos (read-only)\nwork (writable)"


def test_list_dir_shows_folders_and_files_but_not_links(guard, dirs):
    make_junction(dirs / "Work" / "escape", dirs / "outside")
    (dirs / "Work" / "notes.txt").write_text("hi", encoding="utf-8")
    out = dt.list_dir(guard, {"path": "work"})
    assert "reports/" in out and "notes.txt  (2 B" in out
    assert "escape" not in out


def test_list_dir_errors(guard):
    with pytest.raises(ToolError, match="does not exist"):
        dt.list_dir(guard, {"path": "work/nope"})
    with pytest.raises(ToolError, match="is a file"):
        dt.list_dir(guard, {"path": "work/reports/q3.txt"})
    with pytest.raises(ToolError, match='"path" must be a string'):
        dt.list_dir(guard, {})


def test_read_file(guard):
    assert dt.read_file(guard, {"path": "work/reports/q3.txt"}) == "q3 numbers"


def test_read_file_refuses_binary(guard):
    with pytest.raises(ToolError, match="binary"):
        dt.read_file(guard, {"path": "photos/cat.jpg"})


def test_read_file_cuts_off_large_files(guard, dirs, monkeypatch):
    monkeypatch.setattr(dt, "READ_MAX_BYTES", 10)
    (dirs / "Work" / "big.txt").write_text("x" * 50, encoding="utf-8")
    out = dt.read_file(guard, {"path": "work/big.txt"})
    assert out.startswith("x" * 10) and "cut off" in out


def test_read_file_outside_is_refused(guard):
    with pytest.raises(PathNotAllowed):
        dt.read_file(guard, {"path": "work/../outside/secret.txt"})


def test_search_files_finds_nested_files_and_skips_links(guard, dirs):
    make_junction(dirs / "Work" / "escape", dirs / "outside")
    (dirs / "Work" / "reports" / "q4.TXT").write_text("", encoding="utf-8")
    (dirs / "Work" / ".hidden.txt").write_text("", encoding="utf-8")
    out = dt.search_files(guard, {"path": "work", "pattern": "*.txt"})
    assert "work/reports/q3.txt" in out and "work/reports/q4.TXT" in out
    assert "secret" not in out and ".hidden" not in out


def test_search_files_validates_pattern(guard):
    with pytest.raises(ToolError, match="pattern"):
        dt.search_files(guard, {"path": "work", "pattern": "../*"})


def test_file_info(guard):
    out = dt.file_info(guard, {"path": "work/reports/q3.txt"})
    assert "type: file" in out and "(10 bytes)" in out and "writable" in out
    assert "type: folder" in dt.file_info(guard, {"path": "work"})


def test_write_file_creates_and_replaces(guard, dirs):
    assert dt.write_file(guard, {"path": "work/new.txt", "content": "héllo"}).startswith('Created "work/new.txt"')
    assert (dirs / "Work" / "new.txt").read_text(encoding="utf-8") == "héllo"
    assert dt.write_file(guard, {"path": "work/new.txt", "content": "v2"}).startswith("Replaced")
    assert (dirs / "Work" / "new.txt").read_text(encoding="utf-8") == "v2"
    assert not list((dirs / "Work").glob(".homebase-*"))  # no temp files left behind


def test_write_file_refusals(guard):
    with pytest.raises(PathNotAllowed, match="read-only"):
        dt.write_file(guard, {"path": "photos/x.txt", "content": "x"})
    with pytest.raises(ToolError, match="pc_make_dir"):
        dt.write_file(guard, {"path": "work/missing/x.txt", "content": "x"})
    with pytest.raises(ToolError, match="is a folder"):
        dt.write_file(guard, {"path": "work/reports", "content": "x"})
    with pytest.raises(PathNotAllowed, match="itself"):
        dt.write_file(guard, {"path": "work", "content": "x"})
    with pytest.raises(ToolError, match='"content"'):
        dt.write_file(guard, {"path": "work/a.txt"})


def test_make_dir(guard, dirs):
    assert dt.make_dir(guard, {"path": "work/2026/invoices"}) == 'Created folder "work/2026/invoices".'
    assert (dirs / "Work" / "2026" / "invoices").is_dir()
    assert "already exists" in dt.make_dir(guard, {"path": "work/2026"})
    with pytest.raises(ToolError, match="is a file"):
        dt.make_dir(guard, {"path": "work/reports/q3.txt"})


def test_move(guard, dirs):
    out = dt.move(guard, {"source": "work/reports/q3.txt", "destination": "work/q3-final.txt"})
    assert out == 'Moved "work/reports/q3.txt" to "work/q3-final.txt".'
    assert (dirs / "Work" / "q3-final.txt").exists()


def test_move_refusals(guard, dirs):
    (dirs / "Work" / "other.txt").write_text("", encoding="utf-8")
    with pytest.raises(ToolError, match="already exists"):
        dt.move(guard, {"source": "work/other.txt", "destination": "work/reports/q3.txt"})
    with pytest.raises(ToolError, match="into itself"):
        dt.move(guard, {"source": "work/reports", "destination": "work/reports/inner"})
    with pytest.raises(PathNotAllowed, match="itself"):
        dt.move(guard, {"source": "work", "destination": "work/x"})
    with pytest.raises(PathNotAllowed, match="read-only"):
        dt.move(guard, {"source": "photos/cat.jpg", "destination": "work/cat.jpg"})
    with pytest.raises(PathNotAllowed):
        dt.move(guard, {"source": "work/other.txt", "destination": "work/../outside/x.txt"})


def test_delete_uses_recycle_bin(guard, dirs, trash):
    assert dt.delete(guard, {"path": "work/reports/q3.txt"}) == 'Moved "work/reports/q3.txt" to the Recycle Bin.'
    assert len(trash) == 1 and not (dirs / "Work" / "reports" / "q3.txt").exists()


def test_delete_refusals(guard, dirs, trash):
    make_junction(dirs / "Work" / "escape", dirs / "outside")
    for path in ("work", "photos/cat.jpg", "work/escape", "work/nope.txt"):
        with pytest.raises((PathNotAllowed, ToolError)):
            dt.delete(guard, {"path": path})
    assert trash == [] and (dirs / "outside" / "secret.txt").exists()
