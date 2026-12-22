---
type: Guide
title: "cad-workshop adoption brief: declared-precision motion checks and multi-layer browser consistency tests"
description: "Patch-ready summary of the two engine-pattern findings worth trying in cad-workshop: compare motion conflict intervals at declared precision (not accumulated float), and extend browser Studio tests with state/RGBA/AX joined checks. Reviewed against cad-workshop main d73921e (2026-12-22)."
tags: [guide, cad-workshop, adoption, motion, determinism, accessibility, webgl2]
status: draft
---

# cad-workshop adoption brief

Source experiment: [engine-pattern](https://github.com/wink-/engine-pattern)
([findings](findings.md), [plan](plan.md), [plugin ADR](adr-plugins.md)). This brief does **not** ask for a new UI
engine, a full-canvas shell, an Arm B recorder, WebGPU, or a plugin runtime. It proposes two small,
low-risk slices for `cad-workshop`; neither changes the CAD kernel, the design format, or exports.

Reviewed against `cad-workshop` `main` at commit
[`d73921e0ef`](https://github.com/wink-/cad-workshop/commit/d73921e0efe27dbf628e81790a8de461b135cdef)
(2026-12-22). Line numbers are from that commit.

---

## Slice 1 — Compare motion conflicts at the report's declared precision

**What the code does now**
- `workshop/zen/motion.py:238-239` publishes each conflict interval rounded to six decimals
  (`start=round(float(u[i]), 6)`, `end=round(float(u[j - 1]), 6)`).
- `workshop/app/js/views/motion.js:102-105` tests the **raw accumulated** `u` against those bounds
  inclusively (`u >= e.start && u <= e.end`).
- `motion.js:592` rounds the slider display (`Math.round(u * 1000)`), while `motion.js:607-617`
  accumulates playback as `u += dir * FIXED_DT * speed / SWEEP_SECONDS` (floating point).

**Reproducible failure mode (data-only, not a CAD finding)**
With the published sled test (`tests/test_zen_motion.py:34-55`, interval `[0.36, 0.64]`): at 0.5×,
starting at `u = 0.310` and advancing 27 fixed ticks gives `0.3599999999999993`. The slider reads
`360`, but `0.3599999999999993 >= 0.36` is false, so the conflict is not highlighted; directly
scrubbing to `360` hits it. A Bun reproduction across 479,345 evaluated states found 16 of 32 exact
positive-tick boundary arrivals missed; comparing at the declared six-decimal precision removed all
16, and a sensitivity interval with no exact arrivals (`[0.351111, 0.648889]`) had zero misses. This
is an arithmetic edge, not evidence of real animation failures or a flaw in the clearance solver.

**Minimal change sketch** (keep solver, sample count, geometry and tolerances exactly as they are)
- Quantize only the comparison value to the report's declared precision, e.g. in `place()`:
  ```js
  const EPS_DIGITS = 6; // matches motion.py's round(..., 6)
  const uq = Math.round(u * 1e6) / 1e6; // or compare integer sample ids if the timeline exposes them
  const hit = new Set(
    events.filter((e) => uq >= e.start && uq <= e.end).flatMap((e) => [e.a, e.b]),
  );
  ```
  (Equivalently compare both sides as integers at `1e-6` scale; do **not** round geometry per tick
  and do **not** widen collision tolerances or treat stale/truncated/missing study data as safe.)
- If the motion draft exposes sample indices/durations, prefer an integer progress representation
  internally (as engine-pattern's fixture does with `0..27000`) and derive the displayed `u` from it;
  otherwise the single quantization above is enough.

**Tests to add**
- Regression at 0.5× from `0.310`, 27 fixed ticks → conflict active, identical to direct scrub at
  `0.360`; include both neighbours (`.359` inactive, `.361` active where appropriate to the rounded
  interval) and the `[0.351111, 0.648889]` sensitivity case with no false positives.
- Keep the existing sled study values unchanged (`[0.36, 0.64]`).

**Effort / risk:** ~1–2 h including tests; low risk; rollback is reverting the comparator line.

---

## Slice 2 — Add joined state / pixels / AX consistency tests to Studio browser CI

`cad-workshop` already has a loopback CDP capture helper
(`workshop/app/studio_capture.py`) and browser render tests (`tests/test_studio_render.py`) that check
repeated still bytes, non-blank/distinct poses and WebM. `engine-pattern` showed a cheap way to make
those tests catch disagreements between the *report*, the *picture* and the *accessible controls*:

- **Join three layers in one fresh sandboxed browser run:**
  1. canonical model/pose state hash (stable part IDs; focus, pixels and timings excluded);
  2. reference-crop RGBA of the WebGL2 scene (reject blank/frozen frames; compare landmark positions
     within ≤2 CSS px across machines; exact bytes only on a pinned runner);
  3. independent Chromium `Accessibility.getFullAXTree` roles/names/values plus real keyboard and
     pointer events.
- **Seeded-fault check of the test itself:** inject one fault at a time (exclusive interval edge,
  stale rendered leaf on a restored pose, stale accessible name/value) and require the suite to
  detect 3/3 with the first bad checkpoint and affected control/part ID, with 0/5 false alarms on
  clean runs. In `engine-pattern` this stopped before building any recorder runtime (Arm B): ordinary
  tests + a direct pose hook were enough.
- **Accessibility specifics that mattered in practice:**
  - Keep native DOM controls; canvas is a labelled `role="img"` illustration, never a duplicate tab
    stop or `role="application"`; preserve focus across updates; use polite `aria-live` for committed
    changes only (not every animation frame).
  - Chromium 159's CDP `Accessibility.getFullAXTree` ignores `aria-valuetext` on native
    `<input type="range">`; reflect the live value/units into the associated `<label>` as well, and
    keep `aria-valuetext` for platform AT. Automated AX is **not** WCAG certification — plan one real
    screen-reader walkthrough before shipping.
  - For exact whole-page PNGs on a pinned runner, avoid `border-radius` on status chips/badges
    (Skia Vulkan SwiftShader analytic-AA produced ±1 LSB jitter on corner pixels; the WebGL2 scene crop
    had 0 diff pixels and square corners made whole-page hashes identical).
- **CI runner:** run browser tests on `ubuntu-22.04` with a pinned/checksummed headless Chromium and
  explicit ANGLE/SwiftShader flags; `ubuntu-latest`/Ubuntu 24.04+ and the Ubuntu 26.04 lab host block
  user-space Chromium's sandbox under AppArmor unprivileged-userns restrictions. Keep the sandbox
  enabled (no `--no-sandbox`); missing browser must fail, never skip silently.

Reference implementation: `engine-pattern` `src/cli/harness.py`, `src/semantic/tree.js`,
`src/runtime/state.js`, `.github/workflows/preflight.yml`; evidence in its
[findings](findings.md). **Effort / risk:** ~half a day for a first AX + seeded-fault slice; no UI
engine or production behavior change.

---

## Suggested order

1. Slice 1 (declared-precision comparison + regression) — small, immediately testable.
2. Slice 2 first slice (AX tree + keyboard/pointer assertions added to the existing CDP render tests
   and CI on `ubuntu-22.04`) — extend only if it catches something; do not add a second renderer.

Nothing here is CAD-specific in principle: Slice 1 fits any discretized slider/interval UI; Slice 2
fits any DOM + canvas app. `cad-workshop` Studio is simply the first reference adopter.
