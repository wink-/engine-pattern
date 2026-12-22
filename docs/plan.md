---
type: Playbook
title: "engine-pattern technical and performance plan (v2)"
description: "Execution-ready plan for the bounded browser replay/accessibility experiment: M0 browser preflight, minimal hybrid fixture, H1-H7 gates, A-vs-B seeded-fault decision test, and cost benchmark."
tags: [plan, architecture, performance, browser, webgl2, accessibility, replay]
status: stable
---

> **Execution status (2026-12-22):** Completed through M3 on GitHub Actions `ubuntu-22.04` (run `50938393339`). Arm A cleared H7 (`3/3` seeded faults, `0/5` clean false alarms) -> **`STOP_AT_A`** (Arm B not built). See [findings.md](findings.md) for measured results and recommendations.

# 1. Headline Decision, Target, and Baseline

**Decision:** GO for **one bounded replay/decision experiment** (visible DOM shell + WebGL2 scene, **no new UI engine**, **no full-canvas comparator**). Rust/Rune, WebGPU, and plugin code are deferred. Implementation is capped at **one day after M0 browser preflight**.

**Question we are proving:** Can a saved interaction (versioned JSON script + checkpoint restore + joined `tree`/`snap`) detect and localize a disagreement among a reported motion conflict, the rendered pose, and what a keyboard/AT user can inspect after a fresh load — **and catch a failure that ordinary browser tests miss**? If ordinary browser tests plus a small precision fix (**A**) already clear the seeded-fault bar, we stop before building the recorder (**B**).

## Verified Host & Repo Baseline (lab host, 2026-12-21)

- **Repo (`main` `6a5058d`):** Amended charter (`PROJECT.md`), updated `docs/architecture.md`, placeholder `scripts/lab.sh`/`test.sh`, failing `eval/evaluate.sh`. Zero implementation code yet.
- **Host:** Ubuntu 26.04.1 LTS `aarch64`, 2 shared vCPUs (Neoverse-N1), 11 GiB RAM (6.8 GiB available idle), CPU-only (`os.access('/dev/dri/renderD128', R_OK|W_OK) == False`), `apparmor_restrict_unprivileged_userns = 1`.
- **Runtimes:** Python `3.14.4` (`/usr/bin/python3`), Bun `1.4.5` (`/usr/local/bin/bun`), Node `v26.13.0` (`~/.local/bin/node`, not on `PATH`).
- **Browser status:** Zero Chromium/Chrome/Firefox/Playwright binaries installed. All core Linux `arm64` Chromium runtime libraries (`libnss3`, `libgbm1`, `libatk-bridge-2.0`, `libatspi`, `libxkbcommon`, `libpango`, `libcairo`, etc.) and Mesa `26.2.4` are present. User-space sandbox launch under AppArmor userns restriction is **unverified** — that is M0's job.
- **Reference (`wink-/cad-workshop` `b63a7307`):** Already vendors Three.js `0.174.0` (`706,853 B` core+module), fixed-step motion, Technical/CPU fallback, and loopback CDP capture (`tests/test_studio_browser_smoke.py`). Rebuilding a UI engine would duplicate what exists; `engine-pattern` tests only the replay/consistency/AX gap.

## Bounded Fixture Scope

Synthetic fixture only: **fixed base**, **hinged leaf** (`100 mm` reference tip), **pivot**, **two camera presets**, **part selector**, **play/pause**, **scrubber**, **inspector**, and a **labelled synthetic conflict interval**. The `cad-workshop` sled numbers (`[0.36, 0.64]` at `0.5x` from `0.310` + 27 ticks = `0.3599999999999993`, where 16/32 exact positive boundary arrivals miss in a Bun arithmetic check) are kept strictly as a **data-only regression**, never as physical claims about the hinge. **No** CAD kernel, exports, free orbit, native shell, or shared UI framework.

---

# 2. M0 Browser Preflight (≤30 min, Hard Stop Gate)

Run **before** writing app code. No `sudo`, no host changes, no GPU blocklist bypass, no sandbox disabling.

