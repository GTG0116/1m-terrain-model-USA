import * as maplibregl from 'maplibre-gl';
import mlcontour from '../vendor/maplibre-contour.mjs';
import { tileUrl, HOSTS, DEM_MAX, peek, range, elevation } from './dem.js';
import { SERVER, api, tile, protocol, coverageUrl } from './net.js';
import { makeSelection } from './select.js';
import { makeProfile } from './profile.js';

const $ = id => document.getElementById(id);
const store = JSON.parse(localStorage.getItem('one-meter') || '{}');
const S = { mode: 'relief', az: 315, alt: 42, ex: 55, multi: false, contours: false, labels: true, coverage: false, feet: true, ...store };
const save = () => localStorage.setItem('one-meter', JSON.stringify(S));
export const fmtE = m => S.feet ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${m.toFixed(1)} m`;
let toastT;
export function toast(m, ms = 5000) { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, ms); }

maplibregl.setWorkerUrl(new URL('../vendor/maplibre-gl-worker.mjs', import.meta.url).href);

const ELEV = ['#4d7a62', '#86a56f', '#c6c386', '#dbb377', '#b9835b', '#94695a', '#b6a6a0', '#f7f5f2'];
const ramp = ([a, b]) => ['interpolate', ['linear'], ['elevation'], ...ELEV.flatMap((c, i) => [a + (b - a) * i / (ELEV.length - 1), c])];
const FLAT = { relief: '#e9e6dc', elevation: '#e9e6dc', slope: '#efeee8', imagery: '#39443d' };

const hash = location.hash.match(/^#(\d[\d.]*)\/(-?[\d.]+)\/(-?[\d.]+)/);
const start = hash ? { zoom: +hash[1], center: [+hash[3], +hash[2]] } : S.view || { zoom: 12.2, center: [-105.292, 39.985] };

if (!SERVER) maplibregl.addProtocol('om', protocol);
let cs;
try {
  cs = new mlcontour.DemSource({ url: `${HOSTS[0]}/tiles/dem/{z}/{x}/{y}.png`, encoding: 'terrarium', maxzoom: DEM_MAX, worker: SERVER, cacheSize: 60 });
  if (!SERVER) { cs.manager.getTile = async (u, ac) => ({ data: await tile('grid', ...u.match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number), ac.signal) }); cs.manager.decodeImage = async g => ({ width: Math.sqrt(g.length), height: Math.sqrt(g.length), data: g }); }
  cs.setupMaplibre(maplibregl);
} catch (e) { console.warn('contours unavailable', e); }
const contourUrl = () => cs.contourProtocolUrl({
  multiplier: S.feet ? 3.28084 : 1, overzoom: 1, elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours',
  thresholds: S.feet ? { 10: [500, 2500], 11: [200, 1000], 12: [100, 500], 13: [40, 200], 14: [20, 100], 15: [10, 50], 16: [5, 25] }
    : { 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [20, 100], 14: [10, 50], 15: [5, 25], 16: [2, 10] },
});

const V = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
const font = ['Noto Sans Regular'];
const halo = { 'text-color': '#2b332e', 'text-halo-color': '#fbfaf5e6', 'text-halo-width': 1.4 };
const map = new maplibregl.Map({
  container: 'map', ...start, minZoom: 3, maxZoom: 19.5, maxPitch: 0, dragRotate: false, attributionControl: false, fadeDuration: 120,
  maxTileCacheSize: 400, canvasContextAttributes: { antialias: true },
  style: {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      dem: { type: 'raster-dem', tiles: tileUrl('dem', 'png'), tileSize: 512, maxzoom: DEM_MAX, encoding: 'terrarium', attribution: 'Elevation: USGS 3DEP' },
      img: { type: 'raster', tiles: tileUrl('img', 'jpg'), tileSize: 512, maxzoom: 18, attribution: 'Imagery: USDA NAIP, USGS' },
      slope: { type: 'raster', tiles: tileUrl('slope', 'png'), tileSize: 512, maxzoom: DEM_MAX },
      osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': FLAT.relief } },
      { id: 'img', type: 'raster', source: 'img', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150 } },
      { id: 'tint', type: 'color-relief', source: 'dem', layout: { visibility: 'none' }, paint: { 'color-relief-color': ramp([0, 3000]) } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150, 'raster-opacity': .85 } },
      { id: 'shade', type: 'hillshade', source: 'dem', paint: {} },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': '#8fb3c4', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, .9, 15, .55] } },
      { id: 'streams', type: 'line', source: 'osm', 'source-layer': 'waterway', minzoom: 11, paint: { 'line-color': '#6d9bb0', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, .6, 17, 2.5] } },
      { id: 'roads', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 7, filter: ['!', ['in', ['get', 'class'], ['literal', ['path', 'track', 'rail', 'ferry', 'transit']]]], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#fffdf6', 'line-opacity': .85, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.2, .3], 13, ['match', ['get', 'class'], ['motorway', 'trunk'], 3, ['primary', 'secondary'], 2.2, .8], 18, ['match', ['get', 'class'], ['motorway', 'trunk'], 14, ['primary', 'secondary'], 11, 6]] } },
      { id: 'trails', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 13, filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]], paint: { 'line-color': '#7a5230', 'line-width': 1.2, 'line-dasharray': [3, 2] } },
      { id: 'state', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#6b756e', 'line-width': 1, 'line-dasharray': [4, 2] } },
      { id: 'n-road', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 13.5, layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11.5 }, paint: halo },
      { id: 'n-water', type: 'symbol', source: 'osm', 'source-layer': 'water_name', layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12 }, paint: { 'text-color': '#24566f', 'text-halo-color': '#fbfaf5cc', 'text-halo-width': 1.2 } },
      { id: 'n-peak', type: 'symbol', source: 'osm', 'source-layer': 'mountain_peak', minzoom: 10, layout: { 'text-field': ['concat', '▲\n', ['get', 'name']], 'text-font': font, 'text-size': 11.5, 'text-line-height': 1 }, paint: { ...halo, 'text-color': '#7c3d15' } },
      { id: 'n-place', type: 'symbol', source: 'osm', 'source-layer': 'place', layout: { 'text-field': ['get', 'name'], 'text-font': font, 'symbol-sort-key': ['get', 'rank'], 'text-size': ['match', ['get', 'class'], ['country', 'state'], 15, 'city', 16, 'town', 14, 12] }, paint: { ...halo, 'text-halo-width': 1.8 } },
    ],
  },
});
window.map = map;
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl({ unit: S.feet ? 'imperial' : 'metric' }), 'bottom-right');
const ROADISH = ['water', 'streams', 'roads', 'trails', 'state', 'n-road', 'n-water', 'n-peak', 'n-place'];

function applyLight() {
  const im = S.mode === 'imagery', k = S.ex / 100;
  const dirs = S.multi ? [S.az, S.az - 60, S.az + 60, S.az + 120].map(d => (d + 360) % 360) : S.az;
  const P = (n, v) => map.setPaintProperty('shade', n, v);
  P('hillshade-method', S.multi ? 'multidirectional' : 'standard');
  P('hillshade-illumination-direction', dirs);
  P('hillshade-illumination-altitude', S.multi ? [S.alt, S.alt, S.alt, S.alt] : S.alt);
  P('hillshade-illumination-anchor', 'map');
  P('hillshade-exaggeration', k * (im ? .5 : 1));
  const n = S.multi ? 4 : 1, rep = c => S.multi ? Array(n).fill(c) : c;
  P('hillshade-shadow-color', rep(im ? '#0c1410' : S.multi ? '#46524c' : '#35403a'));
  P('hillshade-highlight-color', rep(im ? '#ffffff30' : S.multi ? '#fffdf5' : '#fffefa'));
  P('hillshade-accent-color', im ? '#00000000' : '#5a625c');
  $('dial').firstElementChild.style.transform = `rotate(${S.az}deg)`; $('dial').setAttribute('aria-valuenow', S.az);
  $('altO').value = `${S.alt}°`; $('exO').value = `${S.ex}%`;
}
let lastRange = null;
async function fitRamp() {
  if (S.mode !== 'elevation') return;
  const r = await range(map.getBounds(), map.getZoom());
  if (!r || S.mode !== 'elevation') return;
  if (r[1] - r[0] < 4) { const m = (r[0] + r[1]) / 2; r[0] = m - 2; r[1] = m + 2; }
  if (lastRange && Math.abs(r[0] - lastRange[0]) + Math.abs(r[1] - lastRange[1]) < .04 * (r[1] - r[0])) return;
  lastRange = r; map.setPaintProperty('tint', 'color-relief-color', ramp(r)); legend();
}
function legend() {
  const L = $('legend'), g = L.firstElementChild.getContext('2d'), sp = L.lastElementChild.children;
  L.hidden = !(S.mode === 'slope' || (S.mode === 'elevation' && lastRange));
  if (L.hidden) return;
  const gr = g.createLinearGradient(0, 0, 256, 0);
  if (S.mode === 'slope') {
    [[0, '#efeee8'], [12, '#bfd693'], [20, '#f0d750'], [28, '#f59632'], [35, '#e1412d'], [45, '#961e5a'], [60, '#3c1950']].forEach(([d, c]) => gr.addColorStop(d / 60, c));
    ['0°', '30°', '60°+'].forEach((t, i) => sp[i].textContent = t);
  } else {
    ELEV.forEach((c, i) => gr.addColorStop(i / (ELEV.length - 1), c));
    [0, .5, 1].forEach((t, i) => sp[i].textContent = fmtE(lastRange[0] + (lastRange[1] - lastRange[0]) * t));
  }
  g.fillStyle = gr; g.fillRect(0, 0, 256, 10);
}
function applyMode() {
  for (const b of $('mode').children) b.setAttribute('aria-checked', b.dataset.v === S.mode);
  map.setPaintProperty('bg', 'background-color', FLAT[S.mode]);
  V('img', S.mode === 'imagery'); V('tint', S.mode === 'elevation'); V('slope', S.mode === 'slope'); V('water', S.labels && S.mode !== 'imagery');
  legend(); applyLight(); fitRamp();
}
function applyOverlays() {
  ROADISH.forEach(l => V(l, S.labels && !(l === 'water' && S.mode === 'imagery')));
  if (S.contours && cs) {
    if (!map.getSource('contours')) {
      map.addSource('contours', { type: 'vector', tiles: [contourUrl()], maxzoom: 16 });
      map.addLayer({ id: 'c-line', type: 'line', source: 'contours', 'source-layer': 'contours', paint: { 'line-color': '#9a5526', 'line-opacity': ['match', ['get', 'level'], 1, .85, .45], 'line-width': ['match', ['get', 'level'], 1, 1.3, .7] } }, 'water');
      map.addLayer({ id: 'c-text', type: 'symbol', source: 'contours', 'source-layer': 'contours', filter: ['>', ['get', 'level'], 0], layout: { 'symbol-placement': 'line', 'text-field': ['number-format', ['get', 'ele'], {}], 'text-font': font, 'text-size': 10.5 }, paint: { 'text-color': '#7d3f16', 'text-halo-color': '#f8f7f2e0', 'text-halo-width': 1.2 } });
    }
  }
  V('c-line', S.contours); V('c-text', S.contours);
  if (S.coverage && !map.getSource('cov')) {
    map.addSource('cov', { type: 'geojson', data: coverageUrl, tolerance: .5 });
    map.addLayer({ id: 'cov-f', type: 'fill', source: 'cov', paint: { 'fill-color': '#a4501f', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 4, .28, 12, .08] } }, 'roads');
    map.addLayer({ id: 'cov-l', type: 'line', source: 'cov', paint: { 'line-color': '#a4501f', 'line-width': 1 } }, 'roads');
  }
  V('cov-f', S.coverage); V('cov-l', S.coverage);
}

map.once('style.load', () => { applyMode(); applyOverlays(); document.body.dataset.ready = 1; });
// Credits stay one tap away on narrow screens instead of covering the main button.
if (innerWidth <= 760) map.once('idle', () => { const c = document.querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); });
const failed = new Set();
map.on('error', e => { const s = e.sourceId; if (s && !failed.has(s)) { failed.add(s); toast(s === 'osm' ? 'Road and name labels could not load. Terrain still works.' : 'Some map tiles could not load from USGS. They will retry as you move.'); setTimeout(() => failed.delete(s), 30000); } });
addEventListener('hashchange', () => { if (/^#3d=/.test(location.hash) || !$('view3d').hidden) location.reload(); });
map.on('moveend', () => {
  const c = map.getCenter(); S.view = { zoom: map.getZoom(), center: [c.lng, c.lat] }; save(); fitRamp();
  if ($('view3d').hidden) history.replaceState(null, '', `#${map.getZoom().toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`);
});

