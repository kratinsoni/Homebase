"""Command line for the desktop agent.

    uv run python -m agent                    open the window and tray icon
    uv run python -m agent run                connect in this console (pairs first if needed)
    uv run python -m agent share work D:\\Work --writable
    uv run python -m agent unshare work
    uv run python -m agent folders
    uv run python -m agent server https://homebase.example.com
    uv run python -m agent status
    uv run python -m agent unpair             forget this PC's token
"""

import argparse
import asyncio
import contextlib
import logging
import os
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from agent import config, service
from agent.config import ConfigError
from agent.token_store import TokenStore

log = logging.getLogger("agent")


def setup_logging(verbose: bool) -> Path:
    log_dir = config.app_dir() / "logs"
    log_dir.mkdir(exist_ok=True)
    log_file = log_dir / "agent.log"
    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    file_handler = RotatingFileHandler(log_file, maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    file_handler.setFormatter(fmt)
    root = logging.getLogger()
    root.setLevel(logging.DEBUG if verbose else logging.INFO)
    root.addHandler(file_handler)
    if sys.stderr is not None:  # pythonw has no console
        console = logging.StreamHandler()
        console.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%H:%M:%S"))
        root.addHandler(console)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    return log_file


@contextlib.contextmanager
def single_instance():
    """Refuse to start a second agent for the same settings folder."""
    lock_path = config.app_dir() / "agent.lock"
    fh = open(lock_path, "a+")
    try:
        if os.name == "nt":
            import msvcrt
            fh.seek(0)
            msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fh.close()
        raise SystemExit("The desktop agent is already running.")
    try:
        yield
    finally:
        fh.close()


def show_code(code: str) -> None:
    line = "=" * 44
    print(f"\n{line}\n  Pairing code:  {code}\n\n  Open Homebase, go to Devices, and enter it.\n{line}\n", flush=True)


def cmd_run(args) -> None:
    log_file = setup_logging(args.verbose)
    with single_instance():
        log.info("Homebase desktop agent starting. Log: %s", log_file)
        with contextlib.suppress(KeyboardInterrupt):
            asyncio.run(service.run_agent(show_code=show_code))
        log.info("Stopped")


def cmd_gui(args) -> None:
    log_file = setup_logging(args.verbose)
    from agent import gui
    try:
        with single_instance():
            log.info("Homebase desktop agent window starting. Log: %s", log_file)
            gui.main()
    except SystemExit as e:
        gui.show_error(str(e))


def cmd_share(args) -> None:
    cfg = config.load()
    folder = cfg.add_folder(args.name, args.path, args.writable)
    resolved = folder.path
    if resolved == Path(resolved.anchor) or resolved == Path.home():
        print(f"Warning: {resolved} is a whole drive or your entire user folder. "
              "Consider sharing a narrower folder.")
    config.save(cfg)
    print(f'Shared "{folder.name}" -> {folder.path} ({"writable" if folder.writable else "read-only"})')


def cmd_unshare(args) -> None:
    cfg = config.load()
    cfg.remove_folder(args.name)
    config.save(cfg)
    print(f'Stopped sharing "{args.name}".')


def cmd_folders(args) -> None:
    cfg = config.load()
    if not cfg.folders:
        print("No folders are shared.")
    for f in cfg.folders:
        missing = "" if f.path.is_dir() else "   [missing]"
        print(f"{f.name:<20} {'writable ' if f.writable else 'read-only'}  {f.path}{missing}")


def cmd_server(args) -> None:
    cfg = config.load()
    cfg.server_url = args.url.rstrip("/")
    _ = cfg.ws_url  # validates the scheme
    config.save(cfg)
    paired = "paired" if TokenStore(cfg.server_url).device_token else "not paired"
    print(f"Server set to {cfg.server_url} ({paired}).")


def cmd_status(args) -> None:
    cfg = config.load()
    store = TokenStore(cfg.server_url)
    print(f"Server:   {cfg.server_url}")
    print(f"Device:   {cfg.device_name} ({store.device_id or 'not registered'})")
    print(f"Paired:   {'yes' if store.device_token else 'no'}")
    print(f"Folders:  {len(cfg.folders)}  (see: python -m agent folders)")
    print(f"Settings: {config.config_path()}")


def cmd_unpair(args) -> None:
    cfg = config.load()
    TokenStore(cfg.server_url).clear()
    print("Forgot this PC's token. The next run will show a new pairing code.\n"
          "Also remove the device in the Homebase web app so the old token stops working.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="agent", description="Homebase desktop agent")
    parser.add_argument("-v", "--verbose", action="store_true")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("gui", help="open the window and tray icon (default)")
    sub.add_parser("run", help="connect and serve in this console")
    p = sub.add_parser("share", help="share a folder with the AI")
    p.add_argument("name", help='short name the AI will see, e.g. "work"')
    p.add_argument("path", help="the folder on this PC")
    p.add_argument("--writable", action="store_true", help="allow writing, moving and deleting (needs approval)")
    p = sub.add_parser("unshare", help="stop sharing a folder")
    p.add_argument("name")
    sub.add_parser("folders", help="list shared folders")
    p = sub.add_parser("server", help="set the Homebase server URL")
    p.add_argument("url")
    sub.add_parser("status", help="show pairing and settings")
    sub.add_parser("unpair", help="forget this PC's token")

    args = parser.parse_args(argv)
    handlers = {None: cmd_gui, "gui": cmd_gui, "run": cmd_run, "share": cmd_share, "unshare": cmd_unshare,
                "folders": cmd_folders, "server": cmd_server, "status": cmd_status, "unpair": cmd_unpair}
    try:
        handlers[args.command](args)
    except ConfigError as e:
        sys.exit(f"Error: {e}")


if __name__ == "__main__":
    main()
