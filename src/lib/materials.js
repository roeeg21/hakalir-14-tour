import * as THREE from 'three';

// PBR texture sets: Poly Haven (CC0). `size` = real-world tile size in metres (geometry UVs are in metres, so every
// texture keeps its physical scale whatever the size of the surface).
export const TEXSETS = {
  // The board asks for small *greyish* terrazzo; the CC0 scan is warm brown, so its colour map is converted to grey on load.
  terrazzo: { id: 'terrazzo_tiles', size: 1.2, filter: 'grayscale(1) brightness(1.45) contrast(0.9)' },
  oakFloor: { id: 'wood_floor', size: 2.0 },
  oak: { id: 'oak_veneer_01', size: 1.0 },
  birch: { id: 'plywood', size: 1.2, filter: 'brightness(1.5) saturate(0.75)' }, // board: pale birch; the scan is darker
  plaster: { id: 'painted_plaster_wall', size: 2.0 },
  linen: { id: 'rough_linen', size: 0.4 },
  fabric: { id: 'fabric_pattern_07', size: 0.5 },
  leather: { id: 'fabric_leather_02', size: 0.6 },
  marble: { id: 'marble_01', size: 1.0 },
  tile: { id: 'floor_tiles_02', size: 1.2 },
  carpet: { id: 'dirty_carpet', size: 1.0 },
  asphalt: { id: 'asphalt_02', size: 4.0 },
  paving: { id: 'rectangular_paving', size: 2.0 },
  facade: { id: 'grey_plaster', size: 3.0 },
};

const loader = new THREE.TextureLoader();
const texCache = new Map();
export const TEX_OPTS = { anisotropy: 8 };
function loadMap(id, kind, srgb, filter) {
  const key = `${id}/${kind}/${filter ?? ''}`;
  if (texCache.has(key)) return texCache.get(key);
  const t = loader.load(`/assets/textures/${id}/${kind}.jpg`, filter ? (tex) => {
    // Colour correction in a canvas; clones share `source`, so every user of the map gets the corrected image.
    const img = tex.image, c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d'); ctx.filter = filter; ctx.drawImage(img, 0, 0);
    tex.source.data = c; tex.source.needsUpdate = true;
  } : undefined, undefined, () => {
    // Missing file: neutral 1×1 stand-in (white albedo/roughness, flat normal) so the material keeps its base colour.
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const ctx = c.getContext('2d'); ctx.fillStyle = kind === 'nor' ? '#8080ff' : '#ffffff'; ctx.fillRect(0, 0, 1, 1);
    t.source.data = c; t.source.needsUpdate = true;
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = TEX_OPTS.anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}
// Raise texture filtering to what the GPU supports (called once the renderer exists).
export function setMaxAnisotropy(n) {
  TEX_OPTS.anisotropy = n;
  for (const m of Object.values(MATS)) for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) { m[k].anisotropy = n; m[k].needsUpdate = true; }
}

function texturize(mat, setKey, { normal = 1, rough = true, diffuse = true } = {}) {
  // Each material owns clones of the cached textures (own repeat); dispose the previous clones on swap.
  for (const k of ['map', 'normalMap', 'roughnessMap']) if (mat[k]) { mat[k].dispose(); mat[k] = null; }
  const set = TEXSETS[setKey];
  if (set) {
    const rep = 1 / set.size;
    mat.map = diffuse ? loadMap(set.id, 'diff', true, set.filter).clone() : null;
    mat.normalMap = loadMap(set.id, 'nor', false).clone();
    mat.roughnessMap = rough ? loadMap(set.id, 'rough', false).clone() : null;
    for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) { t.repeat.set(rep, rep); t.anisotropy = TEX_OPTS.anisotropy; }
    mat.normalScale = new THREE.Vector2(normal, normal);
  }
  mat.needsUpdate = true;
  return mat;
}

const std = (o) => new THREE.MeshStandardMaterial(o);
// three-gpu-pathtracer@0.0.24 renders MeshPhysicalMaterial black with three r187 (verified in tests), so every
// material is MeshStandardMaterial. Glass/sheer carry plain `transmission`/`ior` fields that the path tracer reads;
// the raster preview shows them as simple transparency.
export const PT_READ = { on: false };
const glassy = (m, transmission, ior) => {
  // Exposed only while the path tracer reads materials, so the raster renderer never compiles a transmission shader.
  Object.defineProperty(m, 'transmission', { get: () => (PT_READ.on ? transmission : 0), set: () => {}, configurable: true });
  Object.defineProperty(m, 'ior', { get: () => (PT_READ.on ? ior : 1.5), set: () => {}, configurable: true });
  return m;
};

