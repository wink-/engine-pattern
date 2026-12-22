#!/usr/bin/env python3
"""M0 browser preflight verifier for engine-pattern (zero third-party deps).

Tests 3/3 fresh sandboxed browser launches in two separate profiles:
  1. unforced (no explicit GL/SwiftShader override flags)
  2. explicit_swiftshader (--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader)

Never disables the sandbox, bypasses GPU blocklists, or modifies host config.
A skip is never green: exits 0 only when 3/3 fresh sandboxed launches pass all
four checks (WebGL2 context + two-color readback + composited PNG + AX tree).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.server
import json
import os
import struct
import sys
import tempfile
import threading
import time
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.cli.cdp import build_launch_cmd, connect_first_page, find_browser, launch_browser, stop_browser  # noqa: E402

PREFLIGHT_DIR = ROOT / "src" / "preflight"
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:"
EXPECTED_LEFT = [255, 0, 0, 255]
EXPECTED_RIGHT = [0, 0, 255, 255]
VIEWPORT_W = 800
VIEWPORT_H = 600


def _decode_png_rgba(png_bytes: bytes) -> tuple[int, int, bytes]:
    """Decode an 8-bit RGB or RGBA non-interlaced PNG using Python stdlib only."""
    if png_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Invalid PNG signature")
    pos = 8
    width = height = bit_depth = color_type = 0
    idat = bytearray()
    while pos < len(png_bytes):
        length, ctype = struct.unpack(">I4s", png_bytes[pos : pos + 8])
        data = png_bytes[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, comp, filt, interlace = struct.unpack(">IIBBBBB", data)
            if bit_depth != 8 or comp != 0 or filt != 0 or interlace != 0:
                raise ValueError(f"Unsupported PNG IHDR: depth={bit_depth} color={color_type} interlace={interlace}")
        elif ctype == b"IDAT":
            idat.extend(data)
        elif ctype == b"IEND":
            break
    if color_type not in (2, 6):
        raise ValueError(f"Unsupported PNG color_type={color_type}")
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    raw = zlib.decompress(bytes(idat))
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    idx = 0
    for y in range(height):
        ftype = raw[idx]
        idx += 1
        row = bytearray(raw[idx : idx + stride])
        idx += stride
        if ftype == 1:  # Sub
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2:  # Up
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif ftype == 3:  # Average
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:  # Paeth
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                row[i] = (row[i] + pr) & 0xFF
        elif ftype != 0:
            raise ValueError(f"Unsupported PNG filter type {ftype}")
        prev = row
        row_out = y * width * 4
        if bpp == 4:
            out[row_out : row_out + width * 4] = row
        else:
            for x in range(width):
                s = x * 3
                d = row_out + x * 4
                out[d : d + 4] = bytes((row[s], row[s + 1], row[s + 2], 255))
    return width, height, bytes(out)


def _pixel_at(rgba: bytes, width: int, x: int, y: int) -> list[int]:
    off = (y * width + x) * 4
    return list(rgba[off : off + 4])


class _PreflightHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PREFLIGHT_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return


def _start_server() -> tuple[http.server.ThreadingHTTPServer, threading.Thread, str]:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _PreflightHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, t, f"http://127.0.0.1:{port}/index.html"


def _extract_ax_summary(ax_nodes: list[dict]) -> dict:
    found: dict[str, dict] = {}
    for node in ax_nodes:
        role = (node.get("role") or {}).get("value", "")
        name = (node.get("name") or {}).get("value", "")
        value = (node.get("value") or {}).get("value")
        props = {p.get("name"): (p.get("value") or {}).get("value") for p in node.get("properties") or []}
        key = f"{role}:{name}"
        if role in ("heading", "button", "slider", "img", "image", "status") and name:
            found[key] = {"role": role, "name": name, "value": value, "valuetext": props.get("valuetext")}
    expected = {
        "heading": "heading:engine-pattern M0 Preflight" in found,
        "button": "button:Check Pose" in found,
        "slider": "slider:Hinge Angle" in found,
        "canvas_img": any(f"{r}:WebGL2 preflight two-color surface" in found for r in ("img", "image")),
    }
    return {
        "node_count": len(ax_nodes),
        "matched_nodes": found,
        "checks": expected,
        "ok": all(expected.values()),
    }


def run_single_launch(binary: Path, url: str, extra_flags: list[str], tmp_base: Path) -> dict:
    started = time.monotonic()
    record: dict = {
        "ok": False,
        "launch_ok": False,
        "flags": [],
        "browser_version": None,
        "webgl2": None,
        "screenshot": None,
        "ax_tree": None,
        "console_errors": [],
        "exceptions": [],
        "http_errors": [],
        "error": None,
        "elapsed_ms": 0.0,
    }
    proc = None
    cdp = None
    with tempfile.TemporaryDirectory(prefix="ep-m0-", dir=tmp_base) as prof:
        profile_dir = Path(prof)
        record["flags"] = build_launch_cmd(
            binary, profile_dir, extra_flags=extra_flags, width=VIEWPORT_W, height=VIEWPORT_H
        )[1:]
        try:
            proc, port, cmd, stderr_lines = launch_browser(
                binary,
                profile_dir,
                extra_flags=extra_flags,
                width=VIEWPORT_W,
                height=VIEWPORT_H,
            )
            record["launch_ok"] = True
            record["flags"] = cmd[1:]
            cdp, version_info = connect_first_page(port)
            record["browser_version"] = {
                "browser": version_info.get("Browser"),
                "protocol": version_info.get("Protocol-Version"),
                "v8": version_info.get("V8-Version"),
            }
            cdp.send("Runtime.enable")
            cdp.send("Network.enable")
            cdp.send("Page.enable")
            cdp.send("Accessibility.enable")
            cdp.send(
                "Emulation.setDeviceMetricsOverride",
                {
                    "width": VIEWPORT_W,
                    "height": VIEWPORT_H,
                    "deviceScaleFactor": 1,
                    "mobile": False,
                },
            )
            cdp.send("Page.navigate", {"url": url})
            pre = cdp.wait_for("window.__PREFLIGHT__ && window.__PREFLIGHT__.ready ? window.__PREFLIGHT__ : null", timeout=12.0, desc="preflight ready")
            cdp.drain(0.15)
            record["webgl2"] = pre

            # Composited screenshot
            shot = cdp.send("Page.captureScreenshot", {"format": "png"})
            png_bytes = base64.b64decode(shot["data"])
            w, h, rgba = _decode_png_rgba(png_bytes)
            rect = pre["canvasRect"]
            lx = rect["x"] + 64
            ly = rect["y"] + 128
            rx = rect["x"] + 192
            ry = rect["y"] + 128
            left_px = _pixel_at(rgba, w, lx, ly)
            right_px = _pixel_at(rgba, w, rx, ry)
            unique_nonwhite = any(
                rgba[i : i + 3] != b"\xff\xff\xff" for i in range(0, len(rgba), 4 * 97)
            )
            shot_ok = (
                w == VIEWPORT_W
                and h == VIEWPORT_H
                and unique_nonwhite
                and left_px == EXPECTED_LEFT
                and right_px == EXPECTED_RIGHT
            )
            record["screenshot"] = {
                "width": w,
                "height": h,
                "png_bytes": len(png_bytes),
                "png_sha256": hashlib.sha256(png_bytes).hexdigest(),
                "rgba_sha256": hashlib.sha256(rgba).hexdigest(),
                "sample_left_xy": [lx, ly],
                "sample_left_rgba": left_px,
                "sample_right_xy": [rx, ry],
                "sample_right_rgba": right_px,
                "ok": shot_ok,
            }

            # Browser accessibility tree
            ax = cdp.send("Accessibility.getFullAXTree")
            record["ax_tree"] = _extract_ax_summary(ax.get("nodes") or [])

            record["console_errors"] = list(cdp.console_errors)
            record["exceptions"] = list(cdp.exceptions)
            record["http_errors"] = list(cdp.http_errors)
            record["ok"] = bool(
                record["launch_ok"]
                and pre.get("webgl2")
                and pre.get("readbackMatch")
                and shot_ok
                and record["ax_tree"]["ok"]
                and not record["exceptions"]
                and not record["http_errors"]
            )
        except Exception as exc:
            record["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            if cdp is not None:
                cdp.close()
            stop_browser(proc)
            record["elapsed_ms"] = round((time.monotonic() - started) * 1000.0, 2)
    return record


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="M0 sandboxed browser preflight for engine-pattern.")
    parser.add_argument("--browser", default=None, help="Path to pinned browser binary (or ENGINE_PATTERN_BROWSER)")
    parser.add_argument("--runs", type=int, default=3, help="Fresh launches per profile (default: 3)")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON report path")
    args = parser.parse_args(argv)

    binary = find_browser(args.browser)
    if binary is None:
        print(
            json.dumps(
                {
                    "status": "blocked",
                    "error": "No approved browser binary found (set ENGINE_PATTERN_BROWSER or populate ~/.cache/engine-pattern-browser/)",
                },
                indent=2,
            )
        )
        return 1

    tmp_base = Path(os.environ.get("TMPDIR", "/tmp/opencode"))
    tmp_base.mkdir(parents=True, exist_ok=True)

    profiles = {
        "unforced": [],
        "explicit_swiftshader": [
            "--use-gl=angle",
            "--use-angle=swiftshader-webgl",
            "--enable-unsafe-swiftshader",
        ],
    }

    srv, thread, url = _start_server()
    report: dict = {
        "binary": str(binary),
        "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
        "runs_per_profile": args.runs,
        "host_checks": {
            "renderD128_rw": os.access("/dev/dri/renderD128", os.R_OK | os.W_OK),
            "apparmor_restrict_unprivileged_userns": (
                Path("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").read_text().strip()
                if Path("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").is_file()
                else None
            ),
        },
        "profiles": {},
    }
    try:
        for name, flags in profiles.items():
            runs = [run_single_launch(binary, url, flags, tmp_base) for _ in range(args.runs)]
            passed = sum(1 for r in runs if r["ok"])
            rgba_hashes = [r["screenshot"]["rgba_sha256"] for r in runs if r.get("screenshot")]
            png_hashes = [r["screenshot"]["png_sha256"] for r in runs if r.get("screenshot")]
            report["profiles"][name] = {
                "passed": passed,
                "total": args.runs,
                "all_passed": passed == args.runs,
                "rgba_hashes_identical": len(rgba_hashes) == args.runs and len(set(rgba_hashes)) == 1,
                "png_hashes_identical": len(png_hashes) == args.runs and len(set(png_hashes)) == 1,
                "runs": runs,
            }
    finally:
        srv.shutdown()
        thread.join(timeout=5)

    overall_pass = any(p["all_passed"] for p in report["profiles"].values())
    report["status"] = "pass" if overall_pass else "blocked"

    text = json.dumps(report, indent=2)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0 if overall_pass else 1


if __name__ == "__main__":
    raise SystemExit(main())
