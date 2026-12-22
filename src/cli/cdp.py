"""Zero-dependency Python stdlib RFC 6455 loopback Chrome DevTools Protocol client."""

from __future__ import annotations

import base64
import hashlib
import http.server
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

_DEFAULT_CACHE_DIR = Path.home() / ".cache" / "engine-pattern-browser"

EXPLICIT_SWIFTSHADER_FLAGS = (
    "--use-gl=angle",
    "--use-angle=swiftshader-webgl",
    "--enable-unsafe-swiftshader",
)

STRICT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:"


def find_browser(explicit: str | None = None) -> Path | None:
    """Locate an approved browser binary via explicit arg, env var, cache dir, or PATH."""
    candidates: list[str | Path] = []
    if explicit:
        candidates.append(explicit)
    env_browser = os.environ.get("ENGINE_PATTERN_BROWSER", "").strip()
    if env_browser:
        candidates.append(env_browser)
    if _DEFAULT_CACHE_DIR.is_dir():
        for name in ("chrome-headless-shell", "chrome"):
            for found in sorted(_DEFAULT_CACHE_DIR.rglob(name), reverse=True):
                if found.is_file() and os.access(found, os.X_OK):
                    candidates.append(found)
    for name in ("chrome-headless-shell", "chromium", "chromium-browser", "google-chrome"):
        which = shutil.which(name)
        if which:
            candidates.append(which)
    for item in candidates:
        path = Path(item)
        if path.is_file() and os.access(path, os.X_OK):
            return path.resolve()
    return None


