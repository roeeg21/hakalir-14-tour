// Diagnostics panel, shown with ?diag=1 in the address: what the browser and GPU report, whether the assets loaded,
// errors caught so far, and a test that renders one frame and measures how bright it is (black = 0).
// Meant to be screenshotted and sent when the model does not show on someone's device.
import { useEffect, useState } from 'react';

function gpuInfo() {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return { webgl: 'none' };
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const out = {
    webgl: gl instanceof WebGL2RenderingContext ? 'WebGL 2' : 'WebGL 1',
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    floatTargets: !!gl.getExtension('EXT_color_buffer_float'),
    halfFloatTargets: !!(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float')),
  };
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return out;
}

function frameTest() {
  const D = window.__debug;
  if (!D) return 'scene not created';
  try {
    D.composer.render(0);
    const src = D.gl.domElement, c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d'); g.drawImage(src, 0, 0, 64, 64);
    const px = g.getImageData(0, 0, 64, 64).data;
    let sum = 0; for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
    const avg = sum / (px.length / 4) / 3;
    return `${avg.toFixed(1)} / 255${avg < 3 ? ' (BLACK)' : ''}`;
  } catch (e) { return `failed: ${e.message}`; }
}

export default function Diagnostics() {
  const [info] = useState(gpuInfo);
  const [tick, setTick] = useState(0);
  const [frame, setFrame] = useState('');
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const D = window.__debug, ls = window.__loadState ?? {};
  const live = {
    contextLost: D ? D.gl.getContext().isContextLost() : 'n/a',
    canvas: D ? `${D.gl.domElement.width}×${D.gl.domElement.height} @ ${D.gl.getPixelRatio()}` : 'n/a',
    drawCalls: D ? D.gl.info.render.calls : 'n/a',
    textures: D ? D.gl.info.memory.textures : 'n/a',
    assets: `${ls.loaded ?? 0}/${ls.total ?? 0}${ls.done ? ' done' : ''}${ls.errors ? `, ${ls.errors} failed` : ''}`,
  };
  const rows = { ...info, ...live, screen: `${innerWidth}×${innerHeight} dpr ${devicePixelRatio}`, browser: navigator.userAgent };
  const errs = window.__diagLog ?? [];
  const text = Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join('\n') + (frame ? `\nframe: ${frame}` : '') + (errs.length ? `\nerrors:\n${errs.join('\n')}` : '');
  return (
    <div className="diag" data-tick={tick}>
      <strong>Diagnostics</strong>
      <pre>{text}</pre>
      <div>
        <button onClick={() => setFrame(frameTest())}>Test frame</button>
        <button onClick={() => navigator.clipboard?.writeText(text)}>Copy</button>
      </div>
    </div>
  );
}
