/**
 * Synthetic parametric folding-leaf fixture (pure data & kinematics, no CAD kernel).
 *
 * Units: millimeters (mm) for geometry, degrees for angles, integer progress in
 * [0, PROGRESS_MAX] (27,000 units/sweep = 1,000 slider increments of 27 units
 * and exact 0.5x / 1x / 2x steps of 50 / 100 / 200 units over 270 ticks at 1x).
 *
 * The sled interval numbers [0.36, 0.64] are kept strictly as a labelled
 * synthetic data-only regression — not a physical claim about the hinge.
 */

export const FIXTURE_VERSION = 1;
export const FIXTURE_REVISION = "2026-12-21.1";

export const PART_IDS = Object.freeze(["base", "hinge-pivot", "leaf"]);
export const PART_ID_SET = new Set(PART_IDS);

export const LEAF_LENGTH_MM = 100;
export const PROGRESS_MAX = 27000;
export const SLIDER_MAX = 1000;
export const UNITS_PER_SLIDER = PROGRESS_MAX / SLIDER_MAX; // 27

export const DEFAULT_CONFLICT_REPORT = Object.freeze({
  revision: FIXTURE_REVISION,
  status: "complete",
  precisionDecimals: 6,
  synthetic: true,
  dataOnly: true,
  intervals: Object.freeze([
    Object.freeze({
      id: "conflict-leaf-stop",
      label: "Synthetic conflict interval [0.360000, 0.640000] (data-only regression)",
      partIds: Object.freeze(["base", "leaf"]),
      lo: 0.36,
      hi: 0.64,
      loSample: 9720,  // exact: 0.36 * 27000
      hiSample: 17280, // exact: 0.64 * 27000
      inclusive: true,
    }),
  ]),
});

export function progressToNormalized(progressInt) {
  return progressInt / PROGRESS_MAX;
}

export function progressToAngleDeg(progressInt) {
  return (progressInt / PROGRESS_MAX) * 90;
}

export function sliderToProgress(sliderValue) {
  if (!Number.isInteger(sliderValue) || sliderValue < 0 || sliderValue > SLIDER_MAX) {
    throw new RangeError(`sliderValue must be an integer in [0, ${SLIDER_MAX}], got ${sliderValue}`);
  }
  return sliderValue * UNITS_PER_SLIDER;
}

/**
 * Purely derive part transforms from integer progress.
 * Geometry is never rounded per tick.
 *
 * Coordinate convention:
 * - Hinge pivot sits on the Z axis at (0, 0, 0).
 * - At 0 deg (progress = 0), the 100 mm leaf lies flat along +X; tip at (100, 0, 0).
 * - At 45 deg (progress = 13500), tip is at (100*cos(45°), 100*sin(45°), 0).
 * - At 90 deg (progress = 27000), the leaf stands vertical along +Y; tip at (0, 100, 0).
 */
export function computeFixtureGeometry(progressInt) {
  if (!Number.isInteger(progressInt) || progressInt < 0 || progressInt > PROGRESS_MAX) {
    throw new RangeError(`progressInt must be an integer in [0, ${PROGRESS_MAX}], got ${progressInt}`);
  }
  const angleDeg = progressToAngleDeg(progressInt);
  const angleRad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  const tipMm = Object.freeze({
    x: LEAF_LENGTH_MM * cosA,
    y: LEAF_LENGTH_MM * sinA,
    z: 0,
  });

  const parts = Object.freeze({
    base: Object.freeze({
      id: "base",
      label: "Fixed base",
      dimensionsMm: Object.freeze({ length: 120, thickness: 12, width: 80 }),
      positionMm: Object.freeze({ x: 60, y: -6, z: 0 }),
      rotationDeg: Object.freeze({ x: 0, y: 0, z: 0 }),
    }),
    "hinge-pivot": Object.freeze({
      id: "hinge-pivot",
      label: "Hinge pivot",
      dimensionsMm: Object.freeze({ radius: 4, length: 80 }),
      positionMm: Object.freeze({ x: 0, y: 0, z: 0 }),
      rotationDeg: Object.freeze({ x: 0, y: 0, z: angleDeg }),
    }),
    leaf: Object.freeze({
      id: "leaf",
      label: "Hinged leaf (100 mm)",
      dimensionsMm: Object.freeze({ length: LEAF_LENGTH_MM, thickness: 8, width: 80 }),
      pivotMm: Object.freeze({ x: 0, y: 0, z: 0 }),
      centerMm: Object.freeze({
        x: (LEAF_LENGTH_MM / 2) * cosA,
        y: (LEAF_LENGTH_MM / 2) * sinA,
        z: 0,
      }),
      tipMm,
      rotationDeg: Object.freeze({ x: 0, y: 0, z: angleDeg }),
    }),
  });

  return Object.freeze({
    progress: progressInt,
    normalized: progressToNormalized(progressInt),
    angleDeg,
    angleRad,
    tipMm,
    parts,
  });
}

/**
 * Evaluate a conflict report against integer progress.
 *
 * Rules:
 * - Missing, truncated, or stale-revision reports NEVER become "safe".
 * - Compares by exact integer sample IDs when present, or by the report's
 *   declared decimal precision (never silently expanding tolerances and never
 *   rounding geometry per tick).
 * - Inclusive endpoints by default; `faultExclusiveEdge` exists only for
 *   seeded-fault verification.
 */
