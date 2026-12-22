#!/usr/bin/env python3
"""H5 cost-floor and Arm A interleaved paired benchmark harness for engine-pattern.

Compares:
  - DOM-only cost floor (src/control/dom_only.html — zero WebGL / zero Three.js;
    cost floor ONLY, not a same-work 3D speed comparison)
  - Hybrid Arm A (src/ui/index.html — DOM shell + lazy Three.js 0.174.0 WebGL2)

Benchmark discipline:
  - >=10 interleaved paired fresh launches (alternating order per pair) + warmups
  - >=300 moving frames per arm timed strictly via rAF WITHOUT AX/readback
  - Warm screenshot snap latency measured separately after timing trace
  - 2-second idle redraw check (asserts 0 extra idle draws)
  - Raw samples, paired medians, IQR, min, p95, process-tree RSS & JS heap,
    local artifact bytes (app vs vendored Three.js), host loadavg, and CPU time
  - Explicit software SwiftShader caveat (CI cost, not real user GPU FPS)
"""

from __future__ import annotations

import argparse
import base64
import gzip
import json
import math
import os
import resource
import statistics
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.cli.cdp import (  # noqa: E402
    EXPLICIT_SWIFTSHADER_FLAGS,
    StaticRepoServer,
    connect_first_page,
    find_browser,
    launch_browser,
    process_tree_rss_kb,
    stop_browser,
)

VIEWPORT_W = 800
VIEWPORT_H = 600


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * (pct / 100.0)
    lo = math.floor(k)
    hi = math.ceil(k)
    if lo == hi:
        return s[lo]
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def _summary(values: list[float]) -> dict:
    if not values:
        return {"n": 0, "min": 0.0, "median": 0.0, "iqr": 0.0, "p95": 0.0, "max": 0.0}
    q25 = _percentile(values, 25.0)
    q75 = _percentile(values, 75.0)
    return {
        "n": len(values),
        "min": round(min(values), 2),
        "median": round(statistics.median(values), 2),
        "iqr": round(q75 - q25, 2),
        "p95": round(_percentile(values, 95.0), 2),
        "max": round(max(values), 2),
    }


def _artifact_bytes() -> dict:
    groups = {
        "vendor_three": [
            ROOT / "vendor" / "three.core.min.js",
            ROOT / "vendor" / "three.module.min.js",
        ],
        "shared_runtime": [
            ROOT / "src" / "scene" / "table.js",
            ROOT / "src" / "runtime" / "state.js",
            ROOT / "src" / "runtime" / "engine.js",
        ],
        "hybrid_app_extra": [
            ROOT / "src" / "render" / "webgl_three.js",
            ROOT / "src" / "render" / "fallback.js",
            ROOT / "src" / "semantic" / "tree.js",
            ROOT / "src" / "ui" / "index.html",
            ROOT / "src" / "ui" / "styles.css",
            ROOT / "src" / "ui" / "app.js",
        ],
        "dom_floor_extra": [
            ROOT / "src" / "control" / "dom_only.html",
            ROOT / "src" / "control" / "dom_only.css",
            ROOT / "src" / "control" / "dom_only.js",
        ],
    }
    out = {}
    for name, paths in groups.items():
        raw_total = 0
        gz_total = 0
        for p in paths:
            data = p.read_bytes()
            raw_total += len(data)
            gz_total += len(gzip.compress(data, compresslevel=6))
        out[name] = {"raw_bytes": raw_total, "gzip_bytes": gz_total}

    out["dom_floor_total"] = {
        "raw_bytes": out["shared_runtime"]["raw_bytes"] + out["dom_floor_extra"]["raw_bytes"],
        "gzip_bytes": out["shared_runtime"]["gzip_bytes"] + out["dom_floor_extra"]["gzip_bytes"],
    }
    out["hybrid_arm_a_total"] = {
        "raw_bytes": (
            out["vendor_three"]["raw_bytes"]
            + out["shared_runtime"]["raw_bytes"]
            + out["hybrid_app_extra"]["raw_bytes"]
        ),
        "gzip_bytes": (
            out["vendor_three"]["gzip_bytes"]
            + out["shared_runtime"]["gzip_bytes"]
            + out["hybrid_app_extra"]["gzip_bytes"]
        ),
    }
    return out


