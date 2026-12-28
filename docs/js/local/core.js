// Coordinator worker: answers the same requests as the Python server, entirely inside the browser.
import { D, merc } from './geo.js';
import { dem, terrarium, basemap, photo, naipItems, link, demTile, demGrid, slopeTile, imgTile, info, each, ask } from './source.js';
import { footprints, streets, features, surfaces, evergreen, surveys, points, canvas } from './vector.js';
import { dilate, resize } from './grid.js';

const VERSION = 2, KEEP = 12, SMALL = (navigator.deviceMemory || 8) < 8, shelf = caches.open('one-meter-scenes').catch(() => null);
const scenes = new Map();

class Scene {
  constructor(b) {
    if (b.length !== 4 || !b.every(Number.isFinite) || !(b[0] < b[2] && b[1] < b[3] && b[1] > -85 && b[3] < 85)) throw new Error('Area must be west,south,east,north in degrees.');
    const [x0, y0] = merc(b[0], b[1]), [x1, y1] = merc(b[2], b[3]); this.b = [x0, y0, x1, y1]; this.lat = (b[1] + b[3]) / 2; this.lng = (b[0] + b[2]) / 2; this.k = 1 / Math.cos(this.lat * D); this.W = (x1 - x0) / this.k; this.H = (y1 - y0) / this.k;
    if (!(this.W >= 60 && this.H >= 60 && this.W * this.H / 1e6 <= 4.05 * 2.589988 && Math.max(this.W, this.H) < 8100)) throw new Error('Select between 200 ft on a side and 4 square miles.');
    this.id = `${VERSION}_${this.b.map(v => Math.round(v * 10)).join('_')}`; this.gw = Math.round(this.W); this.gh = Math.round(this.H); this.p = {}; this.src = {}; this.run = new Map();
  }
  note(k, f, msg) { this.p[k] = { f, msg }; }
  /** One run per product; finished products stay in browser storage for the next visit. */
  keep(name, make) {
    if (!this.run.has(name)) this.run.set(name, (async () => {
      const c = await shelf, u = `https://cache.local/${this.id}/${name}`, hit = await c?.match(u).catch(() => null); if (hit) return hit.blob();
      const r = await make(), b = r instanceof Blob ? r : new Blob([r]); if (!r.partial) c?.put(u, new Response(b)).catch(() => {}); return b;          // a result with a source missing is tried again next time
    })().catch(e => { this.run.delete(name); throw e; }));
    return this.run.get(name);
  }
  once(name, make) { if (!this.run.has(name)) this.run.set(name, make().catch(e => { this.run.delete(name); throw e; })); return this.run.get(name); }
  ring(l) { if (!l) return this.b; const s = (l === 1 ? 4 * Math.max(this.W, this.H, 900) : 52000) * this.k / 2, x = (this.b[0] + this.b[2]) / 2, y = (this.b[1] + this.b[3]) / 2; return [x - s, y - s, x + s, y + s]; }
  /** Splits the selection into w x h output blocks. */
  blocks(w, h, size, n, f) { const b = this.b, nx = Math.ceil(w / size), ny = Math.ceil(h / size), X = i => Math.round(w * i / nx), Y = j => Math.round(h * j / ny), js = []; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) js.push([X(i), Y(j), X(i + 1) - X(i), Y(j + 1) - Y(j)]); let d = 0; return each(js, n, async ([x, y, bw, bh]) => { await f([b[0] + x / w * (b[2] - b[0]), b[3] - (y + bh) / h * (b[3] - b[1]), b[0] + (x + bw) / w * (b[2] - b[0]), b[3] - y / h * (b[3] - b[1])], x, y, bw, bh); return f.tick?.(++d, js.length); }); }
  height(l) {
    return this.keep('h' + l, async () => {
      if (l === 1) return (await dem(this.ring(1), 1536, 1536, false)).g; if (l === 2) return terrarium(this.ring(2), 1024, 1024);
      const o = new Float32Array(this.gw * this.gh), used = []; await this.blocks(this.gw, this.gh, 1024, 6, async (b, x, y, w, h) => { const r = await dem(b, w, h); used.push(...r.used); for (let j = 0; j < h; j++) o.set(r.g.subarray(j * w, j * w + w), (y + j) * this.gw + x); });
      const n = {}; used.forEach(u => n[u] = (n[u] || 0) + 1); await this.keep('demsrc', () => JSON.stringify(Object.keys(n).sort((a, b) => n[b] - n[a]))); return o;
    });
  }
  async mosaic(px) {
    const r = Math.max(this.W, this.H) / px, w = Math.round(this.W / r), h = Math.round(this.H / r), o = new Uint8Array(w * h * 4), dates = [];
    const f = async (b, x, y, bw, bh) => { const p = await photo(b, bw, bh); dates.push(...p.dates.map(String)); for (let j = 0; j < bh; j++) o.set(p.d.subarray(j * bw * 4, (j + 1) * bw * 4), ((y + j) * w + x) * 4); }; f.tick = (d, n) => this.note('image', d / n, `Reading aerial imagery, block ${d} of ${n}`);
    await this.blocks(w, h, Math.max(w, h) <= 2048 ? 512 : 1024, 8, f);
    if (dates.length) { const n = {}; dates.forEach(d => n[d] = (n[d] || 0) + 1); const [date, gsd] = Object.keys(n).sort((a, b) => n[b] - n[a])[0].split(','); await this.keep('imgsrc', () => JSON.stringify({ date, gsd: +gsd })); }
    return { w, h, d: o };
  }
  small() { return this.once('small', () => this.mosaic(Math.min(2048, Math.round(Math.max(this.W, this.H) / .5)))); }
  async image(l, px) {
    if (!l && !px) return this.keep('img0', async () => { const s = await this.small(); return jpg(s.d.slice(), s.w, s.h, .9); });
    if (!l) { const it = await naipItems(this.b).catch(() => []); px = Math.min(px, SMALL ? 4096 : 8192, Math.round(Math.max(this.W, this.H) / Math.max(.3, it[0]?.gsd || .6))); if (px <= 2048) return this.image(0, 0); return this.keep('img0_' + px, async () => { const m = await this.mosaic(px); return jpg(m.d, m.w, m.h, .9); }); }
    return this.keep('img' + l, async () => {
      const n = l === 1 ? (SMALL ? 2048 : 4096) : 2048, [a, s, r] = await Promise.all([basemap(this.ring(l), n, n, l === 1 ? 16 : 13), basemap(this.b, 512, 512, 15), this.small()]), R = stats(r.d, r.w, r.h), S = stats(s, 512, 512);
      if (S.some(c => c[1] > 4)) { const L = R.map(([m, d], c) => { const k = Math.min(1.35, Math.max(.75, d / Math.max(.1, S[c][1]))); return Uint8ClampedArray.from({ length: 256 }, (_, v) => (v - S[c][0]) * k + m); }); for (let i = 0; i < a.length; i += 4) { a[i] = L[0][a[i]]; a[i + 1] = L[1][a[i + 1]]; a[i + 2] = L[2][a[i + 2]]; } }     // match the basemap to the detailed photo so the border disappears
      return jpg(a, n, n, .9);
    });
  }
  prints() { return this.once('fps', () => footprints(this.b)); }
  async roofs(w, h) { const c = canvas(this.b, w, h); for (const f of (await this.prints()).fps) c.fill([f.rings[0]]); return c.read(); }
  mask() {
    return this.keep('mask2', async () => {
      const r = Math.max(this.W, this.H) / Math.min(4096, Math.max(this.W, this.H) / .75), w = Math.round(this.W / r), h = Math.round(this.H / r), [{ road, water }, s, bm] = await Promise.all([surfaces(this.b, w, h, this.k), this.small(), this.roofs(w, h)]);
      const nd = new Float32Array(s.w * s.h); for (let i = 0; i < nd.length; i++) { const a = s.d[i * 4 + 3], b = s.d[i * 4]; nd[i] = Math.min(1, Math.max(0, (a - b) / Math.max(1, a + b) * 2)); } const v = resize(nd, s.w, s.h, w, h), k = dilate(bm, w, h, 3), o = new Uint8ClampedArray(w * h * 4);
      for (let i = 0, j = 0; i < v.length; i++, j += 4) { o[j] = road[i]; o[j + 1] = k[i] > 127 ? 0 : v[i] * 255; o[j + 2] = water[i]; o[j + 3] = 255; } const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(o, w, h), 0, 0); return c.convertToBlob({ type: 'image/png' });
    });
  }
  objects() {
    return this.keep('objects7', async () => {
      const ew = Math.max(8, Math.round(this.W / 30)), eh = Math.max(8, Math.round(this.H / 30)), notes = []; this.note('objects', 0, 'Looking for lidar');
      const lidar = (async () => { const ds = await surveys(this.b).catch(() => (notes.push('Lidar index unavailable'), [])); for (const d of ds.slice(0, 3)) { try { const r = await points(d.name, this.b, (f, m) => this.note('objects', f * .7, m)); if (r.n > .3 * this.W * this.H) return { d, r }; } catch { /* next survey */ } } return null; })();
      const [g, s, F, ever, past, street, li, feat] = await Promise.all([this.height(0).then(b => b.arrayBuffer()), this.small(), this.prints(), evergreen(this.b, ew, eh), evergreen(this.b, ew, eh, 2011), streets(this.b).catch(() => []), lidar, features(this.b, this.k)]), bm = Float32Array.from(await this.roofs(s.w, s.h), v => v / 255), sm = s.d.slice();
      ever.forEach((v, i) => ever[i] = Math.max(v, past[i])); const loc = r => r.map(p => [(p[0] - this.b[0]) / this.k, (p[1] - this.b[1]) / this.k]), a = { k: this.k, W: this.W, H: this.H, g: new Float32Array(g), gw: this.gw, gh: this.gh, sm, sw: s.w, sh: s.h, bm, ever, ew, eh, roads: Float32Array.from(street, (v, i) => (v - this.b[i % 2]) / this.k), fps: F.fps.map(f => ({ ...f, rings: f.rings.map(loc) })), feat, lat: this.lat, lng: this.lng, notes: [...new Set([...F.notes, ...notes, ...feat.notes])], pts: li?.r.out || null, src: li ? { name: li.d.name, year: li.d.year, points: li.r.n } : null };
      const w = await helper();
      try { return await new Promise((ok, no) => { w.onmessage = ({ data: m }) => { if (m.progress) this.note('objects', ...m.progress); else m.done ? (m.done.partial = a.notes.length > 0, ok(m.done)) : no(new Error(m.error)); }; w.postMessage(a, [g, sm.buffer, bm.buffer, ever.buffer, ...(a.pts || []).flatMap(p => [p.p.buffer, p.f.buffer])]); }); } finally { self.postMessage({ end: w.key }); }
    });
  }
  async sources() { const o = {}; for (const k of ['demsrc', 'imgsrc']) { const r = await (await shelf)?.match(`https://cache.local/${this.id}/${k}`).catch(() => null); if (r) o[k] = await r.json(); } return o; }
  meta() { const rs = [0, 1, 2].map(l => this.ring(l)), cx = (this.b[0] + this.b[2]) / 2, cy = (this.b[1] + this.b[3]) / 2; return { id: this.id, lat: this.lat, lng: this.lng, k: this.k, cx, cy, W: this.W, H: this.H, rects: rs.map(b => [(b[0] - cx) / this.k, (cy - b[3]) / this.k, (b[2] - b[0]) / this.k, (b[3] - b[1]) / this.k]), dims: [[this.gw, this.gh], [1536, 1536], [1024, 1024]] }; }
}
function stats(d, w, h) { const q = Math.max(1, Math.round(Math.max(w, h) / 512)), W = w / q | 0, H = h / q | 0, m = [0, 0, 0], s = [0, 0, 0]; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let j = 0; j < q; j++) for (let i = 0; i < q; i++) a += d[((y * q + j) * w + x * q + i) * 4 + c]; a /= q * q; m[c] += a; s[c] += a * a; } const n = W * H; return m.map((v, c) => [v / n, Math.sqrt(Math.max(0, s[c] / n - (v / n) ** 2))]); }
async function jpg(d, w, h, quality) { for (let i = 3; i < d.length; i += 4) d[i] = 255; const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.buffer), w, h), 0, 0); return c.convertToBlob({ type: 'image/jpeg', quality }); }

