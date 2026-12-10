import { create } from 'zustand';
import { dayOfYearFromDate } from './lib/sun.js';

const params = new URLSearchParams(location.search);

export const useStore = create((set, get) => ({
  option: params.get('option') ?? 'A',
  view: params.get('view') ?? 'orbit', // orbit | plan | walk | cinematic
  renderMode: params.get('render') ?? 'interactive', // interactive | photoreal
  year: 2026,
  doy: Number(params.get('doy') ?? dayOfYearFromDate(2026, 5, 21)),
  hour: Number(params.get('hour') ?? 15.5),
  lightsMode: 'auto', // auto | on | off
  showSite: params.get('site') !== '0',
  showCeilings: false,
  showRef: false,
  showLabels: true,
  tool: null, // null | 'measure' | 'furniture'
  panel: params.get('panel') ?? null,
  selected: null,
  transforms: {}, // key `${option}:${item}` -> {dx, dz, ry}
  finishes: { walls: 'white', publicFloor: 'terrazzo', bedroomFloor: 'oak', wood: 'natural', cabinets: 'birch', upholstery: 'stone', counter: 'steel' },
  measures: [],
  ptSamples: 0,
  ptMax: 512,
  ptBounces: 6,
  cinematicPlaying: false,
  recording: false,
  toast: null,
  fps: 0,

  set: (p) => set(p),
  setFinish: (slot, key) => set({ finishes: { ...get().finishes, [slot]: key } }),
  setTransform: (key, t) => set({ transforms: { ...get().transforms, [key]: { ...(get().transforms[key] ?? { dx: 0, dz: 0, ry: 0 }), ...t } } }),
  resetTransforms: () => set({ transforms: Object.fromEntries(Object.entries(get().transforms).filter(([k]) => !k.startsWith(get().option + ':'))) }),
  notify: (msg) => { set({ toast: msg }); clearTimeout(window.__toastT); window.__toastT = setTimeout(() => set({ toast: null }), 3600); },
}));
