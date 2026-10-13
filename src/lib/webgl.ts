/** True only when WebGL can clear + readPixels (not just getContext). */
export function webglActuallyWorks(): boolean {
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
    if (!gl) return false;

    gl.viewport(0, 0, 8, 8);
    gl.clearColor(0.2, 0.8, 0.4, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixels = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const drew = pixels[1] > 100; // green channel from clearColor
    const lose = gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
    return drew;
  } catch {
    return false;
  }
}
