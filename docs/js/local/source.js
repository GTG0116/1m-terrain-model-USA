// Reads elevation and imagery straight from the public cloud-optimised files (same sources and priorities as server/raster.py).
import { HALF, D, lnglat, merc, utm, albers, geographic, tileBox } from './geo.js';

const S3 = 'https://prd-tnm.s3.amazonaws.com/', INDEX = 'https://index.nationalmap.gov/arcgis/rest/services/3DEPElevationIndex/MapServer', PC = 'https://planetarycomputer.microsoft.com/api/', DAY = 864e5;

// ---- decoder pool
// The page starts the workers and passes a port for each, because workers cannot start workers in every browser.
const pool = []; 
export function link(ports) { for (const w of ports) { w.n = 0; w.onmessage = ({ data }) => { w.n--; const p = wait.get(data.id); wait.delete(data.id); data.e ? p[1](new Error(data.e)) : p[0](data.r); pump(); }; pool.push(w); } pump(); }
const wait = new Map(), line = []; let seq = 0;
function pump() { while (line.length && pool.length) { const w = pool.reduce((a, b) => b.n < a.n ? b : a); if (w.n >= 5) return; const [op, a, p] = line.shift(); w.n++; wait.set(++seq, p); w.postMessage({ id: seq, op, a }); } }
export const work = (op, a) => new Promise((r, j) => { line.push([op, a, [r, j]]); pump(); });
export async function each(list, n, f) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; await f(list[k], k); } })); }

