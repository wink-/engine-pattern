import { describe, expect, test } from "bun:test";
import path from "node:path";

import {
  DEFAULT_CONFLICT_REPORT,
  FIXTURE_REVISION,
  LEAF_LENGTH_MM,
  PART_IDS,
  PROGRESS_MAX,
  computeFixtureGeometry,
  evaluateConflictReport,
  runSledBoundaryRegression,
  sliderToProgress,
} from "../scene/table.js";
import {
  canonicalizeState,
  createInitialState,
  deserializeState,
  extractPoseAndConflicts,
  hashState,
  orderActions,
  serializeState,
  sha256Hex,
  validateAction,
  validateState,
} from "../runtime/state.js";
import {
  FIXED_DT_MS,
  createRuntime,
  reduceAction,
  runTrace,
  stepTick,
} from "../runtime/engine.js";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");

const CANONICAL_TRACE_ACTIONS = [
  { tick: 0, sequence: 1, type: "select_part", partId: "leaf" },
  { tick: 0, sequence: 0, type: "set_slider", slider: 310 },
  { tick: 0, sequence: 2, type: "set_speed", speed: 0.5 },
  { tick: 0, sequence: 3, type: "set_playing", playing: true },
  { tick: 27, sequence: 0, type: "set_camera_preset", preset: "side" },
  { tick: 40, sequence: 0, type: "set_playing", playing: false },
  { tick: 45, sequence: 0, type: "set_progress", progress: 17280 },
  { tick: 50, sequence: 0, type: "select_part", partId: "hinge-pivot" },
];

describe("H1 state boundary, allowlist, and SHA-256 parity", () => {
  test("pure-JS SHA-256 matches Bun.CryptoHasher across canonical states", () => {
    const samples = [
      "",
      "engine-pattern",
      canonicalizeState(createInitialState()),
      canonicalizeState(createInitialState({ tick: 27, progress: 9720, selection: "leaf", cameraPreset: "side" })),
    ];
    for (const s of samples) {
      const expected = new Bun.CryptoHasher("sha256").update(s).digest("hex");
      expect(sha256Hex(s)).toBe(expected);
    }
  });

  test("rejects derived/DOM/timing keys in model state and disallowed actions", () => {
    expect(() => validateState({ ...createInitialState(), domFocus: "btn-play" })).toThrow();
    expect(() => validateState({ ...createInitialState(), frameMs: 16.7 })).toThrow();
    expect(() => validateState({ ...createInitialState(), selection: "mesh-0" })).toThrow();
    expect(() => validateState({ ...createInitialState(), progress: 12.5 })).toThrow();

    const disallowed = [
      { type: "eval", code: "1+1" },
      { type: "navigate", url: "https://example.com" },
      { type: "save_file", path: "/tmp/x" },
      { type: "host_call", fn: "exec" },
      { type: "set_progress", progress: 999999 },
      { type: "set_progress", progress: 100, extra: true },
      { type: "select_part", partId: "unknown-part" },
      { type: "set_camera_preset", preset: "free-orbit" },
      { type: "set_speed", speed: 3 },
      { type: "set_direction", direction: 0 },
    ];
    for (const bad of disallowed) {
      expect(() => validateAction(bad)).toThrow();
    }
  });

  test("orders shuffled actions canonically by (tick, sequence)", () => {
    const shuffled = [...CANONICAL_TRACE_ACTIONS].reverse();
    const ordered = orderActions(shuffled);
    expect(ordered.map((a) => [a.tick, a.sequence, a.type])).toEqual([
      [0, 0, "set_slider"],
      [0, 1, "select_part"],
      [0, 2, "set_speed"],
      [0, 3, "set_playing"],
      [27, 0, "set_camera_preset"],
      [40, 0, "set_playing"],
      [45, 0, "set_progress"],
      [50, 0, "select_part"],
    ]);
  });

  test("5/5 fresh processes produce identical canonical state and hash at every checkpoint", () => {
    const script = `
      import { createInitialState } from "./src/runtime/state.js";
      import { runTrace } from "./src/runtime/engine.js";
      const actions = ${JSON.stringify(CANONICAL_TRACE_ACTIONS)};
      const res = runTrace(createInitialState(), actions, { totalTicks: 55 });
      console.log(JSON.stringify({
        finalHash: res.finalHash,
        checkpoints: res.checkpoints.map((c) => ({ tick: c.tick, canonical: c.canonical, hash: c.stateHash })),
      }));
    `;

    const outputs = [];
    for (let i = 0; i < 5; i++) {
      const proc = Bun.spawnSync(["bun", "-e", script], { cwd: REPO_ROOT });
      expect(proc.exitCode).toBe(0);
      outputs.push(proc.stdout.toString("utf-8").trim());
    }

    const baseline = JSON.parse(outputs[0]);
    expect(baseline.checkpoints.length).toBe(56); // ticks 0..55 inclusive
    for (let i = 1; i < 5; i++) {
      expect(outputs[i]).toBe(outputs[0]);
    }
  });
});

