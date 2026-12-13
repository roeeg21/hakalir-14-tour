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
m.onLoad = () => { window.__pendingLoads = 0; tell({ ...window.__loadState, done: true }); };

createRoot(document.getElementById('root')).render(<App />);
