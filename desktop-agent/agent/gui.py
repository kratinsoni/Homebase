"""The desktop agent's window and tray icon.

The agent runs on a background thread (AgentService). It reports to the window through a queue
that the window reads every 100 ms, because tkinter must only be used from its own thread.
Closing the window keeps the agent running in the tray; Quit in the tray menu stops it.
"""

import concurrent.futures
import contextlib
import logging
import os
import queue
import re
import threading
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, simpledialog, ttk
from typing import Any

import pystray
import sv_ttk
from PIL import Image, ImageDraw, ImageTk

from agent import autostart, config
from agent.config import ConfigError
from agent.service import AgentService

log = logging.getLogger(__name__)

GRAY, BLUE, AMBER, GREEN, RED = "#8a8a8a", "#3b82f6", "#d29922", "#2ea043", "#d1242f"
STATUS = {
    "starting": ("Starting…", GRAY),
    "pairing": ("Waiting for pairing", BLUE),
    "connecting": ("Connecting…", AMBER),
    "connected": ("Connected", GREEN),
    "disconnected": ("Reconnecting…", AMBER),
    "offline": ("Server unreachable", RED),
    "unpaired": ("Unpaired, getting a new code…", AMBER),
    "paused": ("Paused", GRAY),
    "error": ("Stopped by an error", RED),
}
MAX_ACTIVITY_LINES = 300


def system_theme() -> str:
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as key:
            return "light" if winreg.QueryValueEx(key, "AppsUseLightTheme")[0] else "dark"
    except Exception:
        return "light"


def app_icon(status_color: str) -> Image.Image:
    """A dark rounded square with an "H", and a status dot in the corner."""
    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((2, 2, 62, 62), radius=14, fill="#1f2937")
    d.rectangle((17, 15, 24, 49), fill="white")
    d.rectangle((40, 15, 47, 49), fill="white")
    d.rectangle((24, 29, 40, 35), fill="white")
    d.ellipse((40, 40, 63, 63), fill=status_color, outline="#1f2937", width=4)
    return img


def suggested_name(path: Path) -> str:
    name = re.sub(r"[^A-Za-z0-9_-]+", "-", path.name).strip("-").lower()[:32]
    return name or "folder"


def show_error(message: str) -> None:
    root = tk.Tk()
    root.withdraw()
    messagebox.showinfo("Homebase Desktop Agent", message)
    root.destroy()


class _ActivityHandler(logging.Handler):
    def __init__(self, events: queue.Queue):
        super().__init__()
        self.events = events

    def emit(self, record: logging.LogRecord) -> None:
        stamp = time.strftime("%H:%M:%S", time.localtime(record.created))
        self.events.put(("activity", f"{stamp}  {record.getMessage()}"))


