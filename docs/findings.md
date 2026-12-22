---
type: Evaluation
title: "engine-pattern Findings and Recommendation"
description: "Decision-grade evidence from the bounded browser replay/accessibility experiment (H0-H7), Arm A vs B outcome (STOP_AT_A), H5 cost floor, capture boundaries, accessibility gaps, and recommendations for cad-workshop Studio."
tags: [findings, evaluation, recommendation, webgl2, accessibility, performance, replay]
status: stable
---

# Executive Recommendation

**Decision: Keep the hybrid DOM + WebGL2 architecture and Arm A (`STOP_AT_A`). Do NOT build a new browser UI engine, a full-canvas shell, or an Arm B script/recorder runtime.**

**Not CAD-specific:** nothing in the recommended pattern depends on CAD or woodworking. The pure state boundary, declared-precision/integer-progress comparisons, DOM-is-the-mirror AX layer, fresh-launch multi-layer consistency tests, and cost-floor benchmark apply to any browser app with a canvas or animated surface (dashboards, editors, media tools, games). The synthetic hinged-leaf fixture is only a compact domain stand-in chosen to exercise motion, geometry-sensitive rendering and discrete conflict intervals; adopters bring their own scene/state adapter.

Ordinary sandboxed browser tests driving real keyboard/pointer input, Chromium's independent `Accessibility.getFullAXTree`, a direct pose hook, reference-crop RGBA + two-run PNG checks, and the cheap declared-precision / integer-progress fix detected **3/3 seeded faults** (identifying the exact first bad checkpoint and affected part/control ID) with **0/5 false alarms** across five fresh clean launches (GitHub Actions `ubuntu-22.04`, run `50938393339`).

## What Adopters Should Adopt (`cad-workshop` Studio is the first reference case)

1. **Integer progress / declared-precision interval comparisons** for motion conflict checks and any discretized continuous value (`src/scene/table.js`): eliminates the 16/32 exact positive boundary arrival misses observed under naive accumulated floating-point progress (`[0.36, 0.64]` at `0.5x` from `0.310` + 27 ticks = `0.3599999999999993`) without rounding geometry per tick or silently expanding collision tolerances. Never turn stale, truncated, or missing study evidence into "safe".
2. **Smallest pure state boundary** (`src/runtime/state.js`, `src/runtime/engine.js`): stable part IDs (never mesh indices), derived transforms only, `requestAnimationFrame` used strictly for scheduling with **0 idle redraws** once settled, and DOM focus/pixels/timings kept outside the model hash.
3. **Arm A multi-layer consistency tests in CI** (`src/cli/harness.py` pattern): join canonical state, reference-crop RGBA (rejecting blank/frozen frames), and independent browser AX roles/names/values in fresh sandboxed launches so report/pose/AX disagreements are caught automatically.
4. **DOM-is-the-mirror accessibility hygiene** (`src/ui/`): native visible labelled controls (`<select>`, `<input type="range">` with both `aria-valuetext` and live angle text in its `<label>`, named buttons, textual conflict pairs never relying on color alone), canvas as a labelled `role="img"` illustration (never a duplicate tab stop or `role="application"`), polite `aria-live` updates on committed changes only, and explicit `webglcontextlost` / `webglcontextrestored` handling with a visible Technical/CPU fallback.

## What NOT to Do

- **Do not build a custom UI engine or full-canvas shell** (custom typography, layout, IME, clipboard, selection, or a second focus system). Revisit only if target-device profiling implicates DOM *after* normal optimization and a parity prototype removes the bottleneck without regressing input or accessibility.
- **Do not build an Arm B JSON script/replay runtime** while Arm A clears the seeded-fault bar without duplicating business logic.
- **Do not add a plugin runtime or Psychoscript/WASM guest in v0** (see [adr-plugins.md](adr-plugins.md)).
- **Do not disable Chromium sandboxing (`--no-sandbox`)** or silently pass a skipped browser test as green.

---

# Hypothesis Scorecard (H0–H7)

Verified on commit `ebbdb33` — GitHub Actions `ubuntu-22.04` run `50938393339` (`HeadlessChrome/159.0.8154.112`, `ANGLE / Vulkan 1.3.0 SwiftShader`, sandbox enabled) and local Bun `1.4.5`.