describe("H1 route equivalence, frame batching, and zero idle redraws", () => {
  test("direct scrub vs animated advance vs save/reload/continue agree on pose and conflict IDs", () => {
    // Route 1: Direct scrub to slider 360 (exact integer progress 9720 = 0.360000)
    const scrubbed = reduceAction(
      reduceAction(
        reduceAction(createInitialState(), { type: "set_slider", slider: 360 }),
        { type: "select_part", partId: "leaf" },
      ),
      { type: "set_camera_preset", preset: "side" },
    );

    // Route 2: Animated advance at 0.5x from slider 310 for 27 ticks (8370 + 27*50 = 9720)
    const animated = runTrace(
      createInitialState(),
      [
        { tick: 0, sequence: 0, type: "set_slider", slider: 310 },
        { tick: 0, sequence: 1, type: "set_speed", speed: 0.5 },
        { tick: 0, sequence: 2, type: "set_playing", playing: true },
        { tick: 0, sequence: 3, type: "select_part", partId: "leaf" },
        { tick: 27, sequence: 0, type: "set_camera_preset", preset: "side" },
      ],
      { totalTicks: 27 },
    ).finalState;

    // Route 3: Advance 15 ticks, serialize, deserialize into fresh state, continue 12 ticks
    const firstHalf = runTrace(
      createInitialState(),
      [
        { tick: 0, sequence: 0, type: "set_slider", slider: 310 },
        { tick: 0, sequence: 1, type: "set_speed", speed: 0.5 },
        { tick: 0, sequence: 2, type: "set_playing", playing: true },
        { tick: 0, sequence: 3, type: "select_part", partId: "leaf" },
      ],
      { totalTicks: 15 },
    ).finalState;

    const restored = deserializeState(serializeState(firstHalf));
    expect(hashState(restored)).toBe(hashState(firstHalf));

    const continued = runTrace(
      restored,
      [{ tick: 27, sequence: 0, type: "set_camera_preset", preset: "side" }],
      { totalTicks: 27 },
    ).finalState;

    // Animated and save/reload/continue share identical full canonical state & hash
    expect(hashState(continued)).toBe(hashState(animated));
    expect(canonicalizeState(continued)).toBe(canonicalizeState(animated));

    // All three routes share identical pose and conflict IDs (ignoring tick/playing/speed)
    const poseScrub = extractPoseAndConflicts(scrubbed);
    const poseAnim = extractPoseAndConflicts(animated);
    const poseCont = extractPoseAndConflicts(continued);

    expect(poseAnim).toEqual(poseScrub);
    expect(poseCont).toEqual(poseScrub);
    expect(poseScrub.progress).toBe(9720);
    expect(poseScrub.activeConflictIds).toEqual(["conflict-leaf-stop"]);
    expect(poseScrub.safe).toBe(false);
    // Confirm clock/play state legitimately differs between direct scrub and animated advance
    expect(scrubbed.tick).toBe(0);
    expect(animated.tick).toBe(27);
  });

  test("different frame batching reaches identical pose and conflict IDs", () => {
    const start = createInitialState({ progress: sliderToProgress(310), speed: 0.5, playing: true });

    const runWithDeltas = (deltas) => {
      const rt = createRuntime(start);
      for (const dt of deltas) {
        rt.advanceByDeltaMs(dt);
      }
      return rt.getState();
    };

    // 27 fixed ticks delivered as 27x1, 9x3, or irregular batches summing to 27 * FIXED_DT_MS
    const onePerFrame = runWithDeltas(Array(27).fill(FIXED_DT_MS));
    const threePerFrame = runWithDeltas(Array(9).fill(3 * FIXED_DT_MS));
    const mixedBatches = runWithDeltas([
      5 * FIXED_DT_MS,
      0.4 * FIXED_DT_MS,
      1.6 * FIXED_DT_MS,
      10 * FIXED_DT_MS,
      10 * FIXED_DT_MS,
    ]);

    expect(hashState(threePerFrame)).toBe(hashState(onePerFrame));
    expect(hashState(mixedBatches)).toBe(hashState(onePerFrame));
    expect(extractPoseAndConflicts(onePerFrame).progress).toBe(9720);
    expect(extractPoseAndConflicts(onePerFrame).activeConflictIds).toEqual(["conflict-leaf-stop"]);
  });

  test("rAF only schedules when playing or dirty and stops all idle redraws", () => {
    const scheduled = [];
    let nextId = 1;
    let renders = 0;

    const rt = createRuntime(createInitialState({ progress: PROGRESS_MAX - 100, speed: 1, playing: true }), {
      scheduleFrame: (cb) => {
        const id = nextId++;
        scheduled.push({ id, cb });
        return id;
      },
      cancelFrame: () => {},
      onRender: () => {
        renders++;
      },
    });

    // Initial render
    expect(rt.renderNow()).toBe(true);
    expect(renders).toBe(1);
    // Calling renderNow again while idle/clean does not redraw
    expect(rt.renderNow()).toBe(false);
    expect(renders).toBe(1);

    // Advance one tick -> hits PROGRESS_MAX and stops playing automatically
    rt.advanceByDeltaMs(FIXED_DT_MS);
    expect(rt.getState().progress).toBe(PROGRESS_MAX);
    expect(rt.getState().playing).toBe(false);
    expect(rt.hasPendingFrame()).toBe(false);
    expect(scheduled.length).toBe(0);
    const rendersAtStop = rt.getRenderCount();

    // Simulate 2 seconds (120 frames) of idle calls: 0 extra draws, 0 scheduled frames
    for (let i = 0; i < 120; i++) {
      rt.advanceByDeltaMs(FIXED_DT_MS);
    }
    expect(rt.getRenderCount()).toBe(rendersAtStop);
    expect(rt.hasPendingFrame()).toBe(false);
    expect(scheduled.length).toBe(0);

    // No-op dispatch (same state) does not trigger redraw or rAF
    rt.dispatch({ type: "set_playing", playing: false });
    expect(rt.hasPendingFrame()).toBe(false);
    expect(rt.renderNow()).toBe(false);
    expect(rt.getRenderCount()).toBe(rendersAtStop);

    // Actual state change marks dirty and schedules exactly one rAF
    rt.dispatch({ type: "select_part", partId: "base" });
    expect(rt.hasPendingFrame()).toBe(true);
    expect(scheduled.length).toBe(1);
  });
});

