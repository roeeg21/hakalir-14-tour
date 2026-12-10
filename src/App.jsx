import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import OPTIONS from './data/options.json';
import { Scene, PRESETS } from './scene/Scene.jsx';
import { buildShell } from './lib/shell.js';
import { buildStops } from './lib/tour.js';
import { SITE_NOTES } from './lib/site.js';
import { PLAN_UP_BEARING } from './lib/plan.js';

const params = new URLSearchParams(location.search);
const IDS = ['A', 'B', 'C'];

export default function App() {
  const [opt, setOpt] = useState(IDS.includes(params.get('option')) ? params.get('option') : 'A');
  const [preset, setPreset] = useState(PRESETS[params.get('time')] ? params.get('time') : 'morning');
  const [realism, setRealism] = useState(params.get('pt') !== '0');
  const [showRef, setShowRef] = useState(false);
  const [active, setActive] = useState(0);
  const [samples, setSamples] = useState(0);
  const tRef = useRef(0);
  const S = OPTIONS[opt];
  const stops = useMemo(() => buildStops(S, buildShell(S).labels), [S]);
  const stop = stops[Math.min(active, stops.length - 1)];

  const onScroll = useCallback(() => {
    tRef.current = Math.min(stops.length - 1, window.scrollY / window.innerHeight);
  }, [stops]);
  useEffect(() => {
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [onScroll]);

  const goTo = (i, instant) => window.scrollTo({ top: i * window.innerHeight, behavior: instant ? 'instant' : 'smooth' });

  const switchOption = (id) => {
    if (id === opt) return;
    const key = stop?.key;
    const next = buildStops(OPTIONS[id], buildShell(OPTIONS[id]).labels);
    let i = next.findIndex((s) => s.key === key);
    if (i < 0) i = Math.min(active, next.length - 1);
    setOpt(id);
    requestAnimationFrame(() => { goTo(i, true); tRef.current = i; });
  };

  useEffect(() => {
    if (stop?.kind !== 'plan' && showRef) setShowRef(false);
  }, [stop, showRef]);

  // Test hooks (Playwright)
  useEffect(() => {
    window.__tour = { stops: stops.map((s) => s.key), option: opt, preset, samples, active, goTo: (i) => { goTo(i, true); tRef.current = i; } };
  }, [stops, opt, preset, samples, active]);

  return (
    <>
      <div className="stage" aria-hidden="true">
        <Canvas shadows dpr={[1, 1.5]} gl={{ antialias: true, powerPreference: 'high-performance' }} camera={{ fov: 55, near: 0.05, far: 1500 }}>
          <Suspense fallback={null}>
            <Scene S={S} stops={stops} tRef={tRef} preset={preset} realism={realism} showRef={showRef} onActive={setActive} onSamples={setSamples} />
          </Suspense>
        </Canvas>
      </div>

      <header className="bar">
        <div className="brand">
          <h1>הקליר 14</h1>
          <span>קומה א׳, תל אביב</span>
        </div>
        <nav className="options" aria-label="בחירת אופציה">
          {IDS.map((id) => (
            <button key={id} className={id === opt ? 'on' : ''} onClick={() => switchOption(id)} aria-pressed={id === opt}>
              <b>{id}</b>
              <small>{OPTIONS[id].summary}</small>
            </button>
          ))}
        </nav>
        <div className="tools">
          <div className="seg" role="group" aria-label="שעה ביום">
            {Object.entries(PRESETS).map(([k, p]) => (
              <button key={k} className={k === preset ? 'on' : ''} onClick={() => setPreset(k)} aria-pressed={k === preset}>{p.label}</button>
            ))}
          </div>
          <label className="switch">
            <input type="checkbox" checked={realism} onChange={(e) => setRealism(e.target.checked)} />
            <span>רינדור מציאותי</span>
          </label>
        </div>
      </header>

      <ol className="rail" aria-label="חדרים">
        {stops.map((s, i) => (
          <li key={s.key} className={i === active ? 'on' : ''}>
            <button onClick={() => goTo(i)}><span>{s.title}</span></button>
          </li>
        ))}
      </ol>

      <section className="caption" key={`${opt}-${stop?.key}`} aria-live="polite">
        <h2>{stop?.title}</h2>
        <p className="sub">{stop?.sub}</p>
        <dl>
          {stop?.facts.map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}
        </dl>
        {stop?.kind === 'plan' && (
          <button className="ghost" onClick={() => setShowRef((v) => !v)} aria-pressed={showRef}>
            {showRef ? 'הסתר את השרטוט המקורי' : 'הנח את השרטוט המקורי מעל המודל'}
          </button>
        )}
        {stop?.key === 'street' && (
          <ul className="notes">{Object.values(SITE_NOTES).map((n) => <li key={n}>{n}</li>)}</ul>
        )}
      </section>

      <footer className="status">
        <svg className="north" viewBox="-20 -20 40 40" style={{ transform: `rotate(${-PLAN_UP_BEARING}deg)` }} aria-label="חץ צפון">
          <circle r="17" />
          <path d="M0 -15 L5 6 L0 2 L-5 6 Z" />
          <text y="-21" textAnchor="middle">N</text>
        </svg>
        <div>
          {realism ? (samples > 0 ? <span>Path tracing: {samples} דגימות</span> : <span>עצור את הגלילה לרינדור מציאותי</span>) : <span>מצב מהיר</span>}
          {realism && <i style={{ width: `${Math.min(100, samples / 3)}%` }} />}
        </div>
      </footer>

      {active === 0 && <div className="hint">גללו למטה כדי להיכנס לדירה</div>}

      <main className="scroller" style={{ height: `${stops.length * 100}vh` }}>
        {stops.map((s) => <div key={s.key} className="panel" />)}
      </main>
    </>
  );
}