class App:
    def __init__(self) -> None:
        self.events: queue.Queue = queue.Queue()
        self.service = AgentService(self.events)
        self.status = "starting"
        self.code: str | None = None
        self.hidden_once = False

        self.root = tk.Tk()
        self.root.title("Homebase Desktop Agent")
        self.theme = system_theme()
        sv_ttk.set_theme(self.theme)
        self._window_icon = ImageTk.PhotoImage(app_icon(GRAY))
        self.root.iconphoto(True, self._window_icon)

        self._build()
        self._load_recent_activity()
        self._activity_handler = _ActivityHandler(self.events)
        logging.getLogger("agent.audit").addHandler(self._activity_handler)
        self.root.protocol("WM_DELETE_WINDOW", self.hide)
        self.tray = self._make_tray()
        self.refresh_folders()
        self.set_status("starting", "")
        # Size the window to fit its contents, capped to the screen.
        self.root.update_idletasks()
        width = max(self.root.winfo_reqwidth(), 720)
        height = min(self.root.winfo_reqheight(), self.root.winfo_screenheight() - 80)
        self.root.geometry(f"{width}x{height}")
        self.root.minsize(600, min(height, 600))
        self.root.after(100, self._poll)
        self.service.start()

    # ---------- layout ----------

    def _build(self) -> None:
        cfg = config.load()
        outer = ttk.Frame(self.root, padding=(20, 16))
        outer.pack(fill="both", expand=True)

        head = ttk.Frame(outer)
        head.pack(fill="x")
        ttk.Label(head, text="Homebase Desktop Agent", font=("Segoe UI Semibold", 16)).pack(side="left")
        self.pause_btn = ttk.Button(head, text="Pause", width=10, command=self.toggle_pause)
        self.pause_btn.pack(side="right")

        status_row = ttk.Frame(outer)
        status_row.pack(fill="x", pady=(8, 0))
        self.status_dot = ttk.Label(status_row, text="●", font=("Segoe UI", 13))
        self.status_dot.pack(side="left")
        self.status_label = ttk.Label(status_row, font=("Segoe UI Semibold", 11))
        self.status_label.pack(side="left", padx=(6, 0))

        server_row = ttk.Frame(outer)
        server_row.pack(fill="x", pady=(4, 12))
        ttk.Label(server_row, text="Server", foreground=GRAY).pack(side="left")
        self.server_label = ttk.Label(server_row, text=cfg.server_url)
        self.server_label.pack(side="left", padx=(8, 0))
        ttk.Button(server_row, text="Change…", command=self.change_server).pack(side="right")

        # Shown only while waiting for the user to enter the code in Homebase.
        self.pair_slot = ttk.Frame(outer)
        self.pair_slot.pack(fill="x")
        self.pair_card = ttk.LabelFrame(self.pair_slot, text="Pair this PC", padding=14)
        ttk.Label(self.pair_card, text="In Homebase, open Devices and enter this code:").pack(anchor="w")
        code_row = ttk.Frame(self.pair_card)
        code_row.pack(anchor="w", pady=(6, 4))
        self.code_label = ttk.Label(code_row, font=("Consolas", 28, "bold"))
        self.code_label.pack(side="left")
        ttk.Button(code_row, text="Copy", command=self.copy_code).pack(side="left", padx=16)
        ttk.Label(self.pair_card, foreground=GRAY,
                  text="A new code appears automatically if this one expires (after 10 minutes).").pack(anchor="w")

        folders = ttk.LabelFrame(outer, text="Shared folders", padding=12)
        folders.pack(fill="both", expand=True, pady=(12, 0))
        ttk.Label(folders, foreground=GRAY, wraplength=640, justify="left",
                  text="The AI can only see the folders listed here. Changes need your approval in "
                       "Homebase, and only happen in folders where you allow changes.").pack(anchor="w", pady=(0, 8))
        self.tree = ttk.Treeview(folders, columns=("name", "access", "path"), show="headings",
                                 height=4, selectmode="browse")
        for col, text, width, stretch in (("name", "Name the AI sees", 140, False),
                                          ("access", "Access", 130, False),
                                          ("path", "Folder on this PC", 300, True)):
            self.tree.heading(col, text=text, anchor="w")
            self.tree.column(col, width=width, stretch=stretch, anchor="w")
        self.tree.pack(fill="both", expand=True)
        self.tree.bind("<<TreeviewSelect>>", lambda e: self._update_folder_buttons())
        self.tree.bind("<Double-1>", lambda e: self.toggle_access())
        buttons = ttk.Frame(folders)
        buttons.pack(fill="x", pady=(10, 0))
        ttk.Button(buttons, text="Add folder…", style="Accent.TButton", command=self.add_folder).pack(side="left")
        self.toggle_btn = ttk.Button(buttons, text="Allow changes", command=self.toggle_access)
        self.toggle_btn.pack(side="left", padx=8)
        self.remove_btn = ttk.Button(buttons, text="Stop sharing", command=self.remove_folder)
        self.remove_btn.pack(side="left")

        settings = ttk.LabelFrame(outer, text="Settings", padding=12)
        settings.pack(fill="x", pady=(12, 0))
        self.confirm_var = tk.BooleanVar(value=cfg.confirm_on_pc)
        ttk.Checkbutton(settings, text="Ask me on this PC before files are deleted or moved",
                        variable=self.confirm_var, command=self.save_confirm).pack(anchor="w")
        self.autostart_var = tk.BooleanVar(value=autostart.is_enabled())
        auto = ttk.Checkbutton(settings, text="Start when I sign in to Windows",
                               variable=self.autostart_var, command=self.save_autostart)
        auto.pack(anchor="w", pady=(6, 0))
        if not autostart.supported():
            auto.state(["disabled"])

        activity = ttk.LabelFrame(outer, text="Activity", padding=12)
        activity.pack(fill="both", expand=True, pady=(12, 0))
        dark = self.theme == "dark"
        self.activity = tk.Text(activity, height=7, wrap="none", font=("Consolas", 9), relief="flat",
                                borderwidth=0, state="disabled",
                                bg="#1c1c1c" if dark else "#fafafa", fg="#e6e6e6" if dark else "#1f1f1f")
        scroll = ttk.Scrollbar(activity, orient="vertical", command=self.activity.yview)
        self.activity.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.activity.pack(fill="both", expand=True)
        self.activity.tag_configure("refused", foreground=RED)
        self.activity.tag_configure("change", foreground=AMBER)

        bottom = ttk.Frame(outer)
        # Packed first (at the bottom) so it stays visible when the window is short.
        bottom.pack(side="bottom", fill="x", pady=(12, 0), before=head)
        ttk.Button(bottom, text="Open log folder", command=self.open_logs).pack(side="left")
        ttk.Button(bottom, text="Unpair this PC", command=self.unpair).pack(side="right")

    # ---------- events from the agent ----------

    def _poll(self) -> None:
        try:
            while True:
                event = self.events.get_nowait()
                kind = event[0]
                if kind == "status":
                    self.set_status(event[1], event[2])
                elif kind == "code":
                    self.code = event[1]
                    self.set_status("pairing", "")
                elif kind == "confirm":
                    ConfirmDialog(self, *event[1:])
                elif kind == "activity":
                    self.add_activity(event[1])
                elif kind == "ui":
                    event[1]()
        except queue.Empty:
            pass
        self.root.after(100, self._poll)

    def set_status(self, status: str, detail: str) -> None:
        if status == "paused" and not self.service.paused:
            return  # a late "paused" after the user already resumed
        self.status = status
        text, color = STATUS.get(status, (status, GRAY))
        if status == "offline" and detail:
            text = detail
        self.status_dot.configure(foreground=color)
        self.status_label.configure(text=text)
        self.pause_btn.configure(text="Resume" if self.service.paused else "Pause")

        if status != "pairing":
            self.code = None if status == "connected" else self.code
        if status == "pairing" and self.code:
            self.code_label.configure(text=self.code)
            if not self.pair_card.winfo_ismapped():
                self.pair_card.pack(fill="x")
                self._grow_to_fit()
        elif status in ("connected", "paused", "connecting", "starting"):
            self.pair_card.pack_forget()

        self._window_icon = ImageTk.PhotoImage(app_icon(color))
        self.root.iconphoto(True, self._window_icon)
        if self.tray:
            self.tray.icon = app_icon(color)
            self.tray.title = f"Homebase Agent: {text}"[:120]

    def _load_recent_activity(self, count: int = 40) -> None:
        """Show the last few tool calls from the log, so the box is not empty after a restart."""
        log_file = config.app_dir() / "logs" / "agent.log"
        try:
            lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        marker = " agent.audit: "
        for line in [l for l in lines if marker in l][-count:]:
            self.add_activity(f"{line[11:19]}  {line.split(marker, 1)[1]}")

    def _grow_to_fit(self) -> None:
        self.root.update_idletasks()
        needed = min(self.root.winfo_reqheight(), self.root.winfo_screenheight() - 80)
        if self.root.winfo_height() < needed:
            self.root.geometry(f"{self.root.winfo_width()}x{needed}")

    def add_activity(self, line: str) -> None:
        tag = "refused" if ("REFUSED" in line or "DECLINED" in line or "SKIPPED" in line) else (
            "change" if any(f" {t} " in f" {line} " for t in ("write_file", "make_dir", "move", "delete")) else "")
        self.activity.configure(state="normal")
        self.activity.insert("end", line + "\n", tag)
        lines = int(self.activity.index("end-1c").split(".")[0])
        if lines > MAX_ACTIVITY_LINES:
            self.activity.delete("1.0", f"{lines - MAX_ACTIVITY_LINES}.0")
        self.activity.configure(state="disabled")
        self.activity.see("end")

    # ---------- folders ----------

    def refresh_folders(self) -> None:
        selected = self._selected()
        self.tree.delete(*self.tree.get_children())
        try:
            cfg = config.load()
        except ConfigError as e:
            messagebox.showerror("Settings", str(e), parent=self.root)
            return
        for f in cfg.folders:
            access = "Read and change" if f.writable else "Read only"
            path = str(f.path) + ("   (missing)" if not f.path.is_dir() else "")
            self.tree.insert("", "end", iid=f.name, values=(f.name, access, path))
        if selected and self.tree.exists(selected):
            self.tree.selection_set(selected)
        self._update_folder_buttons()

    def _selected(self) -> str | None:
        sel = self.tree.selection()
        return sel[0] if sel else None

    def _update_folder_buttons(self) -> None:
        name = self._selected()
        state = ["!disabled"] if name else ["disabled"]
        self.toggle_btn.state(state)
        self.remove_btn.state(state)
        if name:
            writable = self.tree.set(name, "access") != "Read only"
            self.toggle_btn.configure(text="Make read-only" if writable else "Allow changes")

    def add_folder(self) -> None:
        path = filedialog.askdirectory(parent=self.root, title="Choose a folder to share with Homebase")
        if path:
            AddFolderDialog(self, Path(path))

    def toggle_access(self) -> None:
        name = self._selected()
        if not name:
            return
        cfg = config.load()
        folder = next((f for f in cfg.folders if f.name == name), None)
        if folder is None:
            return
        if not folder.writable and not messagebox.askyesno(
            "Allow changes",
            f'Let the AI create, change, move and delete files in "{name}"?\n\n{folder.path}\n\n'
            "Every change still needs your approval in Homebase.",
            parent=self.root,
        ):
            return
        cfg.set_writable(name, not folder.writable)
        config.save(cfg)
        self.refresh_folders()

    def remove_folder(self) -> None:
        name = self._selected()
        if not name or not messagebox.askyesno(
            "Stop sharing", f'Stop sharing "{name}"? The AI will no longer see it. No files are deleted.',
            parent=self.root,
        ):
            return
        cfg = config.load()
        cfg.remove_folder(name)
        config.save(cfg)
        self.refresh_folders()

    # ---------- settings and actions ----------

    def save_confirm(self) -> None:
        cfg = config.load()
        cfg.confirm_on_pc = self.confirm_var.get()
        config.save(cfg)

    def save_autostart(self) -> None:
        try:
            autostart.set_enabled(self.autostart_var.get())
        except OSError as e:
            self.autostart_var.set(autostart.is_enabled())
            messagebox.showerror("Start at sign-in", f"Could not change this setting: {e}", parent=self.root)

    def change_server(self) -> None:
        cfg = config.load()
        url = simpledialog.askstring("Server", "Homebase server address:", initialvalue=cfg.server_url,
                                     parent=self.root)
        if not url or url.strip().rstrip("/") == cfg.server_url:
            return
        cfg.server_url = url.strip().rstrip("/")
        try:
            _ = cfg.ws_url
        except ConfigError as e:
            messagebox.showerror("Server", str(e), parent=self.root)
            return
        config.save(cfg)
        self.server_label.configure(text=cfg.server_url)
        self.code = None
        self.pair_card.pack_forget()
        self.service.restart()

    def toggle_pause(self) -> None:
        if self.service.paused:
            self.service.start()
        else:
            self.service.pause()
        self.pause_btn.configure(text="Resume" if self.service.paused else "Pause")

    def unpair(self) -> None:
        if messagebox.askyesno(
            "Unpair this PC",
            "This PC will forget its connection to your Homebase account and show a new pairing code.\n\n"
            "Also remove it under Devices in Homebase so the old connection stops working.",
            parent=self.root,
        ):
            self.code = None
            self.service.unpair()

    def copy_code(self) -> None:
        if self.code:
            self.root.clipboard_clear()
            self.root.clipboard_append(self.code)

    def open_logs(self) -> None:
        os.startfile(config.app_dir() / "logs")  # type: ignore[attr-defined]

    # ---------- window and tray ----------

    def _make_tray(self) -> pystray.Icon | None:
        def ui(fn):
            return lambda: self.events.put(("ui", fn))

        menu = pystray.Menu(
            pystray.MenuItem("Open Homebase Agent", ui(self.show), default=True),
            pystray.MenuItem(lambda item: "Resume" if self.service.paused else "Pause", ui(self.toggle_pause)),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Quit", ui(self.quit)),
        )
        try:
            icon = pystray.Icon("homebase-agent", app_icon(GRAY), "Homebase Agent", menu)
            threading.Thread(target=icon.run, name="tray", daemon=True).start()
            return icon
        except Exception:
            log.exception("Tray icon unavailable; closing the window will quit")
            return None

    def show(self) -> None:
        self.root.deiconify()
        self.root.lift()
        self.root.focus_force()

    def hide(self) -> None:
        if self.tray is None:
            self.quit()
            return
        self.root.withdraw()
        if not self.hidden_once:
            self.hidden_once = True
            with contextlib.suppress(Exception):
                self.tray.notify("Still running in the tray. Right-click the icon to quit.", "Homebase Agent")

    def quit(self) -> None:
        self.service.shutdown()
        if self.tray:
            with contextlib.suppress(Exception):
                self.tray.stop()
        logging.getLogger("agent.audit").removeHandler(self._activity_handler)
        self.root.destroy()