// One shared material per spec material name, so edits propagate to every mesh and to the path tracer.
// Roughness values are typical measured ranges for the finish (matte paint ~0.9, honed terrazzo ~0.4–0.5,
// oiled oak ~0.5–0.6, brushed stainless ~0.3–0.4, glazed ceramic ~0.1–0.2).
export const MATS = {
  Plaster: texturize(std({ color: '#ebe2d4', roughness: 0.92 }), 'plaster', { normal: 0.5, diffuse: false }),
  Concrete: texturize(std({ color: '#c9c5bc', roughness: 0.95 }), 'facade', { normal: 0.6, diffuse: false }),
  Terrazzo: texturize(std({ color: '#ffffff', roughness: 0.45 }), 'terrazzo', { normal: 0.4 }),
  OakFloor: texturize(std({ color: '#ffffff', roughness: 0.55 }), 'oakFloor', { normal: 0.6 }),
  Tile: texturize(std({ color: '#e9e6df', roughness: 0.3 }), 'tile', { normal: 0.5 }),
  Oak: texturize(std({ color: '#ffffff', roughness: 0.55 }), 'oak', { normal: 0.5 }),
  Birch: texturize(std({ color: '#ffffff', roughness: 0.6 }), 'birch', { normal: 0.4 }),
  Steel: std({ color: '#c4c4c0', metalness: 1, roughness: 0.34 }),
  Chrome: std({ color: '#e6e6e3', metalness: 1, roughness: 0.1 }),
  DarkGlass: std({ color: '#15191c', metalness: 0.2, roughness: 0.06 }),
  Panel: std({ color: '#d6d6d2', roughness: 0.35 }),
  HobMark: std({ color: '#5a5a5a', roughness: 0.4 }),
  Fabric: texturize(std({ color: '#8e4632', roughness: 0.95 }), 'linen', { normal: 0.8, diffuse: false }),
  Linen: texturize(std({ color: '#e7e1d5', roughness: 0.95 }), 'linen', { normal: 0.6, diffuse: false }),
  Sheer: glassy(std({ color: '#f6f3ec', roughness: 0.95, transparent: true, opacity: 0.55, side: 2, depthWrite: false }), 0.6, 1.0),
  White: std({ color: '#f4f4f1', roughness: 0.14 }),
  Black: std({ color: '#1d1d1d', roughness: 0.45 }),
  Bronze: std({ color: '#6a4d33', metalness: 0.85, roughness: 0.38 }),
  Glass: glassy(std({ color: '#ffffff', metalness: 0, roughness: 0.02, transparent: true, opacity: 0.1, depthWrite: false }), 1.0, 1.5),
  Rug: texturize(std({ color: '#cfc6b4', roughness: 1 }), 'carpet', { normal: 0.4 }),
  Stone: texturize(std({ color: '#ffffff', roughness: 0.3 }), 'marble', { normal: 0.2 }),
  Pot: std({ color: '#a86d4c', roughness: 0.85 }),
  Foliage: std({ color: '#4f6b3a', roughness: 0.8 }),
  Lamp: std({ color: '#fff6e5', emissive: '#ffd9a0', emissiveIntensity: 0, roughness: 0.6 }),
  Facade: texturize(std({ color: '#efebe2', roughness: 0.92 }), 'facade', { normal: 0.6, diffuse: false }),
  Neighbour: texturize(std({ color: '#e4dfd4', roughness: 0.92 }), 'facade', { normal: 0.6, diffuse: false }),
  Asphalt: texturize(std({ color: '#7d7d7d', roughness: 0.95 }), 'asphalt', { normal: 0.6 }),
  Sidewalk: texturize(std({ color: '#d2cdc2', roughness: 0.9 }), 'paving', { normal: 0.6 }),
  Ground: std({ color: '#b8ad94', roughness: 1 }),
  Trunk: std({ color: '#5b4a3a', roughness: 0.9 }),
  TreeLeaf: std({ color: '#5d7a45', roughness: 0.85 }),
  NeighbourGlass: std({ color: '#3d4a52', metalness: 0.1, roughness: 0.08 }),
};
Object.entries(MATS).forEach(([k, m]) => (m.name = k));
MATS.Glass.side = THREE.DoubleSide;

