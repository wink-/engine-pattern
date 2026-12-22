/**
 * Hybrid browser app entry point (DOM shell + WebGL2 Three.js / Technical 2D fallback).
 *
 * - Pure runtime (src/runtime/state.js + engine.js) is the single source of truth.
 * - DOM controls are native, visible, labelled, and mutated in place so focus
 *   is preserved across updates (selection !== focus; zero global key theft).
 * - Polite aria-live announcements fire ONLY on committed user/state-boundary
 *   events, never on every animation frame.
 */

import {
  DEFAULT_CONFLICT_REPORT,
  PROGRESS_MAX,
  UNITS_PER_SLIDER,
  computeFixtureGeometry,
  evaluateConflictReport,
} from "../scene/table.js";
import { createInitialState, hashState } from "../runtime/state.js";
import { FIXED_DT_MS, createRuntime } from "../runtime/engine.js";
import { createWebGL2Renderer } from "../render/webgl_three.js";
import { createFallback2DRenderer } from "../render/fallback.js";
import { buildSemanticTreeSnapshot } from "../semantic/tree.js";

const params = new URLSearchParams(window.location.search);
const deterministic = params.get("deterministic") === "1";
const denyGL = params.get("deny-gl") === "1";
const faultMode = params.get("fault") || "";
const faultExclusiveEdge = faultMode === "exclusive-edge";
const faultStaleLeaf = faultMode === "stale-leaf";
const faultStaleAx = faultMode === "stale-ax";

const conflictOptions = { faultExclusiveEdge };

const els = {
  rendererStatus: document.getElementById("renderer-status"),
  partSelect: document.getElementById("ctrl-part"),
  playBtn: document.getElementById("ctrl-play"),
  speedSelect: document.getElementById("ctrl-speed"),
  scrubber: document.getElementById("ctrl-scrubber"),
  scrubberAngleLabel: document.getElementById("scrubber-angle-label"),
  camIsoBtn: document.getElementById("ctrl-cam-iso"),
  camSideBtn: document.getElementById("ctrl-cam-side"),
  inspectorSelection: document.getElementById("inspector-selection"),
  inspectorPose: document.getElementById("inspector-pose"),
  conflictStatus: document.getElementById("conflict-status"),
  liveStatus: document.getElementById("live-status"),
  sceneCanvas: document.getElementById("scene-canvas"),
  fallbackCanvas: document.getElementById("fallback-canvas"),
  sceneDesc: document.getElementById("scene-desc"),
};

const webgpuStatus = typeof navigator !== "undefined" && "gpu" in navigator ? "available" : "unavailable";
const reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
const forcedColors = Boolean(window.matchMedia && window.matchMedia("(forced-colors: active)").matches);

let primaryRenderer = null;
let fallbackRenderer = null;
let activeRenderer = null;
let activeCanvas = els.sceneCanvas;
let rendererMode = "initializing";
let liveAnnouncementCount = 0;
let lastAnnouncedConflictKey = null;
let axInitialized = false;
const observedFocusSequence = [];

function announcePolite(message) {
  if (!message) return;
  els.liveStatus.textContent = message;
  liveAnnouncementCount++;
}

function setRendererBadge(mode, label, degraded) {
  rendererMode = mode;
  els.rendererStatus.textContent = label;
  els.rendererStatus.classList.toggle("degraded", Boolean(degraded));
}

function sliderFromProgress(progressInt) {
  return Math.round(progressInt / UNITS_PER_SLIDER);
}

function formatConflictText(conflicts) {
  if (conflicts.status !== "ok") {
    return `Status: Unverified (${conflicts.reason || "missing report"}) — do not treat as safe`;
  }
  if (conflicts.activeConflicts.length === 0) {
    return "Status: Clear — no active synthetic conflict";
  }
  const first = conflicts.activeConflicts[0];
  const pair = (first.partIds || []).join(" <-> ");
  return `Conflict: ${first.id} (${pair}) — ${first.label}`;
}

