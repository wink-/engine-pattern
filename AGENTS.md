# Project Agent Instructions — engine-pattern

This file covers project-specific instructions for **engine-pattern**.

- Owner: Oracle
- Target: oracle-lab
- Lifecycle stage lives in `PROJECT.md` (`x-lab-stage`) and the lab registry.

## Work rules

- Keep `PROJECT.md`, `docs/index.md`, and `docs/log.md` current.
- `eval/evaluate.sh` is the proof gate. Do not claim readiness without running
  it and recording the result under `eval/results/`.
- Never store secrets in this repository or `deploy/`.
- Promote only with `~/lab/bin/lab promote engine-pattern <version>`; do not deploy
  from Oracle.

## Verification

```bash
~/lab/bin/lab eval engine-pattern
~/lab/bin/lab validate docs
```