export const ROOM_FLOOR_MAT = { terrazzo: 'Terrazzo', oak: 'OakFloor', tile: 'Tile' };

// Editable finishes. `src`: 'board' = Levinberg Architects material board (ת״א deck p. 17), 'parquet' = the deck's
// parquet option (p. 22), 'plan' = finish given in the plan data, 'alt' = comparison only (not selected).
// Colours of board items are matched by eye from the board photograph: approximate, not manufacturer colours.
// No product codes are given because no products have been specified.
export const FINISHES = {
  walls: {
    label: { he: 'קירות', en: 'Walls' }, mat: 'Plaster',
    options: [
      { key: 'mineral', src: 'board', label: { he: 'טיח מינרלי חם', en: 'Warm mineral plaster' }, color: '#ebe2d4' },
      { key: 'white', src: 'alt', label: { he: 'לבן גיר', en: 'Chalk white' }, color: '#f3f1ec' },
      { key: 'sand', src: 'alt', label: { he: 'חול', en: 'Sand' }, color: '#e2d3bd' },
      { key: 'sage', src: 'alt', label: { he: 'מרווה', en: 'Sage' }, color: '#d5d9cb' },
      { key: 'grey', src: 'alt', label: { he: 'אפור בהיר', en: 'Light grey' }, color: '#d9d9d6' },
    ],
  },
  publicFloor: {
    label: { he: 'ריצוף סלון/מטבח', en: 'Living & kitchen floor' }, mat: 'Terrazzo', swap: true,
    options: [
      { key: 'terrazzo', src: 'board', label: { he: 'טרצו קטן אפרפר', en: 'Small grey terrazzo' }, tex: 'terrazzo', color: '#ffffff', roughness: 0.45, normal: 0.4 },
      { key: 'oak', src: 'parquet', label: { he: 'פרקט אלון', en: 'Oak parquet' }, tex: 'oakFloor', color: '#ffffff', roughness: 0.55, normal: 0.6 },
      { key: 'microcement', src: 'alt', label: { he: 'מיקרוטופינג', en: 'Microcement' }, tex: 'facade', color: '#c9c4ba', roughness: 0.7, normal: 0.3 },
      { key: 'marble', src: 'alt', label: { he: 'שיש', en: 'Marble' }, tex: 'marble', color: '#ffffff', roughness: 0.25, normal: 0.2 },
    ],
  },
  bedroomFloor: {
    label: { he: 'ריצוף חדרי שינה', en: 'Bedroom floor' }, mat: 'OakFloor', swap: true,
    options: [
      { key: 'oak', src: 'plan', label: { he: 'פרקט אלון', en: 'Oak parquet' }, tex: 'oakFloor', color: '#ffffff', roughness: 0.55, normal: 0.6 },
      { key: 'terrazzo', src: 'alt', label: { he: 'טרצו', en: 'Terrazzo' }, tex: 'terrazzo', color: '#ffffff', roughness: 0.45, normal: 0.4 },
      { key: 'smoked', src: 'alt', label: { he: 'אלון מעושן', en: 'Smoked oak' }, tex: 'oakFloor', color: '#8d7a66', roughness: 0.55, normal: 0.6 },
      { key: 'carpet', src: 'alt', label: { he: 'שטיח מקיר לקיר', en: 'Wall-to-wall carpet' }, tex: 'carpet', color: '#cfc6b4', roughness: 1, normal: 0.4 },
    ],
  },
  cabinets: {
    label: { he: 'ארונות ומטבח', en: 'Kitchen & joinery' }, mat: 'Birch', swap: true,
    options: [
      { key: 'birch', src: 'board', label: { he: 'עץ בירץ', en: 'Birch' }, tex: 'birch', color: '#ffffff', roughness: 0.6, normal: 0.25 },
      { key: 'oak', src: 'alt', label: { he: 'פורניר אלון', en: 'Oak veneer' }, tex: 'oak', color: '#ffffff', roughness: 0.55, normal: 0.3 },
      { key: 'white', src: 'alt', label: { he: 'לבן מט', en: 'Matt white' }, tex: null, color: '#efede8', roughness: 0.5 },
      { key: 'olive', src: 'alt', label: { he: 'זית', en: 'Olive' }, tex: null, color: '#7d7f62', roughness: 0.5 },
    ],
  },
  counter: {
    label: { he: 'משטח עבודה', en: 'Countertop' }, mat: 'Steel', swap: true,
    options: [
      { key: 'steel', src: 'board', label: { he: 'נירוסטה', en: 'Stainless steel' }, tex: null, color: '#c4c4c0', metalness: 1, roughness: 0.34 },
      { key: 'marble', src: 'alt', label: { he: 'שיש בהיר', en: 'Light marble' }, tex: 'marble', color: '#ffffff', metalness: 0, roughness: 0.25, normal: 0.2 },
      { key: 'black', src: 'alt', label: { he: 'אבן כהה', en: 'Dark stone' }, tex: null, color: '#262626', metalness: 0, roughness: 0.35 },
    ],
  },
  upholstery: {
    label: { he: 'ריפוד ספה', en: 'Sofa upholstery' }, mat: 'Fabric', swap: true,
    options: [
      { key: 'earth', src: 'board', label: { he: 'טקסטיל אדום אדמה', en: 'Earth-red textile' }, tex: 'linen', diffuse: false, color: '#8e4632', roughness: 0.95, normal: 0.8 },
      { key: 'stone', src: 'alt', label: { he: 'אריג אבן', en: 'Stone weave' }, tex: 'fabric', diffuse: false, color: '#8d8a82', roughness: 0.95, normal: 0.8 },
      { key: 'linen', src: 'alt', label: { he: 'פשתן בהיר', en: 'Light linen' }, tex: 'linen', diffuse: false, color: '#e2dbcc', roughness: 0.95, normal: 0.6 },
      { key: 'leather', src: 'alt', label: { he: 'עור קוניאק', en: 'Cognac leather' }, tex: 'leather', diffuse: false, color: '#8a5a36', roughness: 0.5, normal: 0.5 },
    ],
  },
  wood: {
    label: { he: 'עץ ריהוט', en: 'Furniture wood' }, mat: 'Oak',
    options: [
      { key: 'natural', src: 'alt', label: { he: 'אלון טבעי', en: 'Natural oak' }, color: '#ffffff' },
      { key: 'smoked', src: 'alt', label: { he: 'אלון מעושן', en: 'Smoked oak' }, color: '#7b6551' },
      { key: 'walnut', src: 'alt', label: { he: 'אגוז', en: 'Walnut' }, color: '#6e4b34' },
    ],
  },
  bathTiles: {
    label: { he: 'אריחי חדרי רחצה', en: 'Bathroom tiles' }, mat: 'Tile', swap: true,
    options: [
      { key: 'grey', src: 'plan', label: { he: 'אריח אפור בהיר', en: 'Light grey tile' }, tex: 'tile', color: '#e9e6df', roughness: 0.3, normal: 0.5 },
      { key: 'terrazzo', src: 'alt', label: { he: 'טרצו (כמו הסלון)', en: 'Terrazzo (as living)' }, tex: 'terrazzo', color: '#ffffff', roughness: 0.45, normal: 0.4 },
      { key: 'white', src: 'alt', label: { he: 'אריח לבן', en: 'White tile' }, tex: 'tile', color: '#f7f6f2', roughness: 0.2, normal: 0.5 },
      { key: 'marble', src: 'alt', label: { he: 'שיש', en: 'Marble' }, tex: 'marble', color: '#ffffff', roughness: 0.25, normal: 0.2 },
    ],
  },
  frames: {
    label: { he: 'פרופיל חלונות', en: 'Window frames' }, mat: 'Bronze',
    options: [
      { key: 'bronze', src: 'board', label: { he: 'פרופיל בלגי ברונזה', en: 'Bronze steel profile' }, color: '#6a4d33', metalness: 0.85, roughness: 0.38 },
      { key: 'black', src: 'alt', label: { he: 'שחור', en: 'Black' }, color: '#232323', metalness: 0.6, roughness: 0.45 },
    ],
  },
};
export const DEFAULT_FINISHES = Object.fromEntries(Object.entries(FINISHES).map(([k, f]) => [k, f.options[0].key]));

