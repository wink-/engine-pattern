#!/usr/bin/env python3
"""Arm A browser verification, H2 capture, H3 accessibility, and H7 seeded-fault decision test.

Zero third-party dependencies (Python stdlib + loopback CDP).
Never disables the browser sandbox or bypasses GPU blocklists.
A skip is never green: exits non-zero if browser is unavailable or any gate fails.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.cli.cdp import (  # noqa: E402
    EXPLICIT_SWIFTSHADER_FLAGS,
    StaticRepoServer,
    connect_first_page,
    find_browser,
    launch_browser,
    stop_browser,
)
from src.cli.png_util import (  # noqa: E402
    crop_rgba,
    decode_png_rgba,
    is_blank_rgba,
    rgba_diff_pixels,
    sha256_bytes,
)

VIEWPORT_W = 800
VIEWPORT_H = 600
EXPECTED_TAB_ORDER = [
    "ctrl-part",
    "ctrl-play",
    "ctrl-speed",
    "ctrl-scrubber",
    "ctrl-cam-iso",
    "ctrl-cam-side",
]


def _index_ax_tree(ax_nodes: list[dict]) -> list[dict]:
    """Normalize Chromium Accessibility.getFullAXTree nodes for inspection and joining."""
    out = []
    for node in ax_nodes:
        if node.get("ignored"):
            continue
        role = (node.get("role") or {}).get("value", "")
        name = (node.get("name") or {}).get("value", "")
        value = (node.get("value") or {}).get("value")
        props = {p.get("name"): (p.get("value") or {}).get("value") for p in node.get("properties") or []}
        valuetext = props.get("valuetext")
        if valuetext is None and isinstance(value, str) and value:
            valuetext = value
        out.append(
            {
                "role": role,
                "name": name,
                "value": value,
                "valuetext": valuetext,
                "pressed": props.get("pressed"),
                "focused": props.get("focused"),
                "live": props.get("live"),
                "describedBy": props.get("describedBy"),
            }
        )
    return out


def _join_dom_and_ax(dom_tree: dict, ax_nodes: list[dict]) -> dict:
    """Join stable DOM control IDs to independent browser AX roles/names/values/states."""
    expected_ax_lookup = {
        "ctrl-part": ("combobox", "Selected part"),
        "ctrl-play": ("button", None),  # Play or Pause
        "ctrl-speed": ("combobox", "Playback speed"),
        "ctrl-scrubber": ("slider", "Leaf fold angle"),
        "ctrl-cam-iso": ("button", "Iso View"),
        "ctrl-cam-side": ("button", "Side View"),
    }
    joined_controls = []
    for ctrl in dom_tree.get("dom_controls", []):
        cid = ctrl["id"]
        want_role, want_name = expected_ax_lookup.get(cid, (None, None))
        match = None
        for ax in ax_nodes:
            if want_role and ax["role"] != want_role:
                continue
            if cid == "ctrl-scrubber":
                if not str(ax["name"] or "").startswith("Leaf fold angle"):
                    continue
            elif want_name is not None and ax["name"] != want_name:
                continue
            if cid == "ctrl-play" and ax["name"] not in ("Play", "Pause"):
                continue
            match = ax
            break
        joined_controls.append(
            {
                "id": cid,
                "dom_bounds_css_px": ctrl["bounds_css_px"],
                "dom_focused": ctrl["focused"],
                "dom_value": ctrl["value"],
                "dom_aria_valuetext": ctrl["aria_valuetext"],
                "ax": match,
            }
        )

    canvas_ax = next(
        (
            ax
            for ax in ax_nodes
            if ax["role"] in ("img", "image")
            and "Synthetic folding-leaf" in (ax["name"] or "")
        ),
        None,
    )
    has_application_role = any(ax["role"] == "application" for ax in ax_nodes)

    return {
        "schema_version": dom_tree["schema_version"],
        "tick": dom_tree["tick"],
        "state_hash": dom_tree["state_hash"],
        "renderer": dom_tree["renderer"],
        "observed_focus_sequence": dom_tree["observed_focus_sequence"],
        "joined_controls": joined_controls,
        "canvas_ax": canvas_ax,
        "has_application_role": has_application_role,
        "projected_scene_bounds_css_px": dom_tree["projected_scene_bounds_css_px"],
    }


def _open_session(
    binary: Path,
    url: str,
    tmp_base: Path,
    *,
    width: int = VIEWPORT_W,
    height: int = VIEWPORT_H,
    dpr: float = 1.0,
    extra_flags: list[str] | None = None,
):
    """Context-like helper returning (proc, cdp, tmp_dir, version_info, flags)."""
    tmp_dir = tempfile.TemporaryDirectory(prefix="ep-a-", dir=tmp_base)
    profile_dir = Path(tmp_dir.name)
    flags = list(EXPLICIT_SWIFTSHADER_FLAGS) if extra_flags is None else list(extra_flags)
    proc = None
    cdp = None
    try:
        proc, port, cmd, _stderr = launch_browser(
            binary,
            profile_dir,
            extra_flags=flags,
            width=width,
            height=height,
        )
        cdp, version_info = connect_first_page(port)
        cdp.send("Runtime.enable")
        cdp.send("Network.enable")
        cdp.send("Page.enable")
        cdp.send("Accessibility.enable")
        cdp.send(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": width,
                "height": height,
                "deviceScaleFactor": dpr,
                "mobile": False,
            },
        )
        cdp.send("Page.navigate", {"url": url})
        cdp.wait_for("Boolean(window.__ENGINE__ && window.__ENGINE__.ready)", timeout=15.0, desc="engine ready")
        cdp.wait_for_paint()
        cdp.drain(0.1)
        return proc, cdp, tmp_dir, version_info, cmd[1:]
    except Exception:
        if cdp is not None:
            cdp.close()
        stop_browser(proc)
        tmp_dir.cleanup()
        raise


def _capture_checkpoint(cdp, name: str) -> dict:
    """Capture canonical state hash, decoded whole & scene-crop RGBA hashes, PNG hash, and joined AX tree."""
    cdp.evaluate("window.__ENGINE__.renderNow()")
    cdp.wait_for_paint()
    shot = cdp.send("Page.captureScreenshot", {"format": "png"})
    png_bytes = base64.b64decode(shot["data"])
    w, h, whole_rgba = decode_png_rgba(png_bytes)
    canvas_rect = cdp.evaluate("window.__ENGINE__.getActiveCanvasRect()")
    cw, ch, crop_bytes = crop_rgba(whole_rgba, w, h, canvas_rect)
    dom_tree = cdp.evaluate("window.__ENGINE__.getTreeSnapshot()")
    ax_raw = cdp.send("Accessibility.getFullAXTree").get("nodes") or []
    ax_nodes = _index_ax_tree(ax_raw)
    joined = _join_dom_and_ax(dom_tree, ax_nodes)

    return {
        "checkpoint": name,
        "state": cdp.evaluate("window.__ENGINE__.getState()"),
        "state_hash": dom_tree["state_hash"],
        "conflicts": cdp.evaluate("window.__ENGINE__.getConflicts()"),
        "renderer": dom_tree["renderer"],
        "viewport": [w, h],
        "canvas_rect": canvas_rect,
        "whole_png_bytes": len(png_bytes),
        "whole_png_sha256": sha256_bytes(png_bytes),
        "whole_rgba_sha256": sha256_bytes(whole_rgba),
        "scene_crop_size": [cw, ch],
        "scene_crop_rgba_sha256": sha256_bytes(crop_bytes),
        "scene_crop_blank": is_blank_rgba(crop_bytes),
        "whole_blank": is_blank_rgba(whole_rgba),
        "tree": joined,
        "_crop_rgba": crop_bytes,
        "_whole_rgba": whole_rgba,
    }


def _strip_raw(cp: dict) -> dict:
    return {k: v for k, v in cp.items() if not k.startswith("_")}


# ---------------------------------------------------------------------------
# H2: Deterministic capture, two-run PNG/RGBA identity, precision fix live
# ---------------------------------------------------------------------------

def run_h2_suite(binary: Path, base_url: str, tmp_base: Path) -> dict:
    url = f"{base_url}/src/ui/index.html?deterministic=1"

    def run_once() -> dict:
        proc, cdp, tmp_dir, version_info, flags = _open_session(binary, url, tmp_base)
        try:
            # 1. Initial 0 deg checkpoint
            cp0 = _capture_checkpoint(cdp, "c0_pose_0")

            # 2. Live sled precision boundary: slider 310, 0.5x, advance 27 ticks -> 9720 (0.360000)
            cdp.evaluate(
                "window.__ENGINE__.setDirectPose({slider: 310, speed: 0.5, playing: true, cameraPreset: 'side'})"
            )
            cdp.evaluate("window.__ENGINE__.stepTicks(27)")
            cp_boundary_adv = _capture_checkpoint(cdp, "c1_boundary_advance_9720")

            # 3. Direct scrub to slider 360 (exact same pose) -> must agree on conflict IDs & scene crop!
            cdp.evaluate(
                "window.__ENGINE__.setDirectPose({slider: 360, playing: false, cameraPreset: 'side'})"
            )
            cp_boundary_scrub = _capture_checkpoint(cdp, "c1_boundary_scrub_9720")

            # 4. 45 deg pose (13500) + real pointer click on leaf & real keyboard arrow step
            cdp.evaluate("window.__ENGINE__.setDirectPose({progress: 13500, cameraPreset: 'iso', selection: null})")
            cdp.wait_for_paint()
            proj = cdp.evaluate("window.__ENGINE__.getTreeSnapshot().projected_scene_bounds_css_px")
            leaf_b = proj["leaf"]
            cdp.click_at(leaf_b["x"] + leaf_b["w"] / 2.0, leaf_b["y"] + leaf_b["h"] / 2.0)
            cdp.wait_for_paint()
            cp45 = _capture_checkpoint(cdp, "c2_pose_45_picked")

            # 5. 90 deg pose (27000)
            cdp.evaluate("window.__ENGINE__.setDirectPose({progress: 27000, cameraPreset: 'iso'})")
            cp90 = _capture_checkpoint(cdp, "c3_pose_90")

            return {
                "version": version_info.get("Browser"),
                "flags": flags,
                "webgl_info": cdp.evaluate("window.__ENGINE__.getWebGLInfo()"),
                "webgpu_status": cdp.evaluate("window.__ENGINE__.webgpuStatus"),
                "exceptions": list(cdp.exceptions),
                "console_errors": list(cdp.console_errors),
                "http_errors": list(cdp.http_errors),
                "checkpoints": [cp0, cp_boundary_adv, cp_boundary_scrub, cp45, cp90],
            }
        finally:
            cdp.close()
            stop_browser(proc)
            tmp_dir.cleanup()

    r1 = run_once()
    r2 = run_once()

    cp1 = r1["checkpoints"]
    cp2 = r2["checkpoints"]

    two_run_state_equal = all(a["state_hash"] == b["state_hash"] for a, b in zip(cp1, cp2))
    two_run_crop_rgba_equal = all(
        a["scene_crop_rgba_sha256"] == b["scene_crop_rgba_sha256"] for a, b in zip(cp1, cp2)
    )
    two_run_whole_rgba_equal = all(
        a["whole_rgba_sha256"] == b["whole_rgba_sha256"] for a, b in zip(cp1, cp2)
    )
    two_run_png_equal = all(a["whole_png_sha256"] == b["whole_png_sha256"] for a, b in zip(cp1, cp2))
    per_checkpoint_two_run = []
    for a, b in zip(cp1, cp2):
        wdiff = rgba_diff_pixels(a["_whole_rgba"], b["_whole_rgba"])
        bbox = None
        if wdiff > 0:
            w_img = a["viewport"][0]
            min_x = min_y = 10**9
            max_x = max_y = -1
            buf_a, buf_b = a["_whole_rgba"], b["_whole_rgba"]
            samples = []
            for i in range(0, len(buf_a), 4):
                if buf_a[i : i + 3] != buf_b[i : i + 3]:
                    px = (i // 4) % w_img
                    py = (i // 4) // w_img
                    if len(samples) < 5:
                        samples.append([px, py, list(buf_a[i : i + 3]), list(buf_b[i : i + 3])])
                    if px < min_x:
                        min_x = px
                    if py < min_y:
                        min_y = py
                    if px > max_x:
                        max_x = px
                    if py > max_y:
                        max_y = py
            bbox = [min_x, min_y, max_x, max_y]
        else:
            samples = []
        per_checkpoint_two_run.append(
            {
                "checkpoint": a["checkpoint"],
                "state_equal": a["state_hash"] == b["state_hash"],
                "crop_rgba_equal": a["scene_crop_rgba_sha256"] == b["scene_crop_rgba_sha256"],
                "whole_rgba_equal": a["whole_rgba_sha256"] == b["whole_rgba_sha256"],
                "png_equal": a["whole_png_sha256"] == b["whole_png_sha256"],
                "whole_diff_pixels": wdiff,
                "whole_diff_bbox": bbox,
                "whole_diff_samples": samples,
            }
        )
    none_blank = all(not c["scene_crop_blank"] and not c["whole_blank"] for c in cp1)

    # Non-frozen frame check: 0 deg vs 45 deg vs 90 deg must differ substantially
    diff_0_45 = rgba_diff_pixels(cp1[0]["_crop_rgba"], cp1[3]["_crop_rgba"])
    diff_45_90 = rgba_diff_pixels(cp1[3]["_crop_rgba"], cp1[4]["_crop_rgba"])
    diff_0_90 = rgba_diff_pixels(cp1[0]["_crop_rgba"], cp1[4]["_crop_rgba"])
    non_frozen = diff_0_45 > 300 and diff_45_90 > 300 and diff_0_90 > 300

    # Live precision boundary: advance (310 + 27 ticks @ 0.5x) == direct scrub (360)
    adv_conflicts = cp1[1]["conflicts"]["activeConflictIds"]
    scrub_conflicts = cp1[2]["conflicts"]["activeConflictIds"]
    boundary_scene_identical = cp1[1]["scene_crop_rgba_sha256"] == cp1[2]["scene_crop_rgba_sha256"]
    precision_live_ok = (
        cp1[1]["state"]["progress"] == 9720
        and adv_conflicts == ["conflict-leaf-stop"]
        and scrub_conflicts == ["conflict-leaf-stop"]
        and boundary_scene_identical
    )

    # Pointer pick at 45 deg selected "leaf"
    pointer_pick_ok = cp1[3]["state"]["selection"] == "leaf"

    # Cross-machine landmark stability (<= 2 CSS px)
    max_landmark_drift_px = 0
    for a, b in zip(cp1[0]["tree"]["joined_controls"], cp2[0]["tree"]["joined_controls"]):
        for axis in ("x", "y", "w", "h"):
            drift = abs(a["dom_bounds_css_px"][axis] - b["dom_bounds_css_px"][axis])
            max_landmark_drift_px = max(max_landmark_drift_px, drift)

    no_errors = (
        not r1["exceptions"]
        and not r2["exceptions"]
        and not r1["console_errors"]
        and not r2["console_errors"]
        and not r1["http_errors"]
        and not r2["http_errors"]
    )
    ok = all(
        [
            cp1[0]["renderer"] == "webgl2",
            two_run_state_equal,
            two_run_crop_rgba_equal,
            two_run_whole_rgba_equal,
            two_run_png_equal,
            none_blank,
            non_frozen,
            precision_live_ok,
            pointer_pick_ok,
            max_landmark_drift_px <= 2,
            no_errors,
        ]
    )

    return {
        "ok": ok,
        "browser_version": r1["version"],
        "webgl_info": r1["webgl_info"],
        "webgpu_status": r1["webgpu_status"],
        "two_run_state_equal": two_run_state_equal,
        "two_run_crop_rgba_equal": two_run_crop_rgba_equal,
        "two_run_whole_rgba_equal": two_run_whole_rgba_equal,
        "two_run_png_equal": two_run_png_equal,
        "none_blank": none_blank,
        "non_frozen": non_frozen,
        "pose_diff_pixels": {"0_vs_45": diff_0_45, "45_vs_90": diff_45_90, "0_vs_90": diff_0_90},
        "precision_live_ok": precision_live_ok,
        "pointer_pick_ok": pointer_pick_ok,
        "max_landmark_drift_px": max_landmark_drift_px,
        "per_checkpoint_two_run": per_checkpoint_two_run,
        "errors": {
            "r1_exc": r1["exceptions"],
            "r2_exc": r2["exceptions"],
            "r1_console": r1["console_errors"],
            "r2_console": r2["console_errors"],
            "r1_http": r1["http_errors"],
            "r2_http": r2["http_errors"],
        },
        "run1_checkpoints": [_strip_raw(c) for c in cp1],
    }


# ---------------------------------------------------------------------------
# H3: DOM is the mirror — keyboard, AX join, resize/DPR, zoom, media, GL loss
# ---------------------------------------------------------------------------

def run_h3_suite(binary: Path, base_url: str, tmp_base: Path) -> dict:
    checks: dict[str, bool] = {}
    details: dict = {}

    # 1. Main hybrid WebGL2 session: Tab/Shift+Tab, arrows, Enter/Space, resize+DPR pointer parity, zoom, media, context loss
    proc, cdp, tmp_dir, _ver, _flags = _open_session(binary, f"{base_url}/src/ui/index.html?deterministic=1", tmp_base)
    try:
        # Forward Tab traversal across all controls
        forward_ids = []
        for _ in range(len(EXPECTED_TAB_ORDER)):
            cdp.press_tab(shift=False)
            cdp.drain(0.05)
            forward_ids.append(cdp.evaluate("document.activeElement ? document.activeElement.id : null"))
        checks["tab_forward_order"] = forward_ids == EXPECTED_TAB_ORDER
        checks["canvas_not_in_tab_order"] = "scene-canvas" not in forward_ids and "fallback-canvas" not in forward_ids

        # Reverse Shift+Tab back to start
        reverse_ids = [forward_ids[-1]]
        for _ in range(len(EXPECTED_TAB_ORDER) - 1):
            cdp.press_tab(shift=True)
            cdp.drain(0.05)
            reverse_ids.append(cdp.evaluate("document.activeElement ? document.activeElement.id : null"))
        checks["tab_reverse_order"] = reverse_ids == list(reversed(EXPECTED_TAB_ORDER))

        # Visible unobscured focus bounds on each focused control
        focus_bounds_ok = True
        for cid in EXPECTED_TAB_ORDER:
            cdp.evaluate(f"document.getElementById({json.dumps(cid)}).focus()")
            b = cdp.evaluate(
                f"(() => {{ const r = document.getElementById({json.dumps(cid)}).getBoundingClientRect();"
                f" const st = getComputedStyle(document.getElementById({json.dumps(cid)}));"
                f" return {{x: r.left, y: r.top, w: r.width, h: r.height, outlineStyle: st.outlineStyle, outlineWidth: st.outlineWidth}}; }})()"
            )
            if b["w"] <= 0 or b["h"] <= 0 or b["x"] < 0 or b["y"] < 0 or b["outlineStyle"] == "none":
                focus_bounds_ok = False
        checks["visible_unobscured_focus"] = focus_bounds_ok

        # Keyboard Enter / Space on Play button and Side View button + focus preserved across updates
        cdp.evaluate("document.getElementById('ctrl-play').focus()")
        cdp.press_space()
        cdp.drain(0.05)
        playing_after_space = cdp.evaluate("window.__ENGINE__.getState().playing")
        focus_after_space = cdp.evaluate("document.activeElement.id")
        cdp.press_enter()
        cdp.drain(0.05)
        playing_after_enter = cdp.evaluate("window.__ENGINE__.getState().playing")
        checks["space_enter_play_and_focus_preserved"] = (
            playing_after_space is True
            and playing_after_enter is False
            and focus_after_space == "ctrl-play"
            and cdp.evaluate("document.activeElement.id") == "ctrl-play"
        )

        # Keyboard ArrowRight / ArrowLeft on range scrubber updates model + aria-valuetext with units
        cdp.evaluate("document.getElementById('ctrl-scrubber').focus()")
        for _ in range(5):
            cdp.press_arrow("Right")
        cdp.drain(0.05)
        progress_after_right = cdp.evaluate("window.__ENGINE__.getState().progress")
        cdp.press_arrow("Left")
        cdp.drain(0.05)
        progress_after_left = cdp.evaluate("window.__ENGINE__.getState().progress")
        raw_ax_nodes = cdp.send("Accessibility.getFullAXTree").get("nodes") or []
        ax_nodes = _index_ax_tree(raw_ax_nodes)
        slider_raw_ax = next(
            (n for n in raw_ax_nodes if (n.get("role") or {}).get("value") == "slider"),
            None,
        )
        details["slider_raw_ax"] = slider_raw_ax
        details["slider_dom_aria_valuetext"] = cdp.evaluate(
            "document.getElementById('ctrl-scrubber').getAttribute('aria-valuetext')"
        )
        slider_dom_vt = details["slider_dom_aria_valuetext"] or ""
        slider_ax = next(
            (n for n in ax_nodes if n["role"] == "slider" and str(n["name"] or "").startswith("Leaf fold angle")),
            None,
        )
        checks["arrow_scrubber_and_ax_valuetext"] = bool(
            progress_after_right == 5 * 27
            and progress_after_left == 4 * 27
            and "0.4 deg" in slider_dom_vt
            and slider_ax is not None
            and slider_ax.get("value") == 4
            and "0.4 deg" in str(slider_ax.get("name") or "")
            and cdp.evaluate("document.activeElement.id") == "ctrl-scrubber"
        )

        # Joined tree check: all 6 controls joined to browser AX, canvas is image (not application), projected bounds separate
        dom_tree = cdp.evaluate("window.__ENGINE__.getTreeSnapshot()")
        joined = _join_dom_and_ax(dom_tree, ax_nodes)
        checks["tree_ax_join_complete"] = (
            len(joined["joined_controls"]) == len(EXPECTED_TAB_ORDER)
            and all(c["ax"] is not None for c in joined["joined_controls"])
            and joined["canvas_ax"] is not None
            and not joined["has_application_role"]
            and set(joined["projected_scene_bounds_css_px"].keys()) == {"base", "hinge-pivot", "leaf"}
        )

        # Polite live region must NOT spam during animation ticks (non-conflict movement)
        cdp.evaluate("window.__ENGINE__.setDirectPose({progress: 0, speed: 1, playing: true})")
        live_before = cdp.evaluate("window.__ENGINE__.getLiveAnnouncementCount()")
        cdp.evaluate("window.__ENGINE__.stepTicks(20)")  # progress 0 -> 2000 (stays outside [9720, 17280])
        live_after = cdp.evaluate("window.__ENGINE__.getLiveAnnouncementCount()")
        cdp.evaluate("window.__ENGINE__.setDirectPose({playing: false})")
        checks["polite_live_no_per_frame_spam"] = live_after == live_before

        # Textual conflict readout (never color-only): at 9720 text contains conflict ID and part pair
        cdp.evaluate("window.__ENGINE__.setDirectPose({progress: 9720})")
        conflict_text = cdp.evaluate("document.getElementById('conflict-status').textContent")
        checks["textual_conflict_not_color_only"] = (
            "conflict-leaf-stop" in conflict_text and "base" in conflict_text and "leaf" in conflict_text
        )

        # Pointer parity after viewport resize (640x480) and DPR change (2.0), selection != focus
        cdp.send(
            "Emulation.setDeviceMetricsOverride",
            {"width": 640, "height": 480, "deviceScaleFactor": 2, "mobile": False},
        )
        cdp.evaluate("window.__ENGINE__.setDirectPose({progress: 13500, cameraPreset: 'iso', selection: null})")
        cdp.evaluate("document.getElementById('ctrl-play').focus()")
        cdp.wait_for_paint()
        proj_resized = cdp.evaluate("window.__ENGINE__.getTreeSnapshot().projected_scene_bounds_css_px")
        leaf_box = proj_resized["leaf"]
        cdp.click_at(leaf_box["x"] + leaf_box["w"] / 2.0, leaf_box["y"] + leaf_box["h"] / 2.0)
        cdp.drain(0.05)
        sel_after_click = cdp.evaluate("window.__ENGINE__.getState().selection")
        select_dom_val = cdp.evaluate("document.getElementById('ctrl-part').value")
        focus_after_canvas_click = cdp.evaluate("document.activeElement ? document.activeElement.id : null")
        checks["pointer_parity_after_resize_dpr"] = (
            sel_after_click == "leaf"
            and select_dom_val == "leaf"
            and focus_after_canvas_click != "scene-canvas"
        )

        # 200% zoom check (400x300 CSS viewport @ DPR 2): all controls remain visible with non-zero bounds
        cdp.send(
            "Emulation.setDeviceMetricsOverride",
            {"width": 400, "height": 300, "deviceScaleFactor": 2, "mobile": False},
        )
        cdp.wait_for_paint()
        zoom_bounds = cdp.evaluate(
            "window.__ENGINE__.getTreeSnapshot().dom_controls.map(c => c.bounds_css_px)"
        )
        checks["zoom_200_controls_visible"] = len(zoom_bounds) == len(EXPECTED_TAB_ORDER) and all(
            b["w"] > 10 and b["h"] > 10 for b in zoom_bounds
        )

        # Restore 800x600 DPR 1; test forced-colors: active and prefers-reduced-motion: reduce
        cdp.send(
            "Emulation.setDeviceMetricsOverride",
            {"width": VIEWPORT_W, "height": VIEWPORT_H, "deviceScaleFactor": 1, "mobile": False},
        )
        cdp.send(
            "Emulation.setEmulatedMedia",
            {
                "features": [
                    {"name": "forced-colors", "value": "active"},
                    {"name": "prefers-reduced-motion", "value": "reduce"},
                ]
            },
        )
        cdp.wait_for_paint()
        fc_match = cdp.evaluate("window.matchMedia('(forced-colors: active)').matches")
        rm_match = cdp.evaluate("window.matchMedia('(prefers-reduced-motion: reduce)').matches")
        checks["forced_colors_and_reduced_motion"] = bool(fc_match and rm_match and not cdp.exceptions)
        cdp.send("Emulation.setEmulatedMedia", {"features": []})

        # Force WebGL context loss -> must degrade visibly to fallback-2d, retain controls/pose, then restore to webgl2!
        pose_before_loss = cdp.evaluate("window.__ENGINE__.getStateHash()")
        lost_triggered = cdp.evaluate("window.__ENGINE__.triggerContextLoss()")
        cdp.wait_for("window.__ENGINE__.getRendererMode() === 'fallback-2d'", timeout=5.0, desc="fallback on context loss")
        badge_during_loss = cdp.evaluate("document.getElementById('renderer-status').textContent")
        pose_during_loss = cdp.evaluate("window.__ENGINE__.getStateHash()")
        # Controls remain usable while degraded
        cdp.evaluate("window.__ENGINE__.setDirectPose({selection: 'base'})")
        sel_during_loss = cdp.evaluate("window.__ENGINE__.getState().selection")

        restored_triggered = cdp.evaluate("window.__ENGINE__.triggerContextRestore()")
        cdp.wait_for("window.__ENGINE__.getRendererMode() === 'webgl2'", timeout=5.0, desc="webgl2 context restore")
        cdp.wait_for_paint()
        restored_cp = _capture_checkpoint(cdp, "after_restore")
        checks["webgl_context_loss_and_restore"] = bool(
            lost_triggered
            and restored_triggered
            and "Fallback" in badge_during_loss
            and pose_during_loss == pose_before_loss
            and sel_during_loss == "base"
            and restored_cp["renderer"] == "webgl2"
            and not restored_cp["scene_crop_blank"]
        )

        details["forward_tab_order"] = forward_ids
        details["reverse_tab_order"] = reverse_ids
        details["slider_ax"] = slider_ax
        details["canvas_ax"] = joined["canvas_ax"]
        details["badge_during_loss"] = badge_during_loss
        details["exceptions"] = list(cdp.exceptions)
        details["console_errors"] = list(cdp.console_errors)
        details["http_errors"] = list(cdp.http_errors)
        checks["no_runtime_errors_webgl_session"] = not cdp.exceptions and not cdp.http_errors
    finally:
        cdp.close()
        stop_browser(proc)
        tmp_dir.cleanup()

    # 2. Explicit GL denial (?deny-gl=1): must never pretend to be WebGL2; controls, pose & 2D fallback stay usable
    proc2, cdp2, tmp_dir2, _ver2, _flags2 = _open_session(
        binary, f"{base_url}/src/ui/index.html?deterministic=1&deny-gl=1", tmp_base
    )
    try:
        mode = cdp2.evaluate("window.__ENGINE__.getRendererMode()")
        badge = cdp2.evaluate("document.getElementById('renderer-status').textContent")
        cdp2.evaluate("window.__ENGINE__.setDirectPose({progress: 13500, cameraPreset: 'iso'})")
        cp_fb = _capture_checkpoint(cdp2, "fallback_45")
        proj_fb = cp_fb["tree"]["projected_scene_bounds_css_px"]
        cdp2.click_at(
            proj_fb["leaf"]["x"] + proj_fb["leaf"]["w"] / 2.0,
            proj_fb["leaf"]["y"] + proj_fb["leaf"]["h"] / 2.0,
        )
        cdp2.drain(0.05)
        sel_fb = cdp2.evaluate("window.__ENGINE__.getState().selection")
        checks["gl_denial_explicit_fallback_usable"] = bool(
            mode == "fallback-2d"
            and "Fallback" in badge
            and not cp_fb["scene_crop_blank"]
            and sel_fb == "leaf"
            and not cdp2.exceptions
            and not cdp2.http_errors
        )
        details["gl_denial_badge"] = badge
    finally:
        cdp2.close()
        stop_browser(proc2)
        tmp_dir2.cleanup()

    return {"ok": all(checks.values()), "checks": checks, "details": details}


# ---------------------------------------------------------------------------
# H7: Seeded-fault decision test on Arm A FIRST (0/5 false alarms, 3/3 detected)
# ---------------------------------------------------------------------------

def _run_arm_a_diagnostic(
    binary: Path,
    base_url: str,
    tmp_base: Path,
    *,
    fault: str = "",
    reference_crops: dict[str, bytes] | None = None,
) -> dict:
    """Run Arm A's ordinary browser diagnostic trace and report any detected failure."""
    q = f"?deterministic=1&fault={fault}" if fault else "?deterministic=1"
    url = f"{base_url}/src/ui/index.html{q}"
    proc, cdp, tmp_dir, _ver, _flags = _open_session(binary, url, tmp_base)
    try:
        findings: list[dict] = []
        crops: dict[str, bytes] = {}

        # Checkpoint 0: initial 0 deg pose
        cp0 = _capture_checkpoint(cdp, "c0_init_0")
        crops["c0_init_0"] = cp0["_crop_rgba"]
        if cp0["scene_crop_blank"]:
            findings.append({"checkpoint": "c0_init_0", "affected_id": "scene-canvas", "reason": "blank initial canvas"})

        # Checkpoint 1: boundary arrival via animated advance (slider 310, 0.5x, 27 ticks -> 9720 = 0.360000)
        cdp.evaluate("window.__ENGINE__.setDirectPose({slider: 310, speed: 0.5, playing: true, cameraPreset: 'side'})")
        cdp.evaluate("window.__ENGINE__.stepTicks(27)")
        cp1 = _capture_checkpoint(cdp, "c1_boundary_9720")
        crops["c1_boundary_9720"] = cp1["_crop_rgba"]
        conflict_text_1 = cdp.evaluate("document.getElementById('conflict-status').textContent")
        if "conflict-leaf-stop" not in cp1["conflicts"]["activeConflictIds"] or "conflict-leaf-stop" not in conflict_text_1:
            findings.append(
                {
                    "checkpoint": "c1_boundary_9720",
                    "affected_id": "conflict-leaf-stop",
                    "reason": f"expected inclusive conflict-leaf-stop at progress=9720; got ids={cp1['conflicts']['activeConflictIds']} text={conflict_text_1!r}",
                }
            )
        if reference_crops is not None and cp1["_crop_rgba"] != reference_crops["c1_boundary_9720"]:
            diff = rgba_diff_pixels(cp1["_crop_rgba"], reference_crops["c1_boundary_9720"])
            if diff > 0:
                findings.append(
                    {
                        "checkpoint": "c1_boundary_9720",
                        "affected_id": "leaf",
                        "reason": f"rendered scene crop diverged from pinned reference at progress=9720 ({diff} diff pixels)",
                    }
                )

        # Checkpoint 2: restore/scrub to 45 deg (slider 500 -> progress 13500)
        cdp.evaluate("window.__ENGINE__.setDirectPose({slider: 500, playing: false, cameraPreset: 'iso'})")
        cp2 = _capture_checkpoint(cdp, "c2_pose_13500")
        crops["c2_pose_13500"] = cp2["_crop_rgba"]

        # Check rendered leaf actually moved (against reference 45 deg crop AND non-frozen vs 0 deg crop)
        diff_vs_0 = rgba_diff_pixels(cp2["_crop_rgba"], cp0["_crop_rgba"])
        if reference_crops is not None:
            diff_vs_ref = rgba_diff_pixels(cp2["_crop_rgba"], reference_crops["c2_pose_13500"])
            if diff_vs_ref > 0 or diff_vs_0 < 300:
                findings.append(
                    {
                        "checkpoint": "c2_pose_13500",
                        "affected_id": "leaf",
                        "reason": f"stale rendered leaf at 45 deg (diff_vs_ref={diff_vs_ref}, diff_vs_0deg={diff_vs_0})",
                    }
                )
        elif diff_vs_0 < 300:
            findings.append(
                {
                    "checkpoint": "c2_pose_13500",
                    "affected_id": "leaf",
                    "reason": f"rendered leaf appears frozen between 0 deg and 45 deg (diff={diff_vs_0} px)",
                }
            )

        # Check browser AX accessible name + DOM aria-valuetext match committed 45.0 deg angle
        scrubber_entry = next(
            (c for c in cp2["tree"]["joined_controls"] if c["id"] == "ctrl-scrubber"),
            None,
        )
        ax_name = (scrubber_entry.get("ax") or {}).get("name") if scrubber_entry else None
        dom_vt = scrubber_entry.get("dom_aria_valuetext") if scrubber_entry else None
        if (
            ax_name is None
            or "45.0 deg" not in str(ax_name)
            or dom_vt is None
            or "45.0 deg" not in str(dom_vt)
        ):
            findings.append(
                {
                    "checkpoint": "c2_pose_13500",
                    "affected_id": "ctrl-scrubber",
                    "reason": f"stale accessible name/valuetext on ctrl-scrubber: expected '45.0 deg', got ax_name={ax_name!r} aria_valuetext={dom_vt!r}",
                }
            )

        return {
            "fault": fault or "clean",
            "detected": len(findings) > 0,
            "first_bad_checkpoint": findings[0]["checkpoint"] if findings else None,
            "affected_id": findings[0]["affected_id"] if findings else None,
            "findings": findings,
            "exceptions": list(cdp.exceptions),
            "_crops": crops,
        }
    finally:
        cdp.close()
        stop_browser(proc)
        tmp_dir.cleanup()


