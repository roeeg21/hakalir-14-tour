import * as THREE from 'three';

// PBR texture sets: Poly Haven (CC0). `size` = real-world tile size in metres (geometry UVs are in metres).
export const TEXSETS = {
  terrazzo: { id: 'terrazzo_tiles', size: 1.2, label: 'טרצו' },
  oakFloor: { id: 'wood_floor', size: 2.0, label: 'פרקט אלון' },
  oak: { id: 'oak_veneer_01', size: 1.0, label: 'פורניר אלון' },
  plaster: { id: 'painted_plaster_wall', size: 2.0, label: 'טיח צבוע' },
  linen: { id: 'rough_linen', size: 0.4, label: 'פשתן' },
  fabric: { id: 'fabric_pattern_07', size: 0.5, label: 'אריג' },
  leather: { id: 'fabric_leather_02', size: 0.6, label: 'עור' },
  marble: { id: 'marble_01', size: 1.0, label: 'שיש' },
  tile: { id: 'floor_tiles_02', size: 1.2, label: 'אריחים' },
  carpet: { id: 'dirty_carpet', size: 1.0, label: 'שטיח' },
  asphalt: { id: 'asphalt_02', size: 4.0, label: 'אספלט' },
  paving: { id: 'rectangular_paving', size: 2.0, label: 'מרצפות' },
  facade: { id: 'grey_plaster', size: 3.0, label: 'טיח חוץ' },
};

const loader = new THREE.TextureLoader();
const texCache = new Map();
function loadMap(id, kind, srgb) {
  const key = `${id}/${kind}`;
  if (texCache.has(key)) return texCache.get(key);
  const t = loader.load(`/assets/textures/${id}/${kind}.jpg`, () => onTexLoaded());
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}
let pending = 0;
const texListeners = new Set();
function onTexLoaded() {
  pending = Math.max(0, pending - 1);
  texListeners.forEach((f) => f());
}
export const onTexturesChanged = (f) => (texListeners.add(f), () => texListeners.delete(f));

