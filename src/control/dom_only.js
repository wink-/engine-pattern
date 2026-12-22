/**
 * H5 DOM-only cost floor: same pure runtime & controls, zero WebGL / zero Three.js.
 * Used as a cost floor only, NOT a same-work 3D rendering speed comparison.
 */

import {
  DEFAULT_CONFLICT_REPORT,
  PROGRESS_MAX,
  UNITS_PER_SLIDER,
  computeFixtureGeometry,
  evaluateConflictReport,
} from "../scene/table.js";
import { createInitialState, hashState } from "../runtime/state.js";
import { createRuntime } from "../runtime/engine.js";

const els = {
  partSelect: document.getElementById("ctrl-part"),
  playBtn: document.getElementById("ctrl-play"),
  speedSelect: document.getElementById("ctrl-speed"),
  scrubber: document.getElementById("ctrl-scrubber"),
  camIsoBtn: document.getElementById("ctrl-cam-iso"),
  camSideBtn: document.getElementById("ctrl-cam-side"),
  inspectorSelection: document.getElementById("inspector-selection"),
  inspectorPose: document.getElementById("inspector-pose"),
  conflictStatus: document.getElementById("conflict-status"),
};

function projectDom(state, geometry, conflicts) {
  const sliderVal = Math.round(state.progress / UNITS_PER_SLIDER);
  const angleText = `${geometry.angleDeg.toFixed(1)} deg`;
  els.partSelect.value = state.selection || "";
  els.playBtn.textContent = state.playing ? "Pause" : "Play";
  els.playBtn.setAttribute("aria-pressed", String(state.playing));
  els.speedSelect.value = String(state.speed);
  els.scrubber.value = String(sliderVal);
  els.scrubber.setAttribute("aria-valuetext", `${angleText} (slider ${sliderVal} of 1000)`);
  els.camIsoBtn.setAttribute("aria-pressed", String(state.cameraPreset === "iso"));
  els.camSideBtn.setAttribute("aria-pressed", String(state.cameraPreset === "side"));
  els.inspectorSelection.textContent = state.selection ? `Selection: ${state.selection}` : "Selection: none";
  els.inspectorPose.textContent =
    `Angle: ${angleText} | Progress: ${state.progress} / ${PROGRESS_MAX} ` +
    `(${geometry.normalized.toFixed(6)}) | Tip: (${geometry.tipMm.x.toFixed(2)}, ${geometry.tipMm.y.toFixed(2)}) mm`;
  const active = conflicts.activeConflictIds.length > 0;
  els.conflictStatus.textContent = active
    ? `Conflict: ${conflicts.activeConflictIds.join(", ")}`
    : "Status: Clear — no active synthetic conflict";
  els.conflictStatus.className = active ? "conflict-active" : "conflict-ok";
}

const runtime = createRuntime(createInitialState(), {
  conflictReport: DEFAULT_CONFLICT_REPORT,
  onRender: projectDom,
});

runtime.renderNow();

window.__ENGINE__ = Object.freeze({
  ready: true,
  getRendererMode: () => "dom-only",
  getState: () => runtime.getState(),
  getStateHash: () => runtime.getStateHash(),
  getRenderCount: () => runtime.getRenderCount(),
  runPerfTrace: (frames = 300) =>
    new Promise((resolve) => {
      const intervals = [];
      runtime.dispatch({ type: "set_progress", progress: 0 });
      runtime.dispatch({ type: "set_speed", speed: 1 });
      runtime.dispatch({ type: "set_direction", direction: 1 });
      runtime.dispatch({ type: "set_playing", playing: true });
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
        } else if (runtime.getState().progress <= 0) {
          runtime.dispatch({ type: "set_direction", direction: 1 });
          runtime.dispatch({ type: "set_playing", playing: true });
        }
        runtime.stepTicks(1);
        count++;
        if (count < frames) {
          window.requestAnimationFrame(tick);
        } else {
          runtime.dispatch({ type: "set_playing", playing: false });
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
