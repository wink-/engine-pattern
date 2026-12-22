---
type: Decision
title: "ADR: Plugin and Script Layer Boundaries (H6)"
description: "Decision record for engine-pattern H6: no plugin code or Psychoscript spike in v0; replay traces are allowlisted data only; capability/isolation requirements if third-party plugins are ever revisited."
tags: [adr, plugins, security, replay, wasm, psychoscript, h6]
status: stable
---

# Context

The initial `engine-pattern` charter asked how scripted interactions or future extensions should run inside a browser engine-style app, comparing:

1. Plain first-party ES modules;
2. A confined guest runtime such as Psychoscript (`0.20`);
3. WebAssembly (WASM) plugin modules.

After the architecture review (2026-12-21), the project scope narrowed to one bounded replay/accessibility decision experiment on a synthetic hybrid fixture — not a general UI engine or third-party plugin platform.

# Decision

**No plugin runtime and no Psychoscript spike in v0.**

1. **First-party modules are trusted code.** Application modules (`src/runtime/`, `src/scene/`, `src/render/`, `src/ui/`) stay plain, zero-build ES modules under strict CSP (`script-src 'self'`).
2. **Replay traces are data, never executable code.** Any script or trace fed to the fixture is validated JSON containing **only allowlisted fixture actions** (`set_progress`, `set_slider`, `set_playing`, `set_direction`, `set_speed`, `select_part`, `set_camera_preset`) ordered by `(tick, sequence)`. No `eval`, no `Function`, no arbitrary URLs or navigation, no file save/write actions, and no generic host calls.
3. **Test driver isolation.** The headless CDP driver (`src/cli/`) is test-only, binds strictly to loopback (`127.0.0.1` / `localhost`), uses ephemeral user-data profiles isolated from personal browser sessions, and never logs raw user typing or authenticated session URLs.

# Comparison of Options

| Option | Trust & Isolation Reality | Fit for `engine-pattern` v0 |
| --- | --- | --- |
| **Plain first-party ES modules + allowlisted JSON replay data** *(Chosen)* | Zero runtime code execution from replay inputs; trivial schema validation (`src/runtime/state.js`); zero extra bundle or host complexity. | Matches v0 scope cleanly: proves replay/determinism without inventing an extension platform. |
| **WASM plugin modules** | Memory isolation helps, but WASM **imports** still require explicit capability/authority controls, host validation, and fuel/timeout termination. Adds toolchain and glue overhead with no untrusted guest today. | Deferred — premature without a real third-party plugin need. |
| **Psychoscript (`0.20`) host-tool guest** | Limits ambient I/O, **not** dangerous host grants or every resource stall; persisted VM snapshots are code-equivalent and must be treated as executable artifacts. | Deferred — ADR only; no spike in v0. |

# Consequences and Revisit Criteria

- **Immediate effect:** Zero plugin loader code, zero guest VM bytes in the browser artifact, and zero attack surface from replay scripts beyond strictly validated fixture action fields.
- **When to revisit:** Only when a real third-party extension requirement exists (for example, untrusted user-authored Studio extensions). Any future plugin host must enforce all four bars before adoption:
  1. **Narrow, schema-validated capabilities** (allowlisted data/view actions only; never generic host calls);
  2. **Isolated termination** (preemptible execution outside the UI thread/process);
  3. **Explicit resource quotas** (CPU time, memory, output size);
  4. **Zero ambient credentials or write access** (no Studio auth tokens, filesystem writes, or ambient network access).
