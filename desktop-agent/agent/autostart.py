"""Start the agent when the user signs in to Windows (HKCU Run key, no admin rights needed)."""

import os
import sys
from pathlib import Path

_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
_VALUE = "HomebaseDesktopAgent"


def supported() -> bool:
    return os.name == "nt"


def command() -> str:
    if getattr(sys, "frozen", False):  # packaged .exe
        return f'"{sys.executable}"'
    # Running from source: pythonw has no console window; run_gui.pyw puts the project on sys.path.
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    launcher = Path(__file__).resolve().parents[1] / "run_gui.pyw"
    return f'"{pythonw}" "{launcher}"'


def is_enabled() -> bool:
    if not supported():
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY) as key:
            winreg.QueryValueEx(key, _VALUE)
            return True
    except OSError:
        return False


def set_enabled(enabled: bool) -> None:
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if enabled:
            winreg.SetValueEx(key, _VALUE, 0, winreg.REG_SZ, command())
        else:
            try:
                winreg.DeleteValue(key, _VALUE)
            except FileNotFoundError:
                pass