// ---- small JSON answers kept between visits
const store = caches.open('one-meter-json').catch(() => null), mem = new Map();
export function json(key, make, ttl = 30 * DAY) {
  if (!mem.has(key)) mem.set(key, (async () => {
    const c = await store, u = 'https://cache.local/' + encodeURIComponent(key), hit = await c?.match(u).catch(() => null);
    if (hit && Date.now() - +hit.headers.get('x-t') < ttl) return hit.json();
    const d = await make(); c?.put(u, new Response(JSON.stringify(d), { headers: { 'x-t': String(Date.now()) } })).catch(() => {}); return d;
  })().catch(e => { mem.delete(key); throw e; }));
  return mem.get(key);
}
export async function ask(url, o = {}, ms = 30000, tries = 3) {
  for (let i = 0; ; i++) try { const r = await fetch(url, { ...o, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; } catch (e) { if (i + 1 >= tries) throw e; await new Promise(r => setTimeout(r, 400 * (i + 1) ** 2)); }
}
export const askJson = async (...a) => (await ask(...a)).json();

// ---- decoded tile memory, least recently used first
class LRU { constructor(max) { this.m = new Map(); this.max = max; this.n = 0; } get(k) { const e = this.m.get(k); if (e) { this.m.delete(k); this.m.set(k, e); } return e?.p; } set(k, p, size) { this.m.set(k, { p, size }); this.n += size; for (const [q, e] of this.m) { if (this.n <= this.max) break; this.m.delete(q); this.n -= e.size; } p.catch?.(() => this.drop(k)); } drop(k) { const e = this.m.get(k); if (e) { this.m.delete(k); this.n -= e.size; } } }
const tiles = new LRU(320e6), pics = new LRU(120e6), heads = new Map();

// ---- cloud-optimised GeoTIFF
async function header(url, sign) {
  let base = 0, buf = await work('bytes', { url: url + await sign(), start: 0, end: 65536 }); if (!buf) return null;
  let v = new DataView(buf); const le = v.getUint16(0) === 0x4949, big = v.getUint16(2, le) === 43, levels = [];
  const need = async (o, n) => { if (o < base || o + n > base + buf.byteLength) { base = o; buf = await work('bytes', { url: url + await sign(), start: o, end: o + Math.max(n, 65536) }); v = new DataView(buf); } return o - base; };
  const u64 = p => Number(v.getBigUint64(p, le)), SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 }, geo = {};
  let at = big ? u64(8) : v.getUint32(4, le);
  while (at) {
    const cn = big ? 8 : 2, es = big ? 20 : 12; let p = await need(at, 4096 < 65536 ? 2048 : 0); const n = big ? u64(p) : v.getUint16(p, le); p = await need(at, cn + n * es + 8);
    const ent = []; for (let i = 0; i < n; i++) { const q = p + cn + i * es, t = v.getUint16(q + 2, le), c = big ? u64(q + 4) : v.getUint32(q + 4, le), inl = (SZ[t] || 1) * c <= (big ? 8 : 4), vo = q + (big ? 12 : 8); ent.push([v.getUint16(q, le), t, c, inl ? base + vo : big ? u64(vo) : v.getUint32(vo, le)]); }
    const q = p + cn + n * es; at = big ? u64(q) : v.getUint32(q, le);
    const T = {};
    for (const [tag, t, c, o] of ent) {
      if (![254, 256, 257, 258, 259, 277, 317, 322, 323, 324, 325, 339, 33550, 33922, 34735].includes(tag)) continue;
      const b = await need(o, (SZ[t] || 1) * c); T[tag] = Array.from({ length: c }, (_, i) => t === 3 ? v.getUint16(b + i * 2, le) : t === 4 || t === 13 ? v.getUint32(b + i * 4, le) : t === 12 ? v.getFloat64(b + i * 8, le) : t === 16 || t === 18 ? u64(b + i * 8) : v.getUint8(b + i));
    }
    if (T[33550]) { geo.s = T[33550]; geo.t = T[33922]; const k = T[34735] || []; for (let i = 4; i < k.length; i += 4) if (k[i] === 3072) geo.epsg = k[i + 3]; }
    if (T[324] && !((T[254]?.[0] || 0) & 4)) levels.push({ w: T[256][0], h: T[257][0], off: T[324], cnt: T[325], cols: Math.ceil(T[256][0] / T[322][0]), fmt: { tw: T[322][0], th: T[323][0], spp: T[277]?.[0] || 1, float: (T[339]?.[0] || 1) === 3, comp: T[259]?.[0] || 1, pred: T[317]?.[0] || 1 } });
  }
  levels.sort((a, b) => b.w - a.w); if (!levels.length || !geo.s) return null;
  return { url, sign, levels, epsg: geo.epsg, x0: geo.t[3] - geo.t[0] * geo.s[0], y0: geo.t[4] + geo.t[1] * geo.s[1], sx: geo.s[0], sy: geo.s[1] };
}
const none = async () => '';
export function open(url, sign = none) { if (!heads.has(url)) heads.set(url, header(url, sign).catch(e => { heads.delete(url); throw e; })); return heads.get(url); }

/** Decoded source tiles. Neighbours in the file are read with one request. */
async function getTiles(im, l, ids) {
  const L = im.levels[l], out = new Map(), miss = [];
  for (const i of ids) { const k = `${im.url}#${l}#${i}`, p = tiles.get(k); if (p) out.set(i, p); else if (L.cnt[i]) miss.push(i); }
  miss.sort((a, b) => L.off[a] - L.off[b]);
  for (let a = 0; a < miss.length;) {
    let b = a + 1; while (b < miss.length && b - a < 4 && L.off[miss[b]] - (L.off[miss[b - 1]] + L.cnt[miss[b - 1]]) < 32768) b++;
    const g = miss.slice(a, b), e = g[g.length - 1], job = im.sign().then(s => work('tiles', { url: im.url + s, start: L.off[g[0]], end: L.off[e] + L.cnt[e], parts: g.map(i => [L.off[i], L.cnt[i]]), fmt: L.fmt }));
    g.forEach((i, k) => { const p = job.then(r => r[k]); out.set(i, p); tiles.set(`${im.url}#${l}#${i}`, p, L.fmt.tw * L.fmt.th * 4); }); a = b;
  }
  const r = new Map(); await Promise.all([...out].map(async ([i, p]) => r.set(i, await p))); return r;
}

const G = 32;
/** Resamples one file onto a Web Mercator block. put(outIndex, value or rgbn...) is inlined per type for speed. */
async function warp(im, proj, bbox, w, h, hole, out, cubic) {
  const nx = Math.ceil(w / G), ny = Math.ceil(h / G), X = new Float64Array((nx + 1) * (ny + 1)), Y = new Float64Array(X.length), rx = (bbox[2] - bbox[0]) / w, ry = (bbox[3] - bbox[1]) / h;
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { const p = proj(...lnglat(bbox[0] + i * G * rx, bbox[3] - j * G * ry)); X[k] = (p[0] - im.x0) / im.sx; Y[k] = (im.y0 - p[1]) / im.sy; }
  const step = Math.hypot(X[1] - X[0], Y[1] - Y[0]) / G; let l = 0;
  while (l + 1 < im.levels.length && im.levels[0].w / im.levels[l + 1].w <= step * 1.15) l++;
  const L = im.levels[l], fx = L.w / im.levels[0].w, fy = L.h / im.levels[0].h, { tw, th, float } = L.fmt;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < X.length; k++) { X[k] = X[k] * fx - .5; Y[k] = Y[k] * fy - .5; x0 = Math.min(x0, X[k]); x1 = Math.max(x1, X[k]); y0 = Math.min(y0, Y[k]); y1 = Math.max(y1, Y[k]); }
  x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2); x1 = Math.min(L.w - 1, Math.ceil(x1) + 2); y1 = Math.min(L.h - 1, Math.ceil(y1) + 2);
  if (x1 <= x0 || y1 <= y0) return 0;
  const ids = []; for (let ty = y0 / th | 0; ty <= (y1 / th | 0); ty++) for (let tx = x0 / tw | 0; tx <= (x1 / tw | 0); tx++) ids.push(ty * L.cols + tx);
  const T = await getTiles(im, l, ids), W = x1 - x0 + 1, H = y1 - y0 + 1, ch = float ? 1 : 4, src = float ? new Float32Array(W * H).fill(-1e6) : new Uint8Array(W * H * 4);
  for (const [i, t] of T) {
    const ox = i % L.cols * tw, oy = (i / L.cols | 0) * th, a = Math.max(x0, ox), b = Math.min(x1 + 1, ox + tw), e = Math.min(y1 + 1, oy + th);
    for (let y = Math.max(y0, oy); y < e; y++) src.set(t.subarray(((y - oy) * tw + a - ox) * ch, ((y - oy) * tw + b - ox) * ch), ((y - y0) * W + a - x0) * ch);
  }
  let hit = 0; const mx = L.w - .5, my = L.h - .5, row = W * 4, cw = new Float32Array(4), cv = new Float32Array(4);
  const wt = (c, t) => { c[0] = ((-.5 * t + 1) * t - .5) * t; c[1] = (1.5 * t - 2.5) * t * t + 1; c[2] = ((-1.5 * t + 2) * t + .5) * t; c[3] = (.5 * t - .5) * t * t; };
  for (let j = 0; j < h; j++) {
    const gj = j / G | 0, v = (j + .5) / G - gj;
    for (let i = 0, o = j * w; i < w; i++, o++) {
      if (!hole[o]) continue;
      const k = gj * (nx + 1) + (i / G | 0), u = (i + .5) / G - (i / G | 0), q = k + nx + 1;
      let x = (X[k] * (1 - u) + X[k + 1] * u) * (1 - v) + (X[q] * (1 - u) + X[q + 1] * u) * v, y = (Y[k] * (1 - u) + Y[k + 1] * u) * (1 - v) + (Y[q] * (1 - u) + Y[q + 1] * u) * v;
      if (x < -.5 || y < -.5 || x > mx || y > my) continue;
      x = Math.min(W - 1.001, Math.max(0, x - x0)); y = Math.min(H - 1.001, Math.max(0, y - y0));
      const a = x | 0, b = y | 0, s = x - a, t = y - b;
      if (float) {
        const p = b * W + a, A = src[p], B = src[p + 1], C = src[p + W], E = src[p + W + 1]; let r;
        if (A > -500 && B > -500 && C > -500 && E > -500) r = (A * (1 - s) + B * s) * (1 - t) + (C * (1 - s) + E * s) * t;
        else { let n = 0, z = 0, c = (1 - s) * (1 - t); if (A > -500) { n += c; z += c * A; } c = s * (1 - t); if (B > -500) { n += c; z += c * B; } c = (1 - s) * t; if (C > -500) { n += c; z += c * C; } c = s * t; if (E > -500) { n += c; z += c * E; } if (n < .5) continue; r = z / n; }
        if (r < 9000) { out[o] = r; hole[o] = 0; hit++; }
      } else {
        const p = (b * W + a) * 4, d = o * 4; if (!(src[p] | src[p + 1] | src[p + 2])) continue;
        if (cubic && a > 0 && b > 0 && a < W - 2 && b < H - 2) { wt(cw, s); wt(cv, t); for (let c = 0; c < 4; c++) { let z = 0; for (let m = 0, e = p - row - 4 + c; m < 4; m++, e += row) z += cv[m] * (cw[0] * src[e] + cw[1] * src[e + 4] + cw[2] * src[e + 8] + cw[3] * src[e + 12]); out[d + c] = z < 0 ? 0 : z > 255 ? 255 : z + .5; } }
        else for (let c = 0; c < 4; c++) out[d + c] = (src[p + c] * (1 - s) + src[p + 4 + c] * s) * (1 - t) + (src[p + row + c] * (1 - s) + src[p + row + 4 + c] * s) * t + .5;
        hole[o] = 0; hit++;
      }
    }
  }
  return hit;
}

