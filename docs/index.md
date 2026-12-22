---
okf_version: "0.3"
title: "engine-pattern documentation"
description: "Knowledge bundle for engine-pattern: architecture, plan, findings, and decision records."
---

# engine-pattern Documentation

* [Architecture](architecture.md) - System overview, implemented components, data flow, and boundaries.
* [Plan](plan.md) - Execution-ready plan (v2): M0 browser preflight, minimal hybrid fixture, H1-H7 gates, A-vs-B seeded-fault decision test, and H5 cost benchmark (completed: `STOP_AT_A`).
* [Browser Preflight](browser-preflight.md) - Pinned user-space `chrome-headless-shell` provenance, checksums, and M0 sandboxed preflight result (blocked on the lab host; verified 3/3 on GitHub Actions ubuntu-22.04 with explicit SwiftShader).
* [ADR: Plugins & Script Layer](adr-plugins.md) - H6 decision record: no plugin code or Psychoscript spike in v0; replay is allowlisted data only; revisit criteria for third-party plugins.
* [Findings](findings.md) - Decision-grade evidence (H0-H7), `STOP_AT_A` outcome, H5 cost floor table, capture boundaries, accessibility gaps, and recommendations for `cad-workshop` Studio.
* [Findings and recommendation](findings.md) - Decision-grade evidence from the bounded experiment, H0-H7 scorecard, H5 cost floor, capture boundary, accessibility gaps, and recommendations.
* [cad-workshop adoption brief](cad-workshop-adoption-brief.md) - Patch-ready write-up of the two findings worth trying in cad-workshop: declared-precision motion conflict comparison and joined state/RGBA/AX browser tests.

Change history is in [log.md](log.md).
