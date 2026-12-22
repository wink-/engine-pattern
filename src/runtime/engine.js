/**
 * Pure deterministic reducer and rAF scheduler interface for engine-pattern (H1).
 *
 * - State transitions are pure functions of (state, validated action) and integer ticks.
 * - requestAnimationFrame is used ONLY to schedule work; when not playing and
 *   not dirty, zero frames are scheduled and zero idle redraws occur.
 */

import {
  DEFAULT_CONFLICT_REPORT,
  PROGRESS_MAX,
  computeFixtureGeometry,
  evaluateConflictReport,
  sliderToProgress,
} from "../scene/table.js";
import {
  canonicalizeState,
  extractPoseAndConflicts,
  hashState,
  orderActions,
  validateAction,
  validateState,
} from "./state.js";

export const FIXED_DT_MS = 1000 / 60;
const BASE_UNITS_PER_TICK = 100; // 270 ticks at 1x = 27,000 units = full 0..90 deg sweep

export function progressStepUnits(direction, speed) {
  return direction * Math.round(BASE_UNITS_PER_TICK * speed);
}

export function reduceAction(state, rawAction) {
  const s = validateState(state);
  const action = validateAction(rawAction);

  switch (action.type) {
    case "set_progress":
      return validateState({ ...s, progress: action.progress });
    case "set_slider":
      return validateState({ ...s, progress: sliderToProgress(action.slider) });
    case "set_playing":
      return validateState({ ...s, playing: action.playing });
    case "set_direction":
      return validateState({ ...s, direction: action.direction });
    case "set_speed":
      return validateState({ ...s, speed: action.speed });
    case "select_part":
      return validateState({ ...s, selection: action.partId });
    case "set_camera_preset":
      return validateState({ ...s, cameraPreset: action.preset });
    default:
      throw new TypeError(`unhandled action type "${String(action.type)}"`);
  }
}

/**
 * Advance exactly one fixed simulation tick.
 * Integer progress clamps cleanly at [0, PROGRESS_MAX] and stops playing on arrival.
 */
export function stepTick(state) {
  const s = validateState(state);
  const nextTick = s.tick + 1;
  if (!s.playing) {
    return validateState({ ...s, tick: nextTick });
  }
  const delta = progressStepUnits(s.direction, s.speed);
  const rawNext = s.progress + delta;
  const clamped = Math.max(0, Math.min(PROGRESS_MAX, rawNext));
  const hitEndpoint = (s.direction === 1 && clamped === PROGRESS_MAX) || (s.direction === -1 && clamped === 0);
  return validateState({
    ...s,
    tick: nextTick,
    progress: clamped,
    playing: hitEndpoint ? false : s.playing,
  });
}

/**
 * Execute an ordered (tick, sequence) trace and record canonical state & hashes
 * at every requested checkpoint (defaults to every tick 0..totalTicks).
 */
export function runTrace(
  initialState,
  rawActions = [],
  { totalTicks = 0, checkpoints = null, conflictReport = DEFAULT_CONFLICT_REPORT, conflictOptions = {} } = {},
) {
  let state = validateState(initialState);
  const ordered = orderActions(rawActions);
  const maxActionTick = ordered.reduce((m, a) => Math.max(m, a.tick), 0);
  const endTick = Math.max(totalTicks, maxActionTick);
  if (!Number.isInteger(endTick) || endTick < state.tick) {
    throw new RangeError(`endTick (${endTick}) must be an integer >= initialState.tick (${state.tick})`);
  }

  const byTick = new Map();
  for (const action of ordered) {
    if (action.tick < state.tick) {
      throw new RangeError(`action tick ${action.tick} precedes initialState.tick ${state.tick}`);
    }
    const list = byTick.get(action.tick) || [];
    list.push(action);
    byTick.set(action.tick, list);
  }

  const wanted = checkpoints ? new Set(checkpoints) : null;
  const records = [];

  const capture = () => {
    if (wanted !== null && !wanted.has(state.tick)) return;
    records.push(
      Object.freeze({
        tick: state.tick,
        state,
        canonical: canonicalizeState(state),
        stateHash: hashState(state),
        poseAndConflicts: extractPoseAndConflicts(state, conflictReport, conflictOptions),
      }),
    );
  };

  const applyForCurrentTick = () => {
    const due = byTick.get(state.tick);
    if (!due) return;
    for (const action of due) {
      state = reduceAction(state, action);
    }
  };

  applyForCurrentTick();
  capture();

  while (state.tick < endTick) {
    state = stepTick(state);
    applyForCurrentTick();
    capture();
  }

  return Object.freeze({
    finalState: state,
    finalHash: hashState(state),
    checkpoints: Object.freeze(records),
  });
}

