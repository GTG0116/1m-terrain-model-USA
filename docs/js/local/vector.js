// Footprints, water, roads and land cover (same sources as server/vector.py). Coordinates are Web Mercator metres.
import { lnglat, merc } from './geo.js';
import { json, ask, askJson, work } from './source.js';
import { inRings, nearest } from './grid.js';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
function osm(b) {
  const p = lnglat(b[0], b[1]), q = lnglat(b[2], b[3]), bb = [p[1], p[0], q[1], q[0]].map(v => v.toFixed(6)).join();
  return json('osm/' + bb, async () => {
    const query = `[out:json][timeout:25];(way[building](${bb});relation[building](${bb});way[highway](${bb});way[railway=rail](${bb});way[natural=water](${bb});relation[natural=water](${bb});way[waterway=riverbank](${bb});way[amenity=parking](${bb}););out geom;`;
    for (const u of [...OVERPASS, OVERPASS[0]]) try { return (await askJson(u, { method: 'POST', body: new URLSearchParams({ data: query }) }, 30000, 1)).elements; } catch { await new Promise(r => setTimeout(r, 1500)); }
    throw new Error('OpenStreetMap is not responding');
  }, 60 * 864e5);
}
const ring = g => g.filter(Boolean).map(p => merc(p.lon, p.lat)), same = (a, b) => a[0] === b[0] && a[1] === b[1];
/** Polygons as [outer, ...holes]. */
function polys(e) {
  if (e.type === 'way') { const r = ring(e.geometry || []); return r.length > 3 && same(r[0], r[r.length - 1]) ? [[r]] : []; }
  const join = ls => { const out = []; ls = ls.filter(l => l.length > 1); while (ls.length) { let c = ls.pop(); while (!same(c[0], c[c.length - 1])) { const z = c[c.length - 1], i = ls.findIndex(l => same(l[0], z) || same(l[l.length - 1], z)); if (i < 0) break; const l = ls.splice(i, 1)[0]; c = c.concat(same(l[0], z) ? l.slice(1) : l.slice(0, -1).reverse()); } if (c.length > 3) out.push(c); } return out; };
  const m = (e.members || []).filter(m => m.geometry), o = join(m.filter(m => m.role !== 'inner').map(m => ring(m.geometry))), h = join(m.filter(m => m.role === 'inner').map(m => ring(m.geometry)));
  return o.map((r, k) => [r, ...(k ? [] : h)]);
}
function arcgis(url, b, fields, name) {
  return json(`${name}/${b.map(Math.round)}`, async () => { const out = []; for (; ;) { const d = await askJson(`${url}/query?where=1%3D1&geometry=${b.map(v => v.toFixed(2))}&geometryType=esriGeometryEnvelope&inSR=3857&outSR=3857&outFields=${fields}&f=geojson&resultOffset=${out.length}&resultRecordCount=2000`, {}, 40000); if (!d.features) throw new Error(`${name} service error`); out.push(...d.features); if (d.features.length < 2000 || out.length > 60000) return out; } }, 60 * 864e5);
}
const parts = g => !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
const bounds = r => r.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
const area = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]); return Math.abs(s / 2); };
const cross = (a, b, c, d) => { const s = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0; };
const touch = (A, B) => { if (A[0].some(p => inRings(p[0], p[1], B)) || B[0].some(p => inRings(p[0], p[1], A))) return true; for (let i = 0; i < A[0].length - 1; i++) for (let j = 0; j < B[0].length - 1; j++) if (cross(A[0][i], A[0][i + 1], B[0][j], B[0][j + 1])) return true; return false; };
// use codes and tag tables match server/vector.py
const table = o => Object.fromEntries(Object.entries(o).flatMap(([v, ks]) => ks.split(' ').map(k => [k, +v])));
const OSM_USE = table({ 0: 'house residential detached cabin semidetached_house terrace bungalow static_caravan farm', 6: 'garage garages shed hut greenhouse', 2: 'apartments dormitory hotel', 3: 'commercial retail office supermarket kiosk', 4: 'industrial warehouse barn farm_auxiliary stable hangar cowshed sty storage_tank', 5: 'hospital school university college civic public church chapel cathedral government fire_station train_station kindergarten' });
const FEMA_USE = { Residential: 0, Commercial: 3, Industrial: 4, Agriculture: 4, Education: 5, Government: 5, Assembly: 5 }, SHAPES = { flat: 1, gabled: 2, hipped: 3, pyramidal: 3, skillion: 4, gambrel: 2, mansard: 3 }, WALLS = table({ 1: 'brick', 2: 'plaster stucco concrete cement_block', 3: 'metal steel', 4: 'stone sandstone limestone', 5: 'wood vinyl siding', 6: 'glass' });
const COLORS = { white: [238, 236, 230], black: [45, 45, 46], gray: [140, 140, 138], grey: [140, 140, 138], red: [146, 82, 68], brown: [110, 78, 56], beige: [205, 188, 158], tan: [196, 170, 132], yellow: [214, 186, 112], blue: [92, 116, 146], green: [88, 112, 84], orange: [186, 104, 58], silver: [178, 180, 182], maroon: [96, 36, 36], cream: [232, 222, 196] }, NONE = [-1, -1, -1];
const color = t => { t = (t || '').split(';')[0].trim().toLowerCase().replace(/light_?|dark_?/g, ''); if (Object.hasOwn(COLORS, t)) return COLORS[t]; let h = t.replace(/^#/, ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return t[0] === '#' && /^[0-9a-f]{6}$/.test(h) ? [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) : NONE; };
const get = (t, k) => Object.hasOwn(t, k || '') ? t[k] : undefined;

/** Points every few metres along public streets, so front doors can face them. */
export async function streets(b) {
  const o = []; for (const e of await osm(b)) { const h = e.tags?.highway; if (!get(ROAD, h) || h === 'service' || !(e.geometry?.length > 1)) continue; const r = ring(e.geometry); for (let i = 0; i < r.length - 1; i++) { const n = Math.max(1, Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]) / 8 | 0); for (let k = 0; k < n; k++) o.push(r[i][0] + (r[i + 1][0] - r[i][0]) * k / n, r[i][1] + (r[i + 1][1] - r[i][1]) * k / n); } } return o;
}