// Brushed-metal grain, drawn procedurally (no asset): fine streaks along U in a roughness map. Tiles every 0.5 m.
let brushedSrc = null;
export function brushed(mat, base = 0.42) {
  if (typeof document === 'undefined' || !document.createElement) return mat;
  if (!brushedSrc) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const g = c.getContext?.('2d'); if (!g) return mat;
    g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, 512, 512);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2600; i++) {
      const y = rnd() * 512, v = 150 + rnd() * 105, len = 80 + rnd() * 400, x = rnd() * 512;
      g.strokeStyle = `rgba(${v | 0},${v | 0},${v | 0},${0.25 + rnd() * 0.35})`; g.lineWidth = 0.6 + rnd() * 1.1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rnd() - 0.5) * 1.5); g.stroke();
      if (x + len > 512) { g.beginPath(); g.moveTo(x - 512, y); g.lineTo(x + len - 512, y); g.stroke(); }
    }
    brushedSrc = new THREE.CanvasTexture(c);
    brushedSrc.wrapS = brushedSrc.wrapT = THREE.RepeatWrapping;
  }
  mat.roughnessMap?.dispose();
  const t = brushedSrc.clone(); t.repeat.set(2, 2); t.anisotropy = TEX_OPTS.anisotropy; t.needsUpdate = true;
  mat.roughnessMap = t; mat.roughness = base; mat.needsUpdate = true;
  return mat;
}

