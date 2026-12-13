// Downloads the free CC0 assets (Poly Haven) the tour uses into public/assets.
// Run once after cloning: npm run assets   (also runs automatically before `npm run dev` / `npm run build`).
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2] ?? 'public/assets');
const TEX = {
  terrazzo_tiles: '2k', wood_floor: '2k', oak_veneer_01: '1k', painted_plaster_wall: '1k', rough_linen: '1k',
  fabric_pattern_07: '1k', marble_01: '1k', floor_tiles_02: '1k', asphalt_02: '1k', rectangular_paving: '1k',
  grey_plaster: '1k', fabric_leather_02: '1k', dirty_carpet: '1k', plywood: '1k',
};
const MAP = { Diffuse: 'diff', nor_gl: 'nor', Rough: 'rough' };
const HDRI = ['kloofendal_43d_clear_puresky', 'qwantani_dusk_2_puresky', 'qwantani_night_puresky'];
const MODELS = ['potted_plant_02', 'potted_plant_04'];

// Assets are committed to the repository: when they are all present, don't touch the network (keeps CI / Vercel
// builds independent of the Poly Haven API). A failed download with files present is a warning, not a failed build.
const present = Object.keys(TEX).every((id) => fs.existsSync(`${OUT}/textures/${id}`) && fs.readdirSync(`${OUT}/textures/${id}`).length >= 2)
  && HDRI.every((id) => fs.existsSync(`${OUT}/hdri/${id}_2k.hdr`)) && MODELS.every((id) => fs.existsSync(`${OUT}/models/${id}/${id}.gltf`));
if (present) { console.log('assets: all present'); process.exit(0); }
const api = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
let total = 0, fetched = 0;
async function dl(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(file, buf);
  total += buf.length; fetched++;
}

const jobs = [];
for (const [id, res] of Object.entries(TEX)) {
  const f = await api(id);
  for (const [k, short] of Object.entries(MAP)) if (f[k]) jobs.push([f[k][res].jpg.url, `${OUT}/textures/${id}/${short}.jpg`]);
}
for (const id of HDRI) { const f = await api(id); jobs.push([f.hdri['2k'].hdr.url, `${OUT}/hdri/${id}_2k.hdr`]); }
for (const id of MODELS) {
  const g = (await api(id)).gltf['1k'].gltf, base = `${OUT}/models/${id}`;
  jobs.push([g.url, `${base}/${id}.gltf`]);
  for (const [rel, inc] of Object.entries(g.include ?? {})) jobs.push([inc.url, `${base}/${rel}`]);
}
for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map(([u, f]) => dl(u, f)));
console.log(fetched ? `assets: downloaded ${fetched} files (${(total / 1e6).toFixed(1)} MB) from Poly Haven (CC0)` : 'assets: all present');
