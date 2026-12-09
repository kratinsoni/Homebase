import os

import pytest

from agent.path_guard import PathGuard, PathNotAllowed, SharedFolder, is_inside
from conftest import make_junction


def test_resolves_a_normal_path(guard, dirs):
    r = guard.resolve("work/reports/q3.txt")
    assert r.real == (dirs / "Work" / "reports" / "q3.txt").resolve()
    assert r.display == "work/reports/q3.txt"
    assert not r.is_root


@pytest.mark.parametrize("path", ["WORK/reports/q3.txt", "work\\reports\\q3.txt", " work//reports/./q3.txt "])
def test_accepts_harmless_variations(guard, dirs, path):
    assert guard.resolve(path).real == (dirs / "Work" / "reports" / "q3.txt").resolve()


def test_folder_name_alone_is_the_folder(guard, dirs):
    r = guard.resolve("work")
    assert r.is_root and r.display == "work"


def test_new_file_can_be_resolved_for_writing(guard, dirs):
    r = guard.resolve("work/new/deeper/file.txt", write=True)
    assert r.real == (dirs / "Work" / "new" / "deeper" / "file.txt").resolve()


@pytest.mark.parametrize("path", [
    "work/../outside/secret.txt",
    "work/reports/../../outside/secret.txt",
    "..",
    "work/..",
])
def test_refuses_dot_dot(guard, path):
    with pytest.raises(PathNotAllowed, match=r"\.\."):
        guard.resolve(path)


@pytest.mark.parametrize("path", [
    "/etc/passwd",
    "\\Windows\\System32",
    "C:/Windows/System32",
    "C:\\Windows",
    "c:",
    "\\\\server\\share\\file.txt",
    "//server/share/file.txt",
    "\\\\?\\C:\\Windows",
    "work/C:/Windows",
])
def test_refuses_absolute_drive_and_network_paths(guard, path):
    with pytest.raises(PathNotAllowed):
        guard.resolve(path)


@pytest.mark.parametrize("path", [
    "work/reports/q3.txt:hidden",       # alternate data stream
    "work/reports/q3.txt::$DATA",
    "work/CON", "work/nul.txt", "work/reports/com1.log", "work/LPT9", "work/aux .txt",
    "work/name.", "work/name /x.txt", "work/reports. /q3.txt",
    "work/*.txt", "work/q?.txt", "work/a<b", "work/a|b", 'work/a"b',
    "work/a\x00b", "work/a\nb",
])
def test_refuses_windows_tricks(guard, path):
    with pytest.raises(PathNotAllowed):
        guard.resolve(path)


def test_refuses_folders_that_are_not_shared(guard):
    with pytest.raises(PathNotAllowed, match="not a shared folder.*photos, work"):
        guard.resolve("outside/secret.txt")


@pytest.mark.parametrize("path", ["", "   ", "/", ".", "./.", None, 42, ["work"]])
def test_refuses_empty_or_non_string(guard, path):
    with pytest.raises(PathNotAllowed):
        guard.resolve(path)


def test_refuses_very_long_paths(guard):
    with pytest.raises(PathNotAllowed, match="too long"):
        guard.resolve("work/" + "a" * 2000)


def test_read_only_folder_refuses_writes(guard):
    guard.resolve("photos/cat.jpg")  # reading is fine
    with pytest.raises(PathNotAllowed, match="read-only"):
        guard.resolve("photos/cat.jpg", write=True)


def test_allow_root_false_refuses_the_folder_itself(guard):
    for path in ("work", "work/", "work/.", "WORK"):
        with pytest.raises(PathNotAllowed, match="itself"):
            guard.resolve(path, write=True, allow_root=False)


def test_link_inside_folder_pointing_outside_is_refused(guard, dirs):
    make_junction(dirs / "Work" / "escape", dirs / "outside")
    with pytest.raises(PathNotAllowed, match="outside the shared folder"):
        guard.resolve("work/escape/secret.txt")
    with pytest.raises(PathNotAllowed, match="outside the shared folder"):
        guard.resolve("work/escape")
    with pytest.raises(PathNotAllowed, match="outside the shared folder"):
        guard.resolve("work/escape/new.txt", write=True)


def test_link_pointing_to_another_shared_folder_is_refused(guard, dirs):
    # Writing through a link into the read-only folder must not get around read-only.
    make_junction(dirs / "Work" / "to-photos", dirs / "Photos")
    with pytest.raises(PathNotAllowed):
        guard.resolve("work/to-photos/cat.jpg", write=True)


def test_link_staying_inside_the_folder_is_allowed(guard, dirs):
    make_junction(dirs / "Work" / "shortcut", dirs / "Work" / "reports")
    r = guard.resolve("work/shortcut/q3.txt")
    assert r.real == (dirs / "Work" / "reports" / "q3.txt").resolve()
    assert r.display == "work/reports/q3.txt"


def test_shared_folder_that_is_itself_a_link_works(dirs):
    make_junction(dirs / "work-link", dirs / "Work")
    g = PathGuard([SharedFolder("work", dirs / "work-link", writable=True)])
    assert g.resolve("work/reports/q3.txt").real == (dirs / "Work" / "reports" / "q3.txt").resolve()


def test_is_inside_does_not_match_name_prefixes(tmp_path):
    assert is_inside(tmp_path / "Work" / "a", tmp_path / "Work")
    assert is_inside(tmp_path / "Work", tmp_path / "Work")
    assert not is_inside(tmp_path / "Work2" / "a", tmp_path / "Work")
    assert not is_inside(tmp_path, tmp_path / "Work")


@pytest.mark.skipif(os.name != "nt", reason="Windows drives")
def test_is_inside_handles_case_and_other_drives():
    assert is_inside("c:\\users\\a\\WORK\\x", "C:\\Users\\A\\work")
    assert not is_inside("D:\\Work\\x", "C:\\Work")