export async function footprints(b) {
  const out = [], notes = []; const [o, f] = await Promise.allSettled([osm(b), arcgis('https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0', b, 'HEIGHT,OCC_CLS,PRIM_OCC', 'structures2')]);
  if (o.status === 'fulfilled') for (const e of o.value) { const t = e.tags || {}, k = t.building; if (!k || ['no', 'roof', 'carport'].includes(k)) continue; const num = v => parseFloat((v || '').split(';')[0].replace(/[^\d.]/g, '')) || 0; for (const r of polys(e)) out.push({ rings: r, kind: get(OSM_USE, k) ?? (['school', 'place_of_worship', 'library', 'townhall'].includes(t.amenity) ? 5 : t.shop || t.office ? 3 : -1), height: num(t.height), levels: num(t['building:levels']), shape: get(SHAPES, t['roof:shape']) || 0, wall: get(WALLS, t['building:material'] || t['building:cladding']) || 0, color: color(t['building:colour']), roof: color(t['roof:colour']) }); } else notes.push('OpenStreetMap unavailable');
  if (f.status === 'fulfilled') {
    const C = 200, grid = new Map(); out.forEach(q => { q.b = bounds(q.rings[0]); for (let i = Math.floor(q.b[0] / C); i <= Math.floor(q.b[2] / C); i++) for (let j = Math.floor(q.b[1] / C); j <= Math.floor(q.b[3] / C); j++) { const k = i + ',' + j; grid.has(k) ? grid.get(k).push(q) : grid.set(k, [q]); } });
    for (const g of f.value) { let kind = get(FEMA_USE, g.properties.OCC_CLS) ?? -1; if (!kind && /Multi|Dormitor|Hotel/.test(g.properties.PRIM_OCC || '')) kind = 2; for (const p of parts(g.geometry)) { const c = bounds(p[0]), hit = new Set(); for (let i = Math.floor(c[0] / C); i <= Math.floor(c[2] / C); i++) for (let j = Math.floor(c[1] / C); j <= Math.floor(c[3] / C); j++) for (const q of grid.get(i + ',' + j) || []) if (!hit.has(q) && q.b[0] < c[2] && q.b[2] > c[0] && q.b[1] < c[3] && q.b[3] > c[1] && touch(q.rings, p)) hit.add(q); if (hit.size) hit.forEach(q => { if (q.kind < 0) q.kind = kind; }); else out.push({ rings: p, kind, height: g.properties.HEIGHT || 0, levels: 0, shape: 0, wall: 0, color: NONE, roof: NONE }); } }
  } else notes.push('FEMA USA Structures unavailable');
  return { fps: out.filter(q => area(q.rings[0]) > 12).map(({ b, ...q }) => q), notes };
}