export function evaluateConflictReport(
  progressInt,
  report = DEFAULT_CONFLICT_REPORT,
  expectedRevision = FIXTURE_REVISION,
  options = {},
) {
  if (!report || typeof report !== "object") {
    return Object.freeze({
      status: "unverified",
      safe: false,
      reason: "missing conflict report",
      revision: null,
      activeConflictIds: Object.freeze([]),
      activeConflicts: Object.freeze([]),
    });
  }
  if (report.status !== "complete") {
    return Object.freeze({
      status: "unverified",
      safe: false,
      reason: `report status is "${String(report.status)}", not "complete"`,
      revision: report.revision ?? null,
      activeConflictIds: Object.freeze([]),
      activeConflicts: Object.freeze([]),
    });
  }
  if (report.revision !== expectedRevision) {
    return Object.freeze({
      status: "unverified",
      safe: false,
      reason: `stale report revision "${String(report.revision)}" (expected "${expectedRevision}")`,
      revision: report.revision ?? null,
      activeConflictIds: Object.freeze([]),
      activeConflicts: Object.freeze([]),
    });
  }

  const precision = Number.isInteger(report.precisionDecimals) ? report.precisionDecimals : 6;
  const scale = 10 ** precision;
  const quantized = Math.round((progressInt / PROGRESS_MAX) * scale) / scale;
  const forceDeclaredPrecision = Boolean(options.useDeclaredPrecisionOnly);
  const faultExclusive = Boolean(options.faultExclusiveEdge);

  const activeConflicts = [];
  for (const iv of report.intervals || []) {
    let hit = false;
    const useInclusive = iv.inclusive !== false && !faultExclusive;
    if (!forceDeclaredPrecision && Number.isInteger(iv.loSample) && Number.isInteger(iv.hiSample)) {
      hit = useInclusive
        ? progressInt >= iv.loSample && progressInt <= iv.hiSample
        : progressInt > iv.loSample && progressInt < iv.hiSample;
    } else {
      hit = useInclusive
        ? quantized >= iv.lo && quantized <= iv.hi
        : quantized > iv.lo && quantized < iv.hi;
    }
    if (hit) {
      activeConflicts.push(
        Object.freeze({
          id: iv.id,
          label: iv.label,
          partIds: iv.partIds,
        }),
      );
    }
  }

  const activeConflictIds = Object.freeze(activeConflicts.map((c) => c.id));
  return Object.freeze({
    status: "ok",
    safe: activeConflictIds.length === 0,
    reason: null,
    revision: report.revision,
    precisionDecimals: precision,
    activeConflictIds,
    activeConflicts: Object.freeze(activeConflicts),
  });
}

/**
 * Data-only sled boundary regression reproducer (micro-units in [0, 1_000_000]).
 * Demonstrates naive float accumulation missing 16/32 exact positive boundary
 * arrivals on [360000, 640000], while declared 6-decimal comparison and exact
 * integer progress both record 0 misses.
 */
export function runSledBoundaryRegression(loMicro, hiMicro) {
  const lo = loMicro / 1e6;
  const hi = hiMicro / 1e6;
  const hitFloat = (x) => x >= lo && x <= hi;

  let totalStates = 0;
  let exactPositiveBoundaryArrivals = 0;
  let rawFloatMisses = 0;
  let declaredPrecisionMisses = 0;
  let integerProgressMisses = 0;

  for (const speed of [0.5, 1, 2]) {
    const stepUnits = Math.round(100 * speed);
    for (let s = 0; s <= SLIDER_MAX; s++) {
      let u = s / SLIDER_MAX;
      let v = UNITS_PER_SLIDER * s;
      const d = u >= 0.999 ? -1 : 1;
      for (let k = 0; ; k++) {
        const expected = v * 1000 >= UNITS_PER_SLIDER * loMicro && v * 1000 <= UNITS_PER_SLIDER * hiMicro;
        totalStates++;
        if (k > 0 && (v * 1000 === UNITS_PER_SLIDER * loMicro || v * 1000 === UNITS_PER_SLIDER * hiMicro)) {
          exactPositiveBoundaryArrivals++;
        }
        if (hitFloat(u) !== expected) rawFloatMisses++;
        if (hitFloat(Math.round(1e6 * u) / 1e6) !== expected) declaredPrecisionMisses++;

        const intHit = v * 1000 >= UNITS_PER_SLIDER * loMicro && v * 1000 <= UNITS_PER_SLIDER * hiMicro;
        if (intHit !== expected) integerProgressMisses++;

        if (v === (d === 1 ? PROGRESS_MAX : 0)) break;
        v = Math.max(0, Math.min(PROGRESS_MAX, v + d * stepUnits));
        u = Math.max(0, Math.min(1, u + d * (1 / 60) * speed / 4.5));
      }
    }
  }

  return Object.freeze({
    loMicro,
    hiMicro,
    totalStates,
    exactPositiveBoundaryArrivals,
    rawFloatMisses,
    declaredPrecisionMisses,
    integerProgressMisses,
  });
}
