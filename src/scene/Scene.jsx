import * as THREE from 'three';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, Html } from '@react-three/drei';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { WebGLPathTracer, DenoiseMaterial } from 'three-gpu-pathtracer';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { GenerateMeshBVHWorker } from 'three-mesh-bvh/worker';
import { MATS, PT_READ, FINISHES, LOOKS, applyFinish, lampColor as lampColorOf, setMaxAnisotropy, makeObjectMaterial, disposeObjectMaterial, brushed } from '../lib/materials.js';
import { buildObjectTree, isShown } from '../lib/objects.js';
import { buildDims } from '../lib/dims.js';
import Dimensions from './Dimensions.jsx';
import { buildShell } from '../lib/shell.js';
import { buildFurniture } from '../lib/furniture.js';
import { moveBatch, moveSpec, centres, isMovable, moveMatrix } from '../lib/moves.js';
import { buildSite } from '../lib/site.js';
import { sampleCamera, buildWalkMap, walkValid, walkSpawn, roomName } from '../lib/tour.js';
import { sunPosition } from '../lib/sun.js';
import { azimuthToWorld, CM, FLOOR_Y, WALL_H, norm } from '../lib/plan.js';


export const PRESETS = {
  morning: { doy: 110, hour: 9 + 40 / 60, hdri: 'kloofendal_43d_clear_puresky', env: 1.0, sun: 4.2, lights: false, exposure: 1.0, interiorGain: 2.2, portal: 4, portalColor: '#dfe9f5' },
  evening: { doy: 110, hour: 19.0, hdri: 'qwantani_dusk_2_puresky', env: 1.0, sun: 1.6, lights: true, exposure: 1.0, interiorGain: 1.0, portal: 1.6, portalColor: '#ffc89a' },
  night: { doy: 110, hour: 21.5, hdri: 'qwantani_night_puresky', env: 1.6, sun: 0, lights: true, exposure: 1.25, interiorGain: 1, portal: 0.15, portalColor: '#8fa6c8' },
};
// Interactive quality tiers. Exported images always render at full quality.
export const QUALITY = {
  high: { dprMax: 2, shadow: 4096, ao: true },
  performance: { dprMax: 1, shadow: 2048, ao: false },
};

const EYE_WALK = 160; // cm, standing eye height
const BLEND_S = 0.8; // seconds to blend the camera between navigation modes
const METALS = [MATS.Steel, MATS.Bronze, MATS.Chrome];
// Live path tracing (opt-in): measured on an M3 Pro, one sample of this scene at 1323x826 costs ~0.6 s of GPU time,
// so the image is only shown once PT_MIN samples have been accumulated (it is never shown grainy), and every sample is
// split into PT_TILES x PT_TILES tiles (~10 ms each) so a frame never stalls.
export const PT_MIN = 48;
const PT_TILES = 8;
const PORTAL_GAIN = Number(new URLSearchParams(location.search).get('pg') ?? 2.2); // calibrated against the old area lights
const _dir = new THREE.Vector3();
const tmpObj = new THREE.PerspectiveCamera(); // camera-type helper: lookAt() aims -Z like the real camera

// mats: per-object materials by bucket key ('<object>|<material>'), see the object tree.
function Merged({ list, cast = true, receive = true, name, mats }) {
  return (
    <group name={name}>
      {list.map(({ mat, key, geometry }) => (
        <mesh key={key ?? mat} geometry={geometry} material={mats?.[key] ?? MATS[mat]} castShadow={cast && mat !== 'Glass'} receiveShadow={receive} name={`${name}_${key ?? mat}`} />
      ))}
    </group>
  );
}

function Plant({ x, y, h, idx }) {
  const gltf = useGLTF(idx % 2 ? '/assets/models/potted_plant_04/potted_plant_04.gltf' : '/assets/models/potted_plant_02/potted_plant_02.gltf');
  const obj = useMemo(() => {
    const o = gltf.scene.clone(true);
    const box = new THREE.Box3().setFromObject(o);
    o.scale.setScalar((h * CM) / (box.max.y - box.min.y));
    o.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
    return o;
  }, [gltf, h]);
  return <primitive object={obj} position={[x * CM, FLOOR_Y, y * CM]} />;
}

function RefOverlay({ S }) {
  const tex = useMemo(() => { const t = new THREE.TextureLoader().load(`/ref/${S.ref}`); t.colorSpace = THREE.SRGBColorSpace; return t; }, [S.ref]);
  useEffect(() => () => tex.dispose(), [tex]);
  // Calibration from the SketchUp placement: 1.13386 px per cm; refpx = pixel of SketchUp origin (plan 0,1192) from the image's bottom-left.
  const k = 1.13386, w = 1684 / k, h = 2381 / k;
  const left = -S.refpx[0] / k, bottom = 1192 + S.refpx[1] / k;
  return (
    <mesh position={[(left + w / 2) * CM, FLOOR_Y + (WALL_H + 2) * CM, (bottom - h / 2) * CM]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
      <planeGeometry args={[w * CM, h * CM]} />
      <meshBasicMaterial map={tex} transparent opacity={0.9} blending={THREE.MultiplyBlending} premultipliedAlpha depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

const disposeList = (list) => list.forEach(({ geometry }) => geometry.dispose());

export function Scene({ S, stops, tRef, preset, realism, quality, mode, jump, finishes, lightTemp, showRef, reduced, activeIdx, lang,
  onActive, onSamples, onPlanPick, apiRef, walkKeys, onWalkRoom, objects, selected, onObjects, onPick, camInfo, dims, moves, moveMode, onMove, onSelect }) {
  const { gl, scene, camera, size, setDpr, viewport } = useThree();
  const P = PRESETS[preset];
  const Q = QUALITY[quality] ?? QUALITY.high;

  // ---- Geometry (disposed when the option changes / on unmount) ----------------------------------------
  const shell = useMemo(() => buildShell(S, { raw: true }), [S]);
  const furn = useMemo(() => buildFurniture(S), [S]);
  const doorGeoms = useMemo(() => shell.doors.map((d) => {
    const [a, b, c, e] = d.rect;
    const g = new THREE.BoxGeometry((c - a) * CM, 2.06, (e - b) * CM);
    g.translate(((a + c) / 2) * CM, FLOOR_Y + 1.03, ((b + e) / 2) * CM);
    return { ...d, g };
  }), [shell]);
  useEffect(() => () => { shell.mainBatch.dispose(); disposeList(shell.ceilings); disposeList(shell.glass); doorGeoms.forEach((d) => d.g.dispose()); }, [shell, doorGeoms]);
  useEffect(() => () => { furn.batch.dispose(); disposeList(furn.glass); }, [furn]);
  // The user's furniture layout (see moves.js): moved pieces are transformed copies; the spec is not changed.
  const ctr = useMemo(() => centres(furn.batch), [furn]);
  const fb = useMemo(() => moveBatch(furn.batch, moves, ctr), [furn, moves, ctr]);
  useEffect(() => () => fb.disposeOwn?.(), [fb]);
  const SF = useMemo(() => moveSpec(S, moves, ctr), [S, moves, ctr]);
  const [dragTag, setDragTag] = useState(null);
  const dragRef = useRef(null);
  const site = useMemo(() => buildSite(), []);
  useEffect(() => () => Object.values(site).forEach(disposeList), [site]);
  const walkMap = useMemo(() => buildWalkMap(SF, shell.colliders), [SF, shell]);

  const ceilRef = useRef(), upperRef = useRef(), sunRef = useRef(), portalRef = useRef(), lampRef = useRef();
  const sunTarget = useMemo(() => new THREE.Object3D(), []);
  const [envReady, setEnvReady] = useState(0);

  useEffect(() => { setMaxAnisotropy(Math.min(16, gl.capabilities.getMaxAnisotropy())); }, [gl]);
  useEffect(() => { brushed(MATS.Steel, 0.42); brushed(MATS.Chrome, 0.12); }, []); // brushed-metal grain (procedural)

  // ---- Finishes and lamp colour ------------------------------------------------------------------------
  // Applied during render (not in an effect) so per-object materials cloned below start from the current finish.
  useMemo(() => { for (const slot of Object.keys(FINISHES)) applyFinish(slot, finishes[slot]); }, [finishes]);
  useEffect(() => { st.current.ptMat = true; st.current.force = 60; }, [finishes]); // path tracer: refresh materials only
  const lampColor = useMemo(() => lampColorOf(lightTemp), [lightTemp]);
  useEffect(() => { MATS.Lamp.emissive.copy(lampColor); st.current.ptMat = true; st.current.force = 60; }, [lampColor]);

  // ---- Sun + sky ----------------------------------------------------------------------------------------
  const sun = useMemo(() => sunPosition(2026, P.doy, P.hour), [P]);
  const sunDir = useMemo(() => {
    const [x, z] = azimuthToWorld(sun.azimuth);
    const e = (Math.max(sun.elevation, 0.5) * Math.PI) / 180;
    return new THREE.Vector3(x * Math.cos(e), Math.sin(e), z * Math.cos(e)).normalize();
  }, [sun]);

  // HDRI (Poly Haven, CC0), rotated so that its sun lines up with the computed sun azimuth.
  useEffect(() => {
    let alive = true;
    new HDRLoader().load(`/assets/hdri/${P.hdri}_2k.hdr`, (tex) => {
      if (!alive) { tex.dispose(); return; }
      tex.mapping = THREE.EquirectangularReflectionMapping;
      const { data, width, height } = tex.image;
      let best = -1, bu = 0;
      const half = data instanceof Uint16Array;
      for (let y = 0; y < height / 2; y += 2) for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        const L = half ? THREE.DataUtils.fromHalfFloat(data[i]) + THREE.DataUtils.fromHalfFloat(data[i + 1]) : data[i] + data[i + 1];
        if (L > best) { best = L; bu = x / width; }
      }
      const phiHdri = (bu - 0.5) * 2 * Math.PI; // three.js equirect: u = atan2(z, x) / 2π + 0.5
      const phiSun = Math.atan2(sunDir.z, sunDir.x);
      const old = scene.environment;
      scene.environment = tex; scene.background = tex;
      scene.environmentRotation.set(0, phiHdri - phiSun, 0);
      scene.backgroundRotation.set(0, phiHdri - phiSun, 0);
      scene.environmentIntensity = P.env; scene.backgroundIntensity = P.env;
      // Metals get their own reference to the sky so the indoor ambient compensation below doesn't turn
      // stainless steel and bronze black (a metal shows only what it reflects).
      for (const m of METALS) { m.envMap = tex; m.envMapRotation.copy(scene.environmentRotation); m.needsUpdate = true; }
      if (old && old !== tex) old.dispose();
      setEnvReady((v) => v + 1);
    });
    MATS.Lamp.emissiveIntensity = P.lights ? 6 : 0;
    return () => { alive = false; };
  }, [P, sunDir, scene]);
  useEffect(() => () => { scene.environment?.dispose(); scene.environment = scene.background = null; for (const m of METALS) m.envMap = null; }, [scene]);

  useEffect(() => {
    gl.toneMapping = new URLSearchParams(location.search).get('tm') === 'aces' ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;
  }, [gl]);

  // ---- Path tracer (three-gpu-pathtracer, WebGL): raster while moving, progressive path tracing when still --
  const pt = useMemo(() => {
    const p = new WebGLPathTracer(gl);
    p.bounces = 5; p.transmissiveBounces = 6; p.filterGlossyFactor = 0.5;
    // Never show a grainy partial image: the raster view stays on screen until PT_MIN samples are accumulated, then
    // the denoised result fades in. Tiles split each sample into small GPU jobs so a frame never blocks scrolling.
    p.minSamples = PT_MIN; p.fadeDuration = 1000; p.renderDelay = 0; p.renderScale = 0.75 / gl.getPixelRatio();
    p.dynamicLowRes = false; p.tiles.set(PT_TILES, PT_TILES);
    // BVH built in a worker (three-mesh-bvh), so starting the path tracer does not freeze the page (~0.5 s before).
    try { p.setBVHWorker(new GenerateMeshBVHWorker()); p.__worker = true; } catch { p.__worker = false; }
    // While samples accumulate (hidden) the camera is still and the raster view on the canvas is unchanged: draw it
    // only when asked (__needRaster) and give the frame budget to path-tracing tiles. Untouched, the canvas keeps
    // showing its last image.
    p.rasterizeSceneCallback = () => {
      if (!p.__needRaster) return;
      p.__needRaster = false;
      p.__composer ? p.__composer.render() : gl.render(scene, camera);
    };
    // Edge-aware denoise on the accumulated image (three-gpu-pathtracer's DenoiseMaterial).
    const dq = new FullScreenQuad(new DenoiseMaterial({ map: null, blending: THREE.NoBlending, premultipliedAlpha: gl.getContextAttributes().premultipliedAlpha }));
    p.renderToCanvasCallback = (target, renderer, quad) => {
      const m = dq.material, n = p.samples;
      m.sigma = n < 32 ? 8 : n < 128 ? 6 : 4; m.threshold = n < 32 ? 0.06 : n < 128 ? 0.04 : 0.025; m.kSigma = 1.0;
      m.opacity = quad.material.opacity;
      m.map = quad.material.map;
      const ac = renderer.autoClear; renderer.autoClear = false; dq.render(renderer); renderer.autoClear = ac;
    };
    p.__dq = dq;
    return p;
  }, [gl, scene, camera]);
  useEffect(() => () => { pt.dispose(); pt.__dq.material.dispose(); pt.__dq.dispose(); pt._generator?.bvhWorker?.dispose?.(); }, [pt]);

  // ---- Raster-only window "light portals": a soft, wide spotlight in every window opening, aimed into the room,
  // standing in for the sky light that raster cannot bounce. (They were rectAreaLights: 7 of them cost 10.7 ms of a
  // 14.8 ms frame at 2x pixel density; a spot with a full penumbra gives nearly the same pool of window light for a
  // fraction of that.) On-axis intensity = luminance x window area, like a Lambertian emitter. Always mounted
  // (intensity animated) so the light count never changes and shaders never recompile mid-flight. Excluded from
  // the path tracer, which computes the real daylight.
  const portals = useMemo(() => S.windows.map(([name, x1, y1, x2, y2, sill, head]) => {
    const [a, b, c, d] = norm([x1, y1, x2, y2]);
    const alongX = c - a >= d - b;
    const inRoom = (x, y) => S.rooms.some(([, , , , rects]) => rects.some((r) => { const [p, q, s2, t] = norm(r); return x > p && x < s2 && y > q && y < t; }));
    const cx = (a + c) / 2, cy = (b + d) / 2;
    let nx = 0, ny = 0;
    if (alongX) ny = inRoom(cx, d + 40) ? 1 : -1; else nx = inRoom(c + 40, cy) ? 1 : -1;
    // Source sits 50 cm outside the glazing: keeps the glass out of its hot spot and spreads the pool evenly.
    const fx = alongX ? cx : nx > 0 ? a - 50 : c + 50, fy = alongX ? (ny > 0 ? b - 50 : d + 50) : cy;
    return { name, w: (alongX ? c - a : d - b) * CM, h: (head - sill) * CM, pos: [fx * CM, FLOOR_Y + ((sill + head) / 2) * CM, fy * CM], look: [(fx + nx * 100) * CM, FLOOR_Y + ((sill + head) / 2) * CM - 0.4, (fy + ny * 100) * CM] };
  }), [S]);
  const portalTargets = useMemo(() => portals.map((p) => { const o = new THREE.Object3D(); o.position.set(...p.look); return o; }), [portals]);

  // ---- Raster pipeline: scene -> GTAO (ground-truth ambient occlusion) -> output (tone mapping + sRGB) ------
  const composer = useMemo(() => {
    // No MSAA: on 16-bit targets it cost ~7-11 ms/frame at 2x pixel density; SMAA at the end does the edges for ~1-2 ms.
    const c = new EffectComposer(gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 }));
    c.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 1;
    ao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.5, thickness: 1.2, scale: 1, samples: 8 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
    c.addPass(ao);
    c.addPass(new OutputPass());
    const smaa = new SMAAPass(); // after OutputPass: SMAA works on display-referred colour
    c.addPass(smaa);
    c.__ao = ao; c.__smaa = smaa;
    return c;
  }, [gl, scene, camera]);
  useEffect(() => { composer.__ao.enabled = Q.ao; }, [composer, Q]);
  useEffect(() => {
    const dpr = gl.getPixelRatio();
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
    // AO is low-frequency: compute it at CSS-pixel resolution whatever the pixel density (quarter of the work at 2x).
    composer.__ao.setSize(size.width, size.height);
    st.current.force = 60;
  }, [composer, size, gl, viewport.dpr]);
  useEffect(() => { pt.__composer = composer; return () => { composer.__ao.dispose?.(); composer.dispose(); }; }, [composer, pt]);

  // Shadow-map resolution per quality tier.
  useEffect(() => {
    const L = sunRef.current;
    if (!L) return;
    L.shadow.mapSize.set(Q.shadow, Q.shadow);
    L.shadow.map?.dispose(); L.shadow.map = null;
  }, [Q]);

  // Shader warm-up: compile every program for the current lights before it is first needed on screen.
  useEffect(() => {
    if (!envReady) return;
    const id = requestAnimationFrame(() => { (gl.compileAsync ? gl.compileAsync(scene, camera) : Promise.resolve(gl.compile(scene, camera))).catch(() => {}); });
    return () => cancelAnimationFrame(id);
  }, [envReady, S, preset, gl, scene, camera]);
  // Texture warm-up: a texture reaches the GPU on its first draw, and a large one (with mipmaps) stalls that frame by
  // up to ~300 ms (measured on flights that first reveal another room's floor). Upload every loaded texture in advance,
  // one per animation frame, once loading has finished.
  useEffect(() => {
    let raf = 0, alive = true;
    const pending = new Set();
    const collect = () => scene.traverse((o) => {
      const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of ms) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
        const t = m[k];
        if (t && !t.userData.warm && t.image && (t.image.width || t.image.data)) pending.add(t);
      }
    });
    const step = () => {
      if (!alive) return;
      if ((window.__pendingLoads ?? 0) > 0) { raf = requestAnimationFrame(step); return; }
      if (!pending.size) collect();
      const t = pending.values().next().value;
      if (t) { pending.delete(t); t.userData.warm = true; gl.initTexture(t); raf = requestAnimationFrame(step); }
    };
    raf = requestAnimationFrame(step);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [envReady, S, finishes, objects, gl, scene]);

  // ---- Frame state ----------------------------------------------------------------------------------------
  const st = useRef({ cur: tRef.current, vel: 0, exp: 1, last: new THREE.Vector3(), lastQ: new THREE.Quaternion(), still: 0, ptKey: '', active: -1, samples: -1,
    blend: 1, fromPos: new THREE.Vector3(), fromQ: new THREE.Quaternion(), fromFov: 55, prevMode: mode,
    walk: { x: 0, y: 0, yaw: 0, pitch: -0.05, vx: 0, vy: 0, room: null }, orbit: { tx: 0, ty: 1.2, tz: 0, r: 4, th: 0, ph: 1.2, dth: 0, dph: 0, dr: 0, box: null },
    plan: { x: 4.54, z: 6.0, h: 24, dx: 0, dz: 0, dh: 0 }, ft: [], dpr: Math.min(Q.dprMax, window.devicePixelRatio || 1), busy: false });
  const eye = useMemo(() => new THREE.Vector3(), []), tgt = useMemo(() => new THREE.Vector3(), []);
  const lightsOn = P.lights;

  useEffect(() => { st.current.ptKey = ''; st.current.force = 60; }, [S, preset, envReady, showRef, quality]);
  useEffect(() => { st.current.force = 60; }, [mode, realism, activeIdx, lang]);
  // ---- Object tree: per-object materials, selection, picking -------------------------------------------
  // objects = { '<object id>': { '<spec material>': { look?, color? } } }. A part with an override gets its own
  // material and its own merged bucket; everything else stays in the shared per-material buckets.
  const objStore = useRef(new Map()), retired = useRef([]), objMatsRef = useRef({});
  const objMats = useMemo(() => {
    const store = objStore.current, next = {}, live = new Set(), finSig = JSON.stringify(finishes);
    for (const [tag, parts] of Object.entries(objects ?? {})) for (const [mat, ov] of Object.entries(parts ?? {})) {
      if (mat.startsWith('_') || !ov || (!ov.look && !ov.color) || !MATS[mat]) continue;
      const key = `${tag}|${mat}`, sig = ov.look ? `look:${ov.look}` : `fin:${finSig}`;
      live.add(key);
      let e = store.get(key);
      if (!e || e.sig !== sig) { if (e) retired.current.push(e.m); e = { sig, m: makeObjectMaterial(mat, ov) }; store.set(key, e); }
      else e.m.color.set(ov.color ?? (ov.look ? LOOKS[ov.look].color : MATS[mat].color));
      next[key] = e.m;
    }
    for (const [key, e] of store) if (!live.has(key)) { retired.current.push(e.m); store.delete(key); }
    objMatsRef.current = next;
    return next;
  }, [objects, finishes]);
  useEffect(() => { retired.current.splice(0).forEach(disposeObjectMaterial); st.current.ptMat = true; st.current.force = 60; }, [objMats, objects]);
  useEffect(() => () => { objStore.current.forEach((e) => disposeObjectMaterial(e.m)); objStore.current.clear(); }, []);
  // Hidden objects (switched off in the Objects tab; optional items are off until switched on) are left out.
  const hiddenRef = useRef(new Set());
  const hiddenSig = useMemo(() => {
    const h = new Set(fb.tags.filter((t) => !isShown(t, objects?.[t]) || t === dragTag));
    hiddenRef.current = h;
    return [...h].sort().join(',');
  }, [fb, objects, dragTag]);
  const objKeys = Object.keys(objMats).sort().join(',') + '#' + hiddenSig;
  const keyOf = (mat, tag) => (hiddenRef.current.has(tag) ? null : objMatsRef.current[`${tag}|${mat}`] ? `${tag}|${mat}` : mat);
  const shellMain = useMemo(() => shell.mainBatch.merged(keyOf, true), [shell, objKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const furnMerged = useMemo(() => fb.merged(keyOf, true), [fb, objKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => disposeList(shellMain), [shellMain]);
  useEffect(() => () => disposeList(furnMerged), [furnMerged]);
  useEffect(() => { st.current.ptKey = ''; st.current.force = 60; }, [shellMain, furnMerged]); // geometry changed: rebuild PT BVH

  const batchOf = useCallback((id) => (id?.startsWith('floor:') ? shell.mainBatch : fb), [shell, fb]);
  useEffect(() => {
    const slots = { ...shell.mainBatch.slots(), ...fb.slots() };
    const box = new THREE.Box3(), c = new THREE.Vector3();
    onObjects?.(buildObjectTree(S, slots, (id) => { batchOf(id).bounds(id, box).getCenter(c); return [c.x / CM, c.z / CM]; }));
  }, [S, shell, fb, batchOf, onObjects]);
  const selBox = useMemo(() => {
    if (!selected || selected === dragTag) return null;
    const b = batchOf(selected).bounds(selected);
    if (b.isEmpty()) return null;
    const h = new THREE.Box3Helper(b.expandByScalar(0.03), 0xc9772f);
    h.material.depthTest = false; h.material.transparent = true; h.renderOrder = 20; h.name = 'Selection';
    return h;
  }, [selected, batchOf, dragTag]);
  useEffect(() => { st.current.force = 60; return () => { selBox?.geometry.dispose(); selBox?.material.dispose(); }; }, [selBox]);

  // Dimensions view (walls, rooms, furniture); hidden objects are left out.
  const dimItems = useMemo(() => {
    if (!dims?.on) return null;
    const box = new THREE.Box3(), bounds = [];
    for (const t of fb.tags) if (t?.startsWith('opt:')) {
      fb.bounds(t, box);
      if (!box.isEmpty()) bounds.push([t, [box.min.x / CM, box.min.z / CM, box.max.x / CM, box.max.z / CM, (box.min.y - FLOOR_Y) / CM, (box.max.y - FLOOR_Y) / CM]]);
    }
    return buildDims(SF, bounds, (id) => !isShown(id, objects?.[id]));
  }, [dims?.on, SF, fb, objects]);
  useEffect(() => { st.current.force = 60; }, [dimItems, dims]);
  // Click (not drag) on the 3D view selects the object under the pointer.
  useEffect(() => {
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let down = null;
    const onScene = (t) => t === gl.domElement || !!t.closest?.('.scroller');
    const pd = (e) => { down = onScene(e.target) ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; };
    const pu = (e) => {
      const d = down; down = null;
      if (!d || !onScene(e.target) || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const groups = ['Furniture', 'Shell', 'Ceilings', 'HostUpper'].map((n) => scene.getObjectByName(n)).filter((g) => g && g.visible && g.parent?.visible !== false);
      const hit = ray.intersectObjects(groups, true).find((h) => h.object.visible && h.object.parent?.visible !== false);
      if (!hit) return;
      const grp = hit.object.parent?.name, oid = hit.object.geometry.attributes.oid?.getX(hit.face.a) ?? -1;
      const batch = grp === 'Furniture' ? fb : grp === 'Shell' ? shell.mainBatch : null;
      onPick?.(batch && oid >= 0 ? batch.tags[oid] : null);
    };
    window.addEventListener('pointerdown', pd);
    window.addEventListener('pointerup', pu);
    return () => { window.removeEventListener('pointerdown', pd); window.removeEventListener('pointerup', pu); };
  }, [gl, camera, scene, fb, shell, onPick]);

  // ---- Move furniture: press on a movable piece and drag it along the floor (mouse or finger) ---------------
  // Runs in the capture phase so a drag that starts on furniture never reaches the camera controls.
  useEffect(() => {
    if (!moveMode) return;
    const el = gl.domElement, ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), v = new THREE.Vector3();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR_Y);
    const setRay = (e) => { const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); };
    const onPlane = (e) => { setRay(e); return ray.ray.intersectPlane(plane, v) ? [v.x / CM, v.z / CM] : null; };
    const inside = (x, y) => walkMap.free.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d);
    let d = null;
    const down = (e) => {
      // the canvas, or the room-label wrappers drawn over it (they let touches through in move mode)
      if (d || !(e.target === el || el.parentNode?.contains(e.target)) || (e.pointerType === 'mouse' && e.button !== 0)) return;
      setRay(e);
      const groups = ['Furniture', 'Shell'].map((n) => scene.getObjectByName(n)).filter(Boolean);
      const oidOf = (h) => h.object.geometry.attributes.oid?.getX(h.face.a) ?? -1;
      // first hit that is a wall/floor or a tagged object (light fittings hanging above furniture have no tag)
      const hit = ray.intersectObjects(groups, true).find((h) => h.object.visible && (h.object.parent?.name !== 'Furniture' || oidOf(h) >= 0));
      if (!hit || hit.object.parent?.name !== 'Furniture') return;
      const tag = fb.tags[oidOf(hit)];
      if (!isMovable(tag) || !ctr[tag]) return; // fixed items: the camera moves as usual
      plane.constant = -hit.point.y; // drag at the height it was grabbed, so the piece stays under the finger
      const start = onPlane(e); if (!start) return;
      e.stopPropagation(); e.preventDefault();
      const mv0 = { x: 0, y: 0, r: 0, ...(moves?.[tag] ?? {}) };
      d = { id: e.pointerId, tag, start, mv0, mv: mv0 };
      dragRef.current = d; setDragTag(tag); onSelect?.(tag);
    };
    const move = (e) => {
      if (!d || e.pointerId !== d.id) return;
      e.stopPropagation();
      const q = onPlane(e); if (!q) return;
      const mv = { ...d.mv0, x: Math.round(d.mv0.x + q[0] - d.start[0]), y: Math.round(d.mv0.y + q[1] - d.start[1]) };
      const [cx, cz] = ctr[d.tag];
      if (inside(cx / CM + mv.x, cz / CM + mv.y)) d.mv = mv; // the piece's centre stays inside the flat
      st.current.force = Math.max(st.current.force, 2);
    };
    const up = (e) => {
      if (!d || e.pointerId !== d.id) return;
      e.stopPropagation();
      const fin = d; d = null;
      if (fin.mv.x !== fin.mv0.x || fin.mv.y !== fin.mv0.y) onMove?.(fin.tag, fin.mv);
      setDragTag(null); dragRef.current = null;
    };
    window.addEventListener('pointerdown', down, true); window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
      if (d) { d = null; dragRef.current = null; setDragTag(null); }
    };
  }, [moveMode, gl, camera, scene, fb, ctr, moves, walkMap, onMove, onSelect]);
  // The piece being dragged is drawn on its own (original geometry + live transform) until it is dropped.
  const dragGroup = useMemo(() => {
    if (!dragTag) return null;
    const g = new THREE.Group(); g.name = 'Dragging'; g.matrixAutoUpdate = false;
    for (const it of furn.batch.items) if (it.tag === dragTag) {
      const m = new THREE.Mesh(it.geom, objMatsRef.current[`${dragTag}|${it.mat}`] ?? MATS[it.mat]);
      m.castShadow = m.receiveShadow = true; g.add(m);
    }
    return g;
  }, [dragTag, furn]);
  useFrame(() => {
    const d = dragRef.current;
    if (!d || !dragGroup || !ctr[d.tag]) return;
    moveMatrix(ctr[d.tag][0], ctr[d.tag][1], d.mv, dragGroup.matrix);
    dragGroup.matrixWorldNeedsUpdate = true;
  }, -1);

  useEffect(() => { window.__debug = { MATS, scene, pt, gl, composer, camera, st, furn, shell, S, Box3: THREE.Box3, resetPT: () => { st.current.ptKey = ''; } }; window.__cam = camera; }, [scene, pt, gl, composer, camera, furn, shell, S]);

  // ---- Mode switching: start a blend from the current camera pose and initialise the new controller.
  // Layout effect: runs in the commit, before the next animation frame can render the new mode unblended. ----------
  useLayoutEffect(() => {
    const s = st.current;
    const forced = (s.jumpNonce ?? 0) !== jump.nonce; // a room was picked (rail, plan label, option switch)
    if (s.prevMode === mode && !forced) return;
    s.prevMode = mode; s.jumpNonce = jump.nonce;
    s.fromPos.copy(camera.position); s.fromQ.copy(camera.quaternion); s.fromFov = camera.fov;
    s.blend = 0;
    const stop = stops[Math.min(activeIdx, stops.length - 1)];
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    if (mode === 'walk') {
      const indoors = !forced && camera.position.y < FLOOR_Y + 2.6 && camera.position.y > FLOOR_Y;
      let px = camera.position.x / CM, py = camera.position.z / CM;
      if (!indoors || !walkValid(walkMap, px, py)) {
        const room = stop?.kind === 'room' ? stop : stops.find((x) => x.key === 'Living') ?? stops.find((x) => x.kind === 'room');
        px = room.eye.x / CM; py = room.eye.z / CM;
        dir.copy(room.target).sub(room.eye);
      }
      [px, py] = walkSpawn(walkMap, px, py);
      Object.assign(s.walk, { x: px, y: py, vx: 0, vy: 0, yaw: Math.atan2(dir.x, -dir.z), pitch: THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.normalize().y, -1, 1)), -0.6, 0.6) });
    } else if (mode === 'orbit') {
      const O = s.orbit;
      if (stop?.kind === 'room') {
        const [a, b, c, d] = stop.rect;
        Object.assign(O, { tx: ((a + c) / 2) * CM, ty: FLOOR_Y + 1.1, tz: ((b + d) / 2) * CM, box: [a + 18, b + 18, c - 18, d - 18], maxY: FLOOR_Y + (stop.height - 15) * CM, rMin: 0.4, rMax: Math.max(c - a, d - b) * CM * 0.75 });
      } else {
        Object.assign(O, { tx: 4.54, ty: FLOOR_Y, tz: 6.0, box: null, maxY: 200, rMin: 6, rMax: 60 });
      }
      const off = camera.position.clone().sub(new THREE.Vector3(O.tx, O.ty, O.tz));
      O.r = THREE.MathUtils.clamp(off.length(), O.rMin, O.rMax);
      O.th = Math.atan2(off.x, off.z); O.ph = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(off.y / Math.max(off.length(), 1e-3), -1, 1)), 0.15, Math.PI - 0.25);
      O.dth = O.dph = O.dr = 0;
    } else if (mode === 'plan') {
      Object.assign(s.plan, { x: 4.54, z: 6.0, h: Math.max(16, 14 / Math.min(1, size.width / size.height) * 1.1), dx: 0, dz: 0, dh: 0 });
    } else if (mode === 'tour') {
      s.cur = tRef.current; s.vel = 0;
    }
  }, [mode, jump.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Pointer input for walk (look), orbit (rotate/zoom) and plan (pan/zoom) -----------------------------
  useEffect(() => {
    const el = gl.domElement;
    if (mode === 'tour') return;
    let drag = null;
    // Touch: one finger rotates / looks / pans, two fingers pinch to zoom (and pan the plan).
    const pts = new Map();
    let pinch = null;
    const pinchState = () => { const [p, q] = [...pts.values()]; return { d: Math.hypot(p.x - q.x, p.y - q.y), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 }; };
    const down = (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.setPointerCapture?.(e.pointerId);
      if (pts.size === 2) { drag = null; pinch = pinchState(); } else if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    };
    const up = (e) => {
      pts.delete(e.pointerId);
      if (drag?.id === e.pointerId) drag = null;
      if (pts.size < 2) pinch = null;
      if (pts.size === 1) { const [[id, p]] = [...pts]; drag = { x: p.x, y: p.y, id }; } // carry on with the finger left
    };
    const move = (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const n = pinchState(), s = st.current, f = Math.log(pinch.d / Math.max(n.d, 1)); // > 0: fingers closer = zoom out
        if (mode === 'orbit') s.orbit.dr += f;
        else if (mode === 'plan') { s.plan.dh += f; const m = s.plan.h / size.height * 0.9; s.plan.dx -= (n.mx - pinch.mx) * m; s.plan.dz -= (n.my - pinch.my) * m; }
        else if (mode === 'walk') s.walk.wheel = (s.walk.wheel ?? 0) - f * 8;
        pinch = n;
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      const s = st.current, k = 0.0042;
      if (mode === 'walk') { s.walk.yaw += dx * k; s.walk.pitch = THREE.MathUtils.clamp(s.walk.pitch - dy * k, -1.0, 1.0); }
      else if (mode === 'orbit') { s.orbit.dth -= dx * k * 1.2; s.orbit.dph -= dy * k * 1.2; }
      else if (mode === 'plan') { const m = s.plan.h / size.height * 0.9; s.plan.dx -= dx * m; s.plan.dz -= dy * m; }
    };
    const wheel = (e) => {
      e.preventDefault();
      const s = st.current, d = THREE.MathUtils.clamp(e.deltaY, -60, 60) * 0.004;
      if (mode === 'orbit') s.orbit.dr += d * s.orbit.r;
      else if (mode === 'plan') s.plan.dh += d * s.plan.h;
      else if (mode === 'walk') s.walk.wheel = (s.walk.wheel ?? 0) - d * 60; // wheel walks forward/back
    };
    el.addEventListener('pointerdown', down); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    window.addEventListener('pointermove', move); el.addEventListener('wheel', wheel, { passive: false });
    el.style.touchAction = 'none'; el.style.cursor = mode === 'walk' ? 'grab' : mode === 'orbit' ? 'grab' : 'move';
    return () => {
      el.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      window.removeEventListener('pointermove', move); el.removeEventListener('wheel', wheel);
      el.style.touchAction = ''; el.style.cursor = '';
    };
  }, [mode, gl, size.height]);

  // ---- Export: render one clean frame at an arbitrary resolution (raster or path traced) --------------------
  useEffect(() => {
    apiRef.current = {
      maxSize: Math.min(gl.capabilities.maxTextureSize, gl.getContext().getParameter(gl.getContext().MAX_RENDERBUFFER_SIZE)),
      async exportImage({ width, height, pathTraced = false, samples = 64, onProgress }) {
        const s = st.current;
        s.busy = true;
        const prev = { dpr: gl.getPixelRatio(), w: size.width, h: size.height, aspect: camera.aspect, scale: pt.renderScale, tiles: pt.tiles.clone(), fade: pt.fadeDuration, min: pt.minSamples };
        try {
          // Everything loaded? (textures, HDRI, models)
          for (let i = 0; i < 300 && (window.__pendingLoads ?? 0) > 0; i++) await new Promise((r) => setTimeout(r, 50));
          gl.setPixelRatio(1); gl.setSize(width, height, false);
          camera.aspect = width / height; camera.updateProjectionMatrix();
          composer.setPixelRatio(1); composer.setSize(width, height);
          const ao = composer.__ao.enabled; composer.__ao.enabled = true;
          if (ceilRef.current) ceilRef.current.visible = camera.position.y < FLOOR_Y + 2.6;
          const sel = scene.getObjectByName('Selection'); if (sel) sel.visible = false;
          const dimG = scene.getObjectByName('Dimensions'); if (dimG && pathTraced) dimG.visible = false;
          let blob;
          if (pathTraced) {
            const pv = portalRef.current.visible, glazing = scene.getObjectByName('Glazing');
            const envRaster = scene.environmentIntensity; scene.environmentIntensity = P.env;
            portalRef.current.visible = false; if (glazing) glazing.visible = false;
            PT_READ.on = true; pt.setScene(scene, camera); PT_READ.on = false;
            portalRef.current.visible = pv; if (glazing) glazing.visible = true;
            pt.renderScale = 1; pt.fadeDuration = 0; pt.minSamples = 0;
            // Small GPU submissions: a whole-frame sample (~0.5 s at 1280×720 on an M3 Pro) trips the GPU watchdog
            // and the browser drops the WebGL context (measured: black PNG). ~0.12 MP per tile keeps each well short.
            const tiles = Math.min(12, Math.max(2, Math.ceil(Math.sqrt(width * height / 1.2e5))));
            pt.tiles.set(tiles, tiles); pt.reset();
            const target = samples, ctx = gl.getContext();
            let lost = false; const onLost = () => { lost = true; };
            gl.domElement.addEventListener('webglcontextlost', onLost);
            // Wait until the GPU has finished each tile before queueing the next: queueing ahead (setTimeout(0)) piles
            // up minutes of GPU work and the watchdog drops the context (measured at 128 samples).
            const gpuDone = async () => {
              const f = ctx.fenceSync?.(ctx.SYNC_GPU_COMMANDS_COMPLETE, 0);
              if (!f) { await new Promise((r) => requestAnimationFrame(r)); return; }
              ctx.flush();
              while (!lost && ctx.clientWaitSync(f, 0, 0) === ctx.TIMEOUT_EXPIRED) await new Promise((r) => setTimeout(r, 2));
              ctx.deleteSync(f);
            };
            try {
              while (pt.samples < target) {
                pt.renderSample();
                await gpuDone();
                if (lost || ctx.isContextLost()) throw new Error('WebGL context lost during path tracing');
                onProgress?.(Math.min(1, pt.samples / target));
              }
              pt.renderSample(); // final draw to canvas (denoised)
              if (lost || ctx.isContextLost()) throw new Error('WebGL context lost during path tracing');
            } finally { gl.domElement.removeEventListener('webglcontextlost', onLost); }
            blob = await new Promise((r) => gl.domElement.toBlob(r, 'image/png'));
            scene.environmentIntensity = envRaster;
          } else {
            await (gl.compileAsync ? gl.compileAsync(scene, camera) : Promise.resolve());
            composer.render(0); composer.render(0); // second pass: AO denoise history settled
            onProgress?.(1);
            blob = await new Promise((r) => { composer.render(0); gl.domElement.toBlob(r, 'image/png'); });
          }
          composer.__ao.enabled = ao;
          return blob;
        } finally {
          gl.setPixelRatio(prev.dpr); gl.setSize(prev.w, prev.h, false);
          camera.aspect = prev.aspect; camera.updateProjectionMatrix();
          composer.setPixelRatio(prev.dpr); composer.setSize(prev.w, prev.h); composer.__ao.setSize(prev.w, prev.h);
          pt.renderScale = prev.scale; pt.tiles.copy(prev.tiles); pt.fadeDuration = prev.fade; pt.minSamples = prev.min;
          const sel2 = scene.getObjectByName('Selection'); if (sel2) sel2.visible = true;
          const dimG2 = scene.getObjectByName('Dimensions'); if (dimG2) dimG2.visible = true;
          s.ptKey = ''; s.busy = false;
        }
      },
    };
  }, [apiRef, gl, camera, composer, pt, scene, size, P]);

  // ---- The single per-frame update (priority 1: we render manually) ----------------------------------------
  useFrame((state, dtRaw) => {
    const s = st.current;
    if (s.busy) return;
    const dt = Math.min(dtRaw, 0.1);

    // 1. Controller for the current mode -> eye, tgt, fov
    let fov = camera.fov, active = s.active < 0 ? 0 : s.active, ev = 1;
    if (mode === 'tour') {
      // Critically damped spring from scroll position to camera time: no overshoot, frame-rate independent,
      // and interruptible (a reversal mid-flight simply re-targets the spring, the camera never jumps).
      const w = reduced ? 9 : 3.6;
      let rem = dt;
      while (rem > 1e-6) {
        const h = Math.min(rem, 1 / 240);
        const acc = w * w * ((window.__pinT ?? tRef.current) - s.cur) - 2 * w * s.vel; // __pinT: test hook
        s.vel += acc * h; s.cur += s.vel * h; rem -= h;
      }
      const goalT = window.__pinT ?? tRef.current;
      if (Math.abs(goalT - s.cur) < 1e-3 && Math.abs(s.vel) < 4e-3) { s.cur = goalT; s.vel = 0; }
      const r = sampleCamera(stops, s.cur, eye, tgt, { reduced });
      fov = r.fov; active = r.active; ev = r.ev;
    } else if (mode === 'walk') {
      const W = s.walk, k = walkKeys.current;
      const fwd = (k.f ? 1 : 0) - (k.b ? 1 : 0) + (W.wheel ?? 0), side = (k.r ? 1 : 0) - (k.l ? 1 : 0);
      W.wheel = (W.wheel ?? 0) * Math.exp(-dt * 6);
      if (k.tl) W.yaw -= dt * 1.4; if (k.tr) W.yaw += dt * 1.4;
      const speed = k.run ? 220 : 130; // cm/s (normal walking pace ~1.3 m/s)
      const sx = Math.sin(W.yaw), sy = -Math.cos(W.yaw);
      const wantX = (sx * fwd - sy * side) * speed, wantY = (sy * fwd + sx * side) * speed;
      const a = 1 - Math.exp(-dt * 8); // smoothed acceleration / deceleration
      W.vx += (wantX - W.vx) * a; W.vy += (wantY - W.vy) * a;
      // axis-separated collision against walls, columns, windows and tall furniture
      const nx = W.x + W.vx * dt; if (walkValid(walkMap, nx, W.y)) W.x = nx; else W.vx = 0;
      const ny = W.y + W.vy * dt; if (walkValid(walkMap, W.x, ny)) W.y = ny; else W.vy = 0;
      eye.set(W.x * CM, FLOOR_Y + EYE_WALK * CM, W.y * CM);
      tgt.set(eye.x + Math.sin(W.yaw) * Math.cos(W.pitch), eye.y + Math.sin(W.pitch), eye.z - Math.cos(W.yaw) * Math.cos(W.pitch));
      fov = 62;
      const room = S.rooms.find(([, , , , rects]) => rects.some((r) => { const [p, q, s2, t2] = norm(r); return W.x >= p && W.x <= s2 && W.y >= q && W.y <= t2; }));
      if (room && room[0] !== W.room) { W.room = room[0]; onWalkRoom?.(room[0]); }
    } else if (mode === 'orbit') {
      const O = s.orbit, damp = Math.exp(-dt * 7);
      O.th += O.dth * (1 - damp); O.ph += O.dph * (1 - damp); O.r *= 1 + O.dr * (1 - damp);
      O.dth *= damp; O.dph *= damp; O.dr *= damp;
      O.ph = THREE.MathUtils.clamp(O.ph, 0.15, O.box ? Math.PI - 0.35 : 1.45);
      O.r = THREE.MathUtils.clamp(O.r, O.rMin, O.rMax);
      tgt.set(O.tx, O.ty, O.tz);
      eye.set(O.tx + O.r * Math.sin(O.ph) * Math.sin(O.th), O.ty + O.r * Math.cos(O.ph), O.tz + O.r * Math.sin(O.ph) * Math.cos(O.th));
      if (O.box) { // stay inside the room: no clipping through walls, floor or ceiling
        eye.x = THREE.MathUtils.clamp(eye.x, O.box[0] * CM, O.box[2] * CM);
        eye.z = THREE.MathUtils.clamp(eye.z, O.box[1] * CM, O.box[3] * CM);
        eye.y = THREE.MathUtils.clamp(eye.y, FLOOR_Y + 0.3, O.maxY);
      } else eye.y = Math.max(eye.y, 1.2);
      fov = 55;
    } else if (mode === 'plan') {
      const Pp = s.plan, damp = Math.exp(-dt * 8);
      Pp.x += Pp.dx * (1 - damp); Pp.z += Pp.dz * (1 - damp); Pp.h *= 1 + Pp.dh * (1 - damp);
      Pp.dx *= damp; Pp.dz *= damp; Pp.dh *= damp;
      Pp.h = THREE.MathUtils.clamp(Pp.h, 6, 60);
      Pp.x = THREE.MathUtils.clamp(Pp.x, -4, 14); Pp.z = THREE.MathUtils.clamp(Pp.z, -4, 16);
      eye.set(Pp.x, FLOOR_Y + Pp.h, Pp.z + 0.01); tgt.set(Pp.x, FLOOR_Y, Pp.z);
      fov = 34;
    }
    if (Math.abs(eye.x - tgt.x) < 1e-4 && Math.abs(eye.z - tgt.z) < 1e-4) tgt.z -= 1e-3;

    // 2. Apply, blending from the previous mode's pose so switching never jumps.
    tmpObj.position.copy(eye); tmpObj.up.set(0, 1, 0); tmpObj.lookAt(tgt);
    if (s.blend < 1) {
      s.blend = Math.min(1, s.blend + dt / (reduced ? 0.01 : BLEND_S));
      const k = s.blend * s.blend * (3 - 2 * s.blend);
      camera.position.lerpVectors(s.fromPos, eye, k);
      camera.quaternion.slerpQuaternions(s.fromQ, tmpObj.quaternion, k);
      fov = THREE.MathUtils.lerp(s.fromFov, fov, k);
    } else {
      camera.position.copy(eye); camera.quaternion.copy(tmpObj.quaternion);
    }
    if (Math.abs(camera.fov - fov) > 1e-3) { camera.fov = fov; camera.updateProjectionMatrix(); }
    window.__camSettled = mode !== 'tour' || s.cur === tRef.current;
    if (mode === 'tour' && active !== s.active) { s.active = active; onActive(active); }
    const ey = camera.position.y;

    // 3. Cut-away: ceilings vanish above them; upper storeys only for the street shot.
    const showCeil = ey < FLOOR_Y + 2.6 && mode !== 'plan';
    const showUpper = ey < 9 && mode === 'tour' && stops[active]?.kind === 'exterior' && s.cur < 0.9;
    if (ceilRef.current) ceilRef.current.visible = showCeil;
    if (upperRef.current) upperRef.current.visible = showUpper;

    // 4. Exposure: interior compensation (as an architectural photographer would); one exposure shared by raster
    // and path tracing, eased over time so nothing jumps when the path tracer takes over.
    const inside = THREE.MathUtils.clamp((FLOOR_Y + 4.5 - ey) / 2.5, 0, 1);
    const evc = Math.min(ev, 2.2);
    const targetExp = P.exposure * (1 + inside * P.interiorGain * 0.7) * (1 + inside * (evc - 1) * 0.6);
    // Path tracing only indoors, standing still, when switched on; and its brighter exposure only once its image
    // is actually on screen (otherwise the raster view would brighten for nothing while samples accumulate).
    const willPT = realism && quality === 'high' && !showRef && showCeil && s.still >= 0.6 && s.ptState !== 'error';
    const ptShown = willPT && s.ptState === 'ready' && pt.samples >= PT_MIN;
    const goal = ptShown ? targetExp : targetExp * (1 - inside * 0.55) / (1 + inside * 0.24 * (evc - 1));
    s.exp += (goal - s.exp) * (1 - Math.exp(-dt * 3));
    gl.toneMappingExposure = s.exp;
    scene.environmentIntensity = P.env * (1 - inside * 0.82);
    for (const m of METALS) m.envMapIntensity = P.env * (1 - inside * 0.45);
    for (const m of Object.values(objMatsRef.current)) {
      const metal = m.metalness > 0.5, want = metal ? scene.environment : null;
      if (m.envMap !== want) { m.envMap = want; if (want) m.envMapRotation.copy(scene.environmentRotation); m.needsUpdate = true; }
      if (metal) m.envMapIntensity = P.env * (1 - inside * 0.45);
    }
    const pI = P.portal * THREE.MathUtils.smoothstep(inside, 0, 0.4);
    if (portalRef.current) for (const l of portalRef.current.children) if (l.isLight) l.intensity = pI * l.userData.area * PORTAL_GAIN;

    // 5. Sun shadow frustum: tight around the apartment indoors, wide outdoors.
    const L = sunRef.current;
    if (L) {
      const ext = showCeil ? 14 : 70;
      sunTarget.position.set(454 * CM, FLOOR_Y, 600 * CM);
      L.position.copy(sunTarget.position).addScaledVector(sunDir, 80);
      const cam = L.shadow.camera;
      if (cam.right !== ext) { cam.left = cam.bottom = -ext; cam.right = cam.top = ext; cam.updateProjectionMatrix(); }
    }

    // 6. Stillness detection (+ camera pose for the mini-map, in plan cm)
    if (camInfo) {
      camera.getWorldDirection(_dir);
      const c = camInfo.current; c.x = camera.position.x / CM; c.y = camera.position.z / CM; c.h = camera.position.y - FLOOR_Y;
      c.yaw = Math.atan2(_dir.z, _dir.x); c.fov = camera.fov * camera.aspect;
    }
    const moved = camera.position.distanceToSquared(s.last) > 1e-9 || 1 - Math.abs(camera.quaternion.dot(s.lastQ)) > 1e-9;
    s.last.copy(camera.position); s.lastQ.copy(camera.quaternion);
    s.still = moved ? 0 : s.still + dt;
    if (moved) s.camDirty = true;
    const loading = (window.__pendingLoads ?? 0) > 0;

    // 7. Adaptive pixel density. Frame times are sampled on every raster frame, but a change is applied only while
    // the camera is still: a resize reallocates every render target, and doing that mid-flight was itself a stutter.
    const max = Math.min(Q.dprMax, window.devicePixelRatio || 1);
    if (s.lastRendered && dtRaw < 0.25) s.ft.push(dtRaw);
    if (s.ft.length > 240) s.ft.shift();
    if (!moved && s.still > 0.3 && s.ft.length >= 60 && !loading && !willPT) {
      const recent = s.ft.slice(-60), avg = recent.reduce((x, y) => x + y, 0) / recent.length;
      let d = s.dpr;
      if (avg > 1 / 50 && d > 1) d = Math.max(1, d - 0.25);
      else if (avg < 1 / 57 && d < max && s.ft.length >= 240 && performance.now() - (s.lastDprChange ?? 0) > 20000) d = Math.min(max, d + 0.25);
      if (d !== s.dpr) { s.dpr = d; s.lastDprChange = performance.now(); s.ft.length = 0; setDpr(d); s.force = 60; }
    }
    if (s.dpr > max) { s.dpr = max; s.ft.length = 0; setDpr(max); }

    // 8. Raster. Nothing to redraw when the camera, exposure and scene are unchanged: skip the frame (saves the
    // GPU, battery and fan noise while someone reads a caption; also keeps the laptop from throttling).
    const settling = Math.abs(goal - s.exp) > 1e-3 || s.blend < 1 || loading;
    if (!willPT) {
      s.ptRunning = false;
      if (s.ptState === 'ready' && pt.samples > 0) { pt.reset(); }
      if (moved || settling || s.still < 0.5 || s.force > 0) { composer.render(dt); s.lastRendered = true; } else s.lastRendered = false;
      if (s.force > 0) s.force--;
      if (s.samples !== 0) { s.samples = 0; onSamples(0); }
      return;
    }
    s.lastRendered = false;

    // 9. Path tracing (opt-in). The scene BVH is built once per option / lighting setup, in a worker.
    const key = `${showUpper}`;
    if (s.ptKey !== key && s.ptState !== 'building') {
      s.ptState = 'building';
      const envRaster = scene.environmentIntensity;
      scene.environmentIntensity = P.env;
      // Window panes are left out of the path-traced BVH (they would block next-event estimation of sun and
      // sky); frames, sills and heads stay. The raster preview still shows the glass.
      const glazing = scene.getObjectByName('Glazing');
      if (glazing) glazing.visible = false;
      if (portalRef.current) portalRef.current.visible = false;
      PT_READ.on = true;
      const done = () => { s.ptKey = key; s.ptState = 'ready'; s.ptMat = false; s.camDirty = true; };
      const restore = () => { PT_READ.on = false; if (glazing) glazing.visible = true; if (portalRef.current) portalRef.current.visible = true; scene.environmentIntensity = envRaster; };
      if (pt.__worker) {
        const job = pt.setSceneAsync(scene, camera);
        restore(); // the scene is captured synchronously; the BVH is built off-thread
        job.then(done, () => { s.ptState = 'error'; });
      } else { pt.setScene(scene, camera); restore(); done(); }
    }
    if (s.ptState !== 'ready') { composer.render(dt); return; }
    if (s.ptMat) { PT_READ.on = true; pt.updateMaterials(); PT_READ.on = false; s.ptMat = false; }
    if (s.camDirty) { pt.updateCamera(); s.camDirty = false; }
    if (s.force > 0 || settling || !s.ptRunning) { pt.__needRaster = true; if (s.force > 0) s.force--; }
    s.ptRunning = true;
    pt.renderScale = 0.75 / gl.getPixelRatio();
    pt.renderSample(); // draws the raster view (rasterizeSceneCallback) until PT_MIN samples, then fades in
    const n = Math.floor(pt.samples);
    if (n !== s.samples) { s.samples = n; onSamples(n); }
  }, 1);

  const labels = useMemo(() => shell.labels.filter((l) => l.area > 1.2), [shell]);
  const labelAvoid = useMemo(() => labels.map((l) => [new THREE.Vector3(l.x * CM, FLOOR_Y + 0.05, l.y * CM), 96, 44]), [labels]);

  return (
    <>
      <directionalLight ref={sunRef} intensity={P.sun} color={preset === 'evening' ? '#ffb27a' : '#fff4e6'} castShadow={P.sun > 0}
        shadow-mapSize={[Q.shadow, Q.shadow]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-camera-near={1} shadow-camera-far={200} target={sunTarget} />
      <primitive object={sunTarget} />
      <group ref={lampRef} name="Lamps">
        {lightsOn && furn.lights.map((l) => (
          <pointLight key={l.name} position={[l.x * CM, FLOOR_Y + l.z * CM, l.y * CM]} intensity={l.kind === 'pendant' ? 14 : 9} distance={7} decay={2} color={lampColor} />
        ))}
      </group>
      <group ref={portalRef} name="WindowPortals">
        {portalTargets.map((o, i) => <primitive key={`t${i}`} object={o} />)}
        {portals.map((p, i) => (
          <spotLight key={p.name} position={p.pos} target={portalTargets[i]} angle={Math.PI / 2 * 0.99} penumbra={1} decay={2} distance={10}
            intensity={0} color={P.portalColor} userData={{ area: p.w * p.h }} />
        ))}
      </group>
      <group name="Apartment">
        <Merged list={shellMain} name="Shell" mats={objMats} />
        <group ref={ceilRef}><Merged list={shell.ceilings} name="Ceilings" /></group>
        <Merged list={shell.glass} name="Glazing" cast={false} />
        <group name="Doors">
          {doorGeoms.map((d) => (
            <mesh key={d.name} castShadow receiveShadow material={d.entry ? MATS.Oak : MATS.White} geometry={d.g} name={`Door_${d.name}`} />
          ))}
        </group>
        <Merged list={furnMerged} name="Furniture" mats={objMats} />
        {selBox && <primitive object={selBox} />}
        {dragGroup && <primitive object={dragGroup} />}
        {dimItems && <Dimensions S={SF} items={dimItems} show={dims} dpr={gl.getPixelRatio()} avoid={mode === 'plan' ? labelAvoid : null} focus={mode === 'tour' ? stops[activeIdx]?.room ?? null : null} />}
        <Merged list={furn.glass} name="FurnitureGlass" cast={false} />
        {furn.plants.map((p, i) => <Plant key={p.name} {...p} idx={i} />)}
      </group>
      <group name="Site">
        <Merged list={site.lower} name="HostLower" />
        <group ref={upperRef}><Merged list={site.upper} name="HostUpper" /></group>
        <Merged list={site.neighbours} name="Neighbours" />
        <Merged list={site.streets} name="Streets" cast={false} />
        <Merged list={site.trees} name="Trees" />
      </group>
      {showRef && <RefOverlay S={S} />}
      {mode === 'plan' && labels.map((l) => (
        <Html key={l.id} position={[l.x * CM, FLOOR_Y + 0.05, l.y * CM]} center zIndexRange={[3, 0]}>
          <button className="plan-label" onClick={() => onPlanPick?.(l.id)}>
            <b>{roomName(l.id, lang)}</b><small>{l.area.toFixed(1)} {lang === 'en' ? 'm²' : 'מ״ר'}</small>
          </button>
        </Html>
      ))}
    </>
  );
}

useGLTF.preload('/assets/models/potted_plant_02/potted_plant_02.gltf');
useGLTF.preload('/assets/models/potted_plant_04/potted_plant_04.gltf');
