// Building records (footprint, measured roof planes, sampled lidar) -> clean 3D houses. Used by both the Python server and the website version.
// Roof planes come from lidar. Eaves, porches, doors, chimneys and wall finishes are plausible inventions.
import { ShapeUtils } from '../../vendor/three.core.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, H = Math.PI / 2;
export const USE = { house: 0, flats: 2, shop: 3, plant: 4, civic: 5, shed: 6 }, PART = { wall: 0, roof: 1, trim: 2, brick: 3, eave: 4, metal: 5 };
/** Floats per vertex: position 3, along wall + height + wall length + seed, finish + eave height + door code + part, rgb, ground height at the wall. */
export const STRIDE = 15;
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const med = a => { a = Float64Array.from(a).sort(); return a.length ? a[a.length >> 1] : NaN; };
const area2 = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s; };
const inside = (x, y, rings) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const edgeDist = (x, y, rings) => { let m = Infinity; for (const r of rings) for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length], X = b[0] - a[0], Y = b[1] - a[1], t = clamp(((x - a[0]) * X + (y - a[1]) * Y) / (X * X + Y * Y || 1e-9), 0, 1); m = Math.min(m, Math.hypot(x - a[0] - t * X, y - a[1] - t * Y)); } return m; };

const SIDING = [[226, 222, 211], [205, 197, 180], [178, 184, 184], [150, 160, 166], [196, 183, 156], [168, 173, 156], [120, 132, 140], [214, 206, 190], [139, 121, 101], [236, 233, 226], [112, 122, 108], [172, 152, 128]];
const BRICK = [[148, 110, 96], [160, 122, 104], [134, 100, 90], [174, 142, 120], [146, 118, 104]], STUCCO = [[208, 194, 168], [222, 214, 198], [190, 172, 146], [200, 198, 192], [178, 164, 148]], METAL = [[188, 190, 188], [150, 158, 162], [204, 198, 184], [142, 96, 86], [112, 124, 116]], STONE = [[164, 156, 142], [146, 138, 126]];
const DOORS = [[96, 34, 30], [36, 52, 72], [48, 62, 50], [58, 44, 34], [230, 226, 216], [40, 40, 42]], SHINGLE = [[92, 88, 84], [112, 104, 96], [84, 76, 70], [126, 120, 114], [100, 84, 72]];

/** Share of homes with siding, brick, stucco and stone by region (see region() in local/objects.js). Loosely after Census new-home surveys. */
const HABIT = [[.66, .24, .04, .06], [.6, .32, .03, .05], [.52, .4, .05, .03], [.22, .66, .06, .06], [.22, .26, .5, .02], [.14, .05, .78, .03], [.78, .1, .08, .04]];
const HOME = r => (b, h = HABIT[b.region] || HABIT[0], v = r()) => v < h[0] ? 0 : v < h[0] + h[1] ? 1 : v < h[0] + h[1] + h[2] ? 2 : 4;

export function parse(f, o) {
  let i = o + 1; const n = k => { const r = f.subarray(i, i + k); i += k; return r; }, one = () => f[i++];
  const b = { ce: one(), cn: one(), gm: one(), g0: one(), seed: one(), use: one(), height: one(), levels: one(), shape: one(), mat: one(), wall: [...n(3)], roof: [...n(3)], front: [...n(2)] }, nr = one(), np = one(), ns = one();
  b.rings = []; for (let k = 0; k < nr; k++) { const m = one(), r = n(m * 2), q = []; for (let j = 0; j < m; j++) q.push([r[j * 2], r[j * 2 + 1]]); b.rings.push(q); }
  b.planes = []; for (let k = 0; k < np; k++) b.planes.push([...n(3)]); b.s = n(ns * 4); b.ns = ns;
  b.gz = [...n(b.rings[0].length)]; b.top = []; for (let k = one(); k > 0; k--) b.top.push([...n(5)]); b.dense = one(); b.region = one(); b.drive = [...n(2)]; b.next = o + f[o]; return b;
}

/** Main wall direction (0 to 90 degrees), weighted by wall length. */
function axisOf(r) { let c = 0, s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length], X = b[0] - a[0], Y = b[1] - a[1], L = Math.hypot(X, Y), t = Math.atan2(Y, X) * 4; c += L * L * Math.cos(t); s += L * L * Math.sin(t); } return Math.atan2(s, c) / 4; }
const toAxis = (t, ax) => { const d = t - ax; return d - Math.round(d / H) * H; };
const zAt = (p, x, y) => p[0] * x + p[1] * y + p[2];

