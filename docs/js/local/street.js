// Works out what stands along the streets: bridges, traffic lights, stop signs, lamps, utility poles, wires and towers.
// Positions come from OpenStreetMap, the FCC tower lists and lidar. Lidar corrects heights and finds poles nobody has mapped.
import { pct, sample } from './grid.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, R2 = v => Math.round(v * 100) / 100, motor = r => r.c >= 3 && r.c < 20, sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Points in square cells, for quick "what is near here" questions. */
class Near {
  constructor(size) { this.s = size; this.m = new Map(); }
  add(p, v) { const k = Math.floor(p[0] / this.s) * 65536 + Math.floor(p[1] / this.s), a = this.m.get(k); a ? a.push([p, v]) : this.m.set(k, [[p, v]]); }
  within(p, r) { const o = [], s = this.s; for (let i = Math.floor((p[0] - r) / s); i <= Math.floor((p[0] + r) / s); i++) for (let j = Math.floor((p[1] - r) / s); j <= Math.floor((p[1] + r) / s); j++) for (const e of this.m.get(i * 65536 + j) || []) { const d = dist(e[0], p); if (d <= r) o.push([d, e[1], e[0]]); } return o.sort((a, b) => a[0] - b[0]); }
}

/** Highest return above ground in 1 m cells, and slim isolated uprights: lamp posts, utility poles, masts. */
export function uprights(fr, pt, bm, ndvi, sw, sh) {
  const W = Math.ceil(fr.W), H = Math.ceil(fr.H), n = W * H, mx = new Float32Array(n), { E, Y, h, c, N } = pt, at = i => clamp(Y[i] | 0, 0, H - 1) * W + clamp(E[i] | 0, 0, W - 1), skip = v => v === 2 || v === 7 || v === 9 || v === 18;
  for (let i = 0; i < N; i++) if (h[i] > 1 && h[i] < 450 && !skip(c[i] & 127)) { const k = at(i); if (h[i] > mx[k]) mx[k] = h[i]; }
  const cand = [], id = new Map(), ring = []; for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.hypot(x, y); if (d > 1.9 && d < 4.3) ring.push([x, y]); }
  const pic = (a, e, y) => sample(a, sw, sh, e / fr.W * sw - .5, (1 - y / fr.H) * sh - .5);
  for (let y = 5; y < H - 5; y++) for (let x = 5; x < W - 5; x++) {
    const i = y * W + x, v = mx[i]; if (v < 5) continue; let top = 1; for (let b = -2; b < 3 && top; b++) for (let a = -2; a < 3; a++) { const q = mx[i + b * W + a]; if (q > v || q === v && (b < 0 || !b && a < 0)) { top = 0; break; } } if (!top) continue;
    let hi = 0; for (const [a, b] of ring) if (mx[i + b * W + a] > .4 * v) hi++; if (hi > ring.length * (v > 25 ? .3 : .24)) continue;       // wires cross the ring in a few cells, crowns and roofs fill it
    if (pic(bm, x + .5, y + .5) > .2 || pic(ndvi, x + .5, y + .5) > .13) continue; let cr = 0; for (let b = -2; b < 3; b++) for (let a = -2; a < 3; a++) if (mx[i + b * W + a] > .8 * v) cr++; id.set(i, cand.length); cand.push({ cr,  p: [x + .5, y + .5], h: v, n: 0, lo: v, x: 0, y: 0, b: 0 });
  }
  // an upright has returns up its whole length; a wire or a bird has one height only
  for (let i = 0; i < N; i++) { if (!(h[i] > 1.2) || skip(c[i] & 127)) continue; const k = at(i); for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const q = id.get(k + b * W + a); if (q === undefined) continue; const u = cand[q]; if (h[i] > u.h + .1 || Math.hypot(E[i] - u.p[0], Y[i] - u.p[1]) > 1.3) continue; u.n++; u.x += E[i]; u.y += Y[i]; u.b |= 1 << clamp(h[i] / u.h * 5 | 0, 0, 4); if (h[i] < u.lo) u.lo = h[i]; } }
  const bits = v => { let k = 0; for (; v; v >>= 1) k += v & 1; return k; };
  return { mx, W, H, list: cand.filter(u => u.n >= 3 && bits(u.b) >= 2 && u.h - u.lo > Math.max(1.5, .3 * u.h)).map(u => ({ p: [u.x / u.n, u.y / u.n], h: u.h, cr: u.cr })) };
}