const ROAD = { motorway: 15, trunk: 13, primary: 12, secondary: 11, tertiary: 9.5, residential: 8, unclassified: 7.5, living_street: 7, service: 4.5, motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 7, tertiary_link: 7 };
const UNPAVED = new Set('unpaved gravel dirt ground earth fine_gravel grass sand compacted rock'.split(' '));
export function canvas(b, w, h) {
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }), sx = w / (b[2] - b[0]), sy = h / (b[3] - b[1]); g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round';
  const path = rs => { g.beginPath(); for (const r of rs) r.forEach((p, i) => g[i ? 'lineTo' : 'moveTo']((p[0] - b[0]) * sx, (b[3] - p[1]) * sy)); };
  return { fill(rs) { path(rs); g.fill('evenodd'); }, line(r, m) { path([r]); g.lineWidth = Math.max(1, m * sx); g.stroke(); }, read() { const d = g.getImageData(0, 0, w, h).data, o = new Uint8Array(w * h); for (let i = 0; i < o.length; i++) o[i] = d[i * 4]; return o; } };
}
export async function surfaces(b, w, h, k) {
  const road = canvas(b, w, h), water = canvas(b, w, h);
  const [o, y] = await Promise.allSettled([osm(b), arcgis('https://hydro.nationalmap.gov/arcgis/rest/services/3DHP_all/MapServer/60', b, '*', 'hydro3dhp')]);
  for (const e of o.value || []) {
    const t = e.tags || {}, line = e.geometry?.length > 1;
    if (t.amenity === 'parking' && !['underground', 'multi-storey'].includes(t.parking) && !UNPAVED.has(t.surface)) for (const r of polys(e)) road.fill([r[0]]);
    if (t.railway === 'rail' && t.bridge && line) road.line(ring(e.geometry), 6 * k);
    if (ROAD[t.highway] && t.tunnel !== 'yes' && !UNPAVED.has(t.surface) && line) road.line(ring(e.geometry), Math.max(ROAD[t.highway], (parseFloat(t.lanes) || 0) * 3.5) * k);
    if (t.natural === 'water' || t.waterway === 'riverbank') for (const r of polys(e)) water.fill(r);
  }
  for (const f of y.value || []) for (const p of parts(f.geometry)) water.fill(p);
  const r = road.read(), a = water.read(); for (let i = 0; i < a.length; i++) if (r[i] > 90) a[i] = 0;              // bridge decks are not water
  return { road: r, water: a };
}

/** Chance that a tree is a conifer, from NLCD land cover. */
export async function evergreen(b, w, h, year = 2021) {
  const none = () => new Float32Array(w * h).fill(.3);
  try {
    const im = await work('img', { url: `https://www.mrlc.gov/geoserver/mrlc_display/NLCD_${year}_Land_Cover_L48/wms?service=WMS&version=1.1.1&request=GetMap&layers=NLCD_${year}_Land_Cover_L48&srs=EPSG:3857&format=image/png&bbox=${b.map(v => v.toFixed(1))}&width=${w}&height=${h}` });
    if (im?.w !== w || im.h !== h) return none(); const P = [[104, 171, 95, .04], [28, 95, 44, .95], [181, 197, 143, .5]], U = [[221, 201, 201], [216, 147, 130], [237, 0, 0], [171, 0, 0]], d = (i, c) => (im.d[i * 4] - c[0]) ** 2 + (im.d[i * 4 + 1] - c[1]) ** 2 + (im.d[i * 4 + 2] - c[2]) ** 2, known = new Uint8Array(w * h), o = new Float32Array(w * h); let any = false;
    for (let i = 0; i < o.length; i++) for (const c of P) if (d(i, c) < 300) { known[i] = 1; o[i] = c[3]; any = true; } if (!any) return none();
    const { ix } = nearest(known, w, h), r = o.slice(); for (let i = 0; i < o.length; i++) if (!known[i]) { const n = o[ix[i]]; r[i] = U.some(c => d(i, c) < 900) ? .1 + .2 * n : .1 + .8 * n; } return r;                 // yards are mostly broadleaf; other cells follow the nearest forest
  } catch { return none(); }
}