class _Dialog(tk.Toplevel):
    def __init__(self, app: App, title: str):
        super().__init__(app.root)
        self.app = app
        self.title(title)
        self.resizable(False, False)
        self.body = ttk.Frame(self, padding=20)
        self.body.pack(fill="both", expand=True)

    def center(self) -> None:
        self.update_idletasks()
        w, h = self.winfo_width(), self.winfo_height()
        x = (self.winfo_screenwidth() - w) // 2
        y = (self.winfo_screenheight() - h) // 3
        self.geometry(f"+{x}+{y}")


class AddFolderDialog(_Dialog):
    def __init__(self, app: App, path: Path):
        super().__init__(app, "Share a folder")
        self.path = path
        self.transient(app.root)
        b = self.body
        ttk.Label(b, text="Folder on this PC", foreground=GRAY).pack(anchor="w")
        ttk.Label(b, text=str(path), wraplength=440).pack(anchor="w", pady=(0, 12))
        ttk.Label(b, text="Name the AI will see", foreground=GRAY).pack(anchor="w")
        self.name_var = tk.StringVar(value=suggested_name(path))
        entry = ttk.Entry(b, textvariable=self.name_var, width=36)
        entry.pack(anchor="w", fill="x", pady=(2, 2))
        ttk.Label(b, text="Letters, digits, - and _. The AI uses it in paths, like  name/report.txt",
                  foreground=GRAY).pack(anchor="w", pady=(0, 12))
        self.writable_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(b, text="Allow changes (create, edit, move, delete)",
                        variable=self.writable_var).pack(anchor="w")
        ttk.Label(b, text="Each change still needs your approval in Homebase.",
                  foreground=GRAY).pack(anchor="w", padx=(28, 0))
        self.error = ttk.Label(b, foreground=RED, wraplength=440)
        self.error.pack(anchor="w", pady=(10, 0))
        buttons = ttk.Frame(b)
        buttons.pack(fill="x", pady=(10, 0))
        ttk.Button(buttons, text="Share", style="Accent.TButton", command=self.share).pack(side="right")
        ttk.Button(buttons, text="Cancel", command=self.destroy).pack(side="right", padx=8)
        self.bind("<Return>", lambda e: self.share())
        self.bind("<Escape>", lambda e: self.destroy())
        self.center()
        self.grab_set()
        entry.focus_set()
        entry.select_range(0, "end")

    def share(self) -> None:
        resolved = self.path.resolve()
        if (resolved == Path(resolved.anchor) or resolved == Path.home()) and not messagebox.askyesno(
            "Share a whole drive?",
            f"{resolved} is a whole drive or your entire user folder. The AI would see everything in it.\n\n"
            "Share it anyway?",
            parent=self,
        ):
            return
        try:
            cfg = config.load()
            cfg.add_folder(self.name_var.get().strip(), str(self.path), self.writable_var.get())
            config.save(cfg)
        except ConfigError as e:
            self.error.configure(text=str(e))
            return
        self.app.refresh_folders()
        self.destroy()


