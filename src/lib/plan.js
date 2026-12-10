// Plan <-> world conventions.
// Plan: cm, X to the right, Y downwards (as drawn), origin = outer top-left corner of the apartment.
// World (three.js): metres, X = plan X, Z = plan Y, Y up. No mirroring.
export const CM = 0.01;

// ESTIMATED: finished floor level of "Komah Alef" above street level (ground storey 3.00 m).
export const FLOOR_Y = 3.0;
// Verified from the existing-condition plan: room height 272 cm (H=272).
export const WALL_H = 272;
// ESTIMATED: structural slab thickness.
export const SLAB = 25;
// Bearing of plan "up" (degrees clockwise from true north), from the OSM footprint of way 149249882.
export const PLAN_UP_BEARING = 18;

export const norm = ([x1, y1, x2, y2]) => [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];

export function rectArea(rects) {
  return rects.reduce((s, r) => {
    const [a, b, c, d] = norm(r);
    return s + (c - a) * (d - b);
  }, 0) / 10000; // m²
}

// World-space horizontal direction for a compass azimuth (deg clockwise from north).
export function azimuthToWorld(azDeg) {
  const a = ((azDeg - PLAN_UP_BEARING) * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a)]; // [x, z]
}

export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Deterministic pseudo-random in [0,1) from a string (used only for ESTIMATED neighbour heights).
export function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

export const ROOM_HE = {
  Living: 'סלון', Dining: 'פינת אוכל', Kitchen: 'מטבח', Entry: 'כניסה', Entry_Hall: 'מבואת כניסה', Hall: 'מסדרון',
  Corridor: 'מסדרון', WC_Laundry: 'שירותי אורחים / כביסה', Bathroom: 'חדר רחצה', Master_Bedroom: 'חדר הורים',
  EnSuite: 'רחצה הורים', Bedroom2: 'חדר שינה 2', Bath3: 'חדר מקלחת', Service_Balcony: 'מרפסת שירות',
  Bedroom3: 'חדר שינה 3', Bath1: 'חדר רחצה', Storage: 'אחסון',
};

export const CAM_HE = {
  'Living Room': 'סלון', Kitchen: 'מטבח', 'Master Bedroom': 'חדר הורים', 'Additional Bedrooms': 'חדר נוסף',
  Bathroom: 'רחצה', Balcony: 'מרפסת שירות',
};