/** Open lidar surveys covering an area, best first. */
let idx;
export async function surveys(b) {
  idx ??= ask(new URL('../../data/lidar.json', import.meta.url)).then(r => r.json()); const L = await idx, p = lnglat(b[0], b[1]), q = lnglat(b[2], b[3]), out = [];
  for (const s of L) { if (s.b[0] > q[0] || s.b[2] < p[0] || s.b[1] > q[1] || s.b[3] < p[1]) continue; let c = 0; for (let i = 0; i < 100; i++) { const x = p[0] + (i % 10 + .5) / 10 * (q[0] - p[0]), y = p[1] + ((i / 10 | 0) + .5) / 10 * (q[1] - p[1]); if (s.p.some(g => inRings(x, y, g))) c++; } if (c > 2) out.push({ name: s.n, year: s.y, count: s.c, full: c > 97, cover: Math.round(c / 10) }); }
  return out.sort((a, b) => b.full - a.full || b.cover - a.cover || b.year - a.year || b.count - a.count);
}
const EPT = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/', MAX = (navigator.deviceMemory || 8) < 8 ? 7e6 : 15e6;
/** Decoded point blocks: an even subsample of the cloud, limited to what a browser tab can hold. */
export async function points(name, b, say) {
  const base = EPT + name, info = await askJson(base + '/ept.json'), [X0, Y0] = info.bounds, size = info.bounds[3] - X0, nodes = new Map(); let todo = ['0-0-0-0'];
  const where = k => { const [d, x, y] = k.split('-').map(Number), s = size / 2 ** d; return [d, X0 + x * s, Y0 + y * s, s]; };
  while (todo.length) { const nx = []; await Promise.all(todo.map(async t => { const h = await askJson(`${base}/ept-hierarchy/${t}.json`); for (const k in h) { const [, x, y, s] = where(k); if (x > b[2] || x + s < b[0] || y > b[3] || y + s < b[1]) continue; if (h[k] === -1) { if (k !== t) nx.push(k); } else if (h[k] > 0) nodes.set(k, h[k]); } })); todo = nx; }
  const by = []; for (const [k, n] of nodes) { const [d, x, y, s] = where(k), f = (Math.min(b[2], x + s) - Math.max(b[0], x)) * (Math.min(b[3], y + s) - Math.max(b[1], y)) / s / s; by[d] ??= [0, 0]; by[d][0] += n * f; by[d][1] += n; }
  const A = (b[2] - b[0]) * (b[3] - b[1]); let tot = 0, load = 0, dm = 0; for (let d = 0; d < by.length; d++) { if (!by[d]) continue; if (tot + by[d][0] > Math.min(MAX, 7 * A) && tot > .8 * A) break; if (load + by[d][1] > 1.8 * MAX && tot > .3 * A) break; tot += by[d][0]; load += by[d][1]; dm = d; }
  const ks = [...nodes.keys()].filter(k => where(k)[0] <= dm), out = []; let done = 0, n = 0;
  await Promise.all(ks.map(k => work('points', { url: `${base}/ept-data/${k}.laz`, box: b }).then(r => { if (r?.n) { out.push(r); n += r.n; } }, () => { }).then(() => say(++done / ks.length, `Reading lidar points, tile ${done} of ${ks.length}`))));
  return { out, n };
}