// ---- panel controls
$('mode').onclick = e => { if (e.target.dataset.v) { S.mode = e.target.dataset.v; save(); applyMode(); } };
$('mode').onkeydown = seg('mode');
export function seg(id) { return e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const c = [...$(id).children], n = c[(c.indexOf(document.activeElement) + d + c.length) % c.length]; n.focus(); n.click(); e.preventDefault(); }; }
for (const k of ['contours', 'labels', 'coverage']) { $(k).checked = S[k]; $(k).onchange = e => { S[k] = e.target.checked; save(); applyOverlays(); }; }
$('multi').checked = S.multi; $('multi').onchange = e => { S.multi = e.target.checked; save(); applyLight(); };
let lightQ = false;
const lightSoon = () => { if (!lightQ) { lightQ = true; requestAnimationFrame(() => { lightQ = false; applyLight(); save(); }); } };
for (const k of ['alt', 'ex']) { $(k).value = S[k]; $(k).oninput = e => { S[k] = +e.target.value; lightSoon(); }; }
const dial = $('dial');
const aim = e => { const r = dial.getBoundingClientRect(); S.az = (Math.round(Math.atan2(e.clientX - r.x - r.width / 2, r.y + r.height / 2 - e.clientY) * 180 / Math.PI) + 360) % 360; lightSoon(); };
dial.onpointerdown = e => { dial.setPointerCapture(e.pointerId); aim(e); dial.onpointermove = aim; };
dial.onpointerup = dial.onpointercancel = () => dial.onpointermove = null;
dial.onkeydown = e => { const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]; if (d) { S.az = (S.az + d + 360) % 360; lightSoon(); e.preventDefault(); } };
const unitsUI = () => { $('units').textContent = S.feet ? 'feet' : 'meters'; };
$('units').onclick = () => {
  S.feet = !S.feet; save(); unitsUI(); legend(); showElev(); prof.redraw(); sel.refresh();
  document.querySelector('.maplibregl-ctrl-scale') && map._controls.forEach(c => c.setUnit?.(S.feet ? 'imperial' : 'metric'));
  if (map.getSource('contours')) map.getSource('contours').setTiles([contourUrl()]);
};
unitsUI();
$('zin').onclick = () => map.zoomIn(); $('zout').onclick = () => map.zoomOut();

