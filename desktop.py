from __future__ import annotations

import ctypes
import logging
import os
import shutil
import socket
import sys
import threading
import time
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND_INDEX = ROOT / "frontend" / "dist" / "index.html"
ICON = ROOT / "twilight_dj.ico"

APP_NAME = "Twilight DJ"
LOCALAPPDATA = Path(os.getenv("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
APP_DATA = LOCALAPPDATA / APP_NAME
LOG_DIR = APP_DATA / "logs"
WEBVIEW_DATA = APP_DATA / "WebView2"
LOG_DIR.mkdir(parents=True, exist_ok=True)
WEBVIEW_DATA.mkdir(parents=True, exist_ok=True)

# pythonw.exe has no stdio handles; keep stray prints out of the void.
if sys.stdout is None or sys.stderr is None:
    _fallback_stream = open(LOG_DIR / "desktop-output.log", "a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = _fallback_stream
    if sys.stderr is None:
        sys.stderr = _fallback_stream

logger = logging.getLogger()
logger.setLevel(logging.INFO)
_handler = RotatingFileHandler(LOG_DIR / "desktop.log", maxBytes=2 * 1024 * 1024, backupCount=2, encoding="utf-8")
_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
logger.addHandler(_handler)
log = logging.getLogger("desktop")

sys.path.insert(0, str(BACKEND))


def _message(text: str, *, error: bool = False) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(None, text, APP_NAME, 0x10 if error else 0x40)
    except Exception:
        log.exception("MessageBox failed: %s", text)


def _wait_health(url: str, timeout: float = 45.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{url}/api/health", timeout=1.5) as response:
                if response.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


class ServerController:
    def __init__(self) -> None:
        # The desktop shell intentionally uses the canonical local origin so
        # BroadcastChannel/localStorage work identically in both windows.
        self.port = 8001
        self.url = f"http://127.0.0.1:{self.port}"
        self.thread: threading.Thread | None = None
        self.server: Any = None
        self.backend_main: Any = None
        self.error: str | None = None

    def start(self) -> None:
        import uvicorn

        import main as backend_main

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(("127.0.0.1", self.port))
            except OSError as exc:
                raise RuntimeError(
                    f"Port {self.port} is already in use. Close the other Twilight DJ/backend instance."
                ) from exc
        self.backend_main = backend_main
        config = uvicorn.Config(
            backend_main.app,
            host="127.0.0.1",
            port=self.port,
            log_level="info",
            log_config=None,
            access_log=False,
        )
        self.server = uvicorn.Server(config)
        self.thread = threading.Thread(target=self._run, name="twilight-api", daemon=True)
        self.thread.start()
        log.info("Backend starting on %s", self.url)
        if not _wait_health(self.url):
            self.error = "The local backend did not become ready."
            raise RuntimeError(self.error)
        log.info("Backend ready on %s", self.url)

    def _run(self) -> None:
        try:
            assert self.server is not None
            self.server.run()
        except Exception as exc:
            self.error = f"{type(exc).__name__}: {exc}"
            log.exception("Backend server stopped: %s", exc)

    def stop(self) -> None:
        if self.server is not None:
            self.server.should_exit = True
        if self.thread is not None and self.thread.is_alive():
            self.thread.join(timeout=15)
            if self.thread.is_alive():
                log.warning("Backend thread did not stop within 15 seconds")
        if self.backend_main is not None:
            try:
                self.backend_main.telegram_bot.service.shutdown()
            except Exception:
                log.exception("Telegram shutdown failed")
            try:
                self.backend_main.party.manager.shutdown()
            except Exception:
                log.exception("Party executor shutdown failed")
            try:
                self.backend_main.jobs.manager.executor.shutdown(wait=False, cancel_futures=True)
            except Exception:
                log.exception("Jobs executor shutdown failed")


class MainDesktopApi:
    """JS bridge for the main window. Never exposes Window objects to JS."""

    def toggle_fullscreen(self) -> bool:
        if _main_window is not None:
            _main_window.toggle_fullscreen()
        return True

    def open_visualizer(self) -> bool:
        return _open_projector()

    def is_desktop(self) -> bool:
        return True


class ProjectorDesktopApi:
    """JS bridge for the projector window."""

    def toggle_fullscreen(self) -> bool:
        with _projector_lock:
            window = _projector_window
        if window is not None:
            window.toggle_fullscreen()
        return True

    def close_window(self) -> bool:
        _close_projector()
        return True

    def is_desktop(self) -> bool:
        return True


HOTKEY_JS = r"""
(() => {
  if (window.__twilightDesktopHotkeys) return true;
  const bind = () => {
    if (!window.pywebview || !window.pywebview.api) {
      setTimeout(bind, 100);
      return;
    }
    if (window.__twilightDesktopHotkeys) return;
    window.__twilightDesktopHotkeys = true;
    window.addEventListener('keydown', (event) => {
      if (event.key === 'F11' || event.code === 'F11') {
        event.preventDefault();
        event.stopPropagation();
        try { window.pywebview.api.toggle_fullscreen(); } catch (_) {}
      }
    }, true);
  };
  bind();
  return true;
})();
"""

_server: ServerController | None = None
_main_window: Any = None
_projector_window: Any = None
_projector_lock = threading.Lock()
_closing = threading.Event()


def _install_hotkeys(window: Any) -> None:
    try:
        window.evaluate_js(HOTKEY_JS)
    except Exception:
        log.exception("Could not install desktop hotkeys")


def _open_projector() -> bool:
    global _projector_window
    with _projector_lock:
        if _projector_window is not None:
            try:
                _projector_window.show()
                _projector_window.restore()
            except Exception:
                pass
            return True
        if _server is None or _closing.is_set():
            return False
        import webview

        screens = list(webview.screens)
        target = screens[1] if len(screens) > 1 else None
        kwargs: dict[str, Any] = {
            "title": "Twilight DJ / PROJECTOR",
            "url": f"{_server.url}/visualizer?projector=1",
            "width": 1280,
            "height": 720,
            "min_size": (800, 450),
            "background_color": "#1A1A1A",
            "js_api": ProjectorDesktopApi(),
            "confirm_close": False,
            "text_select": False,
        }
        if target is not None:
            kwargs.update(screen=target, fullscreen=True)
        window = webview.create_window(**kwargs)
        if window is None:
            return False
        _projector_window = window

        def on_loaded() -> None:
            _install_hotkeys(window)

        def on_closed() -> None:
            global _projector_window
            with _projector_lock:
                if _projector_window is window:
                    _projector_window = None
            log.info("Projector window closed")

        window.events.loaded += on_loaded
        window.events.closed += on_closed
        log.info("Projector window opened on %s", "secondary screen" if target else "primary screen")
        return True


def _close_projector() -> None:
    global _projector_window
    with _projector_lock:
        window = _projector_window
        _projector_window = None
    if window is not None:
        try:
            window.destroy()
        except Exception:
            log.exception("Could not close projector window")


def _cleanup_session_files() -> None:
    import config

    targets = (
        config.TMP_DIR,
        config.PARTY_DIR,
        config.LIVE_DIR / "uploads",
        config.CACHE_DIR / "segments",
    )
    removed = 0
    for directory in targets:
        if not directory.exists():
            continue
        for child in list(directory.iterdir()):
            if child.name == ".gitkeep":
                continue
            try:
                if child.is_dir():
                    shutil.rmtree(child)
                else:
                    child.unlink()
                removed += 1
            except OSError:
                log.exception("Could not remove session temp %s", child)
    log.info("Session temp cleanup removed %s entries", removed)


def _on_main_closing() -> None:
    _closing.set()
    log.info("Main window closing")
    _close_projector()


def _shutdown(server: ServerController | None) -> None:
    _closing.set()
    _close_projector()
    if server is not None:
        server.stop()
    try:
        _cleanup_session_files()
    except Exception:
        log.exception("Session cleanup failed")
    log.info("Shutdown complete")
    logging.shutdown()
    try:
        sys.stdout.flush()
        sys.stderr.flush()
    except Exception:
        pass
    os._exit(0)


def main() -> None:
    global _main_window, _server

    args = set(sys.argv[1:])
    debug = "--debug" in args or os.getenv("TWILIGHT_DEBUG", "0") == "1"
    open_projector_on_start = "--projector" in args or os.getenv("TWILIGHT_OPEN_PROJECTOR", "0") == "1"

    if not FRONTEND_INDEX.is_file():
        _message(
            "Frontend build not found.\n\nRun `npm run build` in the project root, then start Twilight DJ again.",
            error=True,
        )
        return
    if not ICON.is_file():
        log.warning("Icon not found: %s", ICON)

    try:
        _server = ServerController()
        try:
            _server.start()
        except Exception as exc:
            log.exception("Backend start failed")
            _message(f"Could not start the local Twilight DJ backend.\n\n{exc}", error=True)
            _shutdown(_server)
            return

        import webview

        log.info("Starting %s / pywebview %s", APP_NAME, getattr(webview, "__version__", "6.2.1"))
        webview.settings["ALLOW_DOWNLOADS"] = True
        screens = list(webview.screens)
        primary = screens[0] if screens else None

        main_api = MainDesktopApi()
        _main_window = webview.create_window(
            APP_NAME,
            _server.url,
            width=1440,
            height=900,
            min_size=(1100, 700),
            screen=primary,
            background_color="#1A1A1A",
            js_api=main_api,
            confirm_close=False,
            text_select=False,
        )
        _main_window.events.loaded += lambda: _install_hotkeys(_main_window)
        _main_window.events.closing += _on_main_closing

        if open_projector_on_start:
            def open_when_ready() -> None:
                if not _main_window.events.loaded.wait(30):
                    return
                time.sleep(0.7)
                if not _closing.is_set():
                    _open_projector()

            threading.Thread(target=open_when_ready, name="projector-open", daemon=True).start()

        webview.start(
            gui="edgechromium",
            icon=str(ICON) if ICON.is_file() else None,
            private_mode=False,
            storage_path=str(WEBVIEW_DATA),
            debug=debug,
        )
    except Exception as exc:
        log.exception("Desktop shell failed")
        _message(f"Twilight DJ could not open its window.\n\n{type(exc).__name__}: {exc}", error=True)
    finally:
        _shutdown(_server)


if __name__ == "__main__":
    main()