export function applyFinish(slot, key) {
  const f = FINISHES[slot];
  if (!f) return;
  const opt = f.options.find((o) => o.key === key) ?? f.options[0];
  const m = MATS[f.mat];
  if (f.swap) texturize(m, opt.tex, { normal: opt.normal ?? 0.5, diffuse: opt.diffuse ?? true });
  m.color.set(opt.color);
  if (opt.roughness != null) m.roughness = opt.roughness;
  if (opt.metalness != null) m.metalness = opt.metalness;
  if (f.mat === 'Steel' && !opt.tex && opt.metalness === 1) brushed(m, opt.roughness + 0.08);
  m.needsUpdate = true;
}

// Correlated colour temperature -> linear-ish RGB (Tanner Helland fit), for interior lamps.
export function kelvinColor(K) {
  const t = K / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v) => Math.max(0, Math.min(255, v)) / 255;
  return new THREE.Color().setRGB(c(r), c(g), c(b), THREE.SRGBColorSpace);
}
// What a camera white-balanced for mixed daylight/tungsten (~4500 K) records: the raw blackbody colour divided by the
// white point, so 2700 K reads warm but not orange, 4000 K reads near-neutral.
export function lampColor(K) {
  const c = kelvinColor(K), w = kelvinColor(4500);
  c.r /= w.r; c.g /= w.g; c.b /= w.b;
  const m = Math.max(c.r, c.g, c.b);
  return c.multiplyScalar(1 / m);
}
export const LIGHT_TEMPS = [2700, 3000, 4000];