| Gate | Outcome | Evidence |
| --- | --- | --- |
| **H0 / M0 Preflight** | **PASS (CI `ubuntu-22.04`) / BLOCKED (local Ubuntu 26.04)** | `explicit_swiftshader`: **3/3** fresh sandboxed launches pass WebGL2 + red/blue `readPixels` + composited PNG + AX tree (identical RGBA & PNG SHA-256). `unforced`: `0/3` (no WebGL2 without SwiftShader, expected). Local Ubuntu 26.04 host remains `0/3` blocked by `apparmor_restrict_unprivileged_userns=1` (see [browser-preflight.md](browser-preflight.md)). |
| **H1 State Boundary** | **PASS** | `bun test src/tests/runtime.test.js`: **10/10 pass, 88 assertions** (~200 ms). **5/5 fresh child processes** produce identical canonical JSON & SHA-256 at all 56 checkpoints; scrub vs advance vs save/reload/continue and varied frame batching agree on pose/conflict IDs; sled data-only regression fixed (`16/32 -> 0/32` misses); independent `100 mm` leaf-tip check `<= 0.01 mm` at `0°/45°/90°`; `0` idle redraws over 120 idle frames. |
| **H2 Arm A Capture** | **PASS** | `suite h2: ok=True` across 2 fresh launches (`800x600`, `DPR=1`, `en-US`, `srgb`, `antialias=false`, `deterministic=1`): `two_run_state_equal=True`, `two_run_crop_rgba_equal=True`, `two_run_whole_rgba_equal=True`, `two_run_png_equal=True` (**0 diff pixels** across all 5 checkpoints); non-blank & non-frozen (`0° vs 45°`: `22,490 px`, `45° vs 90°`: `22,942 px`, `0° vs 90°`: `35,846 px`); live sled boundary `310 + 27 ticks @ 0.5x` hits `conflict-leaf-stop` matching direct scrub `360`; landmark drift `0 px` (`<= 2 CSS px`). |
| **H3 DOM Mirror & AX** | **PASS (15/15 automated)** | `suite h3: ok=True`: exact `Tab` / `Shift+Tab` order across all 6 controls; canvas excluded from tab order and not `role="application"`; visible unobscured focus; `Space`/`Enter` focus preserved; `ArrowRight`/`ArrowLeft` updates model + DOM `aria-valuetext` + AX name; joined `tree` + separate projected scene bounds; `0` polite live-region announcements during 20 non-conflict animation ticks; pointer picking after `640x480 @ DPR 2` resize (`selection !== focus`); `200%` zoom, `forced-colors: active`, `prefers-reduced-motion: reduce`; `?deny-gl=1` explicit 2D fallback usable; `WEBGL_lose_context` degrades visibly and restores cleanly to `webgl2`. |
| **H4 WebGL2 + Fallback** | **PASS** | Pinned Three.js `0.174.0` (`706,853 B`, SHA-256 verified, MIT, lazy-loaded ES modules, zero CDN/build, strict CSP `script-src 'self'`); explicit Technical/CPU 2D fallback verified on both GL denial and context loss. WebGPU feature-detected for reporting only (`available` on Chromium 159 CI). |
| **H5 Cost Floor** | **PASS** | 10 interleaved paired fresh runs + 1 warmup pair, 300 moving frames/arm, timed separately from AX/readback; `0` idle draws over 2 s; `0` JS exceptions (full table below). Arm B overhead caps not applicable because Arm B was not built (`STOP_AT_A`). |
| **H6 Plugins** | **PASS (ADR only)** | Recorded in [adr-plugins.md](adr-plugins.md); no plugin code or Psychoscript spike in v0. |
| **H7 Decision Test** | **PASS (`STOP_AT_A`)** | Arm A detected **3/3** seeded faults with exact first bad checkpoint & affected ID and **0/5** clean false alarms. Stopped before building Arm B. |

---

# H7 Seeded-Fault Decision Test Details

| Run / Seeded Fault | Expected Failure | Arm A Detected | First Bad Checkpoint | Affected ID |
| --- | --- | --- | --- | --- |
| Clean baseline (5 fresh launches) | None | `0/5` false alarms | `None` | `None` |
| `?fault=exclusive-edge` | `>` / `<` misses inclusive boundary `9720` (`0.360000`) | **Yes** | `c1_boundary_9720` | `conflict-leaf-stop` |
| `?fault=stale-leaf` | Model moves, rendered 3D leaf stays stuck at `0°` | **Yes** | `c1_boundary_9720` | `leaf` |
| `?fault=stale-ax` | Model & 3D leaf move to `45°`, slider AX name/value stays stale | **Yes** | `c2_pose_13500` | `ctrl-scrubber` |

