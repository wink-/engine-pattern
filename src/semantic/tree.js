/**
 * Unified semantic tree builder (DOM is the mirror; projected scene bounds kept separate).
 *
 * Joins stable control/status IDs to live DOM bounds in CSS pixels and observed
 * focus state, while keeping projected 3D scene part bounds in a separate field.
 * The Python CDP harness joins this snapshot with independent Chromium AX tree
 * roles/names/values/states from Accessibility.getFullAXTree.
 */

export const SEMANTIC_CONTROL_IDS = Object.freeze([
  "ctrl-part",
  "ctrl-play",
  "ctrl-scrubber",
  "ctrl-speed",
  "ctrl-cam-iso",
  "ctrl-cam-side",
]);

export const SEMANTIC_READOUT_IDS = Object.freeze([
  "renderer-status",
  "inspector-selection",
  "inspector-pose",
  "conflict-status",
  "live-status",
  "scene-canvas",
]);

function rectInCssPx(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
  };
}

function readDomNode(id, activeId) {
  const el = document.getElementById(id);
  if (!el) return null;
  const tag = el.tagName.toLowerCase();
  const explicitRole = el.getAttribute("role");
  let value = null;
  if (tag === "input" || tag === "select") {
    value = el.value;
  } else {
    value = (el.textContent || "").trim();
  }
  return {
    id,
    tag,
    role_attr: explicitRole,
    aria_label: el.getAttribute("aria-label"),
    aria_valuetext: el.getAttribute("aria-valuetext"),
    aria_pressed: el.getAttribute("aria-pressed"),
    aria_describedby: el.getAttribute("aria-describedby"),
    aria_live: el.getAttribute("aria-live"),
    tabindex: el.getAttribute("tabindex"),
    disabled: Boolean(el.disabled),
    focused: activeId === id,
    value,
    bounds_css_px: rectInCssPx(el),
  };
}

export function buildSemanticTreeSnapshot({
  state,
  stateHash,
  geometry,
  conflicts,
  rendererMode,
  webgpuStatus,
  observedFocusSequence = [],
  projectedSceneBounds = {},
}) {
  const activeId = document.activeElement ? document.activeElement.id || null : null;
  const controls = SEMANTIC_CONTROL_IDS.map((id) => readDomNode(id, activeId)).filter(Boolean);
  const readouts = SEMANTIC_READOUT_IDS.map((id) => readDomNode(id, activeId)).filter(Boolean);

  return {
    schema_version: 1,
    tick: state.tick,
    state_hash: stateHash,
    renderer: rendererMode,
    webgpu: webgpuStatus,
    viewport_css_px: {
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
    },
    active_focus_id: activeId,
    observed_focus_sequence: [...observedFocusSequence],
    model: {
      progress: state.progress,
      angle_deg: geometry.angleDeg,
      selection: state.selection,
      camera_preset: state.cameraPreset,
      playing: state.playing,
      speed: state.speed,
      conflict_status: conflicts.status,
      safe: conflicts.safe,
      active_conflict_ids: [...conflicts.activeConflictIds],
    },
    dom_controls: controls,
    dom_readouts: readouts,
    // Projected 3D scene bounds kept explicitly separate from DOM control bounds.
    projected_scene_bounds_css_px: projectedSceneBounds,
  };
}