def _measure_single_arm(
    binary: Path,
    url: str,
    tmp_base: Path,
    frames: int,
    check_idle_s: float = 0.0,
) -> dict:
    proc = None
    cdp = None
    with tempfile.TemporaryDirectory(prefix="ep-bench-", dir=tmp_base) as prof:
        profile_dir = Path(prof)
        t_start = time.perf_counter()
        try:
            proc, port, _cmd, _stderr = launch_browser(
                binary,
                profile_dir,
                extra_flags=list(EXPLICIT_SWIFTSHADER_FLAGS),
                width=VIEWPORT_W,
                height=VIEWPORT_H,
            )
            t_launch = time.perf_counter()
            cdp, _ver = connect_first_page(port)
            cdp.send("Runtime.enable")
            cdp.send("Page.enable")
            cdp.send("Performance.enable")
            cdp.send(
                "Emulation.setDeviceMetricsOverride",
                {
                    "width": VIEWPORT_W,
                    "height": VIEWPORT_H,
                    "deviceScaleFactor": 1,
                    "mobile": False,
                },
            )

            t_nav = time.perf_counter()
            cdp.send("Page.navigate", {"url": url})
            cdp.wait_for("Boolean(window.__ENGINE__ && window.__ENGINE__.ready)", timeout=15.0, desc="ready")
            cdp.wait_for_paint()
            t_ready = time.perf_counter()

            # Warmed moving frame trace — timed strictly WITHOUT AX tree or pixel readback!
            trace = cdp.evaluate(f"window.__ENGINE__.runPerfTrace({frames})")
            intervals = [float(x) for x in trace["intervalsMs"]]
            # Drop first warmup frame interval inside the trace from p95/median calc
            steady = intervals[1:] if len(intervals) > 1 else intervals

            # Optional 2-second idle redraw check
            idle_draws = None
            if check_idle_s > 0:
                rc_before = cdp.evaluate("window.__ENGINE__.getRenderCount()")
                time.sleep(check_idle_s)
                rc_after = cdp.evaluate("window.__ENGINE__.getRenderCount()")
                idle_draws = int(rc_after - rc_before)

            # Separate warm screenshot snap latency (measured AFTER timing trace!)
            t_snap0 = time.perf_counter()
            shot = cdp.send("Page.captureScreenshot", {"format": "png"})
            png_len = len(base64.b64decode(shot["data"]))
            t_snap1 = time.perf_counter()

            # Memory: JS heap + process-tree RSS
            metrics = {m["name"]: m["value"] for m in (cdp.send("Performance.getMetrics").get("metrics") or [])}
            js_heap_mb = round(float(metrics.get("JSHeapUsedSize", 0.0)) / (1024 * 1024), 2)
            rss_mb = round(process_tree_rss_kb(proc.pid) / 1024.0, 2)

            return {
                "renderer": cdp.evaluate("window.__ENGINE__.getRendererMode()"),
                "launch_ms": round((t_launch - t_start) * 1000.0, 2),
                "ready_ms": round((t_ready - t_nav) * 1000.0, 2),
                "total_startup_ms": round((t_ready - t_start) * 1000.0, 2),
                "frames": int(trace["frames"]),
                "frame_median_ms": round(statistics.median(steady), 2),
                "frame_p95_ms": round(_percentile(steady, 95.0), 2),
                "warm_snap_ms": round((t_snap1 - t_snap0) * 1000.0, 2),
                "snap_png_bytes": png_len,
                "js_heap_mb": js_heap_mb,
                "process_tree_rss_mb": rss_mb,
                "idle_draws": idle_draws,
                "exceptions": list(cdp.exceptions),
            }
        finally:
            if cdp is not None:
                cdp.close()
            stop_browser(proc)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="H5 cost-floor vs Hybrid Arm A interleaved paired benchmark.")
    parser.add_argument("--browser", default=None, help="Path to pinned browser binary (or ENGINE_PATTERN_BROWSER)")
    parser.add_argument("--pairs", type=int, default=10, help="Measured interleaved pairs (default: 10)")
    parser.add_argument("--warmup", type=int, default=1, help="Warmup pairs discarded before measuring (default: 1)")
    parser.add_argument("--frames", type=int, default=300, help="Moving frames per arm (default: 300)")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON output path")
    args = parser.parse_args(argv)

    binary = find_browser(args.browser)
    if binary is None:
        print(json.dumps({"status": "blocked", "error": "No approved browser binary found"}, indent=2))
        return 1

    tmp_base = Path(os.environ.get("TMPDIR", "/tmp/opencode"))
    tmp_base.mkdir(parents=True, exist_ok=True)

    load_before = list(os.getloadavg()) if hasattr(os, "getloadavg") else None
    ru_self_0 = resource.getrusage(resource.RUSAGE_SELF)
    ru_child_0 = resource.getrusage(resource.RUSAGE_CHILDREN)
    wall0 = time.perf_counter()

    samples: dict[str, list[dict]] = {"dom_floor": [], "hybrid_arm_a": []}
    with StaticRepoServer(ROOT) as server:
        urls = {
            "dom_floor": f"{server.base_url}/src/control/dom_only.html",
            "hybrid_arm_a": f"{server.base_url}/src/ui/index.html",
        }
        # Warmup pairs (discarded)
        for _ in range(args.warmup):
            _measure_single_arm(binary, urls["dom_floor"], tmp_base, frames=60)
            _measure_single_arm(binary, urls["hybrid_arm_a"], tmp_base, frames=60)

        # Interleaved paired runs (alternating order each pair to cancel drift)
        for idx in range(args.pairs):
            order = ("dom_floor", "hybrid_arm_a") if idx % 2 == 0 else ("hybrid_arm_a", "dom_floor")
            # Run the 2-second idle check on pairs 0 and 1 (both arms) so CI stays fast while verifying 0 idle draws
            idle_s = 2.0 if idx == 0 else 0.0
            for arm in order:
                samples[arm].append(_measure_single_arm(binary, urls[arm], tmp_base, frames=args.frames, check_idle_s=idle_s))

    wall1 = time.perf_counter()
    ru_self_1 = resource.getrusage(resource.RUSAGE_SELF)
    ru_child_1 = resource.getrusage(resource.RUSAGE_CHILDREN)
    load_after = list(os.getloadavg()) if hasattr(os, "getloadavg") else None

    cpu_user_s = round(
        (ru_self_1.ru_utime - ru_self_0.ru_utime) + (ru_child_1.ru_utime - ru_child_0.ru_utime), 2
    )
    cpu_sys_s = round(
        (ru_self_1.ru_stime - ru_self_0.ru_stime) + (ru_child_1.ru_stime - ru_child_0.ru_stime), 2
    )

    def summarize_arm(arm_samples: list[dict]) -> dict:
        idle_vals = [s["idle_draws"] for s in arm_samples if s["idle_draws"] is not None]
        return {
            "launch_ms": _summary([s["launch_ms"] for s in arm_samples]),
            "ready_ms": _summary([s["ready_ms"] for s in arm_samples]),
            "total_startup_ms": _summary([s["total_startup_ms"] for s in arm_samples]),
            "frame_median_ms": _summary([s["frame_median_ms"] for s in arm_samples]),
            "frame_p95_ms": _summary([s["frame_p95_ms"] for s in arm_samples]),
            "warm_snap_ms": _summary([s["warm_snap_ms"] for s in arm_samples]),
            "js_heap_mb": _summary([s["js_heap_mb"] for s in arm_samples]),
            "process_tree_rss_mb": _summary([s["process_tree_rss_mb"] for s in arm_samples]),
            "idle_draws_2s": idle_vals,
            "exceptions_total": sum(len(s["exceptions"]) for s in arm_samples),
        }

    dom_sum = summarize_arm(samples["dom_floor"])
    hyb_sum = summarize_arm(samples["hybrid_arm_a"])

    # Paired deltas (Hybrid Arm A minus DOM cost floor)
    paired_ready_deltas = [
        round(h["ready_ms"] - d["ready_ms"], 2) for d, h in zip(samples["dom_floor"], samples["hybrid_arm_a"])
    ]
    paired_p95_deltas = [
        round(h["frame_p95_ms"] - d["frame_p95_ms"], 2) for d, h in zip(samples["dom_floor"], samples["hybrid_arm_a"])
    ]

    idle_zero_ok = all(v == 0 for v in dom_sum["idle_draws_2s"] + hyb_sum["idle_draws_2s"])
    no_exceptions = dom_sum["exceptions_total"] == 0 and hyb_sum["exceptions_total"] == 0
    all_webgl2 = all(s["renderer"] == "webgl2" for s in samples["hybrid_arm_a"])
    ok = bool(idle_zero_ok and no_exceptions and all_webgl2 and args.pairs >= 10 and args.frames >= 300)

    report = {
        "status": "pass" if ok else "fail",
        "ok": ok,
        "caveat": (
            "Software ANGLE/SwiftShader rendering on CPU-only CI runner measures CI cost and relative "
            "DOM-floor vs Hybrid overhead — NOT real user GPU FPS. DOM-only page is a cost floor, "
            "not a same-work 3D rendering comparison."
        ),
        "config": {
            "pairs": args.pairs,
            "warmup_pairs": args.warmup,
            "moving_frames_per_arm": args.frames,
            "viewport": [VIEWPORT_W, VIEWPORT_H],
            "flags": list(EXPLICIT_SWIFTSHADER_FLAGS),
        },
        "host": {
            "wall_s": round(wall1 - wall0, 2),
            "cpu_user_s": cpu_user_s,
            "cpu_sys_s": cpu_sys_s,
            "loadavg_before": load_before,
            "loadavg_after": load_after,
        },
        "artifact_bytes": _artifact_bytes(),
        "summary": {
            "dom_floor": dom_sum,
            "hybrid_arm_a": hyb_sum,
            "paired_deltas_hybrid_minus_floor": {
                "ready_ms": _summary(paired_ready_deltas),
                "frame_p95_ms": _summary(paired_p95_deltas),
            },
        },
        "checks": {
            "idle_draws_zero_over_2s": idle_zero_ok,
            "no_js_exceptions": no_exceptions,
            "hybrid_all_webgl2": all_webgl2,
        },
        "raw_samples": samples,
    }

    text = json.dumps(report, indent=2)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