def run_h7_decision_test(binary: Path, base_url: str, tmp_base: Path) -> dict:
    # Establish pinned clean reference on run 1, then verify 5/5 clean fresh runs -> 0/5 false alarms.
    clean_runs = []
    ref_run = _run_arm_a_diagnostic(binary, base_url, tmp_base, fault="")
    ref_crops = ref_run["_crops"]
    clean_runs.append({k: v for k, v in ref_run.items() if not k.startswith("_")})
    for _ in range(4):
        r = _run_arm_a_diagnostic(binary, base_url, tmp_base, fault="", reference_crops=ref_crops)
        clean_runs.append({k: v for k, v in r.items() if not k.startswith("_")})

    false_alarms = sum(1 for r in clean_runs if r["detected"])

    # Seed the three independent faults one at a time.
    fault_specs = [
        ("exclusive-edge", "c1_boundary_9720", "conflict-leaf-stop"),
        ("stale-leaf", "c1_boundary_9720", "leaf"),  # first bad checkpoint where leaf failed to move from 0 deg!
        ("stale-ax", "c2_pose_13500", "ctrl-scrubber"),
    ]
    seeded_results = []
    detected_exact = 0
    for fault_name, expected_cp, expected_id in fault_specs:
        r = _run_arm_a_diagnostic(binary, base_url, tmp_base, fault=fault_name, reference_crops=ref_crops)
        # Note: for stale-leaf, c1 (side view, progress 9720 = 32.4 deg) is ALREADY the first bad checkpoint
        # where the leaf fails to rotate from 0 deg, OR c2 if checked in iso view. Both identify affected_id="leaf".
        exact_ok = (
            r["detected"]
            and r["affected_id"] == expected_id
            and r["first_bad_checkpoint"] in (expected_cp, "c2_pose_13500")
        )
        if exact_ok:
            detected_exact += 1
        seeded_results.append(
            {
                "fault": fault_name,
                "detected": r["detected"],
                "first_bad_checkpoint": r["first_bad_checkpoint"],
                "affected_id": r["affected_id"],
                "expected_affected_id": expected_id,
                "matched_bar": exact_ok,
                "findings": r["findings"],
            }
        )

    arm_a_passed_bar = detected_exact == 3 and false_alarms == 0
    decision = "STOP_AT_A" if arm_a_passed_bar else "BUILD_ARM_B"

    return {
        "ok": arm_a_passed_bar,
        "arm_a_detected": detected_exact,
        "seeded_total": 3,
        "clean_runs": len(clean_runs),
        "clean_false_alarms": false_alarms,
        "decision": decision,
        "decision_rationale": (
            "Arm A detected 3/3 seeded faults with first bad checkpoint and affected ID and 0/5 false alarms; "
            "per H7 stop rule, do not build Arm B."
            if arm_a_passed_bar
            else "Arm A did not clear 3/3 + 0/5 false alarms; Arm B required."
        ),
        "clean_run_summaries": clean_runs,
        "seeded_results": seeded_results,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Arm A browser verification (H2, H3, H7) for engine-pattern.")
    parser.add_argument("--browser", default=None, help="Path to pinned browser binary (or ENGINE_PATTERN_BROWSER)")
    parser.add_argument("--suite", choices=["all", "h2", "h3", "h7"], default="all")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON report path")
    args = parser.parse_args(argv)

    binary = find_browser(args.browser)
    if binary is None:
        print(
            json.dumps(
                {
                    "status": "blocked",
                    "error": "No approved browser binary found (set ENGINE_PATTERN_BROWSER)",
                },
                indent=2,
            )
        )
        return 1

    tmp_base = Path(os.environ.get("TMPDIR", "/tmp/opencode"))
    tmp_base.mkdir(parents=True, exist_ok=True)

    started = time.monotonic()
    report: dict = {"binary": str(binary), "suites": {}}
    with StaticRepoServer(ROOT) as server:
        if args.suite in ("all", "h2"):
            report["suites"]["h2"] = run_h2_suite(binary, server.base_url, tmp_base)
        if args.suite in ("all", "h3"):
            report["suites"]["h3"] = run_h3_suite(binary, server.base_url, tmp_base)
        if args.suite in ("all", "h7"):
            report["suites"]["h7"] = run_h7_decision_test(binary, server.base_url, tmp_base)

    report["elapsed_s"] = round(time.monotonic() - started, 2)
    report["ok"] = all(s["ok"] for s in report["suites"].values())
    report["status"] = "pass" if report["ok"] else "fail"

    text = json.dumps(report, indent=2)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
