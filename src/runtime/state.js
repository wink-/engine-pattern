/**
 * Smallest pure state boundary for engine-pattern (H1).
 *
 * - Minimal serializable model state with stable part IDs and integer progress.
 * - Derived transforms, DOM focus, pixels, and wall-clock timings stay OUTSIDE
 *   this state and its canonical model hash.
 * - Strict allowlist validation for fixture actions; no eval, URLs, save, or
 *   generic host calls.
 */

import {
  DEFAULT_CONFLICT_REPORT,
  FIXTURE_REVISION,
  FIXTURE_VERSION,
  PART_IDS,
  PART_ID_SET,
  PROGRESS_MAX,
  SLIDER_MAX,
  evaluateConflictReport,
  progressToAngleDeg,
} from "../scene/table.js";

export const ALLOWED_SPEEDS = Object.freeze([0.5, 1, 2]);
export const ALLOWED_DIRECTIONS = Object.freeze([-1, 1]);
export const ALLOWED_CAMERA_PRESETS = Object.freeze(["iso", "side"]);

export const ALLOWED_ACTION_TYPES = Object.freeze([
  "set_progress",
  "set_slider",
  "set_playing",
  "set_direction",
  "set_speed",
  "select_part",
  "set_camera_preset",
]);

const ALLOWED_ACTION_SET = new Set(ALLOWED_ACTION_TYPES);
const SPEED_SET = new Set(ALLOWED_SPEEDS);
const DIRECTION_SET = new Set(ALLOWED_DIRECTIONS);
const CAMERA_SET = new Set(ALLOWED_CAMERA_PRESETS);

const STATE_KEYS = Object.freeze([
  "fixtureVersion",
  "revision",
  "tick",
  "progress",
  "playing",
  "direction",
  "speed",
  "selection",
  "cameraPreset",
]);
const STATE_KEY_SET = new Set(STATE_KEYS);

export function createInitialState(overrides = {}) {
  const candidate = {
    fixtureVersion: FIXTURE_VERSION,
    revision: FIXTURE_REVISION,
    tick: 0,
    progress: 0,
    playing: false,
    direction: 1,
    speed: 1,
    selection: null,
    cameraPreset: "iso",
    ...overrides,
  };
  return validateState(candidate);
}

export function validateState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw new TypeError("state must be a plain object");
  }
  for (const key of Object.keys(state)) {
    if (!STATE_KEY_SET.has(key)) {
      throw new TypeError(`unexpected state key "${key}" (derived/DOM/timing data stays outside model state)`);
    }
  }
  if (state.fixtureVersion !== FIXTURE_VERSION) {
    throw new RangeError(`unsupported fixtureVersion ${String(state.fixtureVersion)}`);
  }
  if (typeof state.revision !== "string" || state.revision.length === 0) {
    throw new TypeError("revision must be a non-empty string");
  }
  if (!Number.isInteger(state.tick) || state.tick < 0) {
    throw new RangeError(`tick must be a non-negative integer, got ${String(state.tick)}`);
  }
  if (!Number.isInteger(state.progress) || state.progress < 0 || state.progress > PROGRESS_MAX) {
    throw new RangeError(`progress must be an integer in [0, ${PROGRESS_MAX}], got ${String(state.progress)}`);
  }
  if (typeof state.playing !== "boolean") {
    throw new TypeError("playing must be a boolean");
  }
  if (!DIRECTION_SET.has(state.direction)) {
    throw new RangeError(`direction must be -1 or 1, got ${String(state.direction)}`);
  }
  if (!SPEED_SET.has(state.speed)) {
    throw new RangeError(`speed must be one of 0.5, 1, 2, got ${String(state.speed)}`);
  }
  if (state.selection !== null && (typeof state.selection !== "string" || !PART_ID_SET.has(state.selection))) {
    throw new RangeError(`selection must be null or a valid part ID (${PART_IDS.join(", ")}), got ${String(state.selection)}`);
  }
  if (typeof state.cameraPreset !== "string" || !CAMERA_SET.has(state.cameraPreset)) {
    throw new RangeError(`cameraPreset must be one of ${ALLOWED_CAMERA_PRESETS.join(", ")}, got ${String(state.cameraPreset)}`);
  }

  return Object.freeze({
    fixtureVersion: state.fixtureVersion,
    revision: state.revision,
    tick: state.tick,
    progress: state.progress,
    playing: state.playing,
    direction: state.direction,
    speed: state.speed,
    selection: state.selection,
    cameraPreset: state.cameraPreset,
  });
}