/** Deck heights for bridges, which the bare-earth terrain leaves out. */
function bridges(fr, roads, pt) {
  const B = roads.filter(r => r.b && r.c !== 20), S = new Near(4), st = [], ends = new Map(); if (!B.length) return;
  for (const r of B) {
    const p = [], n = []; r.p.forEach((q, i) => { if (i) { const a = r.p[i - 1], k = Math.max(1, Math.ceil(dist(a, q) / 6)); for (let j = 1; j < k; j++) { p.push([R2(a[0] + (q[0] - a[0]) * j / k), R2(a[1] + (q[1] - a[1]) * j / k)]); n.push(-1); } } p.push(q); n.push(r.n[i] ?? -1); }); r.p = p; r.n = n;
    r.s = p.map(q => { const s = { p: q, a: [], b: [], g: fr.ground(...q) }; S.add(q, s); st.push(s); return s; }); for (const id of [n[0], n[n.length - 1]]) ends.set(id, (ends.get(id) || 0) + 1);
  }
  if (pt) { const cells = new Set(S.m.keys()), { E, Y, h, c, N } = pt; for (let i = 0; i < N; i++) { const t = c[i] & 127; if (t === 7 || t === 18 || !(h[i] > .7) || h[i] > 120) continue; const X = Math.floor(E[i] / 4), Z = Math.floor(Y[i] / 4); let hit = 0; for (let a = -1; a < 2 && !hit; a++) for (let b = -1; b < 2; b++) if (cells.has((X + a) * 65536 + Z + b)) { hit = 1; break; } if (!hit) continue; for (const [, s] of S.within([E[i], Y[i]], 2.4)) (t === 17 ? s.a : s.b).push(h[i] + fr.ground(E[i], Y[i])); } }
  const joint = new Map();
  for (const r of B) {
    const L = r.s.length, z = r.s.map(s => s.a.length > 2 ? pct(s.a, .5) : s.b.length > 3 ? pct(s.b, .35) : NaN), end = i => { const id = r.n[i]; if (ends.get(id) > 1) { if (!joint.has(id)) joint.set(id, Number.isFinite(z[i]) ? z[i] : NaN); return joint.get(id); } return r.s[i].g; };
    z[0] = end(0); z[L - 1] = end(L - 1); r.z = z;
  }
  // unknown joints settle between their neighbours, then gaps fill in a straight line
  for (let t = 0; t < 30; t++) for (const [id, v] of joint) { if (Number.isFinite(v) && !joint['f' + id]) continue; joint['f' + id] = 1; let s = 0, w = 0; for (const r of B) { const L = r.z.length - 1; for (const [i, o] of [[0, L], [L, 0]]) if (r.n[i] === id) { const q = Number.isFinite(r.z[o]) ? r.z[o] : r.n[o] !== id && joint.get(r.n[o]); if (Number.isFinite(q)) { const k = 1 / Math.max(5, L); s += q * k; w += k; } } } if (w) joint.set(id, s / w); }
  for (const r of B) {
    const z = r.z, L = z.length - 1; for (const i of [0, L]) if (joint.has(r.n[i])) z[i] = joint.get(r.n[i]); for (const i of [0, L]) if (!Number.isFinite(z[i])) z[i] = r.s[i].g;
    for (let i = 1, a = 0; i <= L; i++) if (Number.isFinite(z[i])) { for (let j = a + 1; j < i; j++) z[j] = z[a] + (z[i] - z[a]) * (j - a) / (i - a); a = i; }
    const m = z.map((v, i) => i && i < L ? pct(z.slice(Math.max(0, i - 2), i + 3), .5) : v); for (let t = 0; t < 4; t++) for (let i = 1; i < L; i++) m[i] = (m[i - 1] + 2 * m[i] + m[i + 1]) / 4;
    r.z = m.map(R2); r.clear = Math.max(...m.map((v, i) => v - r.s[i].g)); delete r.s;
  }
}

