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
window.__pendingLoads = 0;
const m = THREE.DefaultLoadingManager;
m.onProgress = (_u, loaded, total) => { window.__pendingLoads = total - loaded; };
m.onLoad = () => { window.__pendingLoads = 0; };

createRoot(document.getElementById('root')).render(<App />);