describe("H1 conflict endpoints, sled data-only regression, and independent kinematics", () => {
  test("inclusive endpoints hit, adjacent negative controls miss, and bad reports never become safe", () => {
    const lo = 9720;  // 0.360000
    const hi = 17280; // 0.640000

    for (const modeOpt of [{}, { useDeclaredPrecisionOnly: true }]) {
      // Endpoints inclusive -> conflict active
      expect(evaluateConflictReport(lo, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, modeOpt).activeConflictIds).toEqual([
        "conflict-leaf-stop",
      ]);
      expect(evaluateConflictReport(hi, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, modeOpt).activeConflictIds).toEqual([
        "conflict-leaf-stop",
      ]);
      // Adjacent negative controls -> conflict inactive
      expect(evaluateConflictReport(lo - 1, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, modeOpt).activeConflictIds).toEqual([]);
      expect(evaluateConflictReport(hi + 1, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, modeOpt).activeConflictIds).toEqual([]);
    }

    // Verify seeded exclusive-edge fault misses both inclusive endpoints (preview for H7)
    expect(
      evaluateConflictReport(lo, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, { faultExclusiveEdge: true }).activeConflictIds,
    ).toEqual([]);
    expect(
      evaluateConflictReport(hi, DEFAULT_CONFLICT_REPORT, FIXTURE_REVISION, { faultExclusiveEdge: true }).activeConflictIds,
    ).toEqual([]);

    // Stale, truncated, or missing reports NEVER become "safe"
    for (const badReport of [
      null,
      { ...DEFAULT_CONFLICT_REPORT, status: "truncated" },
      { ...DEFAULT_CONFLICT_REPORT, revision: "stale-rev" },
    ]) {
      const res = evaluateConflictReport(0, badReport, FIXTURE_REVISION);
      expect(res.status).toBe("unverified");
      expect(res.safe).toBe(false);
    }
  });

  test("sled data-only regression reproduces 16/32 raw float misses and 0 misses at declared precision & integer progress", () => {
    const primary = runSledBoundaryRegression(360000, 640000);
    expect(primary).toEqual({
      loMicro: 360000,
      hiMicro: 640000,
      totalStates: 479345,
      exactPositiveBoundaryArrivals: 32,
      rawFloatMisses: 16,
      declaredPrecisionMisses: 0,
      integerProgressMisses: 0,
    });

    const control = runSledBoundaryRegression(351111, 648889);
    expect(control).toEqual({
      loMicro: 351111,
      hiMicro: 648889,
      totalStates: 479345,
      exactPositiveBoundaryArrivals: 0,
      rawFloatMisses: 0,
      declaredPrecisionMisses: 0,
      integerProgressMisses: 0,
    });
  });

  test("independent 100 mm leaf-tip check at 0, 45, 90 deg within <= 0.01 mm (not via renderer)", () => {
    // Independent analytic reference (not computed by the scene module or any renderer)
    const expectedTips = [
      { progress: 0, deg: 0, x: 100.0, y: 0.0, z: 0.0 },
      { progress: 13500, deg: 45, x: 100.0 * Math.SQRT1_2, y: 100.0 * Math.SQRT1_2, z: 0.0 },
      { progress: 27000, deg: 90, x: 0.0, y: 100.0, z: 0.0 },
    ];

    expect(LEAF_LENGTH_MM).toBe(100);
    expect(PART_IDS).toEqual(["base", "hinge-pivot", "leaf"]);

    for (const ref of expectedTips) {
      const geom = computeFixtureGeometry(ref.progress);
      expect(geom.angleDeg).toBe(ref.deg);
      const dx = geom.tipMm.x - ref.x;
      const dy = geom.tipMm.y - ref.y;
      const dz = geom.tipMm.z - ref.z;
      const errMm = Math.hypot(dx, dy, dz);
      expect(errMm).toBeLessThanOrEqual(0.01);
      // Leaf length invariant preserved without per-tick rounding
      const radiusMm = Math.hypot(geom.tipMm.x, geom.tipMm.y, geom.tipMm.z);
      expect(Math.abs(radiusMm - 100.0)).toBeLessThanOrEqual(0.01);
    }
  });
});