/** Places where tall fan palms line the streets. In lidar they look like masts. */
const palmy = (lat, lng) => lat < 30.6 && lng > -99 || lng < -116.5 && lat < 38.6 || lng < -109 && lat < 36.6 || lat < 27;

export function streetscape(fr, F, pt, up, fps, info) {
  const { roads, ways, nodes } = F, props = [], wires = [], bars = [], add = (k, p, o = {}) => { if (p[0] < 1 || p[1] < 1 || p[0] > fr.W - 1 || p[1] > fr.H - 1) return null; const q = { k, x: R2(p[0]), y: R2(p[1]), ...o }; for (const j in q) if (typeof q[j] === 'number') q[j] = R2(q[j]); props.push(q); return q; };
  bridges(fr, roads, pt);
  // ---- road network
  const inc = new Map(), S = new Near(25); roads.forEach((r, ri) => { if (!motor(r)) return; r.n.forEach((id, i) => { if (id > 0) inc.has(id) ? inc.get(id).push([ri, i]) : inc.set(id, [[ri, i]]); }); for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], b = r.p[i + 1], L = dist(a, b) || 1e-6, k = Math.max(1, Math.ceil(L / 5)), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; for (let j = 0; j < k; j++) { const p = [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]; if (p[0] > -30 && p[1] > -30 && p[0] < fr.W + 30 && p[1] < fr.H + 30) S.add(p, { r, d }); } } });
  const arms = id => { const o = []; for (const [ri, i] of inc.get(id) || []) { const r = roads[ri]; for (const s of [-1, 1]) { if (!r.p[i + s]) continue; let j = i + s; while (r.p[j + s] && dist(r.p[j], r.p[i]) < 12) j += s; const v = sub(r.p[j], r.p[i]), L = Math.hypot(...v); if (L < .5) continue; o.push({ r, ri, i, s, d: [v[0] / L, v[1] / L], in: !r.o || r.o === -s, out: !r.o || r.o === s }); } } return o; };       // d points away from the node
  const at = id => { const [ri, i] = inc.get(id)[0]; return roads[ri].p[i]; }, J = new Map(); const joins = id => { if (!J.has(id)) { const a = arms(id).filter(q => q.r.c > 3); J.set(id, a.length > 2); } return J.get(id); };
  const toJoin = (id, s0, max) => { let best = null; for (const a of arms(id)) { if (s0 && a.s !== s0) continue; const p = a.r.p; let L = 0; for (let j = a.i; p[j + a.s]; j += a.s) { L += dist(p[j], p[j + a.s]); if (L > max) break; const k = a.r.n[j + a.s]; if (k > 0 && joins(k)) { if (!best || L < best.L) best = { L, id: k, s: a.s, a }; break; } } } return best; };
  const free = new Near(20), used = new Set(); (up?.list || []).forEach(u => free.add(u.p, u)); const claim = (p, r, lo = 0, hi = 1e3) => { const m = free.within(p, r).find(([, u]) => !used.has(u) && u.h >= lo && u.h <= hi); if (m) used.add(m[1]); return m?.[1]; };
  const topAt = (p, r) => { if (!up) return 0; let m = 0; for (let y = Math.max(0, p[1] - r | 0); y <= Math.min(up.H - 1, p[1] + r); y++) for (let x = Math.max(0, p[0] - r | 0); x <= Math.min(up.W - 1, p[0] + r); x++) if (Math.hypot(x + .5 - p[0], y + .5 - p[1]) <= r) m = Math.max(m, up.mx[y * up.W + x]); return m; };
  const bar = (p, d, r, both) => { const q = r.w / 2 - .4, a = both ? -q : .25; bars.push([R2(p[0] + d[1] * a), R2(p[1] - d[0] * a), R2(p[0] + d[1] * q), R2(p[1] - d[0] * q)]); };

  // ---- traffic lights: one mast arm on the far side of the junction for every way in
  const sig = nodes.filter(n => n.h === 'traffic_signals' && inc.has(n.id)), hubs = []; for (const n of sig) { const t = joins(n.id) ? n.id : toJoin(n.id, 0, 40)?.id ?? n.id, p = at(t), g = hubs.find(h => h.some(([, q]) => dist(p, q) < 30)); if (g) { if (!g.some(([i]) => i === t)) g.push([t, p]); } else hubs.push([[t, p]]); }
  for (const g of hubs) {
    const all = g.flatMap(([id, p]) => arms(id).filter(a => a.r.c > 2 && !g.some(([o, q]) => o !== id && (v => (v[0] * a.d[0] + v[1] * a.d[1]) / Math.hypot(...v) > .92)(sub(q, p)))).map(a => ({ ...a, p }))); if (!all.length) continue; let axis = null;
    for (const a of all) {
      if (!a.in || a.r.c === 3 && all.length > 3) continue; const d = [-a.d[0], -a.d[1]], right = [d[1], -d[0]], side = all.filter(q => Math.abs(q.d[0] * d[0] + q.d[1] * d[1]) < .6), ch = Math.max(0, ...side.map(q => q.r.w / 2)), far = Math.max(0, ...g.map(([, q]) => (v => v[0] * d[0] + v[1] * d[1])(sub(q, a.p)))); axis ??= d;
      const hw = a.r.w / 2, off = far + ch + 2.2, lanes = a.r.o ? a.r.l : Math.max(1, Math.ceil(a.r.l / 2)); let p = [a.p[0] + d[0] * off + right[0] * (hw + 1.5), a.p[1] + d[1] * off + right[1] * (hw + 1.5)]; const u = claim(p, 5, 5, 13); if (u) p = u.p;
      const lat = (v => v[0] * right[0] + v[1] * right[1])(sub(p, a.p)); add('signal', p, { dx: d[0], dy: d[1], L: clamp(lat + (a.r.o ? hw * .7 : -.8), 2.5, 15), n: Math.min(4, lanes), ph: Math.abs(axis[0] * d[0] + axis[1] * d[1]) > .7 ? 0 : .5, h: clamp(u?.h || 6.6, 6, 8) });
      const back = ch + (side.length ? 5.5 : 3); bar([a.p[0] - d[0] * back, a.p[1] - d[1] * back], d, a.r, a.r.o);
    }
  }
  // ---- stop and yield signs, on the right-hand side of the way in
  for (const n of nodes) {
    if (n.h !== 'stop' && n.h !== 'give_way' || !inc.has(n.id)) continue; const k = n.h === 'stop' ? 'stop' : 'yield', put = (p, d, r) => { add(k, [p[0] + d[1] * (r.w / 2 + 1), p[1] - d[0] * (r.w / 2 + 1)], { dx: d[0], dy: d[1] }); bar(p, d, r, r.o); };
    if (joins(n.id)) { const A = arms(n.id); for (const a of A) if (a.in && (n.stop !== 'minor' || a.r.c === Math.min(...A.map(q => q.r.c)))) { const ch = Math.max(0, ...A.filter(q => Math.abs(q.d[0] * a.d[0] + q.d[1] * a.d[1]) < .6).map(q => q.r.w / 2)) + 1.8; put([n.p[0] + a.d[0] * ch, n.p[1] + a.d[1] * ch], [-a.d[0], -a.d[1]], a.r); } continue; }
    const s = n.dir === 'forward' ? 1 : n.dir === 'backward' ? -1 : toJoin(n.id, 0, 60)?.s || 0, A = arms(n.id), a = A.find(q => q.s === s) || A[0]; if (a) put(n.p, a.d, a.r);
  }
  // ---- crosswalks mapped only as a point
  const walked = new Set(roads.filter(r => r.c === 20).flatMap(r => r.n)); for (const n of nodes) if (n.h === 'crossing' && inc.has(n.id) && !walked.has(n.id) && !/^(no|unmarked|informal)$/.test(n.mark || 'no')) { const a = arms(n.id)[0]; if (!a) continue; const w = a.r.w / 2 - .3, d = a.d; roads.push({ c: 20, p: [[n.p[0] + d[1] * w, n.p[1] - d[0] * w], [n.p[0] - d[1] * w, n.p[1] + d[0] * w]], n: [], w: 2.6, l: n.mark === 'lines' ? 0 : 1, o: 0, b: 0, name: '' }); }

  // ---- power lines with their towers and poles
  const posts = new Map(), P = new Near(30), pole = (p, o) => { const q = add('pole', p, o); if (q) P.add(p, q); return q; };
  const spot = nodes.filter(n => n.pw || n.m === 'utility_pole'), lines = ways.filter(w => w.k === 'power'), dirs = new Map(); for (const w of lines) w.p.forEach((p, i) => { const a = w.p[i - 1] || p, b = w.p[i + 1] || p, L = dist(a, b); if (L) dirs.set(w.n[i], [(b[0] - a[0]) / L, (b[1] - a[1]) / L]); });
  for (const w of lines) w.p.forEach((p, i) => { if (!spot.some(n => n.id === w.n[i])) spot.push({ id: w.n[i], p, pw: w.minor ? 'pole' : 'tower', ht: 0 }); });
  for (const n of spot) { if (posts.has(n.id)) continue; const big = n.pw === 'tower', u = claim(n.p, big ? 9 : 4, big ? 12 : 5), p = big ? n.p : u?.p || n.p, d = dirs.get(n.id) || S.within(p, 25)[0]?.[1].d || [1, 0]; let h = n.ht || u?.h || topAt(p, big ? 6 : 1.5); h = big ? clamp(h < 12 ? 30 : h, 12, 120) : clamp(h < 6 ? 10.5 : h, 6, 24); const q = big ? add('pylon', p, { h, dx: d[0], dy: d[1] }) : pole(p, { h, dx: d[0], dy: d[1] }); posts.set(n.id, q); if (big && up) free.within(p, 9).forEach(([, v]) => used.add(v)); }
  const linked = new Set(), wire = (a, b) => { const k = [props.indexOf(a), props.indexOf(b)].sort((x, y) => x - y).join(); if (linked.has(k)) return; linked.add(k); wires.push(k.split(',').map(Number)); }; for (const w of lines) for (let i = 1; i < w.n.length; i++) { const a = posts.get(w.n[i - 1]), b = posts.get(w.n[i]); if (a && b && a !== b) wire(a, b); }

  // ---- towers: map, FCC lists, lidar
  const T = new Near(60), tower = (p, o) => { const q = add('tower', p, o); if (q) T.add(p, q); return q; };
  for (const n of nodes) {
    if (!n.m) continue; const top = topAt(n.p, Math.max(4, n.r || 0));
    if (['tower', 'mast', 'communications_tower'].includes(n.m)) { if (n.tt && !/communication|radio|lighting|radar|monitoring/.test(n.tt)) continue; const u = claim(n.p, 12, 9), p = u?.p || n.p, h = clamp(n.ht || u?.h || (top > 9 ? top : 32), 6, 610); if (n.tt === 'lighting') { add('lamp', p, { h: Math.min(h, 35), a: 2, dx: 1, dy: 0 }); continue; } tower(p, { h, ty: /lattice/.test(n.tc) ? 'lattice' : /guyed/.test(n.tc) ? 'guyed' : /mono|tube|freestanding|pole/.test(n.tc) ? 'monopole' : '', name: n.name, src: 'map', est: n.ht || u || top > 9 ? 0 : 1 }); }
    else if (n.m === 'water_tower') add('watertower', n.p, { h: clamp(n.ht || (top > 10 ? top : 38), 10, 80), r: clamp(n.r || 6, 3, 14), name: n.name }); else if (n.m === 'storage_tank' && n.r > 1.2) add('tank', n.p, { h: clamp(n.ht || top || n.r, 2.5, 30), r: n.r }); else if (n.m === 'silo') add('silo', n.p, { h: clamp(n.ht || (top > 5 ? top : 15), 5, 60), r: clamp(n.r || 3, 1.5, 12) }); else if (n.m === 'chimney') add('stack', n.p, { h: clamp(n.ht || (top > 8 ? top : 35), 8, 380), r: clamp(n.r || 1.6, .8, 9) }); else if (n.m === 'flagpole') { const u = claim(n.p, 4, 5, 60); add('flag', u?.p || n.p, { h: clamp(n.ht || u?.h || 9, 5, 60) }); }
  }
  for (const n of nodes) if (n.pw === 'generator') add('turbine', n.p, { h: clamp(n.ht || 85, 20, 170) });
  const box = fps.map(f => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, y] of f.rings[0]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return [a, b, c, d]; }); info.unseen = 0;
  for (const c of F.cell) {
    const near = T.within(c.p, 75)[0]?.[1]; if (near) { if (!near.name) near.name = c.name; if (!near.ty && c.ty !== 'roof') near.ty = c.ty; if (near.est && c.h > 8 && c.ty !== 'roof') { near.h = R2(clamp(c.h, 8, 610)); near.est = 0; } near.fcc = 1; continue; }
    const u = free.within(c.p, 75).filter(([, q]) => !used.has(q) && q.h > Math.max(12, .5 * c.h)).sort((a, b) => b[1].h - a[1].h)[0]?.[1]; if (u) { used.add(u); tower(u.p, { h: u.h, ty: c.ty === 'roof' ? '' : c.ty, name: c.name, fcc: 1, src: 'lidar' }); continue; }
    const top = topAt(c.p, 12), roof = box.some(b => c.p[0] > b[0] - 6 && c.p[1] > b[1] - 6 && c.p[0] < b[2] + 6 && c.p[1] < b[3] + 6);
    if (roof && (top > 8 || !up && c.ty === 'roof')) { tower(c.p, { h: top || c.h || 12, ty: 'roof', name: c.name, fcc: 1, src: 'fcc' }); continue; }
    if (up) {                                                                       // listed positions can be off by a street; without a matching shape in lidar nothing is drawn
      let best = null; const R = 60; for (let y = Math.max(0, c.p[1] - R | 0); y < Math.min(up.H, c.p[1] + R); y += 2) for (let x = Math.max(0, c.p[0] - R | 0); x < Math.min(up.W, c.p[0] + R); x += 2) { const h = up.mx[y * up.W + x], d = Math.hypot(x - c.p[0], y - c.p[1]); if (h < Math.max(9, .5 * c.h) || d > R) continue; const on = box.some(b => x > b[0] && y > b[1] && x < b[2] && y < b[3]); if (!on && (h < .8 * c.h || c.h < 25)) continue; const s = d - h * .3; if (!best || s < best.s) best = { s, h, on, p: [x + .5, y + .5] }; }
      if (best) tower(best.p, { h: best.h, ty: best.on ? 'roof' : c.ty === 'roof' ? '' : c.ty, name: c.name, fcc: 1, src: 'fcc' }); else info.unseen++; continue;
    }
    if (c.h > 6) tower(c.p, { h: clamp(c.h, 8, 610), ty: c.ty === 'roof' ? '' : c.ty, name: c.name, fcc: 1, src: 'fcc' });
  }
  // ---- lamps
  const L = new Near(20), lamp = (p, h, src) => { const near = S.within(p, 24)[0], r = near?.[1].r, q = near && sub(near[2], p), m = near?.[0] || 1; if (!add('lamp', p, { h, a: near && m < r.w / 2 + 7 ? 1 : h > 6.5 ? 2 : 0, dx: near ? q[0] / m : 1, dy: near ? q[1] / m : 0, src })) return; L.add(p, 1); };
  for (const n of nodes) if (n.h === 'street_lamp') { const o = P.within(n.p, 3)[0]?.[1]; if (o) { const r = S.within(n.p, 24)[0]; if (r) { o.lx = R2((r[2][0] - n.p[0]) / (r[0] || 1)); o.ly = R2((r[2][1] - n.p[1]) / (r[0] || 1)); continue; } } const u = claim(n.p, 3.5, 3, 16); lamp(u?.p || n.p, clamp(n.ht || u?.h || (S.within(n.p, 9).length ? 8 : 4.5), 3, 16), 'map'); }
  // ---- what lidar found and nobody mapped: wires between two poles make them utility poles
  if (up) {
    const rest = up.list.filter(u => !used.has(u) && !L.within(u.p, 6).length && !P.within(u.p, 5).length && !T.within(u.p, 20).length), Q = new Near(40), cable = (a, b) => { const d = dist(a.p, b.p), k = Math.floor(d) - 5, lo = Math.min(a.h, b.h) * .55, hi = Math.max(a.h, b.h) * 1.05; let n = 0; for (let i = 5; i < k; i++) { let m = 0; const x = a.p[0] + (b.p[0] - a.p[0]) * i / d, y = a.p[1] + (b.p[1] - a.p[1]) * i / d, nx = -(b.p[1] - a.p[1]) / d, ny = (b.p[0] - a.p[0]) / d; for (const o of [-1, 0, 1]) { const v = up.mx[clamp(y + ny * o | 0, 0, up.H - 1) * up.W + clamp(x + nx * o | 0, 0, up.W - 1)]; if (v > lo && v < hi) m = 1; } n += m; } return n / Math.max(1, k - 5); };
    const old = props.filter(q => q.k === 'pole').map(q => ({ p: [q.x, q.y], h: q.h, q })), pool = [...old, ...rest.filter(u => u.h > 6.5 && u.h < 26)]; pool.forEach(u => Q.add(u.p, u)); const links = [];
    for (const u of pool) for (const [d, v] of Q.within(u.p, 75)) if (v !== u && d > 18 && pool.indexOf(u) < pool.indexOf(v)) { const s = cable(u, v); if (s > .45 && Math.max(u.h, v.h) < 1.7 * Math.min(u.h, v.h)) links.push([s - d * .004, u, v]); }
    const deg = new Map(), okd = (u, v) => { const l = deg.get(u) || [], d = sub(v.p, u.p), m = Math.hypot(...d); return l.length < 3 && l.every(e => (e[0] * d[0] + e[1] * d[1]) / m < .8); }, note = (u, v) => { const d = sub(v.p, u.p), m = Math.hypot(...d); deg.set(u, [...deg.get(u) || [], [d[0] / m, d[1] / m]]); }, keep = [];
    for (const [, u, v] of links.sort((a, b) => b[0] - a[0])) if (okd(u, v) && okd(v, u)) { note(u, v); note(v, u); keep.push([u, v]); }
    const palms = palmy(fr.lat, fr.lng), palm = u => palms && u.h > 7 && u.h < 36 && (u.cr >= 4 || u.h > 18);
    for (const u of deg.keys()) if (!u.q && !(palm(u) && u.h > 15)) { const d = deg.get(u)[0]; u.q = pole(u.p, { h: u.h, dx: d[0], dy: d[1], src: 'lidar' }); } for (const [u, v] of keep) if (u.q && v.q) wire(u.q, v.q);
    for (const u of rest) { if (u.q || P.within(u.p, 5).length || L.within(u.p, 6).length) continue; if (palm(u)) add('palm', u.p, { h: u.h, src: 'lidar' }); else if (u.h > 19) tower(u.p, { h: u.h, ty: '', name: '', src: 'lidar' }); else if (S.within(u.p, 32).length && !props.some(q => q.k === 'signal' && Math.hypot(q.x - u.p[0], q.y - u.p[1]) < q.L + 1)) lamp(u.p, u.h, 'lidar'); }
  }
  for (const n of nodes) { if (n.em === 'fire_hydrant') add('hydrant', n.p, {}); else if (n.h === 'bus_stop') { const q = S.within(n.p, 20)[0]; add('bus', n.p, { dx: q ? (q[2][0] - n.p[0]) / (q[0] || 1) : 1, dy: q ? (q[2][1] - n.p[1]) / (q[0] || 1) : 0, name: n.name }); } }

  // junction clearance along each road, so lane paint stops where roads cross
  roads.forEach((r, ri) => { if (!motor(r)) return; const j = []; r.n.forEach((id, i) => { if (id <= 0 || !joins(id)) return; const o = arms(id).filter(a => a.ri !== ri && a.r.c > 3 && a.r.c >= r.c - 2); if (o.length) j.push([i, R2(Math.max(...o.map(a => a.r.w / 2)) + 1.5)]); }); if (j.length) r.j = j; });
  const cnt = {}; for (const q of props) cnt[q.k] = (cnt[q.k] || 0) + 1; cnt.found = props.filter(q => q.src === 'lidar' && q.k !== 'palm').length; cnt.steps = ways.filter(w => w.k === 'steps').length;
  return { roads: roads.map(({ n, aisle, ...r }) => aisle ? null : r).filter(Boolean), ways: ways.filter(w => w.k !== 'power').map(({ n, ...w }) => w), props, wires, bars, count: cnt };
}
