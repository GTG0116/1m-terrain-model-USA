// Client-side elevation lookups from the same tiles the map draws.
import { SERVER, tile as local } from './net.js';
const worker = SERVER && new Worker(new URL('./demworker.js', import.meta.url));
const wait = new Map(), tiles = new Map();
let seq = 0;
if (worker) worker.onmessage = ({ data }) => { wait.get(data.id)?.(data.grid ? data : null); wait.delete(data.id); };

export const HOSTS = [`http://localhost:${location.port}`, `http://127.0.0.1:${location.port}`];
export const tileUrl = (k, ext) => !SERVER ? [`om://${k}/{z}/{x}/{y}`] : HOSTS.map(h => `${h}/tiles/${k}/{z}/{x}/{y}.${ext}`);
export const DEM_MAX = 16;

export function lngLatToTile(lng, lat, z) {
  const n = 2 ** z, s = Math.sin(lat * Math.PI / 180);
  return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

function tile(z, x, y) {
  const k = `${z}/${x}/${y}`;
  let t = tiles.get(k);
  if (t) { tiles.delete(k); tiles.set(k, t); return t; }
  const id = ++seq;
  t = { grid: null, p: null };
  // same URL that MapLibre picks for this tile, so the browser cache answers
  t.p = (SERVER ? new Promise(r => wait.set(id, r)) : local('grid', z, x, y).then(grid => ({ grid, w: Math.sqrt(grid.length) }), () => null)).then(d => { if (d) { t.grid = d.grid; t.w = d.w; } else tiles.delete(k); return t; });
  if (worker) worker.postMessage({ id, url: `${HOSTS[(x + y) % HOSTS.length]}/tiles/dem/${k}.png` });
  tiles.set(k, t);
  if (tiles.size > 90) tiles.delete(tiles.keys().next().value);
  return t;
}

function read(t, fx, fy) {
  const w = t.w, x = Math.min(w - 1.001, Math.max(0, fx * w - .5)), y = Math.min(w - 1.001, Math.max(0, fy * w - .5));
  const i = x | 0, j = y | 0, u = x - i, v = y - j, g = t.grid, o = j * w + i;
  return (g[o] * (1 - u) + g[o + 1] * u) * (1 - v) + (g[o + w] * (1 - u) + g[o + w + 1] * u) * v;
}

const zfor = z => Math.max(2, Math.min(DEM_MAX, Math.round(z)));

/** Elevation if its tile is already decoded, otherwise undefined (and the tile starts loading). */
export function peek(lng, lat, zoom) {
  const z = zfor(zoom), [x, y] = lngLatToTile(lng, lat, z), t = tile(z, x | 0, y | 0);
  return t.grid ? read(t, x % 1, y % 1) : undefined;
}
export async function elevation(lng, lat, zoom) {
  const z = zfor(zoom), [x, y] = lngLatToTile(lng, lat, z), t = await tile(z, x | 0, y | 0).p;
  return t.grid ? read(t, x % 1, y % 1) : undefined;
}
/** Robust elevation range over the visible map. */
export async function range(b, zoom) {
  const z = Math.max(2, Math.min(DEM_MAX, Math.floor(zoom)));
  const [x0, y0] = lngLatToTile(b.getWest(), Math.min(85, b.getNorth()), z), [x1, y1] = lngLatToTile(b.getEast(), Math.max(-85, b.getSouth()), z);
  const v = [], N = 24, jobs = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = x0 + (x1 - x0) * i / N, y = y0 + (y1 - y0) * j / N, n = 2 ** z;
    if (y < 0 || y >= n) continue;
    const xi = ((Math.floor(x) % n) + n) % n;
    jobs.push(tile(z, xi, Math.floor(y)).p.then(t => t.grid && v.push(read(t, x - Math.floor(x), y - Math.floor(y)))));
  }
  await Promise.all(jobs);
  v.sort((a, b) => a - b);
  return v.length ? [v[v.length * .01 | 0], v[v.length * .99 | 0]] : null;
}
