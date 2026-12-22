# engine-pattern

Browser engine-pattern pilot: is an "app as engine runtime in the browser" — deterministic loop, element/scene tree, headless snapshots/tree/scripted input, semantic accessibility, WebGL2 baseline — worth adopting in the lab, and what should cad-workshop Studio borrow?

## Status

Chartered (stage: lab). Plan and architecture have been reviewed; the browser slice awaits an approved runner and no implementation is evaluated yet.

## Layout

- `src/` — implementation (pilot app runtime, renderer, headless CLI)
- `scripts/lab.sh` — bring up the local app server
- `scripts/test.sh` — automated tests
- `eval/evaluate.sh` — evaluation entry point; logs go in `eval/results/`
- `deploy/manifest.yaml` — target definitions and health checks (no secrets)
- `docs/` — OKF v0.3 documentation bundle (`architecture.md`, `plan.md`, `findings.md`)
- `PROJECT.md` — charter, victory criteria, and evaluation plan

## Quick start

```bash
./scripts/lab.sh
~/lab/bin/lab eval engine-pattern
~/lab/bin/lab validate docs
```

Repository rules live in [`AGENTS.md`](AGENTS.md). Built and evaluated in the lab; deployed on `oracle-lab` by its target owner, not from the lab.