/** Squares roof planes to the walls and merges near-duplicates. Labels in `lab` follow. */
function tidy(b, lab, ax) {
  const { s, ns } = b; let P = b.planes.map(p => [...p]);
  const cnt = P.map((_, k) => { let c = 0; for (let i = 0; i < ns; i++) if (lab[i] === k) c++; return c; }), alive = P.map((p, k) => cnt[k] >= Math.max(5, ns * (Math.hypot(p[0], p[1]) > 1.05 ? ns < 60 ? 2 : .12 : .035)));   // tiny steep planes are chimneys or branches
  if (!alive.some(Boolean)) { const k = cnt.indexOf(Math.max(...cnt)); if (Math.hypot(P[k][0], P[k][1]) > 1.05) return []; alive[k] = true; }
  P.forEach((p, k) => {
    if (!alive[k]) return; let m = Math.hypot(p[0], p[1]);
    if (m < .055) p[0] = p[1] = 0; else { const t = Math.atan2(p[1], p[0]), d = toAxis(t, ax); if (Math.abs(d) < .3) { p[0] = m * Math.cos(t - d); p[1] = m * Math.sin(t - d); } }
    const r = []; for (let i = 0; i < ns; i++) if (lab[i] === k) r.push(s[i * 4 + 2] - p[0] * s[i * 4] - p[1] * s[i * 4 + 1]); if (r.length) p[2] = med(r);
  });
  for (let i = 0; i < P.length; i++) for (let j = 0; j < P.length; j++) {
    if (i === j || !alive[i] || !alive[j] || cnt[j] > cnt[i]) continue; let e = 0, c = 0; for (let q = 0; q < ns; q++) if (lab[q] === j) { e += Math.abs(zAt(P[i], s[q * 4], s[q * 4 + 1]) - s[q * 4 + 2]); c++; }
    if (e / Math.max(1, c) < .24) { alive[j] = false; cnt[i] += cnt[j]; for (let q = 0; q < ns; q++) if (lab[q] === j) lab[q] = i; }
  }
  const map = P.map((_, k) => alive[k] ? 0 : -1); const out = []; P.forEach((p, k) => { if (alive[k]) { map[k] = out.length; out.push(p); } }); for (let i = 0; i < ns; i++) lab[i] = lab[i] < 0 ? -1 : map[lab[i]]; return out;
}

/** Straight lines where the roof changes plane: ridges, hips and valleys where planes meet, steps where they do not. */
function creases(b, P, lab, ax, A) {
  const { s, ns, rings } = b, R = Math.max(1, Math.sqrt(A / Math.max(1, ns)) * 2.3), pairs = new Map(), L = [];
  for (let i = 0; i < ns; i++) { if (lab[i] < 0) continue; const x = s[i * 4], y = s[i * 4 + 1]; for (let j = i + 1; j < ns; j++) { if (lab[j] < 0 || lab[j] === lab[i]) continue; const X = s[j * 4] - x, Y = s[j * 4 + 1] - y; if (X * X + Y * Y > R * R) continue; const k = Math.min(lab[i], lab[j]) * 64 + Math.max(lab[i], lab[j]); let a = pairs.get(k); a || pairs.set(k, a = []); a.push([x + X / 2, y + Y / 2]); } }
  const add = (a, c, d, w) => { const m = Math.hypot(a, c); a /= m; c /= m; d /= m; if (a < -1e-9 || Math.abs(a) < 1e-9 && c < 0) { a = -a; c = -c; d = -d; } if (L.some(l => Math.abs(l[0] * c - l[1] * a) < .05 && Math.abs(l[2] - d) < .3)) return; L.push([a, c, d, w]); };
  for (const [k, m] of [...pairs].sort((p, q) => q[1].length - p[1].length)) {
    if (m.length < 3 || L.length > 13) continue; const p = P[k >> 6], q = P[k & 63], a = p[0] - q[0], c = p[1] - q[1], d = p[2] - q[2], n = Math.hypot(a, c);
    if (n > .09 && med(m.map(([x, y]) => Math.abs(a * x + c * y + d) / n)) < Math.max(.8, R * .5)) { add(a, c, d, m.length); continue; }
    let mx = 0, my = 0; for (const [x, y] of m) { mx += x; my += y; } mx /= m.length; my /= m.length; let xx = 0, yy = 0, xy = 0; for (const [x, y] of m) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
    let t = Math.atan2(2 * xy, xx - yy) / 2; const g = toAxis(t, ax); if (Math.abs(g) < .45) t -= g; const nx = -Math.sin(t), ny = Math.cos(t); let o = med(m.map(([x, y]) => nx * x + ny * y));
    let best = 1; for (const r of rings) for (let i = 0; i < r.length; i++) { const u = r[i], v = r[(i + 1) % r.length], l = Math.hypot(v[0] - u[0], v[1] - u[1]); if (l < 1 || Math.abs((v[0] - u[0]) * nx + (v[1] - u[1]) * ny) / l > .08) continue; const e = nx * u[0] + ny * u[1]; if (Math.abs(e - o) < best) { best = Math.abs(e - o); var snap = e; } } if (best < 1) o = snap;      // steps usually line up with a wall
    add(nx, ny, -o, m.length);
  }
  return L;
}
function cut(poly, l) { const A = [], B = []; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], a = l[0] * p[0] + l[1] * p[1] + l[2], b = l[0] * q[0] + l[1] * q[1] + l[2]; if (a >= -1e-4) A.push(p); if (a <= 1e-4) B.push(p); if (a > 1e-4 && b < -1e-4 || a < -1e-4 && b > 1e-4) { const t = a / (a - b), x = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; A.push(x); B.push(x); } } return [A.length > 2 && Math.abs(area2(A)) > 1e-4 ? A : null, B.length > 2 && Math.abs(area2(B)) > 1e-4 ? B : null]; }

