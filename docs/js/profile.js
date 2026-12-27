// Elevation profile along a drawn line.
import { elevation } from './dem.js';
const $ = id => document.getElementById(id);
const dist = (a, b) => { const r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), y = (b[1] - a[1]) * r; return Math.hypot(x, y) * 6371008; };

export function makeProfile(map, S, fmtE) {
  let on = false, done = false, pts = [], out = null, seq = 0, hover = null;
  const cv = $('pcanvas');
  const line = (h) => { const c = h && !done ? [...pts, h] : pts; map.getSource('prof').setData({ type: 'FeatureCollection', features: [...(c.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } }] : []), ...(hover ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: hover } }] : pts.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })))] }); };
  function start() {
    if (!document.body.dataset.ready) { map.once('style.load', () => setTimeout(start)); return; }
    on = true; done = false; pts = []; out = null; hover = null;
    if (!map.getSource('prof')) {
      map.addSource('prof', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'prof-l', type: 'line', source: 'prof', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#a4501f', 'line-width': 3 } });
      map.addLayer({ id: 'prof-p', type: 'circle', source: 'prof', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#a4501f', 'circle-stroke-width': 2.5 } });
    }
    map.doubleClickZoom.disable(); map.getCanvas().style.cursor = 'crosshair'; $('prof').setAttribute('aria-pressed', true);
    $('profile').hidden = false; $('go3d').hidden = true; $('pstat').textContent = 'Click the map to start a line. Double-click to finish.'; draw();
  }
  function stop() { if (!on) return; on = false; pts = []; hover = null; line(); map.doubleClickZoom.enable(); map.getCanvas().style.cursor = ''; $('prof').setAttribute('aria-pressed', false); $('profile').hidden = true; $('go3d').hidden = false; }
  map.on('click', e => { if (!on) return; if (done) { done = false; pts = []; out = null; } const p = [e.lngLat.lng, e.lngLat.lat]; if (pts.length && dist(pts.at(-1), p) < .5) return; pts.push(p); hover = null; line(); if (pts.length > 1) compute(); });
  map.on('mousemove', e => { if (on && pts.length && !done) line([e.lngLat.lng, e.lngLat.lat]); });
  map.on('dblclick', e => { if (on && pts.length > 1) { done = true; line(); e.preventDefault(); } });

  async function compute() {
    const n = ++seq, seg = pts.slice(1).map((p, i) => dist(pts[i], p)), L = seg.reduce((a, b) => a + b, 0), N = Math.min(900, Math.max(60, Math.round(L)));
    const z = Math.max(8, Math.min(16, 16 - Math.ceil(Math.log2(Math.max(1, L / 6000)))));      // one metre samples for lines up to ~6 km
    const s = [];
    for (let i = 0; i <= N; i++) { let d = L * i / N, k = 0; while (k < seg.length - 1 && d > seg[k]) d -= seg[k++]; const t = seg[k] ? d / seg[k] : 0; s.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t]); }
    $('pstat').textContent = 'Reading elevations…';
    const e = await Promise.all(s.map(p => elevation(...p, z)));
    if (n !== seq || !on) return;
    out = { s, e, L }; draw();
  }
  function draw(hx) {
    const r = cv.getBoundingClientRect(), D = devicePixelRatio; if (!r.width) return;
    cv.width = r.width * D; cv.height = r.height * D; const g = cv.getContext('2d'); g.scale(D, D); g.font = '11px "Avenir Next",system-ui'; 
    if (!out) return;
    const E = out.e.filter(v => v !== undefined); if (!E.length) { $('pstat').textContent = 'No elevation data along this line.'; return; }
    let lo = Math.min(...E), hi = Math.max(...E); const pad = Math.max(2, (hi - lo) * .12), W = r.width - 62, H = r.height - 24, a = lo - pad, b = hi + pad;
    const X = i => 56 + W * i / (out.e.length - 1), Y = v => 4 + H * (1 - (v - a) / (b - a));
    g.strokeStyle = '#dcdcd2'; g.fillStyle = '#66716a'; g.textAlign = 'right';
    const u = S.feet ? 3.28084 : 1, st = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(k => (b - a) * u / k <= 5);
    for (let v = Math.ceil(a * u / st) * st; v <= b * u; v += st) { const y = Y(v / u); g.beginPath(); g.moveTo(56, y); g.lineTo(56 + W, y); g.stroke(); g.fillText(v.toLocaleString(), 50, y + 4); }
    const fd = m => S.feet ? (m < 1609 ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${(m / 1609.344).toFixed(2)} mi`) : (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);
    g.textAlign = 'center'; for (let k = 1; k < 5; k++) g.fillText(fd(out.L * k / 5), 56 + W * k / 5, r.height - 4);
    g.beginPath(); let up = 0, dn = 0, ref = E[0]; out.e.forEach((v, i) => { if (v === undefined) return; if (Math.abs(v - ref) > .5) { v > ref ? up += v - ref : dn += ref - v; ref = v; } g.lineTo(X(i), Y(v)); });
    g.strokeStyle = '#a4501f'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke(); g.lineTo(X(out.e.length - 1), 4 + H); g.lineTo(X(0), 4 + H); g.fillStyle = '#a4501f1f'; g.fill();
    let t = `${fd(out.L)} long, ${fmtE(up)} up, ${fmtE(dn)} down, from ${fmtE(lo)} to ${fmtE(hi)}`;
    if (hx !== undefined) { const i = Math.max(0, Math.min(out.e.length - 1, Math.round((hx - 56) / W * (out.e.length - 1)))), v = out.e[i]; if (v !== undefined) { g.strokeStyle = '#26302b'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(i), 4); g.lineTo(X(i), 4 + H); g.stroke(); g.fillStyle = '#26302b'; g.beginPath(); g.arc(X(i), Y(v), 4, 0, 7); g.fill(); t = `${fmtE(v)} at ${fd(out.L * i / (out.e.length - 1))}`; hover = out.s[i]; line(); } }
    $('pstat').textContent = t;
  }
  cv.onpointermove = e => out && draw(e.offsetX); cv.onpointerleave = () => { if (out) { hover = null; line(); draw(); } };
  addEventListener('resize', () => on && draw()); $('pclose').onclick = stop;
  addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
  return { start, stop, redraw: () => on && draw(), get active() { return on; } };
}
