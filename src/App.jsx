import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import OPTIONS from './data/options.json';
import { Scene, PRESETS, QUALITY, PT_MIN } from './scene/Scene.jsx';
import { buildShell } from './lib/shell.js';
import { buildStops, HOLD, roomName } from './lib/tour.js';
import { objectName, isOptional, isShown } from './lib/objects.js';
import { isMovable, isMoved } from './lib/moves.js';
import { Minimap } from './Minimap.jsx';
import Diagnostics from './Diagnostics.jsx';
import { PLAN_UP_BEARING } from './lib/plan.js';
import { FINISHES, DEFAULT_FINISHES, LIGHT_TEMPS, lampColor, MATS, LOOKS, SLOT_LABEL } from './lib/materials.js';
import { LANGS, t as tr } from './lib/i18n.js';

const params = new URLSearchParams(location.search);
const IDS = ['A', 'B', 'C'];
const MODES = ['tour', 'walk', 'orbit', 'plan'];
const SUMMARY_EN = {
  A: 'Main bedroom with en-suite, bedroom/study, service balcony',
  B: 'Main bedroom to the east, bedroom 2, separate shower room',
  C: 'Bedrooms to the north (service balcony enclosed as bedroom 3), living and kitchen to the south',
};
const EXPORT_EDGES = [1920, 2560, 3840, 5120, 7680];
const ASPECTS = [['16:9', 16 / 9], ['3:2', 3 / 2], ['4:3', 4 / 3], ['1:1', 1], ['view', 0]];

// Persisted preferences (per browser). URL parameters win over stored values.
const STORE = 'hk14:v2';
const PT_LIVE = new URLSearchParams(location.search).get('pt') === '1';
const MOVE_STORE = 'hk14:moves:v1'; // furniture moved by the user, per option: { A: { id: { x, y, r } } } (cm, degrees)
const OBJ_STORE = 'hk14:objects:v1'; // per-object looks/colours, per option: { A: { id: { mat: { look, color } } }, ... }
const PALETTE = ['#f4f4f1', '#d9d4c9', '#8d8a82', '#2b2b2b', '#c9a47a', '#6e4b34', '#7d7f62', '#8e4632', '#3f5a6b', '#b8955c'];
const stored = (() => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } })();
// WebGL is required for the 3D model. Checked once; without it the page explains instead of going blank.
const WEBGL = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
// Any error inside the 3D view (e.g. the GPU refuses a context) shows a message instead of blanking the whole page.
const DIAG = new URLSearchParams(location.search).has('diag');
class StageBoundary extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error('3D view failed:', err); }
  render() { return this.state.err ? this.props.fallback(this.state.err) : this.props.children; }
}
function LoadingVeil({ L }) {
  const [st, setSt] = useState(() => window.__loadState ?? { loaded: 0, total: 0, done: false });
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const on = (e) => setSt(e.detail);
    window.addEventListener('hk14:load', on);
    return () => window.removeEventListener('hk14:load', on);
  }, []);
  useEffect(() => { if (st.done) { const t = setTimeout(() => setGone(true), 450); return () => clearTimeout(t); } }, [st.done]);
  if (gone) return null;
  const pct = st.total ? Math.round((100 * st.loaded) / st.total) : 0;
  return (
    <div className={`veil ${st.done ? 'out' : ''}`} role="status" aria-live="polite">
      <div className="veil-box">
        <strong>{L.loading}</strong>
        <div className="veil-bar"><i style={{ width: `${Math.max(4, pct)}%` }} /></div>
        <span>{st.total ? `${st.loaded} / ${st.total}` : '…'}</span>
        <small>{L.loadingNote}</small>
      </div>
    </div>
  );
}
// Phones and tablets: coarse pointer (touch) as the main input.
const IS_TOUCH = window.matchMedia?.('(pointer: coarse)').matches ?? false;
const NARROW = window.innerWidth < 900;
const pick = (key, valid, fallback) => (valid(params.get(key)) ? params.get(key) : valid(stored[key]) ? stored[key] : fallback);