function scene(q) { const s = new Scene((q.get('b') || '').split(',').map(Number)), old = scenes.get(s.id); if (old) { scenes.delete(s.id); scenes.set(s.id, old); return old; } scenes.set(s.id, s); if (scenes.size > 2) scenes.delete(scenes.keys().next().value); return s; }
/** Remembers the latest areas and drops the storage of older ones. */
async function tidy(id) { const c = await shelf; if (!c) return; const u = 'https://cache.local/recent', l = [id, ...(await (await c.match(u))?.json() || []).filter(x => x !== id)].slice(0, KEEP); await c.put(u, new Response(JSON.stringify(l))); for (const r of await c.keys()) if (r.url !== u && !l.includes(r.url.split('/')[3])) c.delete(r); }

async function search(t) {
  const d = await (await ask(`https://photon.komoot.io/api/?q=${encodeURIComponent(t.slice(0, 120))}&limit=12&lang=en&bbox=-179,17,-64,72`, {}, 8000, 2)).json(), out = new Map();
  for (const f of d.features) { const p = f.properties; if (!['US', 'PR', 'VI', 'GU', 'AS', 'MP'].includes(p.countrycode)) continue; const st = [p.housenumber, p.street].filter(Boolean).join(' '), name = p.name || st, sub = [...new Set([st !== name && st, p.city, p.county, p.state].filter(v => v && v !== name))].join(', '); if (!out.has(name + '|' + sub)) out.set(name + '|' + sub, { name, sub, at: f.geometry.coordinates, extent: p.extent, kind: (p.osm_value || '').replaceAll('_', ' ') }); }
  return [...out.values()].slice(0, 7);
}
async function route(path) {
  const u = new URL(path, 'https://x.local'), q = u.searchParams, p = u.pathname.replace('/api/', '');
  if (p === 'info') return info(+q.get('lng'), +q.get('lat')); if (p === 'search') return search(q.get('q') || '');
  const s = scene(q), l = Math.min(2, Math.max(0, +q.get('lvl') || 0));
  switch (p.replace('scene/', '')) { case 'meta': tidy(s.id).catch(() => {}); return s.meta(); case 'progress': return { ...s.p }; case 'sources': return s.sources(); case 'height': return s.height(l); case 'image': return s.image(l, +q.get('px') || 0); case 'mask': return s.mask(); case 'objects': return s.objects(); }
  throw new Error('Not found');
}

