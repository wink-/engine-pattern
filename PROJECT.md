---
type: Project
title: "engine-pattern"
description: "Bounded browser replay/accessibility experiment: does a versioned trace + join of report, pose and accessible state catch failures ordinary browser tests miss? No new UI engine."
tags: [project, browser, webgl2, accessibility, determinism, replay]
x-lab-owner: "Oracle"
x-lab-stage: lab
x-lab-target: "oracle-lab"
x-lab-victory: "A bounded synthetic hybrid browser fixture and A-vs-B decision test show whether saved replay/checkpoint/tree-join catches (3/3 seeded faults, 0/5 false alarms) a real disagreement among reported conflict, rendered pose and accessible state that ordinary browser tests miss; no new UI engine, Rust/Rune, WebGPU or plugin code is built unless a measured gap justifies it"
x-lab-created: "2026-12-21T21:47:51Z"
x-lab-updated: "2026-12-21T22:10:00Z"
---

# engine-pattern

Bounded browser replay/accessibility experiment: after review, this project tests one cheap question instead of building a new UI engine — can a saved interaction prove that the checked motion report, the rendered pose and the accessible controls agree after a fresh load, and does a versioned replay/restore/tree-join catch a failure that ordinary browser tests miss?

## Purpose

The trigger was Anomaly's Rune/opencode-rune single-WebGPU-canvas app; the architecture review (2026-12-21) changed the call:

- Public `cad-workshop` `main` already has vendored Three.js 0.174, fixed-step motion, a CDP capture helper and repeated-PNG/WebM tests; Rune's own pinned web shell uses DOM forms and a DOM accessibility mirror. Rebuilding a UI engine here would mostly duplicate existing pieces.
- The cheapest real question is a **bounded replay/decision experiment** on a small synthetic hybrid fixture (native DOM controls + WebGL2 scene), with a data-only floating-point boundary regression inspired by a cad-workshop motion slider edge (reproducible can still be wrong: at 0.5×, `.310` + 27 ticks gives `.3599999999999993`, slider shows 360, inclusive `.36` conflict missed; 16/32 exact positive boundary arrivals missed in a Bun arithmetic fixture).
- Keep native DOM editing and accessibility; borrow stable identities, inspectable frames, replay and headless parity from the engine world; adopt only what catches a failure our current tools miss.

The fixture is synthetic and domain-neutral: `cad-workshop` Studio is the first reference adopter, not the boundary of the pattern. The same state boundary, DOM mirror/AX checks, deterministic capture and cost floor apply to any browser app with a canvas or animated surface; adopters bring their own scene/state adapter.

## Scope (per architecture review, amended 2026-12-21)

One implementation day cap after browser preflight. Synthetic fixture only: fixed base, hinged leaf, pivot, two camera presets, part selector, play/pause, scrubber, inspector, and a **labelled synthetic** conflict interval. The sled numbers stay a data-only regression, not physical claims about a hinge. No kernel, exports, free orbit, native shell or shared framework.