class CdpClient:
    """Minimal RFC 6455 loopback-only WebSocket client for Chrome DevTools Protocol."""

    def __init__(self, ws_url: str, timeout: float = 20.0) -> None:
        parsed = urllib.parse.urlparse(ws_url)
        if parsed.scheme != "ws" or parsed.hostname not in ("127.0.0.1", "localhost"):
            raise ValueError(f"Refusing non-loopback CDP URL: {ws_url}")
        host = parsed.hostname
        port = parsed.port or 80
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query

        self._timeout = timeout
        self._sock = socket.create_connection((host, port), timeout=timeout)
        self._sock.settimeout(timeout)
        self._buf = bytearray()
        self._next_id = 0
        self.exceptions: list[str] = []
        self.console_errors: list[str] = []
        self.http_errors: list[str] = []

        key = base64.b64encode(os.urandom(16)).decode("ascii")
        expected_accept = base64.b64encode(
            hashlib.sha1(
                (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")
            ).digest()
        ).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self._sock.sendall(req.encode("ascii"))
        while b"\r\n\r\n" not in self._buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ConnectionError("CDP WebSocket handshake closed early")
            self._buf.extend(chunk)
        head_end = self._buf.index(b"\r\n\r\n")
        head = self._buf[:head_end].decode("ascii", errors="replace")
        del self._buf[: head_end + 4]
        status_line = head.splitlines()[0] if head else ""
        if " 101 " not in status_line:
            raise ConnectionError(f"CDP handshake rejected: {status_line}")
        accept_line = next(
            (ln for ln in head.splitlines() if ln.lower().startswith("sec-websocket-accept:")),
            "",
        )
        if not accept_line or accept_line.split(":", 1)[1].strip() != expected_accept:
            raise ConnectionError("CDP WebSocket accept mismatch")

    def close(self) -> None:
        try:
            self._sock.close()
        except OSError:
            pass

    def _read_exact(self, n: int) -> bytes:
        while len(self._buf) < n:
            chunk = self._sock.recv(65536)
            if not chunk:
                raise ConnectionError("CDP connection closed")
            self._buf.extend(chunk)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        mask = os.urandom(4)
        header = bytearray([0x80 | opcode])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def _recv_message(self) -> dict:
        chunks = bytearray()
        while True:
            b0, b1 = self._read_exact(2)
            fin = bool(b0 & 0x80)
            opcode = b0 & 0x0F
            masked = bool(b1 & 0x80)
            length = b1 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            mask = self._read_exact(4) if masked else None
            data = self._read_exact(length)
            if mask:
                data = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
            if opcode == 9:  # ping -> pong
                self._send_frame(10, data)
                continue
            if opcode == 10:  # pong
                continue
            if opcode == 8:  # close
                raise ConnectionError("CDP peer closed connection")
            chunks.extend(data)
            if fin:
                return json.loads(chunks.decode("utf-8"))

    def _record_event(self, msg: dict) -> None:
        method = msg.get("method")
        params = msg.get("params") or {}
        if method == "Runtime.exceptionThrown":
            details = params.get("exceptionDetails") or {}
            exc = (details.get("exception") or {}).get("description") or details.get("text") or "JS exception"
            self.exceptions.append(str(exc))
        elif method == "Runtime.consoleAPICalled" and params.get("type") == "error":
            parts = []
            for arg in params.get("args") or []:
                parts.append(str(arg.get("value") or arg.get("description") or arg.get("type") or ""))
            self.console_errors.append(" ".join(parts).strip() or "console.error")
        elif method == "Network.responseReceived":
            resp = params.get("response") or {}
            status = resp.get("status", 0)
            url = str(resp.get("url") or "")
            if isinstance(status, int) and status >= 400:
                self.http_errors.append(f"{status} {url}")

    def send(self, method: str, params: dict | None = None) -> dict:
        self._next_id += 1
        call_id = self._next_id
        payload: dict = {"id": call_id, "method": method}
        if params:
            payload["params"] = params
        self._send_frame(1, json.dumps(payload).encode("utf-8"))
        while True:
            msg = self._recv_message()
            if msg.get("id") == call_id:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} failed: {msg['error']}")
                return msg.get("result") or {}
            self._record_event(msg)

    def drain(self, seconds: float = 0.2) -> None:
        deadline = time.monotonic() + seconds
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            self._sock.settimeout(remaining)
            try:
                msg = self._recv_message()
                self._record_event(msg)
            except (socket.timeout, TimeoutError):
                break
        self._sock.settimeout(self._timeout)

    def evaluate(self, expression: str):
        res = self.send(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": True,
            },
        )
        if res.get("exceptionDetails"):
            details = res["exceptionDetails"]
            raise RuntimeError(
                f"JS evaluation error: {details.get('text')} {(details.get('exception') or {}).get('description', '')}"
            )
        return (res.get("result") or {}).get("value")

    def wait_for(self, js_predicate: str, timeout: float = 12.0, desc: str = "condition"):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            val = self.evaluate(js_predicate)
            if val:
                return val
            self.drain(0.08)
        raise TimeoutError(f"Timed out waiting for {desc}")

    def wait_for_paint(self) -> None:
        """Wait for fonts ready + two animation frames so compositor reflects draw."""
        self.evaluate(
            "new Promise(r => (document.fonts ? document.fonts.ready : Promise.resolve())"
            ".then(() => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))"
        )

    def dispatch_key(self, key: str, code: str, vk: int, modifiers: int = 0, text: str | None = None) -> None:
        """Send a real Chromium keyboard event via CDP Input.dispatchKeyEvent."""
        base = {
            "key": key,
            "code": code,
            "windowsVirtualKeyCode": vk,
            "nativeVirtualKeyCode": vk,
            "modifiers": modifiers,
        }
        down = {"type": "rawKeyDown", **base}
        if text is not None:
            down["text"] = text
            down["unmodifiedText"] = text
        self.send("Input.dispatchKeyEvent", down)
        if text is not None:
            self.send("Input.dispatchKeyEvent", {"type": "char", **base, "text": text, "unmodifiedText": text})
        self.send("Input.dispatchKeyEvent", {"type": "keyUp", **base})

    def press_tab(self, shift: bool = False) -> None:
        self.dispatch_key("Tab", "Tab", 9, modifiers=8 if shift else 0)

    def press_arrow(self, direction: str) -> None:
        mapping = {
            "Right": ("ArrowRight", "ArrowRight", 39),
            "Left": ("ArrowLeft", "ArrowLeft", 37),
            "Up": ("ArrowUp", "ArrowUp", 38),
            "Down": ("ArrowDown", "ArrowDown", 40),
        }
        key, code, vk = mapping[direction]
        self.dispatch_key(key, code, vk)

    def press_enter(self) -> None:
        self.dispatch_key("Enter", "Enter", 13, text="\r")

    def press_space(self) -> None:
        self.dispatch_key(" ", "Space", 32, text=" ")

    def click_at(self, x: float, y: float) -> None:
        """Send a real pointer move/press/release at CSS coordinates (x, y)."""
        self.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y, "button": "none"})
        self.send(
            "Input.dispatchMouseEvent",
            {"type": "mousePressed", "x": x, "y": y, "button": "left", "clickCount": 1},
        )
        self.send(
            "Input.dispatchMouseEvent",
            {"type": "mouseReleased", "x": x, "y": y, "button": "left", "clickCount": 1},
        )


def build_launch_cmd(
    binary: Path,
    profile_dir: Path,
    extra_flags: list[str] | None = None,
    width: int = 800,
    height: int = 600,
) -> list[str]:
    """Build a sandboxed Chromium/headless-shell launch command.

    Never disables the sandbox or passes --ignore-gpu-blocklist.
    """
    forbidden = {"--no-sandbox", "--disable-setuid-sandbox", "--ignore-gpu-blocklist"}
    extra = list(extra_flags or [])
    for flag in extra:
        if flag.split("=", 1)[0] in forbidden:
            raise ValueError(f"Refusing forbidden browser flag: {flag}")

    cmd = [
        str(binary),
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--lang=en-US",
        "--force-color-profile=srgb",
        "--font-render-hinting=none",
        f"--window-size={width},{height}",
        "--remote-debugging-port=0",
        f"--user-data-dir={profile_dir}",
        *extra,
        "about:blank",
    ]
    if binary.name != "chrome-headless-shell" and not any(f.startswith("--headless") for f in cmd):
        cmd.insert(1, "--headless=new")
    return cmd


def launch_browser(
    binary: Path,
    profile_dir: Path,
    extra_flags: list[str] | None = None,
    width: int = 800,
    height: int = 600,
    timeout: float = 15.0,
) -> tuple[subprocess.Popen, int, list[str], list[str]]:
    """Launch sandboxed Chromium/headless-shell and wait for its loopback CDP port."""
    cmd = build_launch_cmd(binary, profile_dir, extra_flags=extra_flags, width=width, height=height)
    env = dict(os.environ)
    env["LC_ALL"] = "C.UTF-8"
    env["LANG"] = "en_US.UTF-8"

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    stderr_lines: list[str] = []

    def _pump() -> None:
        assert proc.stderr is not None
        for line in proc.stderr:
            stderr_lines.append(line)

    err_thread = threading.Thread(target=_pump, daemon=True)
    err_thread.start()

    port: int | None = None
    port_file = profile_dir / "DevToolsActivePort"
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if port_file.is_file():
            parts = port_file.read_text(encoding="utf-8", errors="replace").splitlines()
            if parts and parts[0].strip().isdigit():
                port = int(parts[0].strip())
                break
        for line in list(stderr_lines):
            m = re.search(r"ws://127\.0\.0\.1:(\d+)/", line)
            if m:
                port = int(m.group(1))
                break
        if port is not None:
            break
        if proc.poll() is not None:
            err_thread.join(timeout=1.0)
            raise RuntimeError(
                f"Browser exited early (code={proc.returncode}): {''.join(stderr_lines).strip()[:1200]}"
            )
        time.sleep(0.05)

    if port is None:
        stop_browser(proc)
        err_thread.join(timeout=1.0)
        raise TimeoutError(f"Browser did not expose CDP port: {''.join(stderr_lines).strip()[:1200]}")

    return proc, port, cmd, stderr_lines


def stop_browser(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def connect_first_page(port: int, timeout: float = 10.0) -> tuple[CdpClient, dict]:
    """Read /json/version and attach a CdpClient to the first loopback page target."""
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=timeout) as resp:
        version_info = json.loads(resp.read().decode("utf-8"))
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=timeout) as resp:
        targets = json.loads(resp.read().decode("utf-8"))
    page = next(
        (t for t in targets if t.get("type") == "page" and t.get("webSocketDebuggerUrl")),
        None,
    )
    if page is None:
        raise RuntimeError(f"No CDP page target in {targets}")
    return CdpClient(page["webSocketDebuggerUrl"], timeout=timeout), version_info


def process_tree_rss_kb(root_pid: int) -> int:
    """Sum VmRSS (KiB) across root_pid and its Linux descendant processes via /proc."""
    proc_root = Path("/proc")
    if not proc_root.is_dir():
        return 0
    children: dict[int, list[int]] = {}
    rss_by_pid: dict[int, int] = {}
    for entry in proc_root.iterdir():
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        try:
            status = (entry / "status").read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        ppid = 0
        rss = 0
        for line in status.splitlines():
            if line.startswith("PPid:"):
                ppid = int(line.split()[1])
            elif line.startswith("VmRSS:"):
                rss = int(line.split()[1])
        children.setdefault(ppid, []).append(pid)
        rss_by_pid[pid] = rss

    total = 0
    stack = [root_pid]
    seen: set[int] = set()
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        total += rss_by_pid.get(pid, 0)
        stack.extend(children.get(pid, []))
    return total


class StaticRepoServer:
    """Loopback static HTTP server for the repo root with strict CSP and ES module MIME."""

    def __init__(self, root: Path, host: str = "127.0.0.1", port: int = 0) -> None:
        self.root = root.resolve()
        self.host = host
        self.port = port
        self._srv: http.server.ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def __enter__(self) -> "StaticRepoServer":
        root_str = str(self.root)

        class _Handler(http.server.SimpleHTTPRequestHandler):
            extensions_map = {
                **http.server.SimpleHTTPRequestHandler.extensions_map,
                ".js": "text/javascript; charset=utf-8",
                ".mjs": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".html": "text/html; charset=utf-8",
                ".json": "application/json; charset=utf-8",
            }

            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=root_str, **kwargs)

            def do_GET(self) -> None:
                if self.path in ("/", ""):
                    self.send_response(302)
                    self.send_header("Location", "/src/ui/index.html")
                    self.end_headers()
                    return
                super().do_GET()

            def end_headers(self) -> None:
                self.send_header("Content-Security-Policy", STRICT_CSP)
                self.send_header("Cache-Control", "no-store")
                super().end_headers()

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        class _QuietServer(http.server.ThreadingHTTPServer):
            def handle_error(self, request, client_address) -> None:
                exc_type = sys.exc_info()[0]
                if exc_type in (BrokenPipeError, ConnectionResetError):
                    return
                super().handle_error(request, client_address)

        self._srv = _QuietServer((self.host, self.port), _Handler)
        self.port = self._srv.server_address[1]
        self._thread = threading.Thread(target=self._srv.serve_forever, daemon=True)
        self._thread.start()
        return self

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._srv is not None:
            self._srv.shutdown()
            self._srv.server_close()
        if self._thread is not None:
            self._thread.join(timeout=5)
