// Object tree: every editable object of an option (furniture, fixtures and each room's floor), grouped by room,
// with readable names. Object ids are the spec names (e.g. 'EnSuite_Toilet') or 'floor:<roomId>'.
import { norm } from './plan.js';
import { EDITABLE_SLOTS } from './materials.js';

// First matching pattern names the object type.
const TYPES = [
  [/Rug_Bed/, { he: 'שטיח ליד המיטה', en: 'Rug by the bed' }],
  [/Rug_Dining/, { he: 'שטיח מתחת לשולחן', en: 'Rug under the table' }],
  [/Bath_Mat/, { he: 'שטיחון אמבטיה', en: 'Bath mat' }],
  [/Dryer_Stacked/, { he: 'מייבש כביסה (מעל המכונה)', en: 'Tumble dryer (stacked)' }],
  [/Shower_Glass/, { he: 'מקלחון', en: 'Shower screen' }],
  [/Toilet/, { he: 'אסלה', en: 'Toilet' }],
  [/Double_Vanity/, { he: 'ארון כיור כפול', en: 'Double vanity' }],
  [/Vanity/, { he: 'ארון כיור', en: 'Vanity' }],
  [/Basin/, { he: 'כיור', en: 'Basin' }],
  [/Washer_Dryer/, { he: 'מכונת כביסה ומייבש', en: 'Washer-dryer' }],
  [/Washer/, { he: 'מכונת כביסה', en: 'Washing machine' }],
  [/Drying_Rack/, { he: 'מתקן ייבוש', en: 'Drying rack' }],
  [/Nightstand/, { he: 'שידת לילה', en: 'Nightstand' }],
  [/Bed/, { he: 'מיטה', en: 'Bed' }],
  [/Wardrobe/, { he: 'ארון בגדים', en: 'Wardrobe' }],
  [/^Desks$/, { he: 'כיסא עבודה', en: 'Desk chair' }], // chairs are tagged by group: 'Desk_Chair' -> 'Desks'
  [/Desk/, { he: 'שולחן עבודה', en: 'Desk' }],
  [/Sofa/, { he: 'ספה', en: 'Sofa' }],
  [/Armchair/, { he: 'כורסה', en: 'Armchair' }],
  [/Coffee_Tables/, { he: 'שולחנות קפה', en: 'Coffee tables' }],
  [/Dining_Table/, { he: 'שולחן אוכל', en: 'Dining table' }],
  [/Dining_Chairs/, { he: 'כיסאות אוכל', en: 'Dining chairs' }],
  [/Dining_Bench/, { he: 'ספסל', en: 'Bench' }],
  [/TV_Console/, { he: 'מזנון טלוויזיה', en: 'TV console' }],
  [/Rug/, { he: 'שטיח', en: 'Rug' }],
  [/Curtain/, { he: 'וילון', en: 'Curtain' }],
  [/Floor_Lamp/, { he: 'מנורה עומדת', en: 'Floor lamp' }],
  [/Upper_Cabinets/, { he: 'ארונות עליונים', en: 'Upper cabinets' }],
  [/Tall_Units/, { he: 'ארונות גבוהים', en: 'Tall units' }],
  [/Return_Counter/, { he: 'דלפק', en: 'Counter' }],
  [/Kitchen/, { he: 'ארונות תחתונים', en: 'Base cabinets' }],
  [/Entry_Cabinet/, { he: 'ארון כניסה', en: 'Entry cabinet' }],
  [/Storage_Cabinets/, { he: 'ארונות אחסון', en: 'Storage cabinets' }],
];
const DIRS = { N: { he: 'צפון', en: 'north' }, S: { he: 'דרום', en: 'south' }, E: { he: 'מזרח', en: 'east' }, W: { he: 'מערב', en: 'west' } };

export const isOptional = (id) => id.startsWith('opt:');
// Shown by default, except optional items (shown only when switched on).
export const isShown = (id, ov) => (isOptional(id) ? ov?._show === true : ov?._show !== false);
export function objectName(id, lang) {
  if (id.startsWith('floor:')) return lang === 'en' ? 'Floor' : 'ריצוף';
  if (isOptional(id)) {
    const type = TYPES.find(([re]) => re.test(id));
    return type ? type[1][lang] : id.slice(4).replace(/_/g, ' ');
  }
  const type = TYPES.find(([re]) => re.test(id));
  const base = type ? type[1][lang] : id.replace(/_/g, ' ');
  const size = id.match(/(\d{2,3}x\d{2,3})/);
  const dir = id.match(/_(N|S|E|W)$/);
  const num = id.match(/_(\d)$/);
  const extra = size ? size[1] : dir ? DIRS[dir[1]][lang] : num ? num[1] : /Fridge_Oven/.test(id) ? (lang === 'en' ? 'fridge & oven' : 'מקרר ותנור') : '';
  return extra ? `${base} · ${extra}` : base;
}

// slots: { tag: [mat...] } from the geometry batches; bounds(tag) -> THREE.Box3 (world metres).
// Returns [{ room, objects: [{ id, slots }] }] in room order; objects whose centre is in no room go under 'other'.
export function buildObjectTree(S, slots, centerOf) {
  const rooms = S.rooms.map(([id, , , , rects]) => ({ room: id, rects: rects.map(norm), objects: [] }));
  const other = { room: 'other', rects: [], objects: [] };
  for (const [id, mats] of Object.entries(slots)) {
    const editable = mats.filter((m) => EDITABLE_SLOTS.has(m));
    if (!editable.length) continue;
    let r;
    if (id.startsWith('floor:')) r = rooms.find((x) => x.room === id.slice(6));
    else {
      const [x, y] = centerOf(id);
      r = rooms.find((g) => g.rects.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d));
    }
    (r ?? other).objects.push({ id, slots: editable });
  }
  const out = [...rooms, other].filter((g) => g.objects.length);
  for (const g of out) g.objects.sort((a, b) => (a.id.startsWith('floor:') ? -1 : b.id.startsWith('floor:') ? 1 : a.id.localeCompare(b.id)));
  return out.map(({ room, objects }) => ({ room, objects }));
}