// ---- Per-object materials (object tree) ------------------------------------------------------------------
// A library of generic looks the user can put on any single object (toilet, sink, bed, a room's floor...). These are
// visualisation choices, not specified products: colours are free, and textures are the same CC0 scans as above.
export const LOOKS = {
  paint: { label: { he: 'צבע מט', en: 'Matt paint' }, color: '#e8e4dc', roughness: 0.85 },
  lacquer: { label: { he: 'לכה מבריקה', en: 'Gloss lacquer' }, color: '#f2f1ed', roughness: 0.18 },
  ceramic: { label: { he: 'קרמיקה מזוגגת', en: 'Glazed ceramic' }, color: '#f4f4f1', roughness: 0.08 },
  oak: { label: { he: 'אלון', en: 'Oak' }, tex: 'oak', color: '#ffffff', roughness: 0.55, normal: 0.3 },
  smokedOak: { label: { he: 'אלון מעושן', en: 'Smoked oak' }, tex: 'oak', color: '#7b6551', roughness: 0.55, normal: 0.3 },
  walnut: { label: { he: 'אגוז', en: 'Walnut' }, tex: 'oak', color: '#6e4b34', roughness: 0.5, normal: 0.3 },
  birch: { label: { he: 'בירץ', en: 'Birch' }, tex: 'birch', color: '#ffffff', roughness: 0.6, normal: 0.25 },
  steel: { label: { he: 'נירוסטה', en: 'Stainless steel' }, color: '#c4c4c0', metalness: 1, roughness: 0.42, brushed: true },
  chrome: { label: { he: 'כרום', en: 'Chrome' }, color: '#e4e4e2', metalness: 1, roughness: 0.08 },
  brass: { label: { he: 'פליז מוברש', en: 'Brushed brass' }, color: '#b8955c', metalness: 1, roughness: 0.4, brushed: true },
  blackMetal: { label: { he: 'מתכת שחורה', en: 'Black metal' }, color: '#232323', metalness: 0.6, roughness: 0.45 },
  marble: { label: { he: 'שיש', en: 'Marble' }, tex: 'marble', color: '#ffffff', roughness: 0.25, normal: 0.2 },
  darkStone: { label: { he: 'אבן כהה', en: 'Dark stone' }, color: '#262626', roughness: 0.35 },
  terrazzo: { label: { he: 'טרצו', en: 'Terrazzo' }, tex: 'terrazzo', color: '#ffffff', roughness: 0.45, normal: 0.4 },
  microcement: { label: { he: 'מיקרוטופינג', en: 'Microcement' }, tex: 'facade', color: '#c9c4ba', roughness: 0.7, normal: 0.3 },
  tile: { label: { he: 'אריח', en: 'Tile' }, tex: 'tile', color: '#e9e6df', roughness: 0.3, normal: 0.5 },
  parquet: { label: { he: 'פרקט אלון', en: 'Oak parquet' }, tex: 'oakFloor', color: '#ffffff', roughness: 0.55, normal: 0.6 },
  carpet: { label: { he: 'שטיח', en: 'Carpet' }, tex: 'carpet', color: '#cfc6b4', roughness: 1, normal: 0.4 },
  wool: { label: { he: 'שטיח צמר', en: 'Wool rug' }, tex: 'carpet', color: '#e2dacb', roughness: 1, normal: 0.7 },
  jute: { label: { he: 'שטיח יוטה', en: 'Jute rug' }, tex: 'fabric', diffuse: false, color: '#b59a6d', roughness: 1, normal: 1 },
  flatweave: { label: { he: 'שטיח קילים', en: 'Flatweave rug' }, tex: 'linen', diffuse: false, color: '#8c6f5c', roughness: 1, normal: 0.9 },
  linen: { label: { he: 'פשתן', en: 'Linen' }, tex: 'linen', diffuse: false, color: '#e7e1d5', roughness: 0.95, normal: 0.6 },
  weave: { label: { he: 'אריג', en: 'Woven fabric' }, tex: 'fabric', diffuse: false, color: '#8d8a82', roughness: 0.95, normal: 0.8 },
  leather: { label: { he: 'עור', en: 'Leather' }, tex: 'leather', diffuse: false, color: '#8a5a36', roughness: 0.5, normal: 0.5 },
};
// Which part of an object a spec material is (labels in the object editor).
export const SLOT_LABEL = {
  Birch: { he: 'גוף (עץ)', en: 'Body (wood)' }, Oak: { he: 'עץ', en: 'Wood' }, Steel: { he: 'מתכת', en: 'Metal' },
  Black: { he: 'חלקים כהים', en: 'Dark parts' }, White: { he: 'לבן / קרמיקה', en: 'White / ceramic' }, Stone: { he: 'משטח אבן', en: 'Stone top' },
  Fabric: { he: 'ריפוד', en: 'Upholstery' }, Linen: { he: 'טקסטיל', en: 'Textile' }, Rug: { he: 'שטיח', en: 'Rug' },
  Chrome: { he: 'ברזים ופרזול', en: 'Taps & fittings' }, DarkGlass: { he: 'זכוכית כהה', en: 'Dark glass' },
  Terrazzo: { he: 'ריצוף', en: 'Floor' }, OakFloor: { he: 'ריצוף', en: 'Floor' }, Tile: { he: 'ריצוף', en: 'Floor' },
};
export const EDITABLE_SLOTS = new Set(Object.keys(SLOT_LABEL));

// Material for one object part. ov = { look?: LOOKS key, color?: '#rrggbb' }. Without a look the part keeps the current
// shared material (incl. the chosen finish) and only its colour changes. Returned materials own nothing shared
// except cached texture images, so dispose() never affects other objects.
export function makeObjectMaterial(baseName, ov) {
  const base = MATS[baseName];
  let m;
  if (ov.look && LOOKS[ov.look]) {
    const L = LOOKS[ov.look];
    m = std({ color: L.color, roughness: L.roughness ?? 0.6, metalness: L.metalness ?? 0 });
    if (L.tex) texturize(m, L.tex, { normal: L.normal ?? 0.5, diffuse: L.diffuse ?? true });
    if (L.brushed) brushed(m, L.roughness);
  } else {
    m = base.clone();
    for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) { const t = m[k].clone(); t.needsUpdate = true; m[k] = t; }
  }
  if (ov.color) m.color.set(ov.color);
  m.envMap = base.envMap ?? null;
  m.name = baseName;
  m.userData.object = true;
  return m;
}
export function disposeObjectMaterial(m) {
  for (const k of ['map', 'normalMap', 'roughnessMap']) m[k]?.dispose();
  m.dispose();
}
