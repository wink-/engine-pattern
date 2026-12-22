# engine-pattern

Bounded browser replay and accessibility experiment: can ordinary browser tests plus a small precision fix and pure state boundary prove that a checked motion report, a WebGL2 pose, and accessible controls agree — or do we need a custom UI engine / second replay runtime?

## Status

**Experiment complete (`STOP_AT_A`)** — verified on GitHub Actions `ubuntu-22.04` (sandboxed `chrome-headless-shell 159.0.8154.112`, explicit ANGLE/SwiftShader). Arm A detected **3/3** seeded faults (first bad checkpoint + affected ID) with **0/5** clean false alarms, so Arm B was not built. See [`docs/findings.md`](docs/findings.md) for the full evidence and recommendation for `cad-workshop` Studio.

## Layout

- `src/runtime/` — pure deterministic state boundary, allowlisted action ordering `(tick, sequence)`, SHA-256 state hash, zero-idle `rAF` scheduler
- `src/scene/` — synthetic `100 mm` folding-leaf fixture, declared-precision / integer-sample conflict checks, data-only sled boundary regression
- `src/render/` — lazy-loaded Three.js `0.174.0` WebGL2 renderer + explicit Technical/CPU 2D fallback & context-loss recovery
- `src/ui/` — hybrid DOM shell (native controls, inspector, polite status, labelled `role="img"` canvas)
- `src/semantic/` — semantic tree snapshot (DOM bounds + observed focus; projected 3D scene bounds separate)
- `src/control/` — DOM-only cost floor page (H5 baseline, zero WebGL/Three.js)
- `src/cli/` — zero-dependency Python stdlib loopback CDP client, M0 preflight, Arm A H2/H3/H7 harness
- `vendor/` — pinned Three.js `0.174.0` (`706,853 B`, MIT, SHA-256 verified in `vendor/VENDOR.md`)
- `scripts/lab.sh` — local offline Python stdlib HTTP server (`127.0.0.1`, strict CSP)
- `scripts/test.sh` — Bun H1 runtime tests, vendor SHA-256 / zero-CDN checks, Python CLI checks, and Arm A browser suite (when `ENGINE_PATTERN_BROWSER` is set)
- `eval/bench.py` & `eval/evaluate.sh` — H5 interleaved paired benchmark and objective evaluation gate
- `docs/` — OKF v0.3 documentation bundle (`architecture.md`, `plan.md`, `browser-preflight.md`, `adr-plugins.md`, `findings.md`)

## Quick start

```bash
# Serve locally (offline, strict CSP)
./scripts/lab.sh

# Run offline H1 pure-runtime and static checks
bash scripts/test.sh

# Run full evaluation (requires ENGINE_PATTERN_BROWSER pointing to a sandboxed Chromium)
ENGINE_PATTERN_BROWSER=/path/to/chrome-headless-shell bash eval/evaluate.sh
```