function projectDom(state, geometry, conflicts) {
  const sliderVal = sliderFromProgress(state.progress);
  const angleText = `${geometry.angleDeg.toFixed(1)} deg`;

  if (els.partSelect.value !== (state.selection || "")) {
    els.partSelect.value = state.selection || "";
  }
  els.playBtn.textContent = state.playing ? "Pause" : "Play";
  els.playBtn.setAttribute("aria-pressed", String(state.playing));

  if (els.speedSelect.value !== String(state.speed)) {
    els.speedSelect.value = String(state.speed);
  }
  if (els.scrubber.value !== String(sliderVal)) {
    els.scrubber.value = String(sliderVal);
  }

  // H7 seeded fault 3: stale accessible name/value on scrubber
  if (!faultStaleAx || !axInitialized) {
    els.scrubber.setAttribute("aria-valuetext", `${angleText} (slider ${sliderVal} of 1000)`);
    if (els.scrubberAngleLabel) {
      els.scrubberAngleLabel.textContent = angleText;
    }
    axInitialized = true;
  }

  els.camIsoBtn.setAttribute("aria-pressed", String(state.cameraPreset === "iso"));
  els.camSideBtn.setAttribute("aria-pressed", String(state.cameraPreset === "side"));

  if (state.selection) {
    const part = geometry.parts[state.selection];
    els.inspectorSelection.textContent = `Selection: ${part.label} [${part.id}]`;
  } else {
    els.inspectorSelection.textContent = "Selection: none";
  }

  els.inspectorPose.textContent =
    `Angle: ${angleText} | Progress: ${state.progress} / ${PROGRESS_MAX} ` +
    `(${geometry.normalized.toFixed(6)}) | Tip: (${geometry.tipMm.x.toFixed(2)}, ${geometry.tipMm.y.toFixed(2)}) mm`;

  const conflictText = formatConflictText(conflicts);
  els.conflictStatus.textContent = conflictText;
  const hasConflict = conflicts.status !== "ok" || conflicts.activeConflictIds.length > 0;
  els.conflictStatus.className = hasConflict ? "conflict-active" : "conflict-ok";

  els.sceneDesc.textContent =
    `Synthetic folding-leaf assembly (${rendererMode}, ${state.cameraPreset} view): ` +
    `100 mm hinged leaf at ${angleText}; selection: ${state.selection || "none"}. ${conflictText}.`;

  // Announce conflict entry/exit politely on transition, never spamming every animation frame.
  const conflictKey = conflicts.status === "ok" ? conflicts.activeConflictIds.join(",") : `unverified:${conflicts.reason}`;
  if (lastAnnouncedConflictKey !== null && conflictKey !== lastAnnouncedConflictKey) {
    announcePolite(conflictText);
  }
  lastAnnouncedConflictKey = conflictKey;
}

const runtime = createRuntime(createInitialState(), {
  scheduleFrame: deterministic ? null : (cb) => window.requestAnimationFrame(cb),
  cancelFrame: deterministic ? null : (id) => window.cancelAnimationFrame(id),
  conflictReport: DEFAULT_CONFLICT_REPORT,
  conflictOptions,
  onRender: (state, geometry, conflicts) => {
    projectDom(state, geometry, conflicts);
    if (activeRenderer) {
      activeRenderer.render(state, geometry, conflicts);
    }
  },
});

function renderCurrent() {
  const state = runtime.getState();
  const geometry = computeFixtureGeometry(state.progress);
  const conflicts = evaluateConflictReport(state.progress, DEFAULT_CONFLICT_REPORT, state.revision, conflictOptions);
  projectDom(state, geometry, conflicts);
  if (activeRenderer) {
    activeRenderer.render(state, geometry, conflicts);
  }
}

function engageFallback(reasonLabel) {
  if (!fallbackRenderer) {
    // If WebGL2 was never bound to sceneCanvas, use sceneCanvas directly;
    // if WebGL2 already owns sceneCanvas (context loss), use dedicated fallbackCanvas.
    if (primaryRenderer) {
      els.sceneCanvas.hidden = true;
      els.fallbackCanvas.hidden = false;
      activeCanvas = els.fallbackCanvas;
      fallbackRenderer = createFallback2DRenderer(els.fallbackCanvas, { faultStaleLeaf });
    } else {
      els.fallbackCanvas.hidden = true;
      els.sceneCanvas.hidden = false;
      activeCanvas = els.sceneCanvas;
      fallbackRenderer = createFallback2DRenderer(els.sceneCanvas, { faultStaleLeaf });
    }
  } else if (primaryRenderer) {
    els.sceneCanvas.hidden = true;
    els.fallbackCanvas.hidden = false;
    activeCanvas = els.fallbackCanvas;
  }
  activeRenderer = fallbackRenderer;
  setRendererBadge("fallback-2d", `Renderer: Technical/CPU 2D Fallback (${reasonLabel}) | WebGPU: ${webgpuStatus}`, true);
  renderCurrent();
  announcePolite(`Switched to Technical 2D fallback: ${reasonLabel}`);
}

