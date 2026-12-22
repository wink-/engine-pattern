/**
 * Explicit Technical/CPU 2D Canvas fallback renderer.
 *
 * Renders the exact same pure fixture geometry as WebGL2 in `iso` or `side`
 * camera presets, supports deterministic pointer hit-testing and projected
 * scene bounds, and NEVER pretends to be WebGL2.
 */

import { LEAF_LENGTH_MM } from "../scene/table.js";

function projectPoint(pt, preset, width, height) {
  // Center scene around (45, 30, 0) mm so 0..90 deg sweep fits comfortably.
  const cx = pt.x - 45;
  const cy = pt.y - 30;
  const cz = pt.z;
  const scale = Math.min(width, height) / 210;

  if (preset === "side") {
    return {
      x: width * 0.5 + cx * scale,
      y: height * 0.58 - cy * scale,
    };
  }
  // Isometric-style orthographic projection
  const yaw = -Math.PI / 6;
  const pitch = Math.PI / 9;
  const rx = cx * Math.cos(yaw) - cz * Math.sin(yaw);
  const rz = cx * Math.sin(yaw) + cz * Math.cos(yaw);
  const ry = cy * Math.cos(pitch) - rz * Math.sin(pitch);
  return {
    x: width * 0.5 + rx * scale,
    y: height * 0.58 - ry * scale,
  };
}

function boxCorners(minX, maxX, minY, maxY, minZ, maxZ) {
  return [
    { x: minX, y: minY, z: minZ },
    { x: maxX, y: minY, z: minZ },
    { x: maxX, y: maxY, z: minZ },
    { x: minX, y: maxY, z: minZ },
    { x: minX, y: minY, z: maxZ },
    { x: maxX, y: minY, z: maxZ },
    { x: maxX, y: maxY, z: maxZ },
    { x: minX, y: maxY, z: maxZ },
  ];
}

function leafCorners(angleRad) {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const local = boxCorners(0, LEAF_LENGTH_MM, 0, 8, -40, 40);
  return local.map((p) => ({
    x: p.x * cosA - p.y * sinA,
    y: p.x * sinA + p.y * cosA,
    z: p.z,
  }));
}

function boundsOf(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function createFallback2DRenderer(canvas, { faultStaleLeaf = false } = {}) {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D Canvas fallback context unavailable");
  }

  let lastState = null;
  let lastGeometry = null;
  let renderedLeafAngleRad = null;
  let lastPartBoxes = {};

  function computeBoxes(geometry, preset, cssW, cssH) {
    const leafAngle = faultStaleLeaf && renderedLeafAngleRad !== null ? renderedLeafAngleRad : geometry.angleRad;
    const basePts = boxCorners(0, 120, -12, 0, -40, 40).map((p) => projectPoint(p, preset, cssW, cssH));
    const pivotPts = boxCorners(-6, 6, -6, 6, -40, 40).map((p) => projectPoint(p, preset, cssW, cssH));
    const leafPts = leafCorners(leafAngle).map((p) => projectPoint(p, preset, cssW, cssH));
    return {
      base: { pts: basePts, box: boundsOf(basePts) },
      "hinge-pivot": { pts: pivotPts, box: boundsOf(pivotPts) },
      leaf: { pts: leafPts, box: boundsOf(leafPts) },
    };
  }

  function drawBox(box, fill, stroke, selected) {
    ctx.fillStyle = fill;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.lineWidth = selected ? 3 : 1.5;
    ctx.strokeStyle = selected ? "#111111" : stroke;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
  }

  function render(state, geometry, conflicts) {
    lastState = state;
    lastGeometry = geometry;
    if (renderedLeafAngleRad === null || !faultStaleLeaf) {
      renderedLeafAngleRad = geometry.angleRad;
    }

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || canvas.width));
    const cssH = Math.max(1, Math.round(rect.height || canvas.height));
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#f2f4f7";
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle technical grid
    ctx.strokeStyle = "#dde2ea";
    ctx.lineWidth = 1;
    for (let x = 0; x < cssW; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }
    for (let y = 0; y < cssH; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cssW, y);
      ctx.stroke();
    }

    const boxes = computeBoxes(geometry, state.cameraPreset, cssW, cssH);
    lastPartBoxes = {
      base: boxes.base.box,
      "hinge-pivot": boxes["hinge-pivot"].box,
      leaf: boxes.leaf.box,
    };

    const hasConflict = conflicts && conflicts.activeConflictIds.length > 0;
    drawBox(boxes.base.box, "#52627a", "#2b3647", state.selection === "base");

    // Draw angled leaf polygon clearly so pose changes alter rendered pixels cleanly
    const leafAngle = faultStaleLeaf ? renderedLeafAngleRad : geometry.angleRad;
    const p0 = projectPoint({ x: 0, y: 0, z: 0 }, state.cameraPreset, cssW, cssH);
    const p1 = projectPoint(
      { x: LEAF_LENGTH_MM * Math.cos(leafAngle), y: LEAF_LENGTH_MM * Math.sin(leafAngle), z: 0 },
      state.cameraPreset,
      cssW,
      cssH,
    );
    ctx.strokeStyle = hasConflict ? "#c63b1f" : "#1f7a4c";
    ctx.lineWidth = state.selection === "leaf" ? 14 : 10;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    if (state.selection === "leaf") {
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = 2;
      ctx.strokeRect(boxes.leaf.box.x, boxes.leaf.box.y, boxes.leaf.box.w, boxes.leaf.box.h);
    }

    drawBox(boxes["hinge-pivot"].box, "#d98a1b", "#7a4b07", state.selection === "hinge-pivot");

    // Explicit technical fallback watermark
    ctx.fillStyle = "#2b3647";
    ctx.font = "12px sans-serif";
    ctx.fillText("TECHNICAL 2D FALLBACK (CPU)", 10, 20);
    ctx.restore();
  }

  function getProjectedPartBounds() {
    const rect = canvas.getBoundingClientRect();
    const out = {};
    for (const [id, box] of Object.entries(lastPartBoxes)) {
      out[id] = {
        x: Math.round(rect.left + box.x),
        y: Math.round(rect.top + box.y),
        w: Math.round(box.w),
        h: Math.round(box.h),
      };
    }
    return out;
  }

  function pickPartAt(clientX, clientY) {
    if (!lastState || !lastGeometry) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Check smaller/foreground parts first: hinge-pivot -> leaf -> base
    for (const id of ["hinge-pivot", "leaf", "base"]) {
      const b = lastPartBoxes[id];
      if (!b) continue;
      if (x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4) {
        return id;
      }
    }
    return null;
  }

  function dispose() {
    lastState = null;
    lastGeometry = null;
    lastPartBoxes = {};
  }

  return Object.freeze({
    mode: "fallback-2d",
    webglInfo: null,
    render,
    getProjectedPartBounds,
    pickPartAt,
    triggerContextLoss: () => false,
    triggerContextRestore: () => false,
    dispose,
  });
}
