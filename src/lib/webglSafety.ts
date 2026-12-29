// src/lib/webglSafety.ts
// Safely acquires a WebGL2 context on an existing canvas BEFORE instantiating Three.js WebGLRenderer.
// Three.js r187 requires WebGL2 exclusively; never fall back to WebGL1, and never let Three.js emit context/shader console errors.

export interface SafeWebGLAcquisition {
  gl: WebGL2RenderingContext;
  isSoftwareGl: boolean;
}

export function acquireSafeWebGLContext(
  canvas: HTMLCanvasElement,
  attrs?: WebGLContextAttributes,
): SafeWebGLAcquisition | null {
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const resolvedAttrs: WebGLContextAttributes = {
    alpha: false,
    antialias: !isMobile,
    depth: true,
    stencil: false,
    powerPreference: 'default',
    failIfMajorPerformanceCaveat: false,
    preserveDrawingBuffer: false,
    ...attrs,
  };

  const preventErrorLog = (e: Event) => {
    e.preventDefault();
  };

  canvas.addEventListener('webglcontextcreationerror', preventErrorLog, false);
  try {
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', resolvedAttrs) as WebGL2RenderingContext | null;
    } catch {
      gl = null;
    }

    if (!gl || gl.isContextLost()) {
      return null;
    }

    let rendererName = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      rendererName = String(
        ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      );
    } catch {
      rendererName = '';
    }

    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererName);
    return { gl, isSoftwareGl };
  } catch {
    return null;
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', preventErrorLog, false);
  }
}