function restorePrimaryWebGL2() {
  if (!primaryRenderer) return;
  els.fallbackCanvas.hidden = true;
  els.sceneCanvas.hidden = false;
  activeCanvas = els.sceneCanvas;
  activeRenderer = primaryRenderer;
  setRendererBadge("webgl2", `Renderer: WebGL2 (Three.js 0.174.0) | WebGPU: ${webgpuStatus}`, false);
  renderCurrent();
  announcePolite("WebGL2 renderer restored");
}

// Track focus transitions cleanly without interfering with native focus behavior.
document.addEventListener(
  "focusin",
  (event) => {
    const id = event.target && event.target.id ? event.target.id : null;
    if (id) observedFocusSequence.push(id);
  },
  true,
);

// Wire native DOM controls -> validated pure runtime actions.
els.partSelect.addEventListener("change", () => {
  const partId = els.partSelect.value || null;
  runtime.dispatch({ type: "select_part", partId });
  runtime.renderNow();
  announcePolite(partId ? `Selected ${partId}` : "Selection cleared");
});

els.playBtn.addEventListener("click", () => {
  const nextPlaying = !runtime.getState().playing;
  runtime.dispatch({ type: "set_playing", playing: nextPlaying });
  runtime.renderNow();
  announcePolite(nextPlaying ? "Playback started" : "Playback paused");
});

els.speedSelect.addEventListener("change", () => {
  const speed = Number(els.speedSelect.value);
  runtime.dispatch({ type: "set_speed", speed });
  runtime.renderNow();
  announcePolite(`Playback speed ${speed}x`);
});

els.scrubber.addEventListener("input", () => {
  const slider = Number.parseInt(els.scrubber.value, 10);
  if (Number.isInteger(slider)) {
    runtime.dispatch({ type: "set_slider", slider });
    runtime.renderNow();
  }
});

els.scrubber.addEventListener("change", () => {
  const geom = computeFixtureGeometry(runtime.getState().progress);
  announcePolite(`Fold angle set to ${geom.angleDeg.toFixed(1)} deg`);
});

els.camIsoBtn.addEventListener("click", () => {
  runtime.dispatch({ type: "set_camera_preset", preset: "iso" });
  runtime.renderNow();
  announcePolite("Camera preset Iso View");
});

els.camSideBtn.addEventListener("click", () => {
  runtime.dispatch({ type: "set_camera_preset", preset: "side" });
  runtime.renderNow();
  announcePolite("Camera preset Side View");
});

// Pointer picking on active canvas updates selection without stealing keyboard focus.
function handleCanvasPointerDown(event) {
  if (!activeRenderer) return;
  const picked = activeRenderer.pickPartAt(event.clientX, event.clientY);
  runtime.dispatch({ type: "select_part", partId: picked });
  runtime.renderNow();
  announcePolite(picked ? `Picked ${picked}` : "Scene selection cleared");
}

els.sceneCanvas.addEventListener("pointerdown", handleCanvasPointerDown);
els.fallbackCanvas.addEventListener("pointerdown", handleCanvasPointerDown);

window.addEventListener("resize", () => {
  renderCurrent();
});