export function validateAction(action) {
  if (!action || typeof action !== "object" || Array.isArray(action)) {
    throw new TypeError("action must be a plain object");
  }
  const { type, tick, sequence } = action;
  if (typeof type !== "string" || !ALLOWED_ACTION_SET.has(type)) {
    throw new TypeError(`disallowed action type "${String(type)}"`);
  }
  if (tick !== undefined && (!Number.isInteger(tick) || tick < 0)) {
    throw new RangeError(`action.tick must be a non-negative integer, got ${String(tick)}`);
  }
  if (sequence !== undefined && (!Number.isInteger(sequence) || sequence < 0)) {
    throw new RangeError(`action.sequence must be a non-negative integer, got ${String(sequence)}`);
  }

  const checkOnlyKeys = (allowed) => {
    for (const key of Object.keys(action)) {
      if (!allowed.has(key)) {
        throw new TypeError(`unexpected key "${key}" on action "${type}"`);
      }
    }
  };

  switch (type) {
    case "set_progress":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "progress"]));
      if (!Number.isInteger(action.progress) || action.progress < 0 || action.progress > PROGRESS_MAX) {
        throw new RangeError(`set_progress.progress must be an integer in [0, ${PROGRESS_MAX}]`);
      }
      break;
    case "set_slider":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "slider"]));
      if (!Number.isInteger(action.slider) || action.slider < 0 || action.slider > SLIDER_MAX) {
        throw new RangeError(`set_slider.slider must be an integer in [0, ${SLIDER_MAX}]`);
      }
      break;
    case "set_playing":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "playing"]));
      if (typeof action.playing !== "boolean") {
        throw new TypeError("set_playing.playing must be a boolean");
      }
      break;
    case "set_direction":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "direction"]));
      if (!DIRECTION_SET.has(action.direction)) {
        throw new RangeError("set_direction.direction must be -1 or 1");
      }
      break;
    case "set_speed":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "speed"]));
      if (!SPEED_SET.has(action.speed)) {
        throw new RangeError("set_speed.speed must be 0.5, 1, or 2");
      }
      break;
    case "select_part":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "partId"]));
      if (action.partId !== null && (typeof action.partId !== "string" || !PART_ID_SET.has(action.partId))) {
        throw new RangeError(`select_part.partId must be null or one of ${PART_IDS.join(", ")}`);
      }
      break;
    case "set_camera_preset":
      checkOnlyKeys(new Set(["type", "tick", "sequence", "preset"]));
      if (typeof action.preset !== "string" || !CAMERA_SET.has(action.preset)) {
        throw new RangeError(`set_camera_preset.preset must be one of ${ALLOWED_CAMERA_PRESETS.join(", ")}`);
      }
      break;
  }

  return Object.freeze({ ...action });
}

/**
 * Validate and deterministically order actions by (tick, sequence).
 */
export function orderActions(actions) {
  if (!Array.isArray(actions)) {
    throw new TypeError("actions must be an array");
  }
  return actions
    .map((raw, idx) => {
      const validated = validateAction(raw);
      if (validated.tick === undefined || validated.sequence === undefined) {
        throw new TypeError(`ordered action at index ${idx} requires integer tick and sequence`);
      }
      return { action: validated, idx };
    })
    .sort((a, b) => a.action.tick - b.action.tick || a.action.sequence - b.action.sequence || a.idx - b.idx)
    .map((entry) => entry.action);
}

/**
 * Canonical JSON representation of model state (fixed key order).
 */
export function canonicalizeState(state) {
  const s = validateState(state);
  const ordered = {};
  for (const key of STATE_KEYS) {
    ordered[key] = s[key];
  }
  return JSON.stringify(ordered);
}

export function serializeState(state) {
  return canonicalizeState(state);
}

export function deserializeState(rawJson) {
  if (typeof rawJson !== "string") {
    throw new TypeError("serialized state must be a JSON string");
  }
  return validateState(JSON.parse(rawJson));
}

/**
 * Extract pose and conflict IDs independent of tick / play / speed state
 * (for comparing different routes to the same pose).
 */
export function extractPoseAndConflicts(state, conflictReport = DEFAULT_CONFLICT_REPORT, options = {}) {
  const s = validateState(state);
  const conflicts = evaluateConflictReport(s.progress, conflictReport, s.revision, options);
  return Object.freeze({
    fixtureVersion: s.fixtureVersion,
    revision: s.revision,
    progress: s.progress,
    angleDeg: progressToAngleDeg(s.progress),
    selection: s.selection,
    cameraPreset: s.cameraPreset,
    partIds: PART_IDS,
    conflictStatus: conflicts.status,
    safe: conflicts.safe,
    activeConflictIds: conflicts.activeConflictIds,
  });
}

// ---------------------------------------------------------------------------
// Synchronous pure-JS SHA-256 (RFC 6234) — identical in Bun, Node, and browser.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

export function hashState(state) {
  return `sha256:${sha256Hex(canonicalizeState(state))}`;
}