class ConfirmDialog(_Dialog):
    """Asks before a delete or move. Says no by itself when the server stops waiting."""

    def __init__(self, app: App, tool: str, args: dict[str, Any], expires_at: float | None,
                 future: concurrent.futures.Future):
        super().__init__(app, "Homebase: confirm on this PC")
        self.future = future
        self.deadline = expires_at or (time.time() + 60)
        self.attributes("-topmost", True)
        b = self.body

        if tool == "delete":
            heading = "Homebase wants to move this to the Recycle Bin:"
            paths = [self._real(args.get("path"))]
        else:
            heading = "Homebase wants to move:"
            paths = [self._real(args.get("source")), "to", self._real(args.get("destination"))]
        ttk.Label(b, text=heading, font=("Segoe UI Semibold", 12)).pack(anchor="w")
        for p in paths:
            ttk.Label(b, text=p, wraplength=460, foreground=GRAY if p == "to" else None).pack(anchor="w", pady=2)
        ttk.Label(b, wraplength=460, text="You approved this in Homebase. Choose Deny if you did not expect it.",
                  ).pack(anchor="w", pady=(10, 0))
        self.countdown = ttk.Label(b, foreground=GRAY)
        self.countdown.pack(anchor="w", pady=(4, 0))
        buttons = ttk.Frame(b)
        buttons.pack(fill="x", pady=(12, 0))
        ttk.Button(buttons, text="Allow", style="Accent.TButton", command=lambda: self.answer(True)).pack(side="right")
        deny = ttk.Button(buttons, text="Deny", command=lambda: self.answer(False))
        deny.pack(side="right", padx=8)
        self.protocol("WM_DELETE_WINDOW", lambda: self.answer(False))
        self.bind("<Escape>", lambda e: self.answer(False))
        self.center()
        self.bell()
        self.focus_force()
        deny.focus_set()  # Enter on a surprise popup should not delete anything
        self._tick()

    @staticmethod
    def _real(path: Any) -> str:
        try:
            r = config.load().guard().resolve(str(path))
            return f"{r.display}\n{r.real}"
        except Exception:
            return str(path)

    def _tick(self) -> None:
        if self.future.done():  # answered elsewhere, or the agent gave up
            self.destroy()
            return
        left = self.deadline - time.time()
        if left <= 0:
            self.answer(False)
            return
        self.countdown.configure(text=f"Denied automatically in {int(left)} s")
        self.after(250, self._tick)

    def answer(self, allowed: bool) -> None:
        with contextlib.suppress(concurrent.futures.InvalidStateError):
            self.future.set_result(allowed)
        self.destroy()


def main() -> None:
    if os.name == "nt":
        with contextlib.suppress(Exception):
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(1)  # sharp text on high-DPI screens
    app = App()
    app.root.mainloop()