async function init() {
  if (!denyGL) {
    try {
      primaryRenderer = await createWebGL2Renderer(els.sceneCanvas, {
        deterministic,
        faultStaleLeaf,
        onContextLost: () => engageFallback("WebGL context lost"),
        onContextRestored: () => restorePrimaryWebGL2(),
      });
    } catch (_err) {
      primaryRenderer = null;
    }
  }

  if (primaryRenderer) {
    activeRenderer = primaryRenderer;
    activeCanvas = els.sceneCanvas;
    setRendererBadge("webgl2", `Renderer: WebGL2 (Three.js 0.174.0) | WebGPU: ${webgpuStatus}`, false);
    runtime.renderNow();
  } else {
    engageFallback(denyGL ? "WebGL2 denied by test switch" : "WebGL2 unavailable");
  }

  // Expose bounded test/benchmark bridge (read-only + direct pose hook; zero eval).
  window.__ENGINE__ = Object.freeze({
    ready: true,
    deterministic,
    faultMode,
    reducedMotion,
    forcedColors,
    webgpuStatus,
    getRendererMode: () => rendererMode,
    getWebGLInfo: () => (primaryRenderer ? primaryRenderer.webglInfo : null),
    getState: () => runtime.getState(),
    getStateHash: () => runtime.getStateHash(),
    getGeometry: () => computeFixtureGeometry(runtime.getState().progress),
    getConflicts: () =>
      evaluateConflictReport(runtime.getState().progress, DEFAULT_CONFLICT_REPORT, runtime.getState().revision, conflictOptions),
    getRenderCount: () => runtime.getRenderCount(),
    getLiveAnnouncementCount: () => liveAnnouncementCount,
    getActiveCanvasRect: () => {
      const r = activeCanvas.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    },
    getTreeSnapshot: () => {
      const state = runtime.getState();
      const geometry = computeFixtureGeometry(state.progress);
      const conflicts = evaluateConflictReport(state.progress, DEFAULT_CONFLICT_REPORT, state.revision, conflictOptions);
      return buildSemanticTreeSnapshot({
        state,
        stateHash: runtime.getStateHash(),
        geometry,
        conflicts,
        rendererMode,
        webgpuStatus,
        observedFocusSequence,
        projectedSceneBounds: activeRenderer ? activeRenderer.getProjectedPartBounds() : {},
      });
    },
    setDirectPose: ({ progress, slider, selection, cameraPreset, speed, direction, playing } = {}) => {
      if (slider !== undefined) runtime.dispatch({ type: "set_slider", slider });
      if (progress !== undefined) runtime.dispatch({ type: "set_progress", progress });
      if (selection !== undefined) runtime.dispatch({ type: "select_part", partId: selection });
      if (cameraPreset !== undefined) runtime.dispatch({ type: "set_camera_preset", preset: cameraPreset });
      if (speed !== undefined) runtime.dispatch({ type: "set_speed", speed });
      if (direction !== undefined) runtime.dispatch({ type: "set_direction", direction });
      if (playing !== undefined) runtime.dispatch({ type: "set_playing", playing });
      runtime.renderNow();
      return runtime.getState();
    },
    stepTicks: (n = 1) => runtime.stepTicks(n),
    renderNow: () => {
      renderCurrent();
      return runtime.getRenderCount();
    },
    triggerContextLoss: () => (primaryRenderer ? primaryRenderer.triggerContextLoss() : false),
    triggerContextRestore: () => (primaryRenderer ? primaryRenderer.triggerContextRestore() : false),
    // H5 benchmark helper: run N moving frames timed strictly via rAF without AX/readback.
    runPerfTrace: (frames = 300) =>
      new Promise((resolve) => {
        runtime.stop();
        const intervals = [];
        runtime.dispatch({ type: "set_progress", progress: 0 });
        runtime.dispatch({ type: "set_speed", speed: 1 });
        runtime.dispatch({ type: "set_direction", direction: 1 });
        runtime.dispatch({ type: "set_playing", playing: true });
        runtime.stop();
        runtime.renderNow();

        let count = 0;
        let last = performance.now();
        const t0 = last;

        function tick(now) {
          intervals.push(now - last);
          last = now;
          if (runtime.getState().progress >= PROGRESS_MAX) {
            runtime.dispatch({ type: "set_direction", direction: -1 });
            runtime.dispatch({ type: "set_playing", playing: true });
            runtime.stop();
          } else if (runtime.getState().progress <= 0) {
            runtime.dispatch({ type: "set_direction", direction: 1 });
            runtime.dispatch({ type: "set_playing", playing: true });
            runtime.stop();
          }
          runtime.stepTicks(1);
          count++;
          if (count < frames) {
            window.requestAnimationFrame(tick);
          } else {
            runtime.dispatch({ type: "set_playing", playing: false });
            runtime.stop();
            runtime.renderNow();
            resolve({
              frames: count,
              totalMs: now - t0,
              intervalsMs: intervals,
              finalHash: hashState(runtime.getState()),
              renderCount: runtime.getRenderCount(),
            });
          }
        }
        window.requestAnimationFrame(tick);
      }),
  });
}

init();