/** Makes one building. Returns a flat vertex array. */
export function house(b) {
  const r = rng(b.seed * 1e9), { rings } = b; rings.forEach((q, i) => { if (area2(q) < 0 === (i === 0)) { q.reverse(); if (!i) b.gz.reverse(); } }); const A = Math.abs(area2(rings[0]) / 2) - rings.slice(1).reduce((s, q) => s + Math.abs(area2(q) / 2), 0), ax = axisOf(rings[0]), lab = Int16Array.from({ length: b.ns }, (_, i) => b.s[i * 4 + 3]);
  let P = b.ns ? tidy(b, lab, ax) : b.planes, L; const known = P.length > 0; if (!known && b.ns) { b.height = clamp(med(Array.from({ length: b.ns }, (_, i) => b.s[i * 4 + 2])) - b.gm + 1, 2.8, 8); b.ns = 0; }
  if (!known) {                                                                     // no lidar here: a typical roof over the longer side
    const c = Math.cos(ax), s = Math.sin(ax), U = rings[0].map(p => p[0] * c + p[1] * s), V = rings[0].map(p => p[1] * c - p[0] * s), u0 = Math.min(...U), u1 = Math.max(...U), v0 = Math.min(...V), v1 = Math.max(...V), swap = u1 - u0 < v1 - v0, w = (swap ? u1 - u0 : v1 - v0) / 2, small = A < 420 && w < 8 && b.use !== USE.shop && b.shape !== 1, k = small ? (b.shape === 3 ? .42 : .5) : 0;
    const top = b.gm + Math.min(A < 60 ? 3 * Math.sqrt(A) : 1e4, b.height > 2 ? b.height : b.levels ? b.levels * 3 + k * w : (A < 45 ? 2.5 : A < 260 ? 3.2 + (b.seed > .55) * 2.7 : 6.5) + k * w), mu = (u0 + u1) / 2, mv = (v0 + v1) / 2, pl = (dx, dy, h) => [-k * (dx * c - dy * s), -k * (dx * s + dy * c), top + k * h];
    P = !small ? [[0, 0, top]] : swap ? [pl(1, 0, mu), pl(-1, 0, -mu)] : [pl(0, 1, mv), pl(0, -1, -mv)]; if (small && b.shape === 3) { const e = (swap ? v1 - v0 : u1 - u0) / 2 - w; P.push(...(swap ? [pl(0, 1, mv + e), pl(0, -1, -mv + e)] : [pl(1, 0, mu + e), pl(-1, 0, -mu + e)])); }
    L = []; for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const d = P[i].map((v, q) => v - P[j][q]), m = Math.hypot(d[0], d[1]); if (m > .05) L.push([d[0] / m, d[1] / m, d[2] / m, 1]); }
  } else L = P.length > 1 ? creases(b, P, lab, ax, A) : [];
  // cells between creases; each takes the plane its lidar points agree with
  const flatV = rings.flat(), vec = q => q.map(p => ({ x: p[0], y: p[1], equals(o) { return o.x === this.x && o.y === this.y; } })), T = ShapeUtils.triangulateShape(vec(rings[0]), rings.slice(1).map(vec)); let cells = T.map(t => ({ p: t.map(i => flatV[i]), k: 0 })); cells.forEach(c => { if (area2(c.p) < 0) c.p.reverse(); });
  L.forEach((l, i) => { const o = []; for (const c of cells) { const [a, d] = cut(c.p, l); if (a) o.push({ p: a, k: c.k + 2 ** i }); if (d) o.push({ p: d, k: c.k }); } cells = o; });
  const G = new Map(); for (const c of cells) { let g = G.get(c.k); g || G.set(c.k, g = { a: 0, x: 0, y: 0, q: [] }); const a = area2(c.p) / 2; let x = 0, y = 0; for (const p of c.p) { x += p[0]; y += p[1]; } g.a += a; g.x += a * x / c.p.length; g.y += a * y / c.p.length; }
  for (let i = 0; i < b.ns; i++) { const x = b.s[i * 4], y = b.s[i * 4 + 1]; let k = 0; L.forEach((l, j) => { if (l[0] * x + l[1] * y + l[2] >= 0) k += 2 ** j; }); G.get(k)?.q.push(i); }
  let zl = Infinity, zh = -Infinity; for (let i = 0; i < b.ns; i++) if (lab[i] >= 0) { zl = Math.min(zl, b.s[i * 4 + 2]); zh = Math.max(zh, b.s[i * 4 + 2]); }
  for (const g of G.values()) {
    g.x /= g.a; g.y /= g.a; if (P.length === 1) { g.l = 0; continue; } if (!known) { g.l = P.reduce((m, p, i) => zAt(p, g.x, g.y) < zAt(P[m], g.x, g.y) ? i : m, 0); continue; }
    let q = g.q; if (q.length < 4 || g.a < .5) { const d = Array.from({ length: b.ns }, (_, i) => [(b.s[i * 4] - g.x) ** 2 + (b.s[i * 4 + 1] - g.y) ** 2, i]).sort((u, v) => u[0] - v[0]); q = d.slice(0, 6).map(v => v[1]); }
    let best = 1e9; P.forEach((p, i) => { let e = 0, n = 0; for (const j of q) { e += Math.min(.9, Math.abs(zAt(p, b.s[j * 4], b.s[j * 4 + 1]) - b.s[j * 4 + 2])); n += lab[j] === i; } e = e / q.length - .12 * n / q.length; if (e < best) { best = e; g.l = i; } });
    const zs = q.map(j => b.s[j * 4 + 2]), m = .5 + Math.hypot(P[g.l][0], P[g.l][1]) * 1.3; g.lo = Math.min(...zs) - m; g.hi = Math.max(...zs) + m;
  }
  const span = new Map(); for (const g of G.values()) if (g.hi !== undefined) { const v = span.get(g.l); v ? (v[0] = Math.min(v[0], g.lo), v[1] = Math.max(v[1], g.hi)) : span.set(g.l, [g.lo, g.hi]); }
  const floor = b.g0 + 2, hz = (l, x, y) => { let z = zAt(P[l], x, y); const v = span.get(l); if (v) z = clamp(z, v[0], v[1]); if (known && b.ns) z = clamp(z, zl - .7, zh + .7); return Math.max(z, floor); };

  // what kind of building
  const flat = [...G.values()].reduce((s, g) => s + (Math.hypot(P[g.l][0], P[g.l][1]) < .06 ? g.a : 0), 0) > .72 * A; let use = b.use;
  const hs = []; for (const g of G.values()) hs.push([hz(g.l, g.x, g.y), g.a]); const top = Math.max(...hs.map(h => h[0])) - b.gm, small = A < 62 && top < 5.5;
  if (use < 0 || use === USE.house && (A > 650 || top > 13)) use = use === USE.house ? USE.flats : top > 13 || A > 700 ? USE.shop : USE.house; if (use === USE.house && small) use = USE.shed; if (use === USE.plant && top > 16) use = USE.shop;
  // 0 siding, 1 brick, 2 stucco or concrete, 3 metal, 4 stone
  const mat = b.mat === 5 ? 0 : b.mat === 6 ? 2 : b.mat && b.mat < 5 ? b.mat : use === USE.plant ? (r() < .7 ? 3 : 2) : use === USE.civic ? (r() < .75 ? 1 : 2) : use === USE.shop ? (r() < .45 ? 1 : 2) : use === USE.flats ? (r() < .5 ? 1 : r() < .5 ? 0 : 2) : HOME(r)(b), pick = a => a[r() * a.length | 0], wall = b.wall[0] >= 0 ? b.wall : b.mat === 6 ? [104, 118, 126] : pick([SIDING, BRICK, STUCCO, METAL, STONE][mat]);
  let roof = b.roof[0] >= 0 ? b.roof : pick(SHINGLE); { const l = (roof[0] + roof[1] + roof[2]) / 3, m = flat ? .2 : .1; roof = roof.map(v => clamp(l + (v - l) * 1.1, 255 * m, 225)); roof[1] = Math.min(roof[1], (roof[0] + roof[2]) / 2 * 1.02); }          // leaves nearby tint roofs green in the photo
  const tr = wall[0] + wall[1] + wall[2] > 640 && r() < .4 ? [70, 72, 74] : r() < .8 ? [236, 234, 228] : [96, 84, 72], trim = use === USE.shop || use === USE.plant || use === USE.civic ? wall.map(v => v * .86) : tr;

  const o = [], sd = b.seed, put = (p, z, u, v, len, fin, eave, door, part, c, g = 0) => o.push(p[0] + b.ce, p[1] + b.cn, z, u, v, len, sd, fin, eave, door, part, c[0], c[1], c[2], g);
  const quad = (p, q, a, d, e, f, part, c) => { for (const [w, z] of [[p, a], [q, d], [q, e], [p, a], [q, e], [p, f]]) put(w, z, 0, 0, 0, 0, 0, 0, part, c); };                 // p-q along the bottom (a, d), top (e, f)
  const poly = (ps, zs, part, c) => { for (let i = 1; i < ps.length - 1; i++) for (const k of [0, i, i + 1]) put(ps[k], zs[k], 0, 0, 0, 0, 0, 0, part, c); };
  const block = (x, y, dx, dy, w, d, z0, z1, part, c) => { const q = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([u, v]) => [x + dx * u - dy * v, y + dy * u + dx * v]); q.forEach((p, i) => quad(p, q[(i + 1) % 4], z0, z0, z1, z1, part, c)); poly(q, q.map(() => z1), part, c); };
  // eave height shared by the walls, for counting floors
  const rim = rings[0].map((p, i) => { const q = rings[0][(i + 1) % rings[0].length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.hypot(q[0] - p[0], q[1] - p[1])]; });

  // weld corners so neighbouring cells share edges, then sort edges into outside walls and inside steps
  const W = new Map(), id = p => { const x = Math.round(p[0] * 50), y = Math.round(p[1] * 50); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const v = W.get((x + i) * 65536 + y + j); if (v !== undefined) return v; } const v = W.size; W.set(x * 65536 + y, v); return v; }, E = new Map();
  for (const c of cells) { c.l = G.get(c.k).l; const n = c.p.length; c.z = c.p.map(p => hz(c.l, p[0], p[1])); poly(c.p, c.z, PART.roof, roof); const v = c.p.map(id); for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = v[i], d = v[j]; if (a === d) continue; const k = Math.min(a, d) * 65536 + Math.max(a, d); let e = E.get(k); e || E.set(k, e = []); e.push([c, c.p[i], c.p[j]]); } }
  // tall buildings: every wall gets windows up to its own top, on floors that line up all round
  const fh = use === USE.flats ? 2.95 : 3.7, tall = top > 12 && (use === USE.flats || use === USE.shop || use === USE.civic), floors = t => Math.max(1, Math.floor((t + .3) / fh)) * fh;
  const outer = []; for (const e of E.values()) {
    if (e.length > 1) {
      const [[c, p, q], [d]] = e; if (c.l === d.l) continue; const a = hz(c.l, ...p), f = hz(c.l, ...q), g = hz(d.l, ...p), h = hz(d.l, ...q); if (Math.max(Math.abs(a - g), Math.abs(f - h)) < .07) continue; const up = a + f > g + h, len = -Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [P0, P1, l0, l1, h0, h1] = up ? [p, q, g, h, a, f] : [q, p, f, a, h, g], sw = tall && Math.min(h0 - l0, h1 - l1) > 3.5 ? floors(Math.min(h0, h1) - b.gm) : 0; for (const [w, z, u] of [[P0, l0, 0], [P1, l1, -len], [P1, h1, -len], [P0, l0, 0], [P1, h1, -len], [P0, h0, 0]]) put(w, z, u, z - b.gm, len, mat * 10 + use, sw, 0, PART.wall, wall); continue;
    }
    const [c, p, q] = e[0], mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2; let hit = null; rings.forEach((R, ri) => R.forEach((a, i) => { if (hit) return; const d = R[(i + 1) % R.length], X = d[0] - a[0], Y = d[1] - a[1], l = Math.hypot(X, Y); if (l < .02) return; const t = ((mx - a[0]) * X + (my - a[1]) * Y) / l; if (t > -.02 && t < l + .02 && Math.abs((mx - a[0]) * Y - (my - a[1]) * X) / l < .04) hit = { ri, i, l, a, dx: X / l, dy: Y / l }; })); if (hit) outer.push({ c, p, q, ...hit, z0: hz(c.l, ...p), z1: hz(c.l, ...q) });
  }
  const es = outer.filter(e => e.ri === 0).map(e => [Math.min(e.z0, e.z1), Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1])]).sort((a, c) => a[0] - c[0]); let tot = 0, acc = 0; es.forEach(e => tot += e[1]); let eave = 2.4; const share = flat ? .7 : .35; for (const e of es) { acc += e[1]; if (acc >= tot * share) { eave = e[0] - b.gm; break; } } eave = Math.max(2.2, eave);

  // front door on the wall that faces the street
  let F = -1, fb = 0; rim.forEach(([x, y, l], i) => { const p = rings[0][i], q = rings[0][(i + 1) % rings[0].length], nx = (q[1] - p[1]) / l, ny = (p[0] - q[0]) / l, d = b.front[0] || b.front[1] ? Math.max(0, nx * b.front[0] + ny * b.front[1]) : .4 + .6 * r(), v = l < 2.4 ? 0 : d * d * Math.min(l, 9) * (1 + .03 * (x * b.front[0] + y * b.front[1])) * (b.gm - (b.gz[i] + b.gz[(i + 1) % rings[0].length]) / 2 > 1.2 ? .15 : 1); if (v > fb) { fb = v; F = i; } });
  let door = 0, garage = 0, fl = F < 0 ? 0 : rim[F][2]; const zf = F < 0 ? 0 : Math.min(...outer.filter(e => e.ri === 0 && e.i === F).flatMap(e => [e.z0, e.z1])) - b.gm;
  if (F >= 0) { if (use === USE.shed) { garage = A > 16 && fl > 3.2 ? (fl > 5.8 ? 1 : 2) : 0; door = garage ? 0 : fl / 2; } else if (use === USE.house) { if (fl > 10.5 && r() < .6) { garage = 1; door = (fl - 6.2) * (.45 + r() * .3); } else if (fl > 7.5 && r() < .4) { garage = 2; door = (fl - 4) * .55; } else door = fl * (.32 + r() * .36); } else if (use === USE.plant) { garage = fl > 7 ? 1 : 2; door = fl > 9 ? 1.6 : 0; } else door = fl / 2; }
  // a mapped driveway shows which wall the garage is on
  let GW = -1; if ((b.drive[0] || b.drive[1]) && (use === USE.house || use === USE.shed)) { let m = 1e9; rim.forEach(([x, y, l], i) => { if (l < 3) return; const p = rings[0][i], q = rings[0][(i + 1) % rings[0].length], t = clamp(((b.drive[0] - p[0]) * (q[0] - p[0]) + (b.drive[1] - p[1]) * (q[1] - p[1])) / (l * l), .1, .9), d = Math.hypot(p[0] + (q[0] - p[0]) * t - b.drive[0], p[1] + (q[1] - p[1]) * t - b.drive[1]) - Math.min(l, 6) * .15; if (d < m) { m = d; GW = i; } }); }
  if (GW >= 0) { const l = rim[GW][2]; if (GW === F) { if (use === USE.shed) door = 0; else if (fl < 7.5) GW = -1; else door = Math.min(door || fl * .35, fl - (fl > 10.5 ? 7.4 : 4.6)); if (GW >= 0) garage = use === USE.shed ? (fl > 5.8 ? 1 : 2) : fl > 10.5 ? 1 : 2; } else { if (garage && F >= 0 && use === USE.house) door = fl * (.32 + r() * .36); garage = 0; if (use === USE.shed) door = 0; } }
  const code = i => i === F && (garage || door) ? garage * 1000 + door : i === GW && GW !== F ? (rim[GW][2] > 6.8 ? 1000 : 2000) : 0;

  for (const e of outer) {
    const u = (p) => (p[0] - e.a[0]) * e.dx + (p[1] - e.a[1]) * e.dy, u0 = u(e.p), u1 = u(e.q), lo = b.g0 - 1, dc = e.ri ? 0 : code(e.i), fin = mat * 10 + use, ev = tall ? floors(Math.min(e.z0, e.z1) - b.gm) : eave, gA = b.gz[e.i] - b.gm, gB = b.gz[(e.i + 1) % rings[0].length] - b.gm, gr = s => e.ri ? 0 : Math.min(0, gA + (gB - gA) * clamp(s / e.l, 0, 1));
    for (const [w, z, s] of [[e.p, lo, u0], [e.q, lo, u1], [e.q, e.z1, u1], [e.p, lo, u0], [e.q, e.z1, u1], [e.p, e.z0, u0]]) put(w, z, s, z - b.gm, e.l, fin, ev, dc, PART.wall, wall, gr(s));
  }
  // outward offsets: mitred at corners, straight elsewhere
  const off = (e, p, d) => { const R = rings[e.ri], n = R.length, one = j => { const a = R[(j + n) % n], c = R[(j + 1 + n) % n], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [(c[1] - a[1]) / l, (a[0] - c[0]) / l]; }, n1 = one(e.i); let m = null; if (Math.hypot(p[0] - R[e.i][0], p[1] - R[e.i][1]) < .05) m = one(e.i - 1); else if (Math.hypot(p[0] - R[(e.i + 1) % n][0], p[1] - R[(e.i + 1) % n][1]) < .05) m = one(e.i + 1); if (!m) return [p[0] + n1[0] * d, p[1] + n1[1] * d]; const k = Math.max(.35, 1 + n1[0] * m[0] + n1[1] * m[1]); return [p[0] + (n1[0] + m[0]) / k * d, p[1] + (n1[1] + m[1]) / k * d]; };
  if (flat && A > 90) {                                                            // parapet with a cap
    const ph = use === USE.house ? .3 : .55 + .5 * r(), cap = wall.map(v => clamp(v * .8 + 40, 0, 235));
    for (const e of outer) { const a = off(e, e.p, .05), d = off(e, e.q, .05), a2 = off(e, e.p, -.3), d2 = off(e, e.q, -.3), t0 = e.z0 + ph, t1 = e.z1 + ph; quad(a, d, e.z0 - .12, e.z1 - .12, t1, t0, PART.trim, wall.map(v => v * .93)); poly([a, d, d2, a2], [t0, t1, t1, t0], PART.trim, cap); quad(d2, a2, e.z1, e.z0, t0, t1, PART.trim, wall.map(v => v * .8)); }
  } else {                                                                         // roof overhang with fascia and soffit
    const w = use === USE.shed ? .22 : use === USE.plant ? .25 : .42 + r() * .2, th = .17;
    for (const e of outer) { const a = off(e, e.p, w), d = off(e, e.q, w), za = Math.max(zAt(P[e.c.l], ...a), e.z0 - 1), zd = Math.max(zAt(P[e.c.l], ...d), e.z1 - 1); poly([e.p, a, d, e.q], [e.z0, za, zd, e.z1], PART.eave, roof); quad(a, d, za - th, zd - th, zd, za, PART.trim, trim); poly([e.q, d, a, e.p], [e.z1 - th, zd - th, za - th, e.z0 - th], PART.trim, trim.map(v => v * .9)); }
  }
  if (!flat && (use === USE.house || use === USE.flats)) {                           // gutters along level eaves, a downspout at some corners
    const w = .5, wt = trim.map(v => Math.min(240, v * 1.02));
    for (const e of outer) { if (e.ri || Math.abs(e.z0 - e.z1) > .06 || Math.hypot(P[e.c.l][0], P[e.c.l][1]) < .1) continue; const a = off(e, e.p, w), d = off(e, e.q, w), a2 = off(e, e.p, w + .11), d2 = off(e, e.q, w + .11), za = Math.max(zAt(P[e.c.l], ...a), e.z0 - 1) - .03, zd = Math.max(zAt(P[e.c.l], ...d), e.z1 - 1) - .03; quad(a2, d2, za - .12, zd - .12, zd, za, PART.trim, wt); poly([d2, a2, a, d], [zd - .12, za - .12, za - .12, zd - .12], PART.trim, wt);
      if (Math.hypot(e.p[0] - rings[0][e.i][0], e.p[1] - rings[0][e.i][1]) < .05 && e.l > 2.5) { const q = [e.p[0] + e.dx * .16 + e.dy * .05, e.p[1] + e.dy * .16 - e.dx * .05]; block(q[0], q[1], e.dx, e.dy, .045, .04, b.gz[e.i] + .1, e.z0 - .16, PART.trim, wt); } }
  }
  // doorstep and porch
  if (F >= 0 && door && use === USE.house) {
    const p = rings[0][F], q = rings[0][(F + 1) % rings[0].length], dx = (q[0] - p[0]) / fl, dy = (q[1] - p[1]) / fl, nx = dy, ny = -dx, at = (u, d) => [p[0] + dx * u + nx * d, p[1] + dy * u + ny * d], big = r() < .38 && !garage && fl > 6, w = big ? Math.min(fl / 2 - .4, 3.2) : .95, dp = big ? 1.9 : 1.15, c = big ? [fl / 2, 0] : [door, 0], m = at(c[0], dp / 2);
    block(m[0], m[1], dx, dy, w, dp / 2, b.g0 - .6, b.gm + .16, PART.trim, [168, 164, 156]);
    { const g = b.gz[F] + (b.gz[(F + 1) % rings[0].length] - b.gz[F]) * clamp(c[0] / fl, 0, 1), rise = b.gm + .16 - g, n = Math.min(12, Math.ceil(rise / .18) - 1), sw = Math.min(w, 1.1); if (rise > .24) for (let i = 0; i < n; i++) { const e = at(c[0], dp + .28 * (i + .5)); block(e[0], e[1], dx, dy, sw, .145, g - .5, b.gm + .16 - rise * (i + 1) / (n + 1), PART.trim, [158, 154, 146]); }
      if (rise > .24 && n > 2) for (const s of [-1, 1]) { const run = .28 * n, u = c[0] + s * (sw - .05), a = at(u, dp), e = at(u, dp + run), za = b.gm + 1.05, ze = g + 1.0; quad(a, e, za - .06, ze - .06, ze, za, PART.trim, trim); for (const [q, z] of [[a, za], [e, ze]]) block(q[0], q[1], dx, dy, .035, .035, z - 1.05, z, PART.trim, trim); } }
    if (zf > 2.75 && (big || r() < .55)) { const t = b.gm + Math.min(zf - .2, 2.75), k = at(c[0] - w - .12, 0), g = at(c[0] + w + .12, 0), k2 = at(c[0] - w - .12, dp + .2), g2 = at(c[0] + w + .12, dp + .2), dr = .32; poly([k, k2, g2, g], [t + dr, t, t, t + dr], PART.eave, roof); quad(k2, g2, t - .16, t - .16, t, t, PART.trim, trim); quad(k, k2, t - .16, t - .16, t, t + dr, PART.trim, trim); quad(g2, g, t - .16, t - .16, t + dr, t, PART.trim, trim); poly([g, g2, k2, k], [t - .16, t - .16, t - .16, t - .16], PART.trim, trim); for (const u of big ? [-w + .1, -w / 3, w / 3, w - .1] : [-w + .08, w - .08]) { const y = at(c[0] + u, dp); block(y[0], y[1], dx, dy, .065, .065, b.gm + .1, t - .1, PART.trim, trim); } }
  }
  // chimney near the ridge, or plant on a flat roof
  const spot = tries => { const q = rings[0], xs = q.map(p => p[0]), ys = q.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), out = []; for (let i = 0; i < tries; i++) { const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0); if (inside(x, y, rings) && edgeDist(x, y, rings) > (flat ? 2.2 : 1)) out.push([x, y, hz(cells.find(c => { for (let k = 0; k < c.p.length; k++) { const a = c.p[k], d = c.p[(k + 1) % c.p.length]; if ((d[0] - a[0]) * (y - a[1]) - (d[1] - a[1]) * (x - a[0]) < -1e-6) return false; } return true; })?.l ?? 0, x, y)]); } return out; }, c = Math.cos(ax), s = Math.sin(ax);
  const seen = b.top.filter(t => inside(t[0], t[1], rings));
  if (!flat && (use === USE.house || use === USE.flats)) for (const t of seen) block(t[0], t[1], c, s, clamp(t[4] / 2 + .2, .32, .7), .32, t[2] - t[3] - .7, t[2] + .08, PART.brick, mat === 1 ? wall : BRICK[b.seed * 5 | 0]);
  if (flat && use !== USE.house) for (const t of seen) block(t[0], t[1], c, s, clamp(t[4] / 2 + .3, .5, 4), clamp(t[4] / 3 + .25, .45, 2.6), t[2] - t[3] - .1, t[2], PART.metal, [172, 174, 172]);
  if (!seen.length && !(known && b.dense > 5) && !flat && use === USE.house && A > 80 && r() < .5) { const q = spot(14).sort((u, v) => v[2] - u[2])[0]; if (q) block(q[0], q[1], c, s, .42, .32, q[2] - .8, q[2] + 1.15, PART.brick, mat === 1 ? wall : BRICK[b.seed * 5 | 0]); }
  if (!seen.length && !(known && b.dense > 3) && flat && A > 260 && use !== USE.house) for (const q of spot(Math.min(9, 2 + A / 260 | 0))) block(q[0], q[1], c, s, .8 + r() * .7, .6 + r() * .5, q[2] - .2, q[2] + .9 + r() * .5, PART.metal, [172, 174, 172]);
  const out = new Float32Array(o); out.gm = b.gm; return out;
}

/** All buildings, grouped in 400 m tiles for culling. */
export function build(f) {
  const tiles = new Map(), ranges = []; let n = 0, bad = 0; for (let o = 0; o < f.length;) { const b = parse(f, o); o = b.next; let v; try { v = house(b); } catch (e) { bad++; if (bad < 4) console.warn('building skipped', e); continue; } const k = Math.floor(b.ce / 400) + ',' + Math.floor(b.cn / 400); tiles.has(k) ? tiles.get(k).push(v) : tiles.set(k, [v]); n += v.length; }
  const out = new Float32Array(n), chunks = []; let w = 0; for (const l of tiles.values()) { const a = w; for (const v of l) { out.set(v, w); if (v.length) ranges.push([w / STRIDE, v.length / STRIDE, v.gm]); w += v.length; } chunks.push([a / STRIDE, (w - a) / STRIDE]); } return { v: out, chunks, ranges, bad };
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = ({ data }) => { const r = build(data); self.postMessage(r, [r.v.buffer]); };