// ---- which files cover an area
const list = prefix => json('s3/' + prefix, async () => { const out = []; let tok = ''; do { const x = await (await ask(`${S3}?list-type=2&prefix=${prefix}&max-keys=1000${tok && '&continuation-token=' + encodeURIComponent(tok)}`)).text(); for (const m of x.matchAll(/<Key>([^<]*\.tif)<\/Key>/g)) out.push(m[1]); tok = x.match(/<NextContinuationToken>([^<]*)/)?.[1]; } while (tok); return out; });
function span(b, proj) { let r = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const [x, y] = proj(...lnglat(b[0] + (b[2] - b[0]) * i / 8, b[1] + (b[3] - b[1]) * j / 8)); r = [Math.min(r[0], x), Math.min(r[1], y), Math.max(r[2], x), Math.max(r[3], y)]; } return [r[0] - 3, r[1] - 3, r[2] + 3, r[3] + 3]; }
const cells = s => { const o = []; for (let i = Math.floor(s[0] / 1e4); i <= Math.floor(s[2] / 1e4); i++) for (let j = Math.floor(s[1] / 1e4) + 1; j <= Math.floor(s[3] / 1e4) + 1; j++) o.push([i, j]); return o; };
const pad = (v, n) => String(v).padStart(n, '0');

