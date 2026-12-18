let cachedWebglWorks: boolean | null = null;
let cachedSoftwareWebgl: boolean | null = null;

/** True only when WebGL can clear + readPixels (not just getContext). */
export function webglActuallyWorks(): boolean {
  if (cachedWebglWorks !== null) return cachedWebglWorks;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const gl = (canvas.getContext("webgl2", {
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: true,
    }) ||
      canvas.getContext("webgl", {
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: true,
      })) as WebGLRenderingContext | null;
    if (!gl) {
      cachedWebglWorks = false;
      return false;
    }

    gl.viewport(0, 0, 8, 8);
    gl.clearColor(0.2, 0.8, 0.4, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixels = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const drew = pixels[1] > 100; // green channel from clearColor
    const lose = gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
    cachedWebglWorks = drew;
    return drew;
  } catch {
    cachedWebglWorks = false;
    return false;
  }
}

/** Software / virtual GL often fetches tiles then paints a solid gray canvas. */
export function isSoftwareWebgl(): boolean {
  if (cachedSoftwareWebgl !== null) return cachedSoftwareWebgl;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
    if (!gl) {
      cachedSoftwareWebgl = true;
      return true;
    }
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (!dbg) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      cachedSoftwareWebgl = false;
      return false;
    }
    const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    const isSw =
      /swiftshader|llvmpipe|softpipe|software|virtualbox|microsoft basic render/i.test(
        renderer,
      );
    cachedSoftwareWebgl = isSw;
    return isSw;
  } catch {
    cachedSoftwareWebgl = false;
    return false;
  }
}

/**
 * Sample a MapLibre canvas after idle. Uniform near-gray / empty → treat as failed paint
 * (common on headless Chrome and flaky WKWebView).
 */
export function mapCanvasLooksBlank(canvas: HTMLCanvasElement): boolean {
  try {
    const w = canvas.width;
    const h = canvas.height;
    if (w < 16 || h < 16) return true;
    const probe = document.createElement("canvas");
    probe.width = 24;
    probe.height = 24;
    const ctx = probe.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(canvas, 0, 0, w, h, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      // luminance
      const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += y;
      sumSq += y * y;
      n += 1;
    }
    if (n === 0) return true;
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    // Blank MapLibre bg is ~uniform light gray; real maps have high variance.
    return variance < 40 && mean > 200 && mean < 250;
  } catch {
    return false;
  }
}
