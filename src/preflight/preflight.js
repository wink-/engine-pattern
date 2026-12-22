(() => {
  const statusEl = document.getElementById("status");
  const canvas = document.getElementById("gl-canvas");
  const result = {
    ready: false,
    webgl2: false,
    version: null,
    vendor: null,
    renderer: null,
    unmaskedVendor: null,
    unmaskedRenderer: null,
    leftPixel: null,
    rightPixel: null,
    readbackMatch: false,
    canvasRect: null,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    error: null,
  };

  try {
    const gl = canvas.getContext("webgl2", {
      preserveDrawingBuffer: true,
      antialias: false,
      alpha: false,
    });
    if (!gl) {
      result.error = "canvas.getContext('webgl2') returned null";
      statusEl.textContent = "WebGL2 unavailable";
    } else {
      result.webgl2 = true;
      result.version = gl.getParameter(gl.VERSION);
      result.vendor = gl.getParameter(gl.VENDOR);
      result.renderer = gl.getParameter(gl.RENDERER);
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        result.unmaskedVendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
        result.unmaskedRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.SCISSOR_TEST);

      // Left half: solid red (255, 0, 0, 255)
      gl.scissor(0, 0, 128, 256);
      gl.clearColor(1.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // Right half: solid blue (0, 0, 255, 255)
      gl.scissor(128, 0, 128, 256);
      gl.clearColor(0.0, 0.0, 1.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.disable(gl.SCISSOR_TEST);
      gl.finish();

      const left = new Uint8Array(4);
      const right = new Uint8Array(4);
      gl.readPixels(64, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, left);
      gl.readPixels(192, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, right);
      result.leftPixel = Array.from(left);
      result.rightPixel = Array.from(right);
      result.readbackMatch =
        left[0] === 255 && left[1] === 0 && left[2] === 0 && left[3] === 255 &&
        right[0] === 0 && right[1] === 0 && right[2] === 255 && right[3] === 255;

      statusEl.textContent = result.readbackMatch
        ? "WebGL2 two-color draw verified"
        : "WebGL2 readback mismatch";
    }
  } catch (err) {
    result.error = String(err);
    statusEl.textContent = "WebGL2 error";
  }

  const rect = canvas.getBoundingClientRect();
  result.canvasRect = {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };

  // Wait two frames so composited output reflects the completed draw.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      result.ready = true;
      window.__PREFLIGHT__ = result;
    });
  });
})();
