/**
 * Lazy-loaded Three.js 0.174.0 WebGL2 renderer (read-only view of pure state).
 *
 * - Never owns state (no OrbitControls; camera presets are pure projections).
 * - Handles webglcontextlost / webglcontextrestored cleanly, notifying the host
 *   so controls, status, and fallback stay usable.
 * - Supports deterministic capture mode (preserveDrawingBuffer=true, antialias=false,
 *   explicit gl.finish() before capture).
 */

import { LEAF_LENGTH_MM } from "../scene/table.js";

const CAMERA_PRESETS = Object.freeze({
  iso: Object.freeze({ pos: [140, 125, 195], target: [42, 32, 0] }),
  side: Object.freeze({ pos: [45, 42, 235], target: [45, 42, 0] }),
});

export async function createWebGL2Renderer(
  canvas,
  {
    deterministic = false,
    faultStaleLeaf = false,
    onContextLost = null,
    onContextRestored = null,
  } = {},
) {
  const gl = canvas.getContext("webgl2", {
    antialias: !deterministic,
    alpha: false,
    depth: true,
    preserveDrawingBuffer: deterministic,
    powerPreference: "default",
  });
  if (!gl) {
    return null;
  }

  // Lazy-load pinned local Three.js ES module only when WebGL2 is actually available.
  const THREE = await import("../../vendor/three.module.min.js");

  const webglInfo = {
    version: gl.getParameter(gl.VERSION),
    vendor: gl.getParameter(gl.VENDOR),
    renderer: gl.getParameter(gl.RENDERER),
    unmaskedVendor: null,
    unmaskedRenderer: null,
  };
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  if (dbg) {
    webglInfo.unmaskedVendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
    webglInfo.unmaskedRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
  }
  const loseCtxExt = gl.getExtension("WEBGL_lose_context");

  let renderer = null;
  let scene = null;
  let camera = null;
  let parts = null;
  let materials = null;
  let geometries = null;
  let raycaster = new THREE.Raycaster();
  let contextLost = false;
  let renderedLeafAngleRad = null;
  let lastState = null;
  let lastGeometry = null;
  let lastConflicts = null;

  function buildResources() {
    renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: !deterministic,
      alpha: false,
      preserveDrawingBuffer: deterministic,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0xf2f4f7, 1);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(42, 4 / 3, 1, 1000);

    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    keyLight.position.set(160, 220, 180);
    const fillLight = new THREE.DirectionalLight(0xdbe7ff, 0.35);
    fillLight.position.set(-120, 80, -100);
    scene.add(ambient, keyLight, fillLight);

    // Subtle floor reference plane beneath the base (non-interactive)
    const grid = new THREE.GridHelper(260, 13, 0xc7d0dc, 0xdce2ea);
    grid.position.set(45, -12.2, 0);
    scene.add(grid);

    geometries = {
      base: new THREE.BoxGeometry(120, 12, 80),
      pivot: new THREE.CylinderGeometry(5, 5, 84, 20),
      leaf: new THREE.BoxGeometry(LEAF_LENGTH_MM, 8, 80),
    };
    // Shift leaf geometry so local x=0 sits at the hinge pivot axis.
    geometries.leaf.translate(LEAF_LENGTH_MM / 2, 4, 0);
    geometries.pivot.rotateX(Math.PI / 2);

    materials = {
      base: new THREE.MeshLambertMaterial({ color: 0x52627a }),
      "hinge-pivot": new THREE.MeshLambertMaterial({ color: 0xd98a1b }),
      leaf: new THREE.MeshLambertMaterial({ color: 0x1f7a4c }),
    };

    const baseMesh = new THREE.Mesh(geometries.base, materials.base);
    baseMesh.position.set(60, -6, 0);
    baseMesh.userData.partId = "base";

    const pivotMesh = new THREE.Mesh(geometries.pivot, materials["hinge-pivot"]);
    pivotMesh.position.set(0, 0, 0);
    pivotMesh.userData.partId = "hinge-pivot";

    const leafMesh = new THREE.Mesh(geometries.leaf, materials.leaf);
    leafMesh.position.set(0, 0, 0);
    leafMesh.userData.partId = "leaf";

    scene.add(baseMesh, pivotMesh, leafMesh);
    parts = {
      base: baseMesh,
      "hinge-pivot": pivotMesh,
      leaf: leafMesh,
    };
  }

  function disposeResources() {
    if (geometries) {
      for (const g of Object.values(geometries)) g.dispose();
    }
    if (materials) {
      for (const m of Object.values(materials)) m.dispose();
    }
    if (renderer) {
      renderer.dispose();
    }
    renderer = null;
    scene = null;
    camera = null;
    parts = null;
    materials = null;
    geometries = null;
  }

  buildResources();

  function syncViewport() {
    const dpr = deterministic ? 1 : Math.max(1, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || 480));
    const cssH = Math.max(1, Math.round(rect.height || 360));
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
  }

  function render(state, geometry, conflicts) {
    lastState = state;
    lastGeometry = geometry;
    lastConflicts = conflicts;
    if (contextLost || !renderer) return;

    syncViewport();

    const preset = CAMERA_PRESETS[state.cameraPreset] || CAMERA_PRESETS.iso;
    camera.position.set(preset.pos[0], preset.pos[1], preset.pos[2]);
    camera.lookAt(preset.target[0], preset.target[1], preset.target[2]);
    camera.updateMatrixWorld(true);

    if (renderedLeafAngleRad === null || !faultStaleLeaf) {
      renderedLeafAngleRad = geometry.angleRad;
    }

    parts["hinge-pivot"].rotation.z = renderedLeafAngleRad;
    parts.leaf.rotation.z = renderedLeafAngleRad;

    const hasConflict = Boolean(conflicts && conflicts.activeConflictIds.length > 0);
    materials.base.color.setHex(state.selection === "base" ? 0x2f5f9e : 0x52627a);
    materials["hinge-pivot"].color.setHex(state.selection === "hinge-pivot" ? 0xffb32c : 0xd98a1b);
    if (hasConflict) {
      materials.leaf.color.setHex(state.selection === "leaf" ? 0xe04826 : 0xc63b1f);
    } else {
      materials.leaf.color.setHex(state.selection === "leaf" ? 0x2ca868 : 0x1f7a4c);
    }

    renderer.render(scene, camera);
    if (deterministic) {
      gl.finish();
    }
  }

  function getProjectedPartBounds() {
    if (contextLost || !parts || !camera) return {};
    const rect = canvas.getBoundingClientRect();
    const out = {};
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();

    for (const [id, mesh] of Object.entries(parts)) {
      mesh.updateWorldMatrix(true, false);
      box.setFromObject(mesh);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            corner.set(x, y, z).project(camera);
            const sx = rect.left + ((corner.x + 1) * 0.5) * rect.width;
            const sy = rect.top + ((1 - corner.y) * 0.5) * rect.height;
            if (sx < minX) minX = sx;
            if (sy < minY) minY = sy;
            if (sx > maxX) maxX = sx;
            if (sy > maxY) maxY = sy;
          }
        }
      }
      out[id] = {
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.max(1, Math.round(maxX - minX)),
        h: Math.max(1, Math.round(maxY - minY)),
      };
    }
    return out;
  }

  function pickPartAt(clientX, clientY) {
    if (contextLost || !parts || !camera) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = raycaster.intersectObjects([parts["hinge-pivot"], parts.leaf, parts.base], false);
    if (!hits.length) return null;
    return hits[0].object.userData.partId || null;
  }

  const handleLost = (event) => {
    event.preventDefault();
    contextLost = true;
    if (onContextLost) onContextLost();
  };

  const handleRestored = () => {
    contextLost = false;
    disposeResources();
    buildResources();
    if (lastState && lastGeometry) {
      render(lastState, lastGeometry, lastConflicts);
    }
    if (onContextRestored) onContextRestored();
  };

  canvas.addEventListener("webglcontextlost", handleLost, false);
  canvas.addEventListener("webglcontextrestored", handleRestored, false);

  function triggerContextLoss() {
    if (!loseCtxExt) return false;
    loseCtxExt.loseContext();
    return true;
  }

  function triggerContextRestore() {
    if (!loseCtxExt) return false;
    loseCtxExt.restoreContext();
    return true;
  }

  function dispose() {
    canvas.removeEventListener("webglcontextlost", handleLost, false);
    canvas.removeEventListener("webglcontextrestored", handleRestored, false);
    disposeResources();
  }

  return Object.freeze({
    mode: "webgl2",
    webglInfo,
    isContextLost: () => contextLost,
    render,
    getProjectedPartBounds,
    pickPartAt,
    triggerContextLoss,
    triggerContextRestore,
    dispose,
  });
}