async function seamless(b) {
  const [lng, lat] = lnglat((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); if (!(lng > -130 && lng < -64 && lat > 23 && lat < 50)) return [];
  const o = await Promise.all(cells(span(b, albers)).map(async ([i, j]) => { const c = i < 0 ? 'w' : 'e', E = Math.abs(i * 10), n = j * 10, name = `/n${pad(n, 4)}${c}${pad(E, 4)}/`, ks = (await list(`StagedProducts/Elevation/S1M/n${pad(n / 100 | 0, 2)}${c}${pad(E / 100 | 0, 2)}/`)).filter(k => k.includes(name)).sort(); return ks.length ? { url: S3 + ks[ks.length - 1], proj: albers } : null; }));
  return o.filter(Boolean);
}
export async function projects(b) {
  const g = 8000, q = [Math.floor(b[0] / g), Math.floor(b[1] / g), Math.ceil(b[2] / g), Math.ceil(b[3] / g)]; if ((q[2] - q[0]) * (q[3] - q[1]) > 60) return [];
  const ps = await json('proj/' + q, async () => { const d = await askJson(`${INDEX}/18/query?where=1%3D1&geometry=${q.map(v => v * g)}&geometryType=esriGeometryEnvelope&inSR=3857&outFields=project,pub_date,product_link&returnGeometry=false&f=json`); if (!d.features) throw new Error('3DEP index unavailable'); return d.features.map(f => f.attributes); }).catch(() => []);
  return [...ps].sort((a, b) => String(b.pub_date) < String(a.pub_date) ? -1 : 1);
}
async function projectFiles(b) {
  const z0 = Math.floor((lnglat(b[0], b[1])[0] + 180) / 6) + 1, z1 = Math.floor((lnglat(b[2], b[1])[0] + 180) / 6) + 1, want = new Map();
  for (let z = z0; z <= z1; z++) want.set(z, new Set(cells(span(b, utm(z))).map(String)));
  const ls = await Promise.all((await projects(b)).map(p => { const m = /prefix=(.*)$/.exec(p.product_link || ''); return m ? list(m[1].replace(/\/$/, '') + '/TIFF/').catch(() => []) : []; }));
  return ls.flat().flatMap(k => { const n = /_(\d+)_x(\d+)y(\d+)_/.exec(k); return n && want.get(+n[1])?.has(`${+n[2]},${+n[3]}`) ? [{ url: S3 + k, proj: utm(+n[1]) }] : []; });
}
function thirds(b) { const p = lnglat(b[0], b[1]), q = lnglat(b[2], b[3]), o = []; for (let w = Math.ceil(-q[0]); w <= Math.floor(-p[0]) + 1; w++) for (let n = Math.floor(p[1]) + 1; n <= Math.ceil(q[1]); n++) if (w > 0 && n > 0) { const t = `n${pad(n, 2)}w${pad(w, 3)}`; o.push({ url: `${S3}StagedProducts/Elevation/13/TIFF/current/${t}/USGS_13_${t}.tif`, proj: geographic }); } return o; }

// ---- mosaics of ordinary web tiles
async function pic(url) { let p = pics.get(url); if (!p) pics.set(url, p = work('img', { url }), 262144); return p; }
async function mosaic(b, w, h, z, url, read, ch) {
  const res = (b[2] - b[0]) / w, s = 2 * HALF / 2 ** z, n = 2 ** z, px = s / 256, X = Math.floor((b[0] + HALF) / s - .01), Y = Math.floor((HALF - b[3]) / s - .01), X1 = Math.floor((b[2] + HALF) / s + .01), Y1 = Math.floor((HALF - b[1]) / s + .01), W = (X1 - X + 1) * 256, H = (Y1 - Y + 1) * 256, M = ch === 1 ? new Float32Array(W * H) : new Uint8Array(W * H * 4), js = [];
  for (let y = Y; y <= Y1; y++) for (let x = X; x <= X1; x++) if (y >= 0 && y < n) js.push([x, y]);
  await each(js, 24, async ([x, y]) => { const t = await pic(url(z, (x % n + n) % n, y)).catch(() => null); if (t && t.w === 256) for (let r = 0; r < 256; r++) read(t.d, r * 1024, M, (((y - Y) * 256 + r) * W + (x - X) * 256) * ch); });
  const out = ch === 1 ? new Float32Array(w * h) : new Uint8Array(w * h * 4), row = W * ch, ry = (b[3] - b[1]) / h;
  for (let j = 0, o = 0; j < h; j++) {
    const v = Math.min(H - 1.001, Math.max(0, (HALF - b[3] + (j + .5) * ry) / px - Y * 256 - .5)), B = v | 0, t = v - B;
    for (let i = 0; i < w; i++) { const u = Math.min(W - 1.001, Math.max(0, (b[0] + (i + .5) * res + HALF) / px - X * 256 - .5)), A = u | 0, q = u - A, p = (B * W + A) * ch, k = (1 - q) * (1 - t), l = q * (1 - t), m = (1 - q) * t, e = q * t; for (let c = 0; c < ch; c++) out[o++] = M[p + c] * k + M[p + ch + c] * l + M[p + row + c] * m + M[p + row + ch + c] * e; }
  }
  return out;
}
export function terrarium(b, w, h) {
  const z = Math.max(0, Math.min(14, Math.round(Math.log2(2 * HALF / 256 / ((b[2] - b[0]) / w)))));
  return mosaic(b, w, h, z, (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, (d, i, M, o) => { for (let k = 0; k < 256; k++, i += 4) M[o + k] = d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768; }, 1);
}
/** USGS Imagery Only basemap, RGBA. */
export function basemap(b, w, h, zmax = 16) {
  const z = Math.max(3, Math.min(zmax, Math.ceil(Math.log2(2 * HALF / 256 / ((b[2] - b[0]) / w)) - .35)));
  return mosaic(b, w, h, z, (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`, (d, i, M, o) => M.set(d.subarray(i, i + 1024), o), 4);
}

function seams(a, hole, w, h) {                       // close cracks up to 3 px between files
  for (let r = 0; r < 3; r++) { const add = []; for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (hole[i]) { const n = x && !hole[i - 1] ? i - 1 : x < w - 1 && !hole[i + 1] ? i + 1 : y && !hole[i - w] ? i - w : y < h - 1 && !hole[i + w] ? i + w : -1; if (n >= 0) add.push(i, n); } if (!add.length) return; for (let k = 0; k < add.length; k += 2) { a[add[k]] = a[add[k + 1]]; hole[add[k]] = 0; } }
}
/** Elevation grid in metres plus the sources used, most important first. */
export async function dem(b, w, h, fine = true) {
  const out = new Float32Array(w * h), hole = new Uint8Array(w * h).fill(1), used = {}, open_ = () => hole.includes(1);
  const lay = async (fs, name) => { let any = false; for (const f of fs) { if (!open_()) return; try { const im = await open(f.url), n = im ? await warp(im, f.proj, b, w, h, hole, out) : 0; if (n) { any = true; used[name] = (used[name] || 0) + n; } } catch { /* try the next file */ } } if (any && open_()) seams(out, hole, w, h); };
  if (fine) { await lay(await seamless(b).catch(() => []), 'USGS Seamless 1 m DEM'); if (open_()) await lay(await projectFiles(b).catch(() => []), 'USGS 1 m DEM'); }
  if (open_()) await lay(thirds(b), 'USGS 1/3 arc-second DEM (~10 m)');
  if (open_()) { const t = await terrarium(b, w, h); let n = 0; for (let i = 0; i < out.length; i++) if (hole[i]) { out[i] = t[i]; n++; } used['Terrarium (coarse)'] = n; }
  return { g: out, used: Object.keys(used).sort((a, b) => used[b] - used[a]) };
}

// ---- aerial photos
let tok = null, tokT = 0;
const sas = async () => { if (Date.now() > tokT) { tokT = Date.now() + 12e5; tok = askJson(PC + 'sas/v1/token/naip').then(d => '?' + d.token).catch(e => { tokT = 0; throw e; }); } return tok; };
export async function naipItems(b) {
  const g = 5000, q = [Math.floor(b[0] / g), Math.floor(b[1] / g), Math.ceil(b[2] / g), Math.ceil(b[3] / g)];
  const all = await json('naip/' + q, async () => (await askJson(PC + 'stac/v1/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ collections: ['naip'], bbox: [...lnglat(q[0] * g, q[1] * g), ...lnglat(q[2] * g, q[3] * g)], limit: 200, sortby: [{ field: 'datetime', direction: 'desc' }] }) })).features.map(f => ({ href: f.assets.image.href, date: f.properties.datetime.slice(0, 10), gsd: f.properties.gsd, bbox: f.bbox })));
  const lo = lnglat(b[0], b[1]), hi = lnglat(b[2], b[3]);
  return all.filter(i => i.bbox[0] < hi[0] && i.bbox[2] > lo[0] && i.bbox[1] < hi[1] && i.bbox[3] > lo[1]).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
}
/** RGB + near-infrared bytes; gaps are filled from the basemap. */
export async function photo(b, w, h) {
  const out = new Uint8Array(w * h * 4), hole = new Uint8Array(w * h).fill(1), dates = []; let left = w * h;
  try { for (const it of await naipItems(b)) { try { const im = await open(it.href, sas); if (!im?.epsg) continue; const n = await warp(im, utm(im.epsg % 100), b, w, h, hole, out, (b[2] - b[0]) / w < it.gsd * 1.2); if (n > 64) dates.push([it.date, it.gsd]); left -= n; } catch { continue; } if (left < w * h * .0005) break; } } catch { /* basemap below */ }
  if (left > 0) { const m = await basemap(b, w, h); for (let i = 0; i < hole.length; i++) if (hole[i]) { const o = i * 4; out[o] = m[o]; out[o + 1] = m[o + 1]; out[o + 2] = m[o + 2]; out[o + 3] = Math.min(255, m[o + 1] * 1.25); } }
  return { d: out, dates };
}

// ---- 2D map tiles
const T = 512, grids = new LRU(160e6);
const demFor = (z, b, w) => z <= 12 ? terrarium(b, w, w) : dem(b, w, w, z >= 14).then(r => r.g);
export const pix = (d, w, h) => createImageBitmap(new ImageData(new Uint8ClampedArray(d.buffer, d.byteOffset, d.length), w, h), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
export function demGrid(z, x, y) { const k = `${z}/${x}/${y}`; let p = grids.get(k); if (!p) grids.set(k, p = demFor(z, tileBox(z, x, y), T), T * T * 4); return p; }
export async function demTile(z, x, y) { const g = await demGrid(z, x, y), o = new Uint8Array(T * T * 4); for (let i = 0, j = 0; i < g.length; i++, j += 4) { const v = Math.round((Math.min(9000, Math.max(-500, g[i])) + 32768) * 256); o[j] = v >> 16; o[j + 1] = v >> 8 & 255; o[j + 2] = v & 255; o[j + 3] = 255; } return pix(o, T, T); }
const SL = [[0, 0, 0, 0, 0], [4, 120, 190, 120, 40], [12, 150, 205, 95, 130], [20, 240, 215, 80, 180], [28, 245, 150, 50, 200], [35, 225, 65, 45, 215], [45, 150, 30, 90, 225], [60, 60, 25, 80, 235]];
const LUT = new Uint8Array(1024 * 4); for (let i = 0; i < 1024; i++) { const s = i / 1023 * 90, k = Math.min(SL.length - 2, Math.max(0, SL.findIndex(r => r[0] > s) - 1 + (s >= 60 ? 99 : 0))), a = SL[k], b = SL[k + 1], t = Math.min(1, (s - a[0]) / (b[0] - a[0])); for (let c = 0; c < 4; c++) LUT[i * 4 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t; }
export async function slopeTile(z, x, y) {
  const b = tileBox(z, x, y), p = (b[2] - b[0]) / T, w = T + 2, a = await demFor(z, [b[0] - p, b[1] - p, b[2] + p, b[3] + p], w), k = 1 / (2 * p * Math.cos(lnglat(0, (b[1] + b[3]) / 2)[1] * D)), o = new Uint8Array(T * T * 4);
  for (let j = 0, q = 0; j < T; j++) for (let i = 0; i < T; i++, q += 4) { const c = (j + 1) * w + i + 1, s = Math.atan(Math.hypot((a[c + 1] - a[c - 1]) * k, (a[c + w] - a[c - w]) * k)) / D, l = Math.round(s / 90 * 1023) * 4; o[q] = LUT[l]; o[q + 1] = LUT[l + 1]; o[q + 2] = LUT[l + 2]; o[q + 3] = LUT[l + 3]; }
  return pix(o, T, T);
}
export async function imgTile(z, x, y) { const b = tileBox(z, x, y), d = z >= 16 ? (await photo(b, T, T)).d : await basemap(b, T, T); for (let i = 3; i < d.length; i += 4) d[i] = 255; return pix(d, T, T); }

// ---- facts about a point
export function info(lng, lat) {
  const [x, y] = merc(lng, lat), b = [x - 1, y - 1, x + 1, y + 1];
  return json(`pt/${lng.toFixed(4)},${lat.toFixed(4)}`, async () => {
    const [d, ps, li, na] = await Promise.all([dem(b, 3, 3), projects(b).catch(() => []), askJson(`${INDEX}/24/query?where=1%3D1&geometry=${x},${y}&geometryType=esriGeometryPoint&inSR=3857&outFields=workunit,collect_start,collect_end,ql&returnGeometry=false&f=json`, {}, 8000, 1).catch(() => null), naipItems(b).catch(() => [])]);
    const f = (li?.features || []).map(f => f.attributes).sort((a, b) => (b.collect_end || 0) - (a.collect_end || 0))[0];
    return { elevation: d.g[4], dem: d.used[0] || null, project: ps[0]?.project || null, lidar: f ? { name: f.workunit, ql: f.ql, year: new Date(f.collect_end || 0).getUTCFullYear() } : null, naip: na[0] ? { date: na[0].date, gsd: na[0].gsd } : null };
  });
}