Because Arm A cleared the `3/3` localization bar with `0/5` false alarms using ordinary browser input, Chromium AX queries, and pinned scene-crop RGBA checks without duplicating business logic, **Arm B is not justified** under the H7 gate.

---

# H5 Cost Floor vs Hybrid Arm A Benchmark

Run `50938393339` on GitHub Actions `ubuntu-22.04` (CPU-only VM, `HeadlessChrome/159.0.8154.112`, explicit ANGLE/SwiftShader). Protocol: `1` warmup pair discarded, **`10` interleaved paired fresh launches** (`Floor -> Hybrid` / `Hybrid -> Floor` alternating), **`300` moving frames/arm** timed strictly via `requestAnimationFrame` without AX/readback; warm `snap` and memory measured separately afterward. Total bench wall time: `113.36 s` (`cpu_user: 2.69 s`, `cpu_sys: 1.98 s`, `loadavg: 0.60 -> 0.98`).

> **Caveat:** The DOM-only page (`src/control/dom_only.html`) is a **cost floor**, not a same-work 3D rendering comparison. Software SwiftShader frame timings measure **CI cost and relative overhead**, not real user GPU FPS.

## Local Artifact Size

| Bundle | Uncompressed (bytes) | Gzip (bytes) | Notes |
| --- | ---: | ---: | --- |
| Vendored Three.js `0.174.0` (`core` + `module`) | `706,853` | `176,070` | Lazy-loaded only when WebGL2 initializes |
| Shared pure runtime + scene (`state`, `engine`, `table`) | `28,686` | `9,203` | Used by both DOM floor and Hybrid Arm A |
| DOM-only cost floor total | `36,562` | `12,092` | Shared runtime + `dom_only.*` |
| Hybrid Arm A total | `778,332` | `198,939` | Shared runtime + `ui`/`render`/`semantic` (`42,793 B`) + vendor |

## Interleaved Paired Runtime Metrics (`n = 10` pairs, `300` moving frames/arm)

| Metric | DOM Cost Floor (median / IQR / p95) | Hybrid Arm A WebGL2 (median / IQR / p95) | Paired Delta (Hybrid − Floor) |
| --- | --- | --- | --- |
| Browser launch (ms) | `77.47` / `49.35` / `103.14` | `52.86` / `37.57` / `101.95` | Host/process spawn noise |
| Navigate → Ready (ms) | `114.84` / `7.23` / `126.09` | `177.12` / `16.96` / `195.66` | **`+61.44 ms`** median (IQR `17.17`, p95 `+81.09`) |
| Total cold startup (ms) | `206.94` / `39.57` / `231.81` | `261.59` / `15.72` / `291.65` | — |
| Moving frame interval median (ms) | `16.70` / `0.00` / `16.70` | `16.70` / `0.00` / `16.70` | `0.00 ms` (60 Hz rAF cadence) |
| Moving frame interval p95 (ms) | `16.70` / `0.01` / `16.80` | `16.70` / `0.10` / `16.80` | **`+0.00 ms`** median (IQR `0.10`, max `+0.10`) |
| Warm `snap` PNG (ms) | `44.39` / `0.80` / `45.74` | `50.85` / `2.50` / `59.78` | `+6.46 ms` median |
| JS heap used (MiB) | `0.96` / `0.00` / `0.96` | `4.42` / `0.05` / `4.46` | `+3.46 MiB` median |
| Process-tree RSS (MiB) | `441.65` / `1.68` / `443.04` | `502.12` / `1.15` / `503.67` | `+60.47 MiB` median (SwiftShader + WebGL2) |
| Idle draws over 2 s | `0` | `0` | `0` |

**Takeaway:** Lazy-loading vendored Three.js `0.174.0` + WebGL2 adds **`~61 ms`** to cold page-ready time, **`~3.5 MiB`** JS heap, **`~60 MiB`** SwiftShader process RSS, and **`+0.00 ms`** frame-interval p95 overhead on this 3-part synthetic fixture, with **`0`** idle redraws. That is far cheaper and safer than maintaining a custom UI renderer.