/**
 * Minimal runtime host combining the pure reducer with an injectable rAF scheduler.
 *
 * Guarantees:
 * - rAF is used only to schedule ticks/renders when playing or dirty.
 * - Zero idle redraws: once paused or stopped at an endpoint, no further frames
 *   are scheduled and onRender is not invoked.
 * - Frame-delta batching uses fixed-step accumulation with a clamp so varying
 *   frame cadence reaches the same poses as single-tick stepping.
 */
export function createRuntime(
  initialState,
  {
    scheduleFrame = null,
    cancelFrame = null,
    onRender = null,
    conflictReport = DEFAULT_CONFLICT_REPORT,
    conflictOptions = {},
    maxFrameDeltaMs = 250,
  } = {},
) {
  let state = validateState(initialState);
  let dirty = true;
  let accumulatorMs = 0;
  let pendingHandle = null;
  let renderCount = 0;
  let lastTimestampMs = null;

  const renderNow = () => {
    if (!dirty) return false;
    dirty = false;
    renderCount++;
    if (onRender) {
      const geometry = computeFixtureGeometry(state.progress);
      const conflicts = evaluateConflictReport(state.progress, conflictReport, state.revision, conflictOptions);
      onRender(state, geometry, conflicts);
    }
    return true;
  };

  const scheduleIfNeeded = () => {
    if (pendingHandle !== null || !scheduleFrame) return;
    if (!dirty && !state.playing) return;
    pendingHandle = scheduleFrame(onFrame);
  };

  const onFrame = (timestampMs) => {
    pendingHandle = null;
    if (lastTimestampMs === null) {
      lastTimestampMs = timestampMs;
      renderNow();
      scheduleIfNeeded();
      return;
    }
    const dtMs = Math.max(0, Math.min(maxFrameDeltaMs, timestampMs - lastTimestampMs));
    lastTimestampMs = timestampMs;
    advanceByDeltaMs(dtMs);
  };

  const advanceByDeltaMs = (dtMs) => {
    if (!Number.isFinite(dtMs) || dtMs < 0) {
      throw new RangeError(`dtMs must be finite and >= 0, got ${String(dtMs)}`);
    }
    if (state.playing) {
      accumulatorMs += Math.min(dtMs, maxFrameDeltaMs);
      while (accumulatorMs >= FIXED_DT_MS - 1e-9 && state.playing) {
        accumulatorMs = Math.max(0, accumulatorMs - FIXED_DT_MS);
        state = stepTick(state);
        dirty = true;
      }
      if (!state.playing) {
        accumulatorMs = 0;
      }
    }
    renderNow();
    if (state.playing) {
      scheduleIfNeeded();
    } else {
      lastTimestampMs = null;
    }
  };

  const dispatch = (action) => {
    const next = reduceAction(state, action);
    if (canonicalizeState(next) !== canonicalizeState(state)) {
      state = next;
      dirty = true;
      if (!state.playing) {
        accumulatorMs = 0;
        lastTimestampMs = null;
      }
      scheduleIfNeeded();
    }
    return state;
  };

  const stepTicks = (count = 1) => {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`count must be a non-negative integer, got ${String(count)}`);
    }
    for (let i = 0; i < count; i++) {
      state = stepTick(state);
      dirty = true;
    }
    renderNow();
    return state;
  };

  const stop = () => {
    if (pendingHandle !== null && cancelFrame) {
      cancelFrame(pendingHandle);
    }
    pendingHandle = null;
    lastTimestampMs = null;
  };

  return Object.freeze({
    getState: () => state,
    getStateHash: () => hashState(state),
    getRenderCount: () => renderCount,
    hasPendingFrame: () => pendingHandle !== null,
    dispatch,
    stepTicks,
    advanceByDeltaMs,
    renderNow,
    stop,
  });
}