// ---- readout under the pointer
let at = null, elevNow, factT, factSeq = 0;
function showElev() { $('elev').textContent = elevNow === undefined ? '–' : fmtE(elevNow); }
let moveQ = false;
map.on('mousemove', e => {
  at = e.lngLat.wrap();
  if (moveQ) return; moveQ = true;
  requestAnimationFrame(async () => {
    moveQ = false; const a = at, v = peek(a.lng, a.lat, map.getZoom());
    if (v !== undefined) { elevNow = v; showElev(); } else elevation(a.lng, a.lat, map.getZoom()).then(x => { if (at === a && x !== undefined) { elevNow = x; showElev(); } });
    $('where').textContent = `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}`;
  });
});
map.on('click', e => { elevation(e.lngLat.lng, e.lngLat.lat, map.getZoom()).then(v => { elevNow = v; showElev(); }); if (prof.active || sel.active) return; facts(e.lngLat); });
async function facts(p) {
  const n = ++factSeq, F = $('facts');
  F.hidden = false; F.innerHTML = '<dt>Source</dt><dd>Looking up…</dd>';
  try {
    const d = await (await api(`/api/info?lng=${p.lng.toFixed(5)}&lat=${p.lat.toFixed(5)}`)).json();
    if (n !== factSeq) return;
    if (d.error) throw 0;
    const rows = [['Elevation', fmtE(d.elevation)], ['Terrain', d.dem], ['Survey', d.dem?.includes('1 m') ? d.project : null], ['Lidar', d.lidar && `${d.lidar.year}, ${d.lidar.ql}`], ['Imagery', d.naip && `${d.naip.date.slice(0, 4)}, ${d.naip.gsd} m`]];
    F.replaceChildren(...rows.filter(r => r[1]).flatMap(([a, b]) => { const t = document.createElement('dt'), v = document.createElement('dd'); t.textContent = a; v.textContent = b; return [t, v]; }));
  } catch { if (n === factSeq) F.innerHTML = '<dt>Source</dt><dd>Could not reach USGS. Click to try again.</dd>'; }
}

