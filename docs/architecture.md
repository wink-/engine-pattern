---
type: System
title: "engine-pattern architecture"
description: "Architecture overview for the bounded browser replay/accessibility experiment: synthetic hybrid fixture, state boundary, A/B replay comparison, DOM mirror."
tags: [architecture, browser, webgl2, accessibility, replay]
status: draft
---

# Overview

Following the architecture review (2026-12-21), `engine-pattern` is **not** a new UI engine. It is one bounded replay/decision experiment on a small synthetic hybrid fixture: native DOM controls + WebGL2 scene, deterministic state, and an A-vs-B comparison of ordinary browser tests (A) against a versioned JSON script + checkpoint restore + joined tree/snap (B).

The pattern worth borrowing from engine-style apps (Rune/opencode-rune) is narrow: stable identities, inspectable frames, replay and headless parity, plus a real browser accessibility tree — while keeping native DOM editing and accessibility.

# Planned components

| Component | Responsibility | Location |
| --- | --- | --- |
| State boundary | Validated actions ordered by `(tick, sequence)` → pure view state → DOM/scene projections; integer progress; stable part IDs; state hash | `src/runtime/` (planned) |
| Synthetic fixture | Fixed base, hinged leaf, pivot, two camera presets, labelled synthetic conflict interval; data-only sled boundary regression | `src/scene/` (planned) |
| Hybrid app | Native DOM controls (part select, scrubber, play/pause, presets, inspector) + WebGL2 Three.js scene (local pinned 0.174.0 modules, 706,853 B) + Technical/CPU fallback | `src/ui/`, `src/render/` (planned) |
| DOM mirror / AX | Native labelled controls, `aria-valuetext`, polite status on commit; canvas is labelled illustration; tree joins IDs to live bounds, observed focus, browser AX roles/names/values/states | `src/semantic/` (planned) |
| Browser preflight / CLI | Pinned sandboxed user-space browser launch; preflight WebGL2 draw/readback + composited snap + AX in 3/3 fresh launches; capture/hash helpers | `src/cli/` (planned) |
| A/B decision test | A: ordinary browser tests + direct pose hook + precision fix; B (only if A misses something): versioned JSON actions + restore + joined `tree`/`snap` | `src/cli/`, `eval/` (planned) |
| Findings / ADR | Decision-grade recommendation for cad-workshop Studio; plugin ADR (no plugin code) | `docs/findings.md`, `docs/adr-plugins.md` |

# Interfaces and data flow

- Pure runtime state is the single truth; DOM controls and the WebGL2 scene are projections. Renderer never owns state; DOM focus, pixels and timings stay outside the model hash.
- Ordinary browser input (keys/pointer) drives A; B replays only allowlisted fixture actions from a bounded JSON script and joins `tree`/`snap` at checkpoints.
- Determinism is scoped honestly: exact canonical state and pinned-path reference-crop RGBA; two-run PNG check on the same host; cross-machine comparison uses landmarks/semantic facts, not byte identity.

# Open questions

- Browser preflight result on the lab host (no local browser binary; all arm64 Chromium libs + Mesa present): checksummed user-space headless browser in `~/.cache/engine-pattern-browser/`, sandboxed, no host changes.
- Whether A alone meets the seeded-fault bar (3/3, 0/5 false alarms); B is built only if it localizes a failure A cannot.
- Whether H5 overhead caps hold for B with recording off; if not, keep A.
- What (if anything) cad-workshop Studio should adopt from the findings; no Studio changes in this project.

See [plan.md](plan.md) and [findings.md](findings.md) (once measured).