function texturize(mat, setKey, { normal = 1, rough = true, diffuse = true } = {}) {
  const set = TEXSETS[setKey];
  if (!set) {
    mat.map = mat.normalMap = mat.roughnessMap = null;
    mat.needsUpdate = true;
    return mat;
  }
  const rep = 1 / set.size;
  mat.map = diffuse ? loadMap(set.id, 'diff', true).clone() : null;
  mat.normalMap = loadMap(set.id, 'nor', false).clone();
  mat.roughnessMap = rough ? loadMap(set.id, 'rough', false).clone() : null;
  for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.repeat.set(rep, rep);
  mat.normalScale = new THREE.Vector2(normal, normal);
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
export const MATS = {
  Plaster: texturize(std({ color: '#f3f1ec', roughness: 0.9 }), 'plaster', { normal: 0.25, diffuse: false }),
  Concrete: texturize(std({ color: '#c9c5bc', roughness: 0.95 }), 'facade', { normal: 0.6, diffuse: false }),
  Terrazzo: texturize(std({ color: '#ffffff', roughness: 0.45 }), 'terrazzo', { normal: 0.4 }),
  OakFloor: texturize(std({ color: '#ffffff', roughness: 0.55 }), 'oakFloor', { normal: 0.6 }),
  Tile: texturize(std({ color: '#e9e6df', roughness: 0.35 }), 'tile', { normal: 0.5 }),
  Oak: texturize(std({ color: '#ffffff', roughness: 0.55 }), 'oak', { normal: 0.3 }),
  Birch: std({ color: '#e6ddcc', roughness: 0.6 }),
  Steel: std({ color: '#c8c8c4', metalness: 0.9, roughness: 0.28 }),
  Fabric: texturize(std({ color: '#8d8a82', roughness: 0.95 }), 'linen', { normal: 0.8, diffuse: false }),
  Linen: texturize(std({ color: '#e7e1d5', roughness: 0.95 }), 'linen', { normal: 0.6, diffuse: false }),
  Sheer: glassy(std({ color: '#f6f3ec', roughness: 0.95, transparent: true, opacity: 0.55, side: 2, depthWrite: false }), 0.6, 1.0),
  White: std({ color: '#f7f7f4', roughness: 0.12 }),
  Black: std({ color: '#1d1d1d', roughness: 0.45 }),
  Bronze: std({ color: '#5a4a38', metalness: 0.8, roughness: 0.4 }),
  Glass: glassy(std({ color: '#ffffff', metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12, depthWrite: false }), 1.0, 1.5),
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

// Editable "finishes" exposed in the UI. Each maps to a shared material.
export const FINISHES = {
  walls: {
    label: 'קירות', mat: 'Plaster',
    options: [
      { key: 'white', label: 'לבן גיר', color: '#f1eee8' },
      { key: 'sand', label: 'חול', color: '#e7dccb' },
      { key: 'sage', label: 'מרווה', color: '#d5d9cb' },
      { key: 'clay', label: 'חימר', color: '#d9c1ad' },
      { key: 'blue', label: 'כחול תריס', color: '#c9d4dc' },
    ],
  },
  publicFloor: {
    label: 'ריצוף ציבורי', mat: 'Terrazzo', swap: true,
    options: [
      { key: 'terrazzo', label: 'טרצו', tex: 'terrazzo', color: '#ffffff', roughness: 0.5 },
      { key: 'oak', label: 'פרקט אלון', tex: 'oakFloor', color: '#ffffff', roughness: 0.6 },
      { key: 'marble', label: 'שיש', tex: 'marble', color: '#ffffff', roughness: 0.25 },
      { key: 'microcement', label: 'מיקרוטופינג', tex: 'facade', color: '#c9c4ba', roughness: 0.7 },
    ],
  },
  bedroomFloor: {
    label: 'ריצוף חדרים', mat: 'OakFloor', swap: true,
    options: [
      { key: 'oak', label: 'פרקט אלון', tex: 'oakFloor', color: '#ffffff', roughness: 0.6 },
      { key: 'smoked', label: 'אלון מעושן', tex: 'oakFloor', color: '#8d7a66', roughness: 0.55 },
      { key: 'terrazzo', label: 'טרצו', tex: 'terrazzo', color: '#ffffff', roughness: 0.5 },
      { key: 'carpet', label: 'שטיח מקיר לקיר', tex: 'carpet', color: '#cfc6b4', roughness: 1 },
    ],
  },
  wood: {
    label: 'עץ ריהוט', mat: 'Oak',
    options: [
      { key: 'natural', label: 'אלון טבעי', color: '#ffffff' },
      { key: 'smoked', label: 'אלון מעושן', color: '#7b6551' },
      { key: 'white', label: 'אלון מולבן', color: '#f1e9dc' },
      { key: 'walnut', label: 'אגוז', color: '#6e4b34' },
    ],
  },
  cabinets: {
    label: 'חזיתות ארונות', mat: 'Birch',
    options: [
      { key: 'birch', label: 'ליבנה', color: '#e6ddcc' },
      { key: 'olive', label: 'זית', color: '#7d7f62' },
      { key: 'ink', label: 'דיו', color: '#2f3a42' },
      { key: 'white', label: 'לבן מט', color: '#efede8' },
    ],
  },
  upholstery: {
    label: 'ריפוד ספה', mat: 'Fabric', swap: true,
    options: [
      { key: 'stone', label: 'אריג אבן', tex: 'fabric', color: '#8d8a82', roughness: 0.95 },
      { key: 'rust', label: 'חלודה', tex: 'linen', color: '#a35b3a', roughness: 0.95 },
      { key: 'linen', label: 'פשתן בהיר', tex: 'linen', color: '#e2dbcc', roughness: 0.95 },
      { key: 'leather', label: 'עור קוניאק', tex: 'leather', color: '#8a5a36', roughness: 0.5 },
      { key: 'navy', label: 'כחול לילה', tex: 'fabric', color: '#2f3b52', roughness: 0.95 },
    ],
  },
  counter: {
    label: 'משטח עבודה', mat: 'Steel', swap: true,
    options: [
      { key: 'steel', label: 'נירוסטה', tex: null, color: '#c8c8c4', metalness: 0.9, roughness: 0.28 },
      { key: 'marble', label: 'שיש קררה', tex: 'marble', color: '#ffffff', metalness: 0, roughness: 0.25 },
      { key: 'black', label: 'אבן שחורה', tex: null, color: '#222222', metalness: 0, roughness: 0.35 },
    ],
  },
};

export function applyFinish(slot, key) {
  const f = FINISHES[slot];
  const opt = f.options.find((o) => o.key === key) ?? f.options[0];
  const m = MATS[f.mat];
  if (f.swap) texturize(m, opt.tex, { normal: 0.5, diffuse: !['linen', 'fabric'].includes(opt.tex) });
  m.color.set(opt.color);
  if (opt.roughness != null) m.roughness = opt.roughness;
  if (opt.metalness != null) m.metalness = opt.metalness;
  m.needsUpdate = true;
}
