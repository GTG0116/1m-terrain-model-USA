// The draggable rectangle that chooses the 3D area. Hard limit: 4 square miles.
import { api } from './net.js';
import { Marker } from 'maplibre-gl';
const MAX = 4, MILE = 1609.344, $ = id => document.getElementById(id);
const mLat = 111132, mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);

export function makeSelection(map, S, enter, onStart) {
  let b = null, marks = {}, warm;                        // b = [w, s, e, n]
  const dims = () => { const la = (b[1] + b[3]) / 2; return [(b[2] - b[0]) * mLng(la), (b[3] - b[1]) * mLat]; };
  const area = () => { const [w, h] = dims(); return w * h / MILE ** 2; };
  const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  const ring = () => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]];
  const data = () => ({ type: 'FeatureCollection', features: b ? [
    { type: 'Feature', properties: { k: 'out' }, geometry: { type: 'Polygon', coordinates: [world, ring().reverse()] } },
    { type: 'Feature', properties: { k: 'in' }, geometry: { type: 'Polygon', coordinates: [ring()] } }] : [] });
  const at = { nw: [0, 3], ne: [2, 3], se: [2, 1], sw: [0, 1] };

  function draw() {
    map.getSource('sel').setData(data());
    for (const k in marks) marks[k].setLngLat([b[at[k][0]], b[at[k][1]]]);
    refresh();
  }
  function refresh() {
    if (!b) return;
    const [w, h] = dims(), f = v => S.feet ? `${(v / MILE).toFixed(2)} mi` : `${(v / 1000).toFixed(2)} km`, a = area();
    $('selarea').textContent = S.feet ? `${a.toFixed(2)} sq mi` : `${(a * 2.58999).toFixed(2)} km²`;
    $('seldim').textContent = `${f(w)} × ${f(h)}${a > MAX - .02 ? ', the maximum' : ''}`;
  }
  // fetch terrain and preview imagery early so the scene opens quickly
  function settle() { clearTimeout(warm); warm = setTimeout(() => { const q = b.map(v => v.toFixed(6)).join(','); api(`/api/scene/height?b=${q}`).catch(() => {}); api(`/api/scene/image?b=${q}`).catch(() => {}); }, 1500); }

  function setArea(a, c) {
    const w = Math.sqrt(a) * MILE / 2 * .9995; c ??= [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    b = [c[0] - w / mLng(c[1]), c[1] - w / mLat, c[0] + w / mLng(c[1]), c[1] + w / mLat]; draw(); settle();
  }
  const show = () => map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: innerWidth > 760 ? { left: 340, right: 80, top: 50, bottom: 120 } : { left: 40, right: 70, top: 140, bottom: 150 }, duration: 800 });
  function start() {
    if (b) return;
    if (!document.body.dataset.ready) { map.once('style.load', () => setTimeout(start)); return; }   // clicked before the map was up
    onStart();
    if (!map.getSource('sel')) {
      map.addSource('sel', { type: 'geojson', data: data() });
      map.addLayer({ id: 'sel-out', type: 'fill', source: 'sel', filter: ['==', ['get', 'k'], 'out'], paint: { 'fill-color': '#1c2521', 'fill-opacity': .38 } });
      map.addLayer({ id: 'sel-in', type: 'fill', source: 'sel', filter: ['==', ['get', 'k'], 'in'], paint: { 'fill-opacity': 0 } });
      map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', filter: ['==', ['get', 'k'], 'in'], paint: { 'line-color': '#a4501f', 'line-width': 2.5 } });
      map.on('mousedown', 'sel-in', grab); map.on('touchstart', 'sel-in', e => e.points.length === 1 && grab(e));
      map.on('mouseenter', 'sel-in', () => map.getCanvas().style.cursor = 'move'); map.on('mouseleave', 'sel-in', () => map.getCanvas().style.cursor = '');
    }
    const c = map.unproject([map.getContainer().clientWidth / 2 + (innerWidth > 760 ? 150 : 0), map.getContainer().clientHeight / 2]);
    // start with whatever fits comfortably on screen
    const mpp = 40075016 * Math.cos(c.lat * Math.PI / 180) / 512 / 2 ** map.getZoom();
    const fit = (Math.min(map.getContainer().clientHeight, map.getContainer().clientWidth) * .5 * mpp / MILE) ** 2;
    b = [c.lng, c.lat, c.lng, c.lat];
    for (const k in at) {
      const el = document.createElement('div'); el.className = `handle ${k}`;
      const mk = marks[k] = new Marker({ element: el, draggable: true }).setLngLat([c.lng, c.lat]).addTo(map); mk.on('drag', () => resize(k)); mk.on('dragend', () => { draw(); settle(); });
    }
    setArea(Math.min(MAX, Math.max(.25, Math.min(fit, 1))), [c.lng, c.lat]);
    if (fit < .22 || fit > 12) show();
    $('selbar').hidden = false; $('go3d').hidden = true;
  }
  function resize(k) {
    if (!b) return;
    const p = marks[k].getLngLat(), [ix, iy] = at[k], ax = b[2 - ix], ay = b[4 - iy], sx = ix ? 1 : -1, sy = iy === 3 ? 1 : -1;
    let w = Math.max(150, (p.lng - ax) * sx * mLng(ay)), h = Math.max(150, (p.lat - ay) * sy * mLat);
    w = Math.min(w, 7900); h = Math.min(h, 7900);
    const over = w * h / MILE ** 2 / (MAX * .999); if (over > 1) { w /= Math.sqrt(over); h /= Math.sqrt(over); }
    b[ix] = ax + sx * w / mLng(ay + sy * h / mLat / 2); b[iy] = ay + sy * h / mLat; draw();
  }
  function grab(e) {
    if (!b) return; e.preventDefault();
    const s = e.lngLat, o = [...b], half = [(o[2] - o[0]) * mLng((o[1] + o[3]) / 2) / 2, (o[3] - o[1]) / 2];
    const mv = m => { const cx = (o[0] + o[2]) / 2 + m.lngLat.lng - s.lng, cy = (o[1] + o[3]) / 2 + m.lngLat.lat - s.lat, dx = half[0] / mLng(cy); b = [cx - dx, cy - half[1], cx + dx, cy + half[1]]; draw(); };
    const up = () => { map.off('mousemove', mv); map.off('touchmove', mv); settle(); };
    map.on('mousemove', mv); map.on('touchmove', mv); map.once('mouseup', up); map.once('touchend', up);
  }
  function cancel() { if (!b) return; clearTimeout(warm); b = null; map.getSource('sel').setData(data()); Object.values(marks).forEach(m => m.remove()); marks = {}; $('selbar').hidden = true; $('go3d').hidden = false; map.getCanvas().style.cursor = ''; }
  $('go3d').onclick = start; $('selcancel').onclick = cancel;
  $('selgo').onclick = () => { clearTimeout(warm); enter([...b]); };
  document.querySelector('.presets').onclick = e => { if (e.target.dataset.a) { setArea(+e.target.dataset.a); show(); } };
  addEventListener('keydown', e => { if (e.key === 'Escape' && $('view3d').hidden) cancel(); });
  return { cancel, refresh, get active() { return !!b; } };
}