// ---- search
const q = $('q'), R = $('results'); let hits = [], cur = -1, qT, qN = 0;
const drawHits = () => { R.hidden = !hits.length; R.replaceChildren(...hits.map((h, i) => { const l = document.createElement('li'); l.role = 'option'; l.ariaSelected = i === cur; l.textContent = h.name; const s = document.createElement('small'); s.textContent = h.sub || h.kind; l.append(s); l.onpointerdown = e => { e.preventDefault(); go(h); }; return l; })); };
function go(h) {
  hits = []; drawHits(); q.value = h.name; q.blur();
  const e = h.extent;
  if (e && (e[2] - e[0] > .01 || e[1] - e[3] > .01)) map.fitBounds([[e[0], e[3]], [e[2], e[1]]], { padding: innerWidth > 760 ? { left: 320, top: 40, right: 60, bottom: 60 } : { left: 30, top: Math.min(320, innerHeight * .46), right: 60, bottom: 120 }, maxZoom: 15.5, speed: 1.6 });
  else map.flyTo({ center: h.at, zoom: h.zoom || 15.2, speed: 1.6 });
}
q.oninput = () => {
  clearTimeout(qT); const t = q.value.trim(), n = ++qN, c = t.match(/^(-?\d+(?:\.\d+)?)[°\s,]+(-?\d+(?:\.\d+)?)$/);
  if (c && Math.abs(c[1]) <= 85) { hits = [{ name: `${+c[1]}, ${+c[2]}`, sub: 'Go to these coordinates', at: [+c[2], +c[1]] }]; cur = 0; return drawHits(); }
  if (t.length < 3) { hits = []; return drawHits(); }
  qT = setTimeout(async () => {
    try { const r = await (await api('/api/search?q=' + encodeURIComponent(t))).json(); if (n !== qN) return; hits = Array.isArray(r) ? r : []; cur = hits.length ? 0 : -1; drawHits(); if (!hits.length) toast('No US places match that search.', 2500); }
    catch { toast('Search is not responding. You can still enter lat, lng.'); }
  }, 260);
};
q.onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); drawHits(); e.preventDefault(); }
  if (e.key === 'Enter' && hits[cur]) go(hits[cur]);
  if (e.key === 'Escape') { hits = []; drawHits(); }
};
q.onblur = () => { hits = []; drawHits(); };

// ---- tools
const prof = makeProfile(map, S, fmtE);
const sel = makeSelection(map, S, b => enter3d(b), () => prof.stop());
$('prof').onclick = () => { sel.cancel(); prof.active ? prof.stop() : prof.start(); };

// ---- 3D
let view3 = null;
async function enter3d(b) {
  history.replaceState(null, '', `#3d=${b.map(v => v.toFixed(6)).join(',')}`);
  $('view3d').hidden = false;
  try { view3 ??= await import('./view3d.js'); if ($('view3d').hidden) return; await view3.open(b, { S, fmtE, toast, seg }, leave3d); }
  catch (e) { console.error(e); leave3d(); toast(`The 3D scene could not be built. ${e.message || ''}`, 9000); }
}
function leave3d() { $('view3d').hidden = true; map.fire('moveend'); map.resize(); }
{ const m = location.hash.match(/^#3d=(.+)/); if (m) enter3d(m[1].split(',').map(Number)); }