/** A fresh worker for trees and buildings, so its memory is returned afterwards. */
const helpers = new Map(); let hk = 0;
const helper = () => new Promise(r => { helpers.set(++hk, r); self.postMessage({ spawn: hk }); });

// ---- map tiles: newest first, abandoned ones skipped, a few at a time
const tq = [], gone = new Set(); let busy = 0; const TILE = { dem: demTile, slope: slopeTile, img: imgTile, grid: async (...a) => (await demGrid(...a)).slice() };
function next() { while (busy < 8 && tq.length) { const { id, t } = tq.pop(); if (gone.delete(id)) { self.postMessage({ id, e: 'cancelled' }); continue; } busy++; TILE[t[0]](...t.slice(1)).then(r => self.postMessage({ id, r }, [r.buffer || r]), e => self.postMessage({ id, e: String(e?.message || e) })).finally(() => { busy--; gone.delete(id); next(); }); } }
self.onmessage = async ({ data: m }) => {
  if (m.ports) return link(m.ports);
  if (m.helper) { m.port.key = m.helper; helpers.get(m.helper)(m.port); return; }
  if (m.cancel) { if (tq.some(j => j.id === m.cancel)) gone.add(m.cancel); return; }
  if (m.tile) { tq.push({ id: m.id, t: m.tile }); return next(); }
  try { self.postMessage({ id: m.id, r: await route(m.path) }); } catch (e) { self.postMessage({ id: m.id, e: String(e?.message || e) }); }
};
