import * as THREE from 'three';
import { createRoot } from 'react-dom/client';
import '@fontsource/frank-ruhl-libre/hebrew-500.css';
import '@fontsource/frank-ruhl-libre/latin-500.css';
import '@fontsource/assistant/hebrew-400.css';
import '@fontsource/assistant/hebrew-600.css';
import '@fontsource/assistant/latin-400.css';
import '@fontsource/assistant/latin-600.css';
import './styles.css';
import App from './App.jsx';

// Track pending asset loads so path tracing only starts once every texture/HDRI/model is in.
// The same numbers drive the loading indicator (window.__loadState + 'hk14:load' events).
window.__pendingLoads = 0;
window.__loadState = { loaded: 0, total: 0, done: false };
const tell = (s) => { window.__loadState = s; window.dispatchEvent(new CustomEvent('hk14:load', { detail: s })); };
const m = THREE.DefaultLoadingManager;
m.onProgress = (_u, loaded, total) => { window.__pendingLoads = total - loaded; tell({ loaded, total, done: false }); };
m.onError = (url) => { window.__loadState = { ...window.__loadState, errors: (window.__loadState.errors ?? 0) + 1 }; (window.__diagLog ??= []).push(`load failed: ${url}`); };
// Errors are kept (last 20) for the diagnostics panel (?diag=1).
window.__diagLog = [];
const keep = (s) => { window.__diagLog.push(String(s).slice(0, 200)); if (window.__diagLog.length > 20) window.__diagLog.shift(); };
window.addEventListener('error', (e) => keep(e.message));
window.addEventListener('unhandledrejection', (e) => keep(`promise: ${e.reason?.message ?? e.reason}`));
const ce = console.error.bind(console);
console.error = (...a) => { keep(a.map((x) => x?.message ?? x).join(' ')); ce(...a); };
m.onLoad = () => { window.__pendingLoads = 0; tell({ ...window.__loadState, done: true }); };

createRoot(document.getElementById('root')).render(<App />);
