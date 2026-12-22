---
type: System
title: "engine-pattern architecture"
description: "Architecture overview for the bounded browser replay/accessibility experiment: synthetic hybrid fixture, state boundary, Arm A verification, DOM mirror, and STOP_AT_A outcome."
tags: [architecture, browser, webgl2, accessibility, replay]
status: stable
---

# Overview

Following the architecture review (2026-12-21), `engine-pattern` is **not** a new UI engine. It is a completed bounded replay/decision experiment on a small synthetic hybrid fixture: native DOM controls + lazy-loaded Three.js `0.174.0` WebGL2 scene + explicit Technical/CPU 2D fallback, deterministic pure state, and an A-vs-B seeded-fault decision test (**outcome: `STOP_AT_A`**, Arm B not built).

The pattern worth borrowing from engine-style apps (Rune/opencode-rune) is narrow: stable part identities, pure state boundaries, inspectable frames, zero idle redraws, and independent browser AX + scene-crop consistency checks — while keeping native DOM editing and accessibility.

# Implemented Components

| Component | Responsibility | Location |
| --- | --- | --- |
| State boundary | Validated allowlisted actions ordered by `(tick, sequence)` → pure view state → DOM/scene projections; integer progress `0..27000`; stable part IDs; synchronous SHA-256 state hash | `src/runtime/state.js`, `src/runtime/engine.js` |
| Synthetic fixture | Fixed base, `100 mm` hinged leaf, pivot, two camera presets (`iso`/`side`), labelled synthetic conflict interval; data-only sled boundary regression | `src/scene/table.js` |
| Hybrid app & fallback | Native DOM controls (part select, scrubber with `aria-valuetext` + live angle label, play/pause, speed, presets, inspector, polite status) + lazy Three.js `0.174.0` WebGL2 renderer (`706,853 B` vendored) + explicit Technical/CPU 2D fallback & context-loss recovery | `src/ui/`, `src/render/`, `vendor/` |
| DOM mirror / AX tree | Joins stable control IDs to live DOM bounds (CSS px), observed focus sequence, and independent browser AX roles/names/values/states; projected 3D scene bounds kept separate | `src/semantic/tree.js`, `src/cli/harness.py` |
| Preflight & Arm A harness | Zero-dep Python stdlib loopback CDP client; M0 3/3 sandboxed preflight; H2 deterministic capture, H3 accessibility/resilience, and H7 seeded-fault test (`STOP_AT_A`) | `src/cli/cdp.py`, `src/cli/png_util.py`, `src/cli/preflight.py`, `src/cli/harness.py` |
| Cost-floor benchmark | DOM-only cost floor (`src/control/dom_only.html`) vs Hybrid Arm A interleaved paired benchmark (`>=10` pairs, `>=300` moving frames) | `src/control/`, `eval/bench.py` |
| Findings & ADR | Decision-grade recommendation for `cad-workshop` Studio; H6 plugin ADR (no plugin code) | `docs/findings.md`, `docs/adr-plugins.md` |

# Interfaces and Data Flow

- Pure runtime state is the single truth; DOM controls and the WebGL2/2D scene are read-only projections. Renderer never owns state; DOM focus, pixels, and timings stay outside the model hash.
- Ordinary browser input (CDP `Input.dispatchKeyEvent` / `Input.dispatchMouseEvent`) plus a direct pose hook drive Arm A; Arm B was **not** built because Arm A passed H7 (`3/3` seeded faults localized with first bad checkpoint + affected ID, `0/5` clean false alarms).
- Determinism is scoped honestly: exact canonical state, reference-crop RGBA, and two-run PNG equality on the pinned `ubuntu-22.04` SwiftShader runner; cross-machine comparison uses landmarks (`<= 2 CSS px`) and semantic facts.

# Outcome

See [plan.md](plan.md), [browser-preflight.md](browser-preflight.md), [adr-plugins.md](adr-plugins.md), and [findings.md](findings.md).
