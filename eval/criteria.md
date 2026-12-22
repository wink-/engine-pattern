# Evaluation Criteria — engine-pattern

## Objective gate

Passing `eval/evaluate.sh` (exit 0) is required for promotion. Record the
result under `eval/results/` and in the registry via `lab eval`.

## Judgment rubric

Score each applicable criterion from 0 (poor) to 2 (strong). Record the verdict
and rationale on the promotion PR or in `docs/findings.md`.

| Criterion | Weight | Score (0-2) | Notes |
| --- | --- | --- | --- |
| Decision test & recommendation grounded in evidence | 2 | | Does H7 seeded-fault test (3/3 detected, 0/5 false alarms) justify keeping A vs adopting B, with concrete guidance for `cad-workshop` Studio? |
| Preflight, determinism, and capture honesty | 2 | | Sandboxed 3/3 M0 preflight logged (no green skips); 5/5 canonical state hashes; state/RGBA/PNG hashed separately; blank/frozen fails |
| Accessibility honesty and DOM mirror quality | 2 | | Keyboard/focus/zoom/forced-colors/reduced-motion/GL-loss + independent browser AX tested; DOM gaps & automated-AX ≠ WCAG stated plainly |
| Cost evidence and software-rendering caveats | 1 | | ≥10 interleaved pairs, ≥300 moving frames, raw samples + medians/IQR + overhead caps; DOM control is cost floor; SwiftShader = CI cost |
| Scope discipline and maintainability | 1 | | Bounded synthetic fixture within 1-day cap; no new UI engine, no full-canvas comparator, no Rust/WebGPU/plugin code; H6 ADR-only; OKF clean |

## Verdict

- [ ] Pass — ready to promote (or record findings as the deliverable)
- [ ] Needs work — return to `lab`

Reviewer:
Date:
Evidence links:
