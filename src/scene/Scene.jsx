import * as THREE from 'three';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, Html } from '@react-three/drei';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { WebGLPathTracer, DenoiseMaterial } from 'three-gpu-pathtracer';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { N8AOPass } from 'n8ao';
import { norm } from '../lib/plan.js';

RectAreaLightUniformsLib.init();
import { MATS, PT_READ } from '../lib/materials.js';
import { buildShell } from '../lib/shell.js';
import { buildFurniture } from '../lib/furniture.js';
import { buildSite } from '../lib/site.js';
import { sampleCamera } from '../lib/tour.js';
import { sunPosition } from '../lib/sun.js';
import { azimuthToWorld, CM, FLOOR_Y, WALL_H } from '../lib/plan.js';

export const PRESETS = {
  morning: { label: 'בוקר', doy: 110, hour: 9 + 40 / 60, hdri: 'kloofendal_43d_clear_puresky', env: 1.0, sun: 4.2, lights: false, exposure: 1.0, interiorGain: 2.2, portal: 4, portalColor: '#dfe9f5' },
  evening: { label: 'שקיעה', doy: 110, hour: 19.0, hdri: 'qwantani_dusk_2_puresky', env: 1.0, sun: 1.6, lights: true, exposure: 1.15, interiorGain: 3, portal: 1.6, portalColor: '#ffc89a' },
  night: { label: 'לילה', doy: 110, hour: 21.5, hdri: 'qwantani_night_puresky', env: 1.6, sun: 0, lights: true, exposure: 1.25, interiorGain: 1, portal: 0.15, portalColor: '#8fa6c8' },
};

function Merged({ list, cast = true, receive = true, name }) {
  return (
    <group name={name}>
      {list.map(({ mat, geometry }, i) => (
        <mesh key={i} geometry={geometry} material={MATS[mat]} castShadow={cast && mat !== 'Glass'} receiveShadow={receive} name={`${name}_${mat}`} />
      ))}
    </group>
  );
}

function Plant({ x, y, h, idx }) {
  const gltf = useGLTF(idx % 2 ? '/assets/models/potted_plant_04/potted_plant_04.gltf' : '/assets/models/potted_plant_02/potted_plant_02.gltf');
  const obj = useMemo(() => {
    const o = gltf.scene.clone(true);
    const box = new THREE.Box3().setFromObject(o);
    const s = (h * CM) / (box.max.y - box.min.y);
    o.scale.setScalar(s);
    o.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
    return o;
  }, [gltf, h]);
  return <primitive object={obj} position={[x * CM, FLOOR_Y, y * CM]} />;
}

function RefOverlay({ S }) {
  const tex = useMemo(() => { const t = new THREE.TextureLoader().load(`/ref/${S.ref}`); t.colorSpace = THREE.SRGBColorSpace; return t; }, [S.ref]);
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

export function Scene({ S, stops, tRef, preset, realism, showRef, onActive, onSamples, onReady }) {
  const { gl, scene, camera, size } = useThree();
  const P = PRESETS[preset];
  const shell = useMemo(() => buildShell(S), [S]);
  const furn = useMemo(() => buildFurniture(S), [S]);
  const doorGeoms = useMemo(() => shell.doors.map((d) => {
    const [a, b, c, e] = d.rect;
    const g = new THREE.BoxGeometry((c - a) * CM, 2.06, (e - b) * CM);
    g.translate(((a + c) / 2) * CM, FLOOR_Y + 1.03, ((b + e) / 2) * CM);
    return { ...d, g };
  }), [shell]);
  const site = useMemo(() => buildSite(), []);
  const ceilRef = useRef(), upperRef = useRef(), sunRef = useRef(), sunTarget = useMemo(() => new THREE.Object3D(), []);
  const [envReady, setEnvReady] = useState(0);
  const hdriSunPhi = useRef({});

  // Sun from date/time (NOAA), mapped to world through the building bearing.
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
      if (!alive) return;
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
      hdriSunPhi.current = { phiHdri, phiSun };
      const old = scene.environment;
      scene.environment = tex; scene.background = tex;
      scene.environmentRotation.set(0, phiHdri - phiSun, 0);
      scene.backgroundRotation.set(0, phiHdri - phiSun, 0);
      scene.environmentIntensity = P.env; scene.backgroundIntensity = P.env;
      if (old && old !== tex) old.dispose();
      setEnvReady((v) => v + 1);
    });
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    MATS.Lamp.emissiveIntensity = P.lights ? 6 : 0;
    return () => { alive = false; };
  }, [P, sunDir, gl, scene]);

  // Path tracer (three-gpu-pathtracer, WebGL). Raster while moving, progressive path tracing when still.
  const pt = useMemo(() => {
    const p = new WebGLPathTracer(gl);
    p.bounces = 5; p.transmissiveBounces = 6; p.filterGlossyFactor = 0.5;
    p.minSamples = 3; p.fadeDuration = 1400; p.renderDelay = 0; p.renderScale = 0.8;
    p.dynamicLowRes = false; p.tiles.set(1, 1);
    p.rasterizeSceneCallback = () => { p.__composer ? p.__composer.render() : gl.render(scene, camera); };
    // Edge-aware denoise on the accumulated image (three-gpu-pathtracer's DenoiseMaterial).
    const dq = new FullScreenQuad(new DenoiseMaterial({ map: null, blending: THREE.NoBlending, premultipliedAlpha: gl.getContextAttributes().premultipliedAlpha }));
    p.renderToCanvasCallback = (target, renderer, quad) => {
      const m = dq.material;
      // stronger smoothing while few samples have accumulated, relaxing as the image converges
      const n = p.samples;
      m.sigma = n < 32 ? 8 : n < 128 ? 6 : 4; m.threshold = n < 32 ? 0.06 : n < 128 ? 0.04 : 0.025; m.kSigma = 1.0;
      m.opacity = quad.material.opacity;
      m.map = quad.material.map;
      const ac = renderer.autoClear; renderer.autoClear = false; dq.render(renderer); renderer.autoClear = ac;
    };
    return p;
  }, [gl]);
  useEffect(() => () => pt.dispose(), [pt]);

  // Raster-only "light portals": soft area lights in every window opening, facing into the rooms, standing in for
  // the sky light that the raster renderer cannot bounce. They are excluded from the path tracer (which computes
  // the real daylight).
  const portals = useMemo(() => S.windows.map(([name, x1, y1, x2, y2, sill, head]) => {
    const [a, b, c, d] = norm([x1, y1, x2, y2]);
    const alongX = c - a >= d - b;
    const inRoom = (x, y) => S.rooms.some(([, , , , rects]) => rects.some((r) => { const [p, q, s2, t] = norm(r); return x > p && x < s2 && y > q && y < t; }));
    const cx = (a + c) / 2, cy = (b + d) / 2;
    let nx = 0, ny = 0;
    if (alongX) ny = inRoom(cx, d + 40) ? 1 : -1; else nx = inRoom(c + 40, cy) ? 1 : -1;
    const fx = alongX ? cx : nx > 0 ? c + 1 : a - 1, fy = alongX ? (ny > 0 ? d + 1 : b - 1) : cy;
    return { name, w: (alongX ? c - a : d - b) * CM, h: (head - sill) * CM, pos: [fx * CM, FLOOR_Y + ((sill + head) / 2) * CM, fy * CM], look: [(fx + nx * 100) * CM, FLOOR_Y + ((sill + head) / 2) * CM - 0.4, (fy + ny * 100) * CM] };
  }), [S]);
  const portalRef = useRef();
  useEffect(() => {
    portalRef.current?.children.forEach((l, i) => l.lookAt(...portals[i].look));
  }, [portals]);

  // Raster pipeline: N8AO ambient occlusion -> output (tone mapping + sRGB).
  const composer = useMemo(() => {
    const c = new EffectComposer(gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    const ao = new N8AOPass(scene, camera, 1, 1);
    Object.assign(ao.configuration, { aoRadius: 0.55, distanceFalloff: 0.35, intensity: 2.2, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 10, halfRes: true, gammaCorrection: false, screenSpaceRadius: false });
    c.addPass(ao);
    c.addPass(new OutputPass());
    c.__ao = ao;
    return c;
  }, [gl, scene, camera]);
  useEffect(() => {
    const dpr = gl.getPixelRatio();
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
  }, [composer, size, gl]);
  useEffect(() => { pt.__composer = composer; return () => composer.dispose(); }, [composer, pt]);

  const st = useRef({ cur: tRef.current, vel: 0, exp: 1, last: new THREE.Vector3(), lastT: new THREE.Vector3(), still: 0, ptKey: '', active: -1, samples: -1 });
  const eye = useMemo(() => new THREE.Vector3(), []), tgt = useMemo(() => new THREE.Vector3(), []);
  const lightsOn = P.lights;

  useEffect(() => { st.current.ptKey = ''; }, [S, preset, envReady, showRef, size.width, size.height]);
  useEffect(() => { window.__debug = { MATS, scene, pt, resetPT: () => { st.current.ptKey = ''; } }; }, [scene, pt]);

  useFrame((state, dt) => {
    const s = st.current;
    // Critically damped spring from scroll position to camera time: gentle acceleration and deceleration,
    // never overshooting, independent of frame rate.
    const w = 2.6;
    let rem = Math.min(dt, 0.25);
    while (rem > 1e-6) {
      const h = Math.min(rem, 1 / 120);
      const acc = w * w * (tRef.current - s.cur) - 2 * w * s.vel;
      s.vel += acc * h; s.cur += s.vel * h; rem -= h;
    }
    if (Math.abs(tRef.current - s.cur) < 1.5e-3 && Math.abs(s.vel) < 6e-3) { s.cur = tRef.current; s.vel = 0; }
    window.__camSettled = s.cur === tRef.current;
    const r = sampleCamera(stops, s.cur, eye, tgt);
    camera.position.copy(eye);
    camera.up.set(0, 1, 0);
    if (Math.abs(eye.x - tgt.x) < 1e-3 && Math.abs(eye.z - tgt.z) < 1e-3) tgt.z -= 1e-3;
    camera.lookAt(tgt);
    if (Math.abs(camera.fov - r.fov) > 1e-3) { camera.fov = r.fov; camera.updateProjectionMatrix(); }
    if (r.active !== s.active) { s.active = r.active; onActive(r.active); }

    // Cut-away: ceilings vanish when the camera rises above them; upper storeys only for the street shot.
    const showCeil = eye.y < FLOOR_Y + 2.6;
    const showUpper = eye.y < 9 && stops[r.active]?.kind === 'exterior' && s.cur < 0.9;
    if (ceilRef.current) ceilRef.current.visible = showCeil;
    if (upperRef.current) upperRef.current.visible = showUpper;
    // Interior exposure compensation (as an architectural photographer would). One exposure for raster and
    // path tracing, eased over time, so nothing jumps when the path tracer takes over.
    const inside = THREE.MathUtils.clamp((FLOOR_Y + 4.5 - eye.y) / 2.5, 0, 1);
    const ev = Math.min(r.ev ?? 1, 2.2);
    const targetExp = P.exposure * (1 + inside * P.interiorGain * 0.7) * (1 + inside * (ev - 1) * 0.6);
    const willPT = realism && !showRef && s.still >= 0.6;
    const goal = willPT ? targetExp : targetExp * (1 - inside * 0.55) / (1 + inside * 0.24 * (ev - 1));
    s.exp += (goal - s.exp) * (1 - Math.exp(-dt * 3));
    gl.toneMappingExposure = s.exp;
    // Raster calibration: sky light indoors is mostly occluded, so the unshadowed environment term is scaled
    // down and the window portals carry the daylight instead.
    scene.environmentIntensity = P.env * (1 - inside * 0.82);
    if (portalRef.current) portalRef.current.visible = inside > 0.01;

    // Sun shadow frustum: tight around the apartment indoors, wide outdoors.
    const L = sunRef.current;
    if (L) {
      const ext = showCeil ? 14 : 70;
      const c = new THREE.Vector3(454 * CM, FLOOR_Y, 600 * CM);
      sunTarget.position.copy(c);
      L.position.copy(c).addScaledVector(sunDir, 80);
      const cam = L.shadow.camera;
      if (cam.right !== ext) { cam.left = cam.bottom = -ext; cam.right = cam.top = ext; cam.updateProjectionMatrix(); }
    }

    const moved = eye.distanceToSquared(s.last) > 1e-8 || tgt.distanceToSquared(s.lastT) > 1e-8;
    s.last.copy(eye); s.lastT.copy(tgt);
    s.still = moved ? 0 : s.still + dt;
    if (moved) s.camDirty = true;

    const loading = (window.__pendingLoads ?? 0) > 0;
    if (!realism || showRef || s.still < 0.6 || loading) {
      composer.render(dt);
      if (s.samples !== 0) { s.samples = 0; onSamples(0); }
      return;
    }
    const key = `${showCeil}|${showUpper}`;
    if (s.ptKey !== key) {
      const envRaster = scene.environmentIntensity;
      scene.environmentIntensity = P.env;
      // Window panes are left out of the path-traced BVH (they would block next-event estimation of sun and sky);
      // frames, sills and heads stay. The raster preview still shows the glass.
      const glazing = scene.getObjectByName('Glazing');
      const pv = portalRef.current?.visible;
      if (glazing) glazing.visible = false;
      if (portalRef.current) portalRef.current.visible = false;
      PT_READ.on = true;
      pt.setScene(scene, camera);
      PT_READ.on = false;
      if (glazing) glazing.visible = true;
      if (portalRef.current) portalRef.current.visible = pv;
      scene.environmentIntensity = envRaster;
      s.ptKey = key;
      s.camDirty = false;
    } else if (s.camDirty) {
      pt.updateCamera();
      s.camDirty = false;
    }
    pt.renderSample();
    const n = Math.floor(pt.samples);
    if (n !== s.samples) { s.samples = n; onSamples(n); }
  }, 1);

  useEffect(() => { onReady?.(); }, [onReady]);

  return (
    <>
      <directionalLight ref={sunRef} intensity={P.sun} color={preset === 'evening' ? '#ffb27a' : '#fff4e6'} castShadow={P.sun > 0}
        shadow-mapSize={[2048, 2048]} shadow-radius={4} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-camera-near={1} shadow-camera-far={200} target={sunTarget} />
      <primitive object={sunTarget} />
      {lightsOn && furn.lights.map((l, i) => (
        <pointLight key={l.name} position={[l.x * CM, FLOOR_Y + l.z * CM, l.y * CM]} intensity={l.kind === 'pendant' ? 14 : 9} distance={7} decay={2} color="#ffd8a8" />
      ))}
      <group ref={portalRef} name="WindowPortals">
        {portals.map((p) => (
          <rectAreaLight key={p.name} position={p.pos} width={p.w} height={p.h} intensity={P.portal} color={P.portalColor} />
        ))}
      </group>
      <group name="Apartment">
        <Merged list={shell.main} name="Shell" />
        <group ref={ceilRef}><Merged list={shell.ceilings} name="Ceilings" /></group>
        <Merged list={shell.glass} name="Glazing" cast={false} />
        <group name="Doors">
          {doorGeoms.map((d) => (
            <mesh key={d.name} castShadow receiveShadow material={d.entry ? MATS.Oak : MATS.White} geometry={d.g} name={`Door_${d.name}`} />
          ))}
        </group>
        <Merged list={furn.merged} name="Furniture" />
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
    </>
  );
}

useGLTF.preload('/assets/models/potted_plant_02/potted_plant_02.gltf');
useGLTF.preload('/assets/models/potted_plant_04/potted_plant_04.gltf');