- **Approved binary:** Download a pinned, checksummed user-space `linux-arm64` `chromium-headless-shell` archive into `~/.cache/engine-pattern-browser/` (outside Git and outside `/tmp/opencode`; keep test `TMPDIR` at `/tmp/opencode`). Record source URL, pinned version, SHA-256, license, and disk size in `docs/browser-preflight.md` (or `vendor/BROWSER.md`) and verify SHA-256 before first run.
- **3/3 fresh-launch acceptance check** (via zero-dependency Python stdlib loopback CDP):
  1. Sandboxed browser launches cleanly with no crash or sandbox bypass.
  2. Plain WebGL2 context initializes (`canvas.getContext('webgl2')`) **and** completes a known two-color draw + `gl.readPixels` verification.
  3. Composited screenshot (`Page.captureScreenshot`) succeeds and matches expected colors (non-blank).
  4. Independent browser accessibility tree (`Accessibility.getFullAXTree`) returns the fixture's DOM nodes.
- **Logging & separation:** Log exact CLI flags, Chromium version, GL renderer/vendor string (if exposed), viewport, and all console/page exceptions. Run and log **unforced launch** separately from **explicit ANGLE/SwiftShader flags** (inspecting `--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader`; note automatic SwiftShader fallback is deprecated; trusted local fixtures only).
- **Kill / stop rule:** **A skip is never green.** If 3/3 sandboxed launches fail on this host within 30 minutes, record the exact error as unverified on the lab host, stop the local graphics lane, and hand back to Oracle for an approved runner decision.

---

# 3. Proposed Architecture & Hypotheses (H1–H6)

## File Layout

```text
src/
  runtime/state.js      # Pure state, validation, canonical JSON + stateHash, integer progress
  runtime/engine.js     # Ordered (tick, sequence) action reducer; rAF scheduler only (zero idle redraws)
  scene/table.js        # Pure synthetic fixture (base, 100 mm hinged leaf, pivot, labelled conflict interval)
  render/webgl_three.js # Lazy Three.js 0.174.0 WebGL2 renderer (read-only view of state) + context-loss handler
  render/fallback.js    # Explicit Technical/CPU 2D fallback (never silently disguised as WebGL)
  ui/index.html         # Hybrid DOM shell + labelled canvas illustration + inspector + polite status
  ui/app.js             # Wires native DOM/pointer events -> actions -> DOM + scene projections
  semantic/tree.js      # Joins stable IDs, live DOM CSS-px bounds, observed focus, browser AX; scene bounds separate
  control/dom_only.html # H5 cost floor only (DOM controls, no WebGL/Three.js; not a same-work comparator)
  cli/cdp.py            # Zero-dependency Python stdlib RFC 6455 loopback CDP client
  cli/preflight.py      # M0 3/3 preflight verifier
  cli/harness.py        # A runner (ordinary browser input + AX/snap + direct pose hook) and optional B runner
vendor/
  VENDOR.md             # Three.js 0.174.0 MIT license, upstream URLs, SHA-256 checksums
  three.core.min.js     # 370,199 B (pinned 0.174.0)
  three.module.min.js   # 336,654 B (pinned 0.174.0)
scripts/lab.sh          # Local offline Python stdlib server (127.0.0.1, strict CSP, zero CDN)
scripts/test.sh         # Offline unit + H1/H2/H3/H7 test suite (requires ENGINE_PATTERN_BROWSER for browser tests)
eval/bench.py           # Interleaved paired benchmark harness (H5)
eval/evaluate.sh        # Objective proof gate + ENGINE_PATTERN_BROWSER check + lab validate docs
```

## H1 — Smallest State Boundary

- **Flow:** Native browser events → validated allowlisted actions ordered by `(tick, sequence)` → pure view state → DOM + scene projections.
- **Model state (hashed):** `fixtureVersion`, `revision`, stable part IDs (`base`, `hinge-pivot`, `leaf`, never mesh indices), integer `progress` (e.g., `0..27000` units/sweep for exact `1/1000` slider increments and `0.5x/1x/2x` steps), `playing`, `direction`, `speed`, `selection`, `cameraPreset` (`iso` | `side`).
- **Excluded from model hash:** Derived transforms (recomputed purely from state), DOM focus, pixels, wall-clock timings.
- **Idle discipline:** `requestAnimationFrame` only schedules ticks when `playing === true` or a state change dirties the view; **zero idle redraws** once settled.
- **Verification (Bun, no browser needed):**
  - Exact canonical state at **every checkpoint** across **5/5 fresh runs** for identical traces.
  - Direct scrub vs animated advance vs save/reload/continue, and varied frame batching: different routes to the same pose compare **pose and conflict IDs**, not clock/play state.
  - Inclusive conflict endpoints + both adjacent negative controls (including data-only sled regression).
  - Independent `100 mm` leaf-tip kinematics check at `0°`, `45°`, `90°` (`≤0.01 mm` model error), computed by an independent test formula — not by calling the renderer.