export default function App() {
  const [opt, setOpt] = useState(() => pick('option', (v) => IDS.includes(v), 'A'));
  const [preset, setPreset] = useState(() => pick('time', (v) => !!PRESETS[v], 'morning'));
  const [lang, setLang] = useState(() => pick('lang', (v) => !!LANGS[v], 'he'));
  const [quality, setQuality] = useState(() => pick('q', (v) => !!QUALITY[v], IS_TOUCH ? 'performance' : 'high'));
  // Live path tracing is opt-in and not remembered: on this kind of GPU it needs ~30 s+ of standing still before a
  // clean image exists, so it must never be the default view. (?pt=1 turns it on for a visit.)
  // Live path tracing is too slow and grainy on current hardware (README, "למה אין path tracing חי"); it stays
  // reachable for testing with ?pt=1 only. Path-traced still export remains in the export panel.
  const [realism, setRealism] = useState(PT_LIVE);
  const [finishes, setFinishes] = useState(() => ({ ...DEFAULT_FINISHES, ...(stored.finishes ?? {}) }));
  const [lightTemp, setLightTemp] = useState(() => (LIGHT_TEMPS.includes(stored.lightTemp) ? stored.lightTemp : 3000));
  const [mode, setModeRaw] = useState(() => pick('mode', (v) => MODES.includes(v), 'tour'));
  const [jump, setJump] = useState({ nonce: 0 });
  const [showRef, setShowRef] = useState(false);
  const [active, setActive] = useState(0);
  const [samples, setSamples] = useState(0);
  const [tab, setTab] = useState('view');
  const [panelOpen, setPanelOpen] = useState(false);
  const [objectsAll, setObjectsAll] = useState(() => { try { return JSON.parse(localStorage.getItem(OBJ_STORE)) ?? {}; } catch { return {}; } });
  const [tree, setTree] = useState([]);
  const [movesAll, setMovesAll] = useState(() => { try { return JSON.parse(localStorage.getItem(MOVE_STORE)) ?? {}; } catch { return {}; } });
  const [moveMode, setMoveMode] = useState(false);
  const [selected, setSelected] = useState(null);
  const [objQuery, setObjQuery] = useState('');
  const [openRooms, setOpenRooms] = useState(() => new Set());
  const [exp, setExp] = useState({ edge: 3840, aspect: '16:9', pt: false, samples: 96, busy: false, progress: 0 });
  const camInfo = useRef({});
  const [glLost, setGlLost] = useState(false);
  const [mmOpen, setMmOpen] = useState(() => (typeof stored.minimap === 'boolean' ? stored.minimap : !NARROW));
  const [dims, setDims] = useState(() => ({ on: false, wall: true, room: true, furn: true, ...(stored.dims ?? {}) }));
  const tRef = useRef(0), apiRef = useRef(null), walkKeys = useRef({}), scrollerRef = useRef(null);
  const L = tr(lang);
  const reduced = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);

  const S = useMemo(() => ({ ...OPTIONS[opt], summaryEn: SUMMARY_EN[opt] }), [opt]);
  const labels = useMemo(() => buildShell(S).labels, [S]);
  const stops = useMemo(() => buildStops(S, labels, lang), [S, labels, lang]);
  const stop = stops[Math.min(active, stops.length - 1)];

  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify({ option: opt, time: preset, lang, q: quality, finishes, lightTemp, mode, minimap: mmOpen, dims })); } catch { /* private mode */ }
  }, [opt, preset, lang, quality, realism, finishes, lightTemp, mode, mmOpen, dims]);
  // ---- Object tree -------------------------------------------------------------------------------------------
  const objects = objectsAll[opt] ?? {};
  useEffect(() => { try { localStorage.setItem(OBJ_STORE, JSON.stringify(objectsAll)); } catch { /* private mode */ } }, [objectsAll]);
  useEffect(() => { try { localStorage.setItem(MOVE_STORE, JSON.stringify(movesAll)); } catch { /* private mode */ } }, [movesAll]);
  const moves = useMemo(() => movesAll[opt] ?? {}, [movesAll, opt]);
  const setMove = useCallback((id, mv) => setMovesAll((all) => {
    const cur = { ...(all[opt] ?? {}) };
    if (mv && isMoved(mv)) cur[id] = { x: mv.x ?? 0, y: mv.y ?? 0, r: ((mv.r ?? 0) % 360 + 360) % 360 }; else delete cur[id];
    return { ...all, [opt]: cur };
  }), [opt]);
  const rotate = useCallback((id) => { const mv = { x: 0, y: 0, r: 0, ...(moves[id] ?? {}) }; setMove(id, { ...mv, r: mv.r + 90 }); }, [moves, setMove]);
  // Picking while moving: select without opening the panel over the model.
  const onSelect = useCallback((id) => setSelected(id), []);
  useEffect(() => { setSelected(null); }, [opt]);
  const setOv = useCallback((id, mat, ov) => setObjectsAll((all) => {
    const cur = { ...(all[opt] ?? {}) }, parts = { ...(cur[id] ?? {}) };
    if (ov && (ov.look || ov.color)) parts[mat] = ov; else delete parts[mat];
    if (Object.keys(parts).length) cur[id] = parts; else delete cur[id];
    return { ...all, [opt]: cur };
  }), [opt]);
  const setShow = useCallback((id, show) => setObjectsAll((all) => {
    const cur = { ...(all[opt] ?? {}) }, parts = { ...(cur[id] ?? {}) };
    // store only a difference from the default (optional items default to hidden, everything else to shown)
    if (show === !isOptional(id)) delete parts._show; else parts._show = show;
    if (Object.keys(parts).length) cur[id] = parts; else delete cur[id];
    return { ...all, [opt]: cur };
  }), [opt]);
  const roomOf = useCallback((id) => tree.find((g) => g.objects.some((o) => o.id === id))?.room, [tree]);
  const onPick = useCallback((id) => { setSelected(id); if (id) { setTab('objects'); setPanelOpen(true); } }, []);
  useEffect(() => {
    if (!selected) return;
    const r = roomOf(selected);
    if (r) setOpenRooms((s0) => (s0.has(r) ? s0 : new Set(s0).add(r)));
    requestAnimationFrame(() => document.querySelector(`[data-obj="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [selected, roomOf]);
  const optionalItems = tree.flatMap((g) => g.objects.filter((o) => isOptional(o.id)).map((o) => ({ ...o, room: g.room })));
  const colorOf = (id, mat) => { const ov = objects[id]?.[mat]; return ov?.color ?? (ov?.look ? LOOKS[ov.look].color : `#${MATS[mat].color.getHexString()}`); };

  useLayoutEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = LANGS[lang].dir; document.title = lang === 'en' ? 'HaKalir 14 – apartment tour' : 'הקליר 14 – סיור בדירה'; }, [lang]);

  // ---- Scroll -> tour time. One page per stop; the page height is measured from the layout (not innerHeight,
  // which changes with mobile browser chrome), and a resize keeps the current stop instead of jumping. ------
  const pageH = useCallback(() => (scrollerRef.current?.offsetHeight ?? window.innerHeight * stops.length) / stops.length, [stops.length]);
  const onScroll = useCallback(() => {
    if (mode !== 'tour') return;
    tRef.current = Math.min(stops.length - 1, Math.max(0, window.scrollY / pageH()));
    try { sessionStorage.setItem('hk14:t', String(tRef.current)); } catch { /* ignore */ }
  }, [stops.length, pageH, mode]);
  useEffect(() => {
    window.addEventListener('scroll', onScroll, { passive: true });
    let lastT = tRef.current, dir = 1, timer = 0;
    // Settle: when scrolling (including trackpad momentum) has ended between two stops, glide on to the nearer stop,
    // favouring the direction of travel, so the camera never stays parked mid-air between rooms. The scroll offset is
    // moved instantly (it is invisible); the camera's own spring makes the motion smooth.
    const settle = () => {
      clearTimeout(timer);
      if (mode !== 'tour') return;
      const H = pageH(), t = window.scrollY / H, i = Math.floor(t), f = t - i;
      if (f <= HOLD + 1e-3 || i >= stops.length - 1) return;
      const u = (f - HOLD) / (1 - HOLD);
      const target = u > (dir > 0 ? 0.3 : 0.7) ? i + 1 : i;
      window.scrollTo({ top: target * H, behavior: 'instant' });
    };
    const keep = () => {
      const t = tRef.current;
      if (t !== lastT) dir = t > lastT ? 1 : -1;
      lastT = t;
      clearTimeout(timer); timer = setTimeout(settle, 220);
    };
    const onEnd = () => { clearTimeout(timer); timer = setTimeout(settle, 60); };
    window.addEventListener('scrollend', onEnd);
    const onResize = () => { if (mode === 'tour') window.scrollTo({ top: lastT * pageH(), behavior: 'instant' }); };
    window.addEventListener('scroll', keep, { passive: true });
    window.addEventListener('resize', onResize);
    return () => { clearTimeout(timer); window.removeEventListener('scroll', onScroll); window.removeEventListener('scroll', keep); window.removeEventListener('scrollend', onEnd); window.removeEventListener('resize', onResize); };
  }, [onScroll, pageH, mode, stops.length]);
  // Restore the tour position after a refresh (deterministic, independent of the browser's own restoration).
  useLayoutEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    let t0 = 0;
    try { t0 = Number(sessionStorage.getItem('hk14:t')) || 0; } catch { /* ignore */ }
    t0 = Math.min(stops.length - 1, Math.max(0, Math.round(t0)));
    tRef.current = t0; setActive(t0);
    requestAnimationFrame(() => window.scrollTo({ top: t0 * pageH(), behavior: 'instant' }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const goTo = useCallback((i) => {
    if (mode !== 'tour') { setActive(i); setJump((j) => ({ nonce: j.nonce + 1 })); return; }
    // Instant offset change: the camera spring does the easing (a native smooth scroll on top of it eased twice).
    window.scrollTo({ top: i * pageH(), behavior: 'instant' });
  }, [mode, pageH]);

  const setMode = useCallback((m) => {
    setModeRaw((prev) => {
      if (prev === m) return prev;
      if (m === 'tour') requestAnimationFrame(() => { tRef.current = active; window.scrollTo({ top: active * pageH(), behavior: 'instant' }); });
      return m;
    });
  }, [active, pageH]);
  useLayoutEffect(() => { document.documentElement.classList.toggle('locked', mode !== 'tour'); }, [mode]);
  useLayoutEffect(() => { document.documentElement.classList.toggle('moving', moveMode); }, [moveMode]);
  useLayoutEffect(() => { document.documentElement.classList.toggle('panel-open', panelOpen); }, [panelOpen]);

  const switchOption = (id) => {
    if (id === opt) return;
    const key = stop?.key;
    const next = buildStops(OPTIONS[id], buildShell(OPTIONS[id]).labels, lang);
    let i = next.findIndex((s) => s.key === key);
    if (i < 0) i = Math.min(active, next.length - 1);
    setOpt(id); setActive(i);
    if (mode === 'tour') requestAnimationFrame(() => { window.scrollTo({ top: i * pageH(), behavior: 'instant' }); tRef.current = i; });
    else setJump((j) => ({ nonce: j.nonce + 1 }));
  };

  useEffect(() => { if (stop?.kind !== 'plan' && showRef) setShowRef(false); }, [stop, showRef]);

  // ---- Keyboard: tour = next/previous stop; walk = WASD / arrows, Q/E turn, Shift run -----------------------
  useEffect(() => {
    const map = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', KeyD: 'r', ArrowLeft: 'tl', ArrowRight: 'tr', KeyQ: 'tl', KeyE: 'tr' };
    const typing = (e) => /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
    const down = (e) => {
      if (typing(e)) return;
      if (mode === 'walk' && (map[e.code] || e.key === 'Shift')) {
        e.preventDefault();
        if (map[e.code]) walkKeys.current[map[e.code]] = true;
        if (e.key === 'Shift') walkKeys.current.run = true;
      } else if (mode === 'tour' && ['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        const d = e.key === 'ArrowDown' || e.key === 'PageDown' ? 1 : -1;
        goTo(Math.max(0, Math.min(stops.length - 1, Math.round(tRef.current) + d)));
      } else if (e.key === 'Escape' && mode !== 'tour') setMode('tour');
    };
    const up = (e) => { if (map[e.code]) walkKeys.current[map[e.code]] = false; if (e.key === 'Shift') walkKeys.current.run = false; };
    const blur = () => { walkKeys.current = {}; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [mode, goTo, stops.length, setMode]);

  const onPlanPick = useCallback((roomId) => {
    const i = stops.findIndex((s) => s.room === roomId);
    if (i < 0) return;
    setActive(i); setJump((j) => ({ nonce: j.nonce + 1 })); setModeRaw('walk');
  }, [stops]);
  // Select from the tree: highlight it and fly to its room (so the camera never leaves you looking elsewhere).
  const selectFromTree = (id) => {
    if (selected === id) { setSelected(null); return; }
    setSelected(id);
    const i = stops.findIndex((x) => x.room === roomOf(id));
    if (i >= 0 && i !== active) goTo(i);
  };
  const onWalkRoom = useCallback((roomId) => { const i = stops.findIndex((s) => s.room === roomId); if (i >= 0) setActive(i); }, [stops]);

  // ---- Export ------------------------------------------------------------------------------------------------
  const exportSize = useMemo(() => {
    const a = ASPECTS.find(([k]) => k === exp.aspect)[1] || window.innerWidth / window.innerHeight;
    const w = a >= 1 ? exp.edge : Math.round(exp.edge * a), h = a >= 1 ? Math.round(exp.edge / a) : exp.edge;
    return [w, h];
  }, [exp.edge, exp.aspect]);
  const doExport = async () => {
    if (!apiRef.current || exp.busy) return;
    const [width, height] = exportSize;
    setExp((e) => ({ ...e, busy: true, progress: 0, error: false }));
    try {
      const blob = await apiRef.current.exportImage({ width, height, pathTraced: exp.pt, samples: exp.samples, onProgress: (p) => setExp((e) => ({ ...e, progress: p })) });
      if (!blob) throw new Error('empty image');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `HaKalir14_Option${opt}_${stop?.key ?? 'view'}_${preset}_${width}x${height}${exp.pt ? '_pt' : ''}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      window.__lastExport = { width, height, bytes: blob.size, type: blob.type };
    } catch (err) {
      console.warn('export failed', err);
      window.__lastExport = { error: String(err?.message ?? err) };
      setExp((e) => ({ ...e, error: true }));
    } finally {
      setExp((e) => ({ ...e, busy: false }));
    }
  };

  // Test hooks (Playwright)
  useEffect(() => {
    window.__tour = { stops: stops.map((s) => s.key), option: opt, preset, samples, active, mode, lang, finishes,
      goTo: (i) => { if (mode === 'tour') { window.scrollTo({ top: i * pageH(), behavior: 'instant' }); tRef.current = i; } else goTo(i); },
      setMode, setFinish: (k, v) => setFinishes((f) => ({ ...f, [k]: v })), setLang, setOption: switchOption,
      exportImage: (o) => apiRef.current.exportImage(o), maxExport: () => apiRef.current?.maxSize };
  });

  const dir = LANGS[lang].dir;
  const maxSize = apiRef.current?.maxSize ?? 8192;

  return (
    <>
      {!WEBGL && <div className="gl-fail" role="alert"><strong>{L.noWebGL}</strong><p>{L.noWebGLHelp}</p></div>}
      {WEBGL && <LoadingVeil L={L} />}
      {DIAG && <Diagnostics />}
      {glLost && <div className="gl-fail" role="alert"><strong>{L.glLost}</strong><p>{L.glLostHelp}</p>
        <button className="ghost" onClick={() => { try { const st = JSON.parse(localStorage.getItem(STORE) ?? '{}'); localStorage.setItem(STORE, JSON.stringify({ ...st, q: 'performance' })); } catch { /* */ } location.reload(); }}>{L.glLostReload}</button></div>}
      {WEBGL && <StageBoundary fallback={(e) => <div className="gl-fail" role="alert"><strong>{L.glError}</strong><p>{L.noWebGLHelp}</p><code>{String(e?.message ?? e).slice(0, 160)}</code></div>}>
      <div className="stage" aria-hidden="true">
        <Canvas shadows dpr={[1, QUALITY[quality].dprMax]} gl={{ antialias: true, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.error('WebGL context lost'); setGlLost(true); })} camera={{ fov: 55, near: 0.05, far: 1500 }}>
          <Suspense fallback={null}>
            <Scene S={S} stops={stops} tRef={tRef} preset={preset} realism={realism} quality={quality} mode={mode} jump={jump}
              finishes={finishes} lightTemp={lightTemp} showRef={showRef} reduced={reduced} activeIdx={active} lang={lang}
              onActive={setActive} onSamples={setSamples} onPlanPick={onPlanPick} apiRef={apiRef} walkKeys={walkKeys} onWalkRoom={onWalkRoom}
              objects={objects} selected={selected} onObjects={setTree} onPick={onPick} camInfo={camInfo} dims={dims}
              moves={moves} moveMode={moveMode} onMove={setMove} onSelect={onSelect} />
          </Suspense>
        </Canvas>
      </div>
      </StageBoundary>}

      <header className="bar">
        <div className="brand">
          <h1>{L.brand}</h1>
          <span>{L.place}</span>
        </div>
        <nav className="options" aria-label={L.options}>
          {IDS.map((id) => (
            <button key={id} className={id === opt ? 'on' : ''} onClick={() => switchOption(id)} aria-pressed={id === opt} title={lang === 'en' ? SUMMARY_EN[id] : OPTIONS[id].summary}>
              <b>{id}</b>
              <small>{lang === 'en' ? SUMMARY_EN[id] : OPTIONS[id].summary}</small>
            </button>
          ))}
        </nav>
        <div className="tools">
          <div className="seg" role="group" aria-label={L.lang}>
            {Object.entries(LANGS).map(([k, v]) => (
              <button key={k} className={k === lang ? 'on' : ''} onClick={() => setLang(k)} aria-pressed={k === lang} lang={k}>{v.label}</button>
            ))}
          </div>
          <button className="panel-toggle" onClick={() => setPanelOpen((v) => !v)} aria-expanded={panelOpen} aria-controls="panel">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" /></svg>
            <span>{L.panel}</span>
          </button>
        </div>
      </header>

      <nav className="modes" aria-label={L.tabView}>
        {MODES.map((m) => (
          <button key={m} className={m === mode ? 'on' : ''} aria-pressed={m === mode} onClick={() => setMode(m)}>
            {L[`mode${m[0].toUpperCase()}${m.slice(1)}`]}
          </button>
        ))}
      </nav>

      <ol className="rail" aria-label={L.rooms}>
        {stops.map((s, i) => (
          <li key={s.key} className={i === active ? 'on' : ''}>
            <button onClick={() => goTo(i)} aria-current={i === active ? 'step' : undefined}><span>{s.title}</span></button>
          </li>
        ))}
      </ol>

      <Minimap S={S} stops={stops} tRef={tRef} camInfo={camInfo} active={active} mode={mode} lang={lang} title={L.minimap}
        open={mmOpen} onToggle={() => setMmOpen((v) => !v)}
        onRoom={(room) => { const i = stops.findIndex((x) => x.room === room); if (i >= 0) goTo(i); }} />
      <button className={`dims-btn ${dims.on ? 'on' : ''}`} aria-pressed={dims.on} title={L.dimsShow}
        onClick={() => setDims((d) => ({ ...d, on: !d.on }))}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 15.5 15.5 3 21 8.5 8.5 21z M7 11.5l2 2 M9.5 9l3 3 M12 6.5l2 2 M14.5 4l1.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
        <span>{L.dims}</span>
      </button>
      <button className={`move-btn ${moveMode ? 'on' : ''}`} aria-pressed={moveMode} title={L.moveOn}
        onClick={() => { const on = !moveMode; setMoveMode(on); if (on) { setPanelOpen(false); if (mode === 'tour') setMode('plan'); } }}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span>{L.move}</span>
      </button>
      {moveMode && (
        <div className="movebar" role="toolbar" aria-label={L.moveOn} dir={dir}>
          <span className="mb-name">{selected && !selected.startsWith('floor:') ? objectName(selected, lang) : L.movePick}
            <small>{selected && !isMovable(selected) && !selected.startsWith('floor:') ? L.moveFixed : L.moveHint}</small></span>
          {selected && isMovable(selected) && <>
            <button onClick={() => rotate(selected)}>⟳ <span>{L.moveRotate}</span></button>
            {isMoved(moves[selected]) && <button onClick={() => setMove(selected, null)}>↺ <span>{L.moveReset}</span></button>}
          </>}
          <button className="mb-done" onClick={() => setMoveMode(false)}>{L.moveDone}</button>
        </div>
      )}

      <aside id="panel" className={`panel-ui ${panelOpen ? 'open' : ''}`} aria-label={L.panel} dir={dir}>
        <div className="tabs" role="tablist">
          {['view', 'finish', 'objects', 'light', 'export', 'rooms'].map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {L[`tab${k === 'finish' ? 'Finish' : k[0].toUpperCase() + k.slice(1)}`]}
            </button>
          ))}
          <button className="close" onClick={() => setPanelOpen(false)} aria-label={L.close}>×</button>
        </div>

        {tab === 'view' && (
          <section className="pane">
            <h3>{L.quality}</h3>
            <div className="seg wide">
              {Object.keys(QUALITY).map((k) => (
                <button key={k} className={k === quality ? 'on' : ''} aria-pressed={k === quality} onClick={() => setQuality(k)}>{k === 'high' ? L.qHigh : L.qPerf}</button>
              ))}
            </div>
            {PT_LIVE && <label className="switch">
              <input type="checkbox" checked={realism} disabled={quality !== 'high'} onChange={(e) => setRealism(e.target.checked)} />
              <span>{L.realism}</span>
            </label>}
            {PT_LIVE && realism && <p className="note">{L.realismNote}</p>}
            <fieldset className="dims">
              <legend>{L.dims}</legend>
              <label className="switch">
                <input type="checkbox" checked={dims.on} onChange={(e) => setDims((d) => ({ ...d, on: e.target.checked }))} />
                <span>{L.dimsShow}</span>
              </label>
              <div className="dims-kinds" aria-disabled={!dims.on}>
                {['wall', 'room', 'furn'].map((k) => (
                  <label key={k} className={`chk k-${k}`}>
                    <input type="checkbox" disabled={!dims.on} checked={dims[k]} onChange={(e) => setDims((d) => ({ ...d, [k]: e.target.checked }))} />
                    <i /><span>{L[`dims_${k}`]}</span>
                  </label>
                ))}
              </div>
              <p className="note">{L.dimsNote}</p>
            </fieldset>
            <p className="hint-line">{L[`mode${mode[0].toUpperCase()}${mode.slice(1)}Hint`]}</p>
            <details className="assume">
              <summary>{L.assumptions}</summary>
              <ul>{L.assumptionsList.map((a) => <li key={a}>{a}</li>)}</ul>
            </details>
          </section>
        )}

        {tab === 'finish' && (
          <section className="pane">
            <p className="note">{L.finishesNote}</p>
            {Object.entries(FINISHES).map(([slot, f]) => (
              <fieldset key={slot} className="finish">
                <legend>{f.label[lang]}</legend>
                <div className="swatches">
                  {f.options.map((o) => (
                    <button key={o.key} className={`sw ${finishes[slot] === o.key ? 'on' : ''}`} aria-pressed={finishes[slot] === o.key}
                      onClick={() => setFinishes((fs) => ({ ...fs, [slot]: o.key }))} title={o.label[lang]}>
                      <i style={{ background: o.color === '#ffffff' ? swatchFor(o) : o.color }} />
                      <span>{o.label[lang]}</span>
                      {o.src !== 'alt' && <em>{o.src === 'board' ? L.fromBoard : o.src === 'parquet' ? L.parquetOpt : lang === 'en' ? 'Plan' : 'תוכנית'}</em>}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
            <button className="ghost" onClick={() => setFinishes({ ...DEFAULT_FINISHES })}>{L.reset}</button>
          </section>
        )}

        {tab === 'objects' && (
          <section className="pane objects">
            <p className="note">{L.objectsNote}</p>
            {optionalItems.length > 0 && (
              <fieldset className="optional">
                <legend>{L.objOptional}</legend>
                {optionalItems.map((o) => (
                  <label key={o.id} className="switch">
                    <input type="checkbox" checked={isShown(o.id, objects[o.id])} onChange={(e) => { setShow(o.id, e.target.checked); if (e.target.checked) selectFromTree(o.id); }} />
                    <span>{objectName(o.id, lang)} <small>· {o.room === 'other' ? L.objOther : roomName(o.room, lang)}</small></span>
                  </label>
                ))}
              </fieldset>
            )}
            <input type="search" className="obj-search" placeholder={L.objSearch} value={objQuery} onChange={(e) => setObjQuery(e.target.value)} aria-label={L.objSearch} />
            <div className="tree" role="tree" aria-label={L.tabObjects}>
              {tree.map((g) => {
                const q = objQuery.trim().toLowerCase();
                const rTitle = g.room === 'other' ? L.objOther : roomName(g.room, lang);
                const items = g.objects.filter((o) => !q || objectName(o.id, lang).toLowerCase().includes(q) || rTitle.toLowerCase().includes(q) || o.id.toLowerCase().includes(q));
                if (!items.length) return null;
                const edited = items.filter((o) => objects[o.id]).length;
                return (
                  <details key={g.room} open={!!q || openRooms.has(g.room)}
                    onToggle={(e) => { const op = e.currentTarget.open; setOpenRooms((s0) => { if (op === s0.has(g.room)) return s0; const n = new Set(s0); op ? n.add(g.room) : n.delete(g.room); return n; }); }}>
                    <summary role="treeitem" aria-expanded={!!q || openRooms.has(g.room)}>
                      <span>{rTitle}</span><small>{items.length}{edited ? ` · ${L.objEdited(edited)}` : ''}</small>
                    </summary>
                    <ul role="group">
                      {items.map((o) => (
                        <li key={o.id} role="treeitem" aria-selected={selected === o.id} data-obj={o.id}>
                          <button className={`obj ${selected === o.id ? 'on' : ''} ${isShown(o.id, objects[o.id]) ? '' : 'off'}`} onClick={() => selectFromTree(o.id)} aria-expanded={selected === o.id}>
                            <span>{objectName(o.id, lang)}{isOptional(o.id) && <small className="opt-tag"> · {L.objOptionalOne}</small>}</span>
                            <span className="chips" aria-hidden="true">{o.slots.map((m) => <i key={m} style={{ background: colorOf(o.id, m) }} />)}</span>
                            {(objects[o.id] || isMoved(moves[o.id])) && <em title={L.objEditedOne}>●</em>}
                          </button>
                          {selected === o.id && (
                            <div className="obj-edit">
                              {!o.id.startsWith('floor:') && (
                                <label className="switch">
                                  <input type="checkbox" checked={isShown(o.id, objects[o.id])} onChange={(e) => setShow(o.id, e.target.checked)} />
                                  <span>{L.objShow}</span>
                                </label>
                              )}
                              {isMovable(o.id) && (
                                <div className="row move-row">
                                  <button className="ghost small" onClick={() => { setMoveMode(true); setPanelOpen(false); if (mode === 'tour') setMode('plan'); }}>✥ {L.moveOn}</button>
                                  <button className="ghost small" onClick={() => rotate(o.id)}>⟳ {L.moveRotate}</button>
                                  {isMoved(moves[o.id]) && <button className="ghost small" onClick={() => setMove(o.id, null)}>↺ {L.moveReset}</button>}
                                </div>
                              )}
                              {o.slots.map((m) => {
                                const ov = objects[o.id]?.[m] ?? {};
                                return (
                                  <fieldset key={m}>
                                    <legend>{SLOT_LABEL[m]?.[lang] ?? m}</legend>
                                    <label className="row"><span>{L.objLook}</span>
                                      <select value={ov.look ?? ''} onChange={(e) => setOv(o.id, m, { look: e.target.value || undefined, color: ov.look === e.target.value ? ov.color : undefined })}>
                                        <option value="">{L.objCurrent}</option>
                                        {Object.entries(LOOKS).map(([k, l]) => <option key={k} value={k}>{l.label[lang]}</option>)}
                                      </select>
                                    </label>
                                    <div className="row"><span>{L.objColor}</span>
                                      <div className="palette">
                                        {PALETTE.map((c) => <button key={c} className={ov.color === c ? 'on' : ''} style={{ background: c }} aria-label={c} aria-pressed={ov.color === c} onClick={() => setOv(o.id, m, { ...ov, color: c })} />)}
                                        <input type="color" value={colorOf(o.id, m)} onChange={(e) => setOv(o.id, m, { ...ov, color: e.target.value })} aria-label={L.objColor} />
                                      </div>
                                    </div>
                                    {(ov.look || ov.color) && <button className="ghost small" onClick={() => setOv(o.id, m, null)}>{L.objResetPart}</button>}
                                  </fieldset>
                                );
                              })}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              })}
            </div>
            <p className="hint-line">{L.objHint}</p>
            {Object.keys(objects).length > 0 && <button className="ghost" onClick={() => setObjectsAll((all) => ({ ...all, [opt]: {} }))}>{L.objResetAll}</button>}
            {Object.keys(moves).length > 0 && <button className="ghost" onClick={() => setMovesAll((all) => ({ ...all, [opt]: {} }))}>{L.moveResetAll}</button>}
            <p className="note">{L.moveNote}</p>
          </section>
        )}

        {tab === 'light' && (
          <section className="pane">
            <h3>{L.time}</h3>
            <div className="seg wide" role="group" aria-label={L.time}>
              {Object.keys(PRESETS).map((k) => (
                <button key={k} className={k === preset ? 'on' : ''} onClick={() => setPreset(k)} aria-pressed={k === preset}>{L[k]}</button>
              ))}
            </div>
            <h3>{L.lightTemp}</h3>
            <div className="seg wide">
              {LIGHT_TEMPS.map((k) => (
                <button key={k} className={k === lightTemp ? 'on' : ''} aria-pressed={k === lightTemp} onClick={() => setLightTemp(k)}>
                  <i className="dot" style={{ background: `#${lampColor(k).getHexString()}` }} />{k}K
                </button>
              ))}
            </div>
            <p className="note">{L.lightNote}</p>
          </section>
        )}

        {tab === 'export' && (
          <section className="pane">
            <h3>{L.exportTitle}</h3>
            <div className="seg wide">
              {EXPORT_EDGES.map((e) => (
                <button key={e} disabled={e > maxSize} className={e === exp.edge ? 'on' : ''} aria-pressed={e === exp.edge} onClick={() => setExp((x) => ({ ...x, edge: e }))}>
                  {e === 1920 ? 'FHD' : e === 2560 ? 'QHD' : e === 3840 ? '4K' : e === 5120 ? '5K' : '8K'}
                </button>
              ))}
            </div>
            <div className="seg wide">
              {ASPECTS.map(([k]) => (
                <button key={k} className={k === exp.aspect ? 'on' : ''} aria-pressed={k === exp.aspect} onClick={() => setExp((x) => ({ ...x, aspect: k }))}>{k === 'view' ? (lang === 'en' ? 'Screen' : 'מסך') : k}</button>
              ))}
            </div>
            <p className="dims" dir="ltr">{exportSize[0]} × {exportSize[1]} px</p>
            <label className="switch">
              <input type="checkbox" checked={exp.pt} onChange={(e) => setExp((x) => ({ ...x, pt: e.target.checked }))} />
              <span>{L.exportPT}</span>
            </label>
            {exp.pt && (
              <label className="range">
                <span>{L.exportSamples}: {exp.samples}</span>
                <input type="range" min="32" max="512" step="32" value={exp.samples} onChange={(e) => setExp((x) => ({ ...x, samples: Number(e.target.value) }))} />
              </label>
            )}
            <button className="primary" onClick={doExport} disabled={exp.busy}>{exp.busy ? `${L.exporting} ${Math.round(exp.progress * 100)}%` : L.exportBtn}</button>
            {exp.error && <p className="note" role="alert">{L.exportFailed}</p>}
            <p className="note">{L.exportNote}</p>
          </section>
        )}

        {tab === 'rooms' && (
          <section className="pane">
            <ol className="room-list">
              {stops.map((s, i) => (
                <li key={s.key}><button className={i === active ? 'on' : ''} onClick={() => goTo(i)}>{s.title}</button></li>
              ))}
            </ol>
          </section>
        )}
      </aside>

      <section className="caption" key={`${opt}-${stop?.key}-${lang}`} aria-live="polite">
        <h2>{stop?.title}</h2>
        <p className="sub">{stop?.sub}</p>
        <dl>
          {stop?.facts.map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}
        </dl>
        {stop?.kind === 'plan' && mode === 'tour' && (
          <button className="ghost" onClick={() => setShowRef((v) => !v)} aria-pressed={showRef}>{showRef ? L.hideRef : L.showRef}</button>
        )}
        {stop?.key === 'street' && (
          <ul className="notes">{L.siteNotes.map((n) => <li key={n}>{n}</li>)}</ul>
        )}
      </section>

      <footer className="status">
        <svg className="north" viewBox="-20 -20 40 40" style={{ transform: `rotate(${-PLAN_UP_BEARING}deg)` }} role="img" aria-label={L.north}>
          <circle r="17" />
          <path d="M0 -15 L5 6 L0 2 L-5 6 Z" />
          <text y="-21" textAnchor="middle">N</text>
        </svg>
        <div>
          <span>{mode !== 'tour' ? L[`mode${mode[0].toUpperCase()}${mode.slice(1)}Hint`] : realism && quality === 'high'
            ? (samples >= PT_MIN ? L.tracing(samples) : samples > 0 ? L.ptPreparing(Math.round((100 * samples) / PT_MIN)) : L.stopToTrace) : L.fast}</span>
          {realism && quality === 'high' && samples > 0 && <i style={{ width: `${Math.min(100, (100 * samples) / PT_MIN)}%` }} />}
        </div>
      </footer>

      {mode === 'walk' && (
        <div className="walkpad" aria-label={L.walkPad}>
          {[['tl', '↺'], ['f', '▲'], ['tr', '↻'], ['l', '◀'], ['b', '▼'], ['r', '▶']].map(([k, g]) => (
            <button key={k} className={`wp-${k}`} aria-label={k}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); walkKeys.current[k] = true; }}
              onPointerUp={() => { walkKeys.current[k] = false; }} onPointerCancel={() => { walkKeys.current[k] = false; }}>{g}</button>
          ))}
        </div>
      )}

      {active === 0 && mode === 'tour' && <div className="hint">{L.scrollHint}</div>}
      {exp.busy && <div className="busy" role="status"><span>{L.exporting} {Math.round(exp.progress * 100)}%</span></div>}

      <main ref={scrollerRef} className="scroller" style={{ height: `${stops.length * 100}vh` }}>
        {stops.map((s) => <div key={s.key} className="panel" />)}
      </main>
    </>
  );
}

// Swatch for textured finishes whose base colour is white (the texture carries the colour).
function swatchFor(o) {
  return { terrazzo: 'radial-gradient(circle at 30% 30%, #8f8f8c 1px, transparent 2px) 0 0/6px 6px, #cfcfcc', oakFloor: 'linear-gradient(90deg,#c9a47a,#b88d5e 40%,#caa57c)',
    oak: 'linear-gradient(90deg,#c69f74,#b38a5c 45%,#c8a277)', birch: 'linear-gradient(90deg,#e4c99c,#d9bb88 50%,#e6cda2)', marble: 'linear-gradient(135deg,#f2f0ec,#dcd9d3 60%,#f4f2ee)' }[o.tex] ?? '#ddd';
}