**Optional future GPU check:** If a heavier `cad-workshop` scene later needs hardware GPU validation, run the identical portable harness on a GPU-equipped desktop host:
`ENGINE_PATTERN_BROWSER="<path-to-chrome>" python3 eval/bench.py --pairs 10 --warmup 1 --frames 300 --out bench-gpu.json`

---

# Deterministic Capture Boundary (Observed in CI)

Running real captures on `ubuntu-22.04` exposed a concrete rendering boundary worth documenting:

- **Scene-crop RGBA determinism:** With `deterministic=1`, `preserveDrawingBuffer=true`, `antialias=false`, `DPR=1`, `srgb`, and explicit `gl.finish()`, the `480x360` Three.js WebGL2 scene crop was **100% byte-identical (`0` diff pixels)** across fresh launches on every single run — even before any CSS adjustment.
- **Whole-page `border-radius` AA jitter:** On an earlier run (`50937719008`) with CSS `border-radius: 4px`, 18 corner pixels of `#renderer-status` differed by **`±1` LSB** (`[226,230,236]` vs `[225,230,236]`) under Skia's Vulkan SwiftShader analytic-AA pass while the 3D WebGL2 crop had `0` diff pixels. Switching static borders to square corners (`border-radius: 0`) reduced whole-page diffs to **`0` pixels** and made two-run whole-PNG SHA-256 identical on the pinned runner (`50938393339`).
- **Practical rule:** On a pinned CI runner, assert exact **state hash** + **reference-crop RGBA** + **two-run PNG check**; across machines/drivers/OSes, compare **DOM/scene landmarks (`<= 2 CSS px`)** and semantic facts — never raw PNG byte identity.

---

# Accessibility Gaps vs Native DOM and WCAG Caveat

Keeping native DOM controls (`DOM is the mirror`) avoided the classic single-canvas failures (lost text selection, IME, zoom reflow, browser find, native focus rings, and form semantics). Even so, two honest gaps remain:

1. **Chromium 159 CDP `aria-valuetext` quirk (observed directly in run `50937719008`):** On a native `<input type="range">` with `aria-valuetext="0.4 deg (slider 4 of 1000)"`, Chromium's `Accessibility.getFullAXTree` still reported `properties["valuetext"] = "4"` (ignoring `aria-valuetext` in the CDP AX property). Reflecting the live angle into the slider's associated `<label>` (`"Leaf fold angle: 0.4 deg"`) exposed the unit-bearing value reliably in both Chromium's AX name (`AXNode.name.computedString`) and sighted UI while keeping `aria-valuetext` for platform AT APIs.
2. **3D viewport remains an illustration, not a full spatial AT interface:** Screen-reader users can inspect and select every part via `#ctrl-part`, inspect exact coordinates/conflict pairs in `#inspector`, and scrub angles via `#ctrl-scrubber`, whereas direct spatial exploration of 3D surfaces inside `<canvas>` is not natively exposed to assistive tech.
3. **Automated AX != WCAG certification:** Passing CDP `Accessibility.getFullAXTree`, keyboard traversal, `200%` zoom, `forced-colors`, and `prefers-reduced-motion` checks does **not** certify WCAG 2.2 compliance. **Pre-adoption requirement:** run one real manual keyboard + screen-reader walkthrough (NVDA / VoiceOver / Orca) on `cad-workshop` Studio before shipping any adopted pattern.

---

# Unverified Items

- **Local ARM64 lab host graphics:** Sandboxed Chromium launch remains blocked on Ubuntu 26.04 (`apparmor_restrict_unprivileged_userns=1`); verified on GitHub Actions `ubuntu-22.04` instead.
- **Hardware GPU frame times:** Only CPU SwiftShader CI numbers were measured; hardware GPU FPS was not measured (not needed for v0 decision).
- **Manual screen-reader walkthrough:** Automated CDP AX + keyboard tests passed (`15/15`), but a human NVDA/VoiceOver/Orca walkthrough has not been run yet.
- **Arm B runtime & overhead caps:** Not built or benchmarked because Arm A passed the H7 `STOP_AT_A` gate (`3/3` faults, `0/5` false alarms).