## H2 — Compare A vs B (Not Two Apps)

Both arms run on the **same hybrid app**; neither duplicates business logic:

- **Arm A (baseline):** Ordinary browser tests driving **real browser keys and pointer coordinates** (not only JS setters), browser AX + screenshot assertions, a direct pose hook, replay from start/reload, and the **cheap precision fix**: compare conflict intervals by the report's declared precision (e.g., 6 decimals) or integer sample IDs, with explicit inclusive endpoints and adjacent negative controls. **Never** round geometry per tick or silently expand collision tolerances; stale/truncated/missing study data must never silently become "safe".
- **Arm B (built ONLY if A fails H7):** Adds strictly a versioned, bounded JSON `script` (allowlisted fixture actions only), checkpoint restore, and joined `tree`/`snap` at a committed revision. Keep logical replay separate from hit testing.
- **Deterministic capture contract:** Freeze time, wait for local fonts/assets, wait for explicit render completion (`gl.finish()`) and browser paint (`requestAnimationFrame` × 2); capture **whole UI** plus **scene crop**. Pin browser version, GL backend, local fonts, viewport (`800x600`), `deviceScaleFactor=1`, locale, AA (`antialias: false` in deterministic captures), and `srgb` color profile.
- **Separate hashes & checks:** Record **(1) canonical state hash**, **(2) decoded RGBA hash**, and **(3) PNG byte hash** separately. Require exact reference-crop RGBA match on the pinned path and retain the two-run PNG check on the same pinned host. Across machines, compare landmarks (`≤2 CSS px` on fixture) and semantic facts — never byte identity. A blank or frozen frame must fail.

## H3 — DOM Is the Mirror

- **Controls:** One visible, labelled native HTML control per action: `<select>` for part selection (linked by stable ID to canvas picks), `<input type="range">` with `aria-valuetext` including units (e.g., `"45.0 deg"`), named `<button>`s for play/pause and camera presets, and textual selection + conflict-pair readout (never color-only warnings or red-pixel heuristics).
- **Canvas semantics:** Labelled illustration (`role="img"` / figure with accessible description and equivalent DOM controls) — **not** a duplicate tab stop and **not** `role="application"`.
- **Focus & announcements:** Preserve focus across DOM updates; `selection !== focus`; no global key theft; `aria-live="polite"` announces **committed changes only** (never per-frame during animation).
- **Joined `tree` format:** Joins stable IDs to live DOM bounds (CSS px), observed focus sequence, and independent browser AX roles/names/values/states (`Accessibility.getFullAXTree`); projected 3D scene bounds sit in a separate field.
- **Required automated tests:** `Tab` / `Shift+Tab`, arrow keys, `Enter`/`Space`, pointer-pick parity after viewport resize and DPR change, visible unobscured focus, `200%` zoom, `forced-colors: active`, `prefers-reduced-motion: reduce`. Pass bar: all tasks completable, zero focus traps, zero duplicate tab stops, zero lost focus, zero color-only warnings.
- **GL denial & context loss:** Deny WebGL and force `WEBGL_lose_context`: app retains usable DOM controls, status, and pose; restores GPU resources on `webglcontextrestored` or degrades visibly to Technical/CPU fallback — **never** silently passing a fallback as WebGL.
- **Honesty:** Automated AX checks are **not** WCAG certification. Require one real keyboard + screen-reader walkthrough before adoption, and explicitly record accessibility gaps vs native DOM (the "winter critique") in `docs/findings.md`.

## H4 — WebGL2 Baseline & Dependencies