- **H0 — Browser preflight first (≤30 min).** With an approved pinned checksummed user-space browser (sandboxed, no host changes), require successful WebGL2 context, known two-color draw/readback, composited screenshot, and browser accessibility (AX) tree in 3/3 fresh launches. Log flags, versions, renderer, viewport, exceptions; separate unforced from explicit ANGLE/SwiftShader runs. A skip is not green; if blocked, report unverified and use an approved runner or stop the graphics lane.
- **H1 — Smallest state boundary.** Native events → validated actions ordered by `(tick, sequence)` → pure view state → DOM + scene projections. Version fixture/revision; stable part IDs; integer progress; playing, direction, speed, selection, camera preset; derive transforms; keep DOM focus, pixels and timings outside the model hash; animation frames schedule only, stop idle redraws. Test direct scrub vs advance vs save/reload/continue, different frame batching, endpoints and both neighbours; exact canonical state per identical trace at every checkpoint (5/5 fresh runs). Different routes to one pose compare pose and conflict IDs, not clock/play state. Check a 100 mm leaf tip independently at 0°, 45°, 90° (≤0.01 mm model error), not via the renderer.
- **H2 — Compare A vs B, not two apps.** A = same hybrid app, ordinary browser input, AX/screenshot assertions and a direct pose hook; allow the cheap precision fix (compare by the report's declared precision or sample IDs, explicit inclusive endpoints and adjacent negative controls; never round geometry each tick or silently expand collision tolerances) and replay from start/reload. B adds only a versioned bounded JSON `script`, checkpoint restore and joined `tree`/`snap` at a committed revision. Drive real browser keys and pointer coordinates, not just setters; replay separate from hit testing. Freeze time, wait for local fonts/assets, explicit render completion and paint; capture whole UI plus scene crop. Pin browser, backend, fonts, viewport, DPR, locale, AA and color settings. Hash canonical state, decoded RGBA and PNG bytes separately; exact reference-crop RGBA on the pinned path; retain the two-run PNG check; across machines compare landmarks (≤2 CSS px on fixture) and semantic facts, not byte identity; a blank or frozen frame must fail.
- **H3 — DOM is the mirror.** One visible labelled native control per action: part select linked by ID to canvas picks, range with useful angle text, named buttons, textual selection and conflict pair. Canvas is a labelled illustration with equivalent controls and description — not a duplicate tab stop or `role=application`. Preserve focus across patches; selection ≠ focus; no global key theft. Use `aria-valuetext` with units and a polite status for committed changes, not a live update every animation frame. `tree` joins stable IDs to live bounds in CSS px, observed focus sequence, and independent browser AX roles/names/values/states; projected scene bounds separate. Test Tab and reverse, arrows, Enter/Space, pointer parity after resize/DPR change, visible unobscured focus, 200% zoom, forced colors, reduced motion. Require all tasks, zero traps/duplicates/lost focus or color-only warnings. Deny GL and force context loss: retain usable controls/status/pose, restore resources or clearly degrade, never silently pass a fallback as WebGL. Before adoption, one real keyboard + screen-reader walkthrough; automated AX is not WCAG certification.
- **H4 — WebGL2 baseline; keep Technical/CPU.** Preserve the Technical viewer and CPU fallback. Three.js pinned 0.174.0 as local ES modules with license/checksums (lazy core+module, 706,853 bytes per manifest), no duplicate copy, no production Node/build/CDN. Plain GL for preflight only. Defer WebGPU (test actual target, secure context, adapter/device failure and loss — not a browser name).
- **H5 — Cost and overhead (amended).** Drop the full-canvas comparator explicitly; a DOM-only control page is a cost floor, not a same-work speed comparison. Measure A vs B (recording off): ≥10 interleaved paired fresh runs, warmed traces ≥300 moving frames per arm; raw samples, paired medians/spread, frame p95, launch vs ready vs warm snap, process-tree memory, local bytes; time separately from AX/readback. Proposed overhead caps for B recording off vs A: median ready +max(50 ms,10%), p95 interval +max(2 ms,10%), zero extra idle draws over 2 s. Software SwiftShader numbers are CI cost, not user FPS; repeat noisy results; inconclusive ≠ win.
- **H6 — Plugins: ADR only.** First-party modules are trusted code; replay is data. Use only allowlisted fixture actions, no eval, arbitrary URL, save or generic host calls. Keep the driver test-only, loopback, isolated from personal sessions; never log raw typing or session URLs. WASM imports need authority controls too. Psychoscript limits ambient I/O, not dangerous host grants or every resource stall; snapshots are code-equivalent. Revisit only for a real third-party need, with narrow validated capabilities, isolated termination, quotas and no ambient Studio credentials or write access.
- **H7 — Decision test.** Test A first. Seed three independent faults: exclusive interval edge, stale rendered leaf on reaching the restored pose, stale accessible name/value. Require 3/3 detected with first bad checkpoint and affected ID, 0/5 false alarms on clean runs. If A meets that bar, stop before building B (keep A and regression fixtures). Keep B only if it meets the bar and localizes at least one failure A cannot under equal inputs/checks, without duplicating business logic. Revisit a canvas shell only if target-device profiling implicates DOM after normal optimization and a parity prototype removes that bottleneck without losing input/accessibility.

## Victory criteria

- Preflight evidence: pinned sandboxed browser launches, WebGL2 context + two-color readback, composited screenshot, and browser AX tree in 3/3 fresh launches with versions/flags/renderer logged (or an explicit documented block with next path).
- Fixture + hybrid app: synthetic folding-leaf fixture with native DOM controls, WebGL2 scene, labelled conflict interval, inspector, and the precision boundary regression (sled numbers data-only); `scripts/lab.sh` serves it locally offline; Technical/CPU fallback retained.
- State boundary: exact canonical state per identical trace at every checkpoint 5/5 fresh runs; scrub vs advance vs save/reload/continue match where specified; independent 100 mm leaf-tip check within 0.01 mm at 0/45/90°.
- A vs B: deterministic capture checks (state hash, decoded RGBA, PNG bytes separately; blank/frozen fails; two-run PNG check on pinned path); seeded-fault decision test result (A 3/3 first bad checkpoint + affected ID, 0/5 false alarms; B only if it adds a failure A cannot localize). If A meets the bar, B is not built.
- Accessibility: DOM-is-the-mirror checks pass (keyboard/pointer parity, focus order/traps, resize/DPR/200% zoom/forced colors/reduced motion, GL denial/context-loss behavior, AX tree join, `aria-valuetext`/polite status); gaps vs native DOM and automated-AX-vs-WCAG limits documented.
- Cost: H5 benchmark table with raw samples, paired medians/spread, caps; SwiftShader caveats stated; no full-canvas comparator.
- `docs/adr-plugins.md` ADR only; `docs/findings.md` gives the decision-grade recommendation (what to adopt in cad-workshop Studio, if anything; what not to do).
- `scripts/test.sh` and `eval/evaluate.sh` pass; results recorded via `~/lab/bin/lab eval engine-pattern`; `~/lab/bin/lab validate docs` clean.

## Non-goals

- **No new UI engine or framework.** No custom typography, layout, IME, clipboard, selection or second focus system; no full-canvas shell/comparator.
- No Rust/Rune dependency, no custom shader engine; Rust/Rune/WebGPU/plugin code deferred.
- No cad-workshop edits or Studio delays in this project; findings/recommendations only.
- No native/TUI packaging, no CAD kernel, no Blender replacement, no manufacturing exports.
- Not rewriting cad-workshop, sibling projects, or any work application here.
- No production deployment; no external CDN, analytics or runtime network at app runtime (loopback test driver only).
- Not claiming screen-reader certification from automated AX checks.

## Evaluation plan

- Objective checks: `scripts/test.sh` and `eval/evaluate.sh` gate preflight, state determinism, A tests, seeded faults, accessibility/DOM mirror checks, capture hashes and benchmark sanity.
- Judgment rubric: `eval/criteria.md` scores evidence quality, accessibility honesty, scope discipline and usefulness of the recommendation.
- Promotion target and deploy owner: `oracle-lab` (local demo only if ever promoted; Oracle owns local target). The primary deliverable is evidence + recommendation, recorded in `docs/findings.md`.

## Stage history

- 2026-12-21: Created and chartered for the browser engine-pattern pilot.
- 2026-12-21: Amended after architecture review: GO for one bounded replay/decision experiment; NO new UI engine; drop H5 full-canvas comparator; defer Rust/WebGPU/plugin code; H6 ADR-only. Plan revised in `docs/plan.md`.