- **Renderer:** Vendored Three.js `0.174.0` (MIT), lazy-loaded local ES modules (`three.core.min.js` `370,199 B` + `three.module.min.js` `336,654 B` = `706,853 B` total, with SHA-256 checksums + license in `vendor/VENDOR.md`). Expected total local artifact size: **~735–755 KB uncompressed** (~707 KB vendor + ~25–45 KB app HTML/CSS/JS).
- **Constraints:** Zero CDN, zero production Node/build step, strict CSP (`script-src 'self'`), no duplicate Three.js copy. Plain WebGL2 is used for M0 preflight only. Preserve Technical/CPU fallback.
- **WebGPU:** Deferred. When evaluated later, feature-detect actual target, secure context, adapter/device failure, and device loss — never browser-name sniffing.

## H6 — Plugins: ADR Only (`docs/adr-plugins.md`)

No plugin code and no Psychoscript spike in v0. The ADR documents:

- First-party modules are trusted code; replay files are **data only** (allowlisted fixture actions; no `eval`, arbitrary URLs, file save, or generic host calls).
- Test driver stays loopback-only, isolated from personal browser profiles/sessions; never log raw typing or session URLs.
- WASM imports still require explicit host authority controls.
- Psychoscript `0.20` limits ambient I/O but not dangerous host grants or all resource stalls, and snapshots are code-equivalent.
- Revisit plugins only for a real third-party need with narrow validated capabilities, isolated termination, resource quotas, and zero ambient Studio credentials or write access.

---

# 4. H7 Decision Test & H5 Cost Benchmark

## H7 — Seeded-Fault Decision Test (Run A First)

Before writing any B code, seed **three independent faults** into the fixture (one at a time via clean test switches):

1. **Exclusive interval edge:** conflict check uses `>` / `<` instead of inclusive `>=` / `<=` on the synthetic interval.
2. **Stale rendered leaf:** state restores/reaches target pose, but the rendered 3D leaf transform stays stale.
3. **Stale accessible name/value:** DOM/AX label or `aria-valuetext` lags behind committed model state.

- **Bar:** Detect **3/3** faults, report the **first bad checkpoint** and **affected part/control ID**, with **0/5 false alarms** on clean runs.
- **Stop rule:** If **A** meets this bar, **stop before building B** and keep A + regression fixtures. Build and keep **B** **only if** it meets the bar **and** localizes at least one failure that A cannot under equal inputs/checks, without duplicating business logic.
- **Canvas shell revisit rule:** Revisit a canvas UI shell only if target-device profiling implicates DOM after normal optimization and a parity prototype removes that bottleneck without losing input/accessibility.

## H5 — Cost & Overhead Benchmark (`eval/bench.py`)

- **No full-canvas comparator.** `src/control/dom_only.html` serves as a **cost floor**, not a same-work speed comparison.
- **Protocol:** `≥10` interleaved paired fresh runs (e.g., A/B or Floor/Hybrid alternating per iteration), warmed traces `≥300` moving frames per arm. **Time performance runs separately from AX tree and pixel readback** so instrumentation does not skew frame timing.
- **Metrics reported:** Raw samples, paired medians and IQR spread, frame interval p95, browser launch vs app-ready vs warm `snap` latency, process-tree memory (JS heap + RSS), local bytes (app vs vendored `706,853 B`), host `uptime` load average, and CPU time (`user+sys`) alongside wall time.
- **Overhead caps for B (recording off) vs A** (evaluated if B is built):
  - Median ready latency: `≤ +max(50 ms, 10%)`
  - Frame interval p95: `≤ +max(2 ms, 10%)`
  - Extra idle draws over 2 s: `0`
- **Noise & SwiftShader discipline:** Repeat noisy runs; inconclusive ≠ win. Software SwiftShader numbers on the lab host measure **CI cost, not user GPU FPS**. A separate GPU desktop spot-check is **not needed for v0**; record the exact portable command in `docs/findings.md` for optional later runs if a target-device decision requires real GPU data.

---

# 5. Milestones (M0–M3) and Evaluation Gates

One implementation day cap total across M1–M3 after M0 passes.

| Milestone | Cap | Hypotheses | Deliverables | Pass / Stop Gate |
| --- | --- | --- | --- | --- |
| **M0 — Browser Preflight** | ≤30 min | H0, H4 | Checksummed sandboxed `chromium-headless-shell` in `~/.cache/engine-pattern-browser/`, `src/cli/cdp.py`, `src/cli/preflight.py`, logged flags/versions/renderer. | 3/3 fresh launches pass WebGL2 context + two-color readback + composited screenshot + AX tree (unforced & explicit SwiftShader logged separately). **Blocked → stop graphics lane and report unverified.** |
| **M1 — Fixture, Pure State, Hybrid App & A** | ~3–4 h | H1, H2, H4 | `src/runtime/*`, `src/scene/table.js`, `src/render/*`, `src/ui/*`, `vendor/` (Three.js `0.174.0`), `scripts/lab.sh`, Bun H1 suite, ordinary browser A harness + precision fix. | 5/5 fresh traces match canonical state at every checkpoint; scrub/advance/reload pose & conflict IDs agree; 100 mm tip ≤0.01 mm at 0/45/90°; sled data-only regression fixed; two-run pinned PNG + reference-crop RGBA deterministic; blank/frozen fails. |
| **M2 — DOM/AX Mirror & A Seeded-Fault Gate** | ~2–3 h | H3, H7 | `src/semantic/tree.js`, H3 keyboard/zoom/forced-colors/reduced-motion/GL-loss tests, H7 3-fault suite on Arm A. | All H3 checks pass (zero traps/duplicates/lost focus/color-only warnings; GL denial + context loss retain controls/status/pose); **A hits 3/3 faults (first bad checkpoint + affected ID), 0/5 false alarms → STOP before building B.** |
| **M3 — Conditional B, H5 Bench, ADR & Findings** | ~2–3 h | H5, H6, H7 | **Only if A missed a fault:** minimal B (`script`, restore, joined `tree`/`snap`) + A-vs-B paired bench against caps. **Always:** DOM cost-floor bench (`≥10` pairs, `≥300` frames), `docs/adr-plugins.md`, `docs/findings.md` (with explicit DOM accessibility gaps & `cad-workshop` call), `scripts/test.sh`, `eval/evaluate.sh`. | `eval/evaluate.sh` exits 0; `~/lab/bin/lab eval engine-pattern` recorded under `eval/results/`; `~/lab/bin/lab validate docs` clean. |

## `scripts/test.sh` and `eval/evaluate.sh` Contract

- **`scripts/test.sh`:** Runs Bun H1/kinematics/sled tests, vendor SHA-256 + zero-CDN static checks, `shellcheck`, and browser H0/H2/H3/H7 tests via `ENGINE_PATTERN_BROWSER` (auto-discovering `~/.cache/engine-pattern-browser/` if unset). Missing browser exits non-zero (never silently green).
- **`eval/evaluate.sh`:** Prints clear prerequisite instructions for `ENGINE_PATTERN_BROWSER` (source/checksum doc path) if unset/missing, runs `scripts/test.sh`, runs `eval/bench.py` gate checks, verifies `~/lab/bin/lab validate docs`, and exits 0 only when every gate passes.

---

# 6. Risks, Rollback, Deferred Items, and Open Questions

- **Top risks:** (1) AppArmor `apparmor_restrict_unprivileged_userns=1` blocking sandboxed user-space Chromium in M0 (handled by 30-min hard stop gate); (2) composited PNG jitter vs decoded RGBA stability (handled by separate hashing and M0 verification); (3) 2-vCPU steal noise during H5 benchmarks (handled by ≥10 interleaved pairs, CPU time + load logging, and repeating noisy runs).
- **Rollback:** Standalone local lab repo; no edits to `cad-workshop` or live services. Rollback is `git revert` or retiring the repo into `~/lab/archive/` while retaining `docs/findings.md`.
- **Deferred:** Rust/Rune evaluation, WebGPU renderer, plugin runtime / Psychoscript spike, real-GPU desktop profiling (optional post-v0 if target-device numbers become decisive), and any `cad-workshop` Studio edits.
- **Open questions (none blocking M0):**
  1. If M0 sandboxed Chromium is blocked by `apparmor_restrict_unprivileged_userns=1` on the lab host, should browser gates run on GitHub Actions (`ubuntu-latest`), an alternative GPU desktop host, or stop the graphics lane?
  2. Execute M0 (≤30 min) in a fresh branch/clone after merging `plan/engine-plan`.
