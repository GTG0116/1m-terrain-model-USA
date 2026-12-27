// Worker: lidar points -> individual trees and roof surfaces. Same method as server/lidar.py.
import { ShapeUtils } from '../../vendor/three.core.js';
import Delaunator from '../../vendor/delaunator.mjs';
import { nearest, box, gauss, dilate, erode, sample, resize, inRings, pct } from './grid.js';

let seed = 3; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, bit = (...c) => { const m = new Uint8Array(128); c.forEach(i => m[i] = 1); return m; };
const NOT_TREE = bit(2, 6, 7, 9, 17, 18, 14, 15, 13), NOT_ROOF = bit(2, 7, 9, 18, 3, 4, 5, 14, 15);
let out; const say = (f, msg) => out.postMessage({ progress: [f, msg] });

class Frame {
  constructor(a) { Object.assign(this, a); }
  ground(e, n) { return sample(this.g, this.gw, this.gh, e / this.W * this.gw - .5, (1 - n / this.H) * this.gh - .5); }
}

/** Joins the point blocks, converts feet, removes datum offsets. Returns metres east/north and height above ground. */
function heights(fr, blocks) {
  const N = blocks.reduce((s, b) => s + b.n, 0), E = new Float32Array(N), Y = new Float32Array(N), h = new Float32Array(N), c = new Uint8Array(N); let o = 0;
  while (blocks.length) { const b = blocks.pop(); for (let i = 0; i < b.n; i++, o++) { E[o] = b.p[i * 3] / fr.k; Y[o] = b.p[i * 3 + 1] / fr.k; h[o] = b.p[i * 3 + 2]; c[o] = b.f[i]; } }
  let gr = 0; for (let i = 0; i < N; i++) if ((c[i] & 127) === 2) gr++;
  const zs = [], gs = []; let q = 0; const any = gr < 500, step = Math.max(17, (any ? N : gr) / 4e5 | 0);
  for (let i = 0; i < N; i++) if ((any || (c[i] & 127) === 2) && q++ % step === 0) { zs.push(h[i]); gs.push(fr.ground(E[i], Y[i])); }
  const rel = s => { const d = zs.map((z, i) => z * s - gs[i]), m = pct(d, .5); return pct(d.map(v => Math.abs(v - m)), .6); };
  const feet = Math.abs(pct(zs, .5) / Math.max(1e-3, pct(gs, .5)) - 3.28084) < .35 || rel(.3048) < .4 * rel(1), k = feet ? .3048006 : 1;
  let off = pct(zs.map((z, i) => z * k - gs[i]), .5); if (!(Math.abs(off) < 60)) off = 0;
  for (let i = 0; i < N; i++) h[i] = h[i] * k - off - fr.ground(E[i], Y[i]);
  return { E, Y, h, c, N };
}

function trees(fr, pt, sm, sw, sh, ndvi, bm, ever, ew, eh) {
  const cell = fr.W * fr.H > 6.5e6 ? .75 : .6, W = Math.ceil(fr.W / cell), H = Math.ceil(fr.H / cell), n = W * H, { E, Y, h, c, N } = pt;
  let chm = new Float32Array(n); const at = i => clamp((fr.H - Y[i]) / cell | 0, 0, H - 1) * W + clamp(E[i] / cell | 0, 0, W - 1);
  for (let i = 0; i < N; i++) if (h[i] > .4 && h[i] < 95 && !NOT_TREE[c[i] & 127]) { const k = at(i); if (h[i] > chm[k]) chm[k] = h[i]; }
  { const v = dilate(resize(ndvi, sw, sh, W, H), W, H, 5), b = resize(bm, sw, sh, W, H); for (let i = 0; i < n; i++) if (v[i] < .06 || b[i] > .3) chm[i] = 0; }
  { const l = box(Float32Array.from(chm, v => v > 1 ? 1 : 0), W, H, 3); for (let i = 0; i < n; i++) if (l[i] < .25) chm[i] = 0; }      // wires, birds, noise
  chm = erode(dilate(chm, W, H, 3), W, H, 3);                                                                                        // gaps between pulses
  const s = gauss(chm, W, H, 1), peak = new Uint8Array(n), BAND = [[.9, 4, .9], [4, 9, 1.4], [9, 16, 2], [16, 26, 2.6], [26, 99, 3.3]].map(([a, b, r]) => { const k = Math.max(1, Math.round(r / cell)), o = []; for (let y = -k; y <= k; y++) { const d = Math.round(k * Math.sqrt(1 - y * y / k / k)); for (let x = -d; x <= d; x++) if (x || y) o.push([x, y]); } o.sort((p, q) => p[0] ** 2 + p[1] ** 2 - q[0] ** 2 - q[1] ** 2); return [a, b, o]; });
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const v = s[i]; if (!(v > .9)) continue; const [, , o] = BAND.find(b => v <= b[1]) || BAND[4]; let ok = 1;
    for (const [a, b] of o) { const X = x + a, Z = y + b; if (X >= 0 && Z >= 0 && X < W && Z < H && s[Z * W + X] > v + 1e-6) { ok = 0; break; } } peak[i] = ok;
  }
  const pi = [], pj = []; { const st = []; for (let i = 0; i < n; i++) if (peak[i] === 1) { let a = 0, b = 0, m = 0; st.push(i); peak[i] = 2; while (st.length) { const q = st.pop(), x = q % W, y = q / W | 0; a += x; b += y; m++; if (x && peak[q - 1] === 1) { peak[q - 1] = 2; st.push(q - 1); } if (x < W - 1 && peak[q + 1] === 1) { peak[q + 1] = 2; st.push(q + 1); } if (y && peak[q - W] === 1) { peak[q - W] = 2; st.push(q - W); } if (y < H - 1 && peak[q + W] === 1) { peak[q + W] = 2; st.push(q + W); } } pi.push(Math.round(a / m)); pj.push(Math.round(b / m)); } }
  const P = pi.length; if (!P) return new Float32Array(0);
  const id = new Int32Array(n), sd = new Uint8Array(n), top = new Float32Array(P);
  for (let p = 0; p < P; p++) { const i = pj[p] * W + pi[p]; sd[i] = 1; id[i] = p + 1; let m = 0; for (let y = Math.max(0, pj[p] - 1); y <= Math.min(H - 1, pj[p] + 1); y++) for (let x = Math.max(0, pi[p] - 1); x <= Math.min(W - 1, pi[p] + 1); x++) m = Math.max(m, chm[y * W + x]); top[p] = m; }
  const own = new Int32Array(n), area = new Float32Array(P); { const { ix, d } = nearest(sd, W, H), far = (9 / cell) ** 2; for (let i = 0; i < n; i++) { if (d[i] >= far || chm[i] <= .5) continue; const p = id[ix[i]] - 1; if (chm[i] > .35 * top[p]) { own[i] = p + 1; area[p] += cell * cell; } } }
  // crown base: low percentile of the returns inside each crown
  const B = 40, hist = new Uint16Array(P * B), cnt = new Uint32Array(P); for (let i = 0; i < N; i++) if (h[i] > 1 && h[i] < 95) { const p = own[at(i)] - 1; if (p >= 0) { const b = p * B + clamp(h[i] / top[p] * B | 0, 0, B - 1); if (hist[b] < 65535) hist[b]++; cnt[p]++; } }
  const ch = [0, 1, 2, 3].map(k => box(Float32Array.from({ length: sw * sh }, (_, i) => sm[i * 4 + k]), sw, sh, 5)), look = (a, w, hh, e, y) => sample(a, w, hh, e / fr.W * w - .5, (1 - y / fr.H) * hh - .5);
  const nir = [], pos = []; for (let p = 0; p < P; p++) { const e = (pi[p] + .5) * cell, y = fr.H - (pj[p] + .5) * cell; pos.push([e, y]); nir.push(look(ch[3], sw, sh, e, y)); }
  const tall = nir.filter((_, p) => top[p] > 4), qs = tall.length > 50 ? [.2, .5, .8].map(q => pct(tall, q)) : null; let rows = [];
  for (let p = 0; p < P; p++) {
    if (!(top[p] > 1.1 && area[p] > .8)) continue; const [e, y] = pos[p], t = top[p], r = Math.min(Math.max(.45, Math.sqrt(area[p] / Math.PI) * 1.12), .5 * t + .8);
    let base = .2; if (cnt[p] > 8) { let a = 0, b = 0; const w = cnt[p] * .12; while (b < B - 1 && a + hist[p * B + b] < w) a += hist[p * B + b++]; base = (b + .5) / B; }
    let con = look(ever, ew, eh, e, y), sl = clamp((t / (2 * r) - 1.6) / 2.5, -.25, .35); if (qs) sl += clamp((qs[1] - nir[p]) / Math.max(12, qs[2] - qs[0]), -.6, .6) * .8; con = clamp(con + sl * (1 - Math.abs(2 * con - 1)), 0, 1);
    rows.push([e, y, t, r, base, con, look(ch[0], sw, sh, e, y), look(ch[1], sw, sh, e, y), look(ch[2], sw, sh, e, y)]);
  }
  if (rows.length > 420000) rows = rows.sort((a, b) => b[2] - a[2]).slice(0, 420000);
  const out = new Float32Array(rows.length * 9); rows.forEach((r, i) => out.set(r, i * 9)); return out;
}

/** No lidar: trees where the photo is green, dark and textured. Heights are estimates. */
function guess(fr, sm, W, H, ndvi, bm, ever, ew, eh) {
  const px = fr.W / W, n = W * H, lum = new Float32Array(n), gr = []; for (let i = 0; i < n; i++) { lum[i] = (sm[i * 4] + sm[i * 4 + 1] + sm[i * 4 + 2]) / 3; if (ndvi[i] > .1 && i % 7 === 0) gr.push(lum[i]); }
  if (!gr.length) return new Float32Array(0);
  const a = gauss(lum, W, H, 3 / px), tex = gauss(lum.map((v, i) => Math.abs(v - a[i])), W, H, 3 / px), sf = gauss(lum, W, H, 1.5 / px), cut = pct(gr, .45), ok = []; for (let i = 0; i < n; i++) if (ndvi[i] > .15 && sf[i] < cut && tex[i] > 5 && bm[i] < .2) ok.push(i);
  const m = Math.min(250000, ok.length * px * px / 30 | 0), o = new Float32Array(m * 9), c = [0, 1, 2].map(k => box(Float32Array.from({ length: n }, (_, i) => sm[i * 4 + k]), W, H, 5)), nor = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  for (let t = 0; t < m; t++) { const i = ok[rnd() * ok.length | 0], E = (i % W + rnd()) * px, N = fr.H - ((i / W | 0) + rnd()) * px, h = clamp(11 + 3.5 * nor(), 3, 24); o.set([E, N, h, h * (.2 + .12 * rnd()), .1 + .3 * rnd(), sample(ever, ew, eh, E / fr.W * ew - .5, (1 - N / fr.H) * eh - .5), c[0][i], c[1][i], c[2][i]], t * 9); }
  return o;
}

// ------------------------------------------------------------------ buildings
class KNN {
  constructor(x, y) {
    this.x = x; this.y = y; const n = x.length; let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < n; i++) { a = Math.min(a, x[i]); c = Math.max(c, x[i]); b = Math.min(b, y[i]); d = Math.max(d, y[i]); }
    this.a = a; this.b = b; this.s = Math.max(.05, Math.sqrt(Math.max(.01, (c - a) * (d - b)) * 3 / n)); this.w = Math.min(4000, (c - a) / this.s | 0) + 1; this.h = Math.min(4000, (d - b) / this.s | 0) + 1;
    this.st = new Int32Array(this.w * this.h + 1); const id = i => Math.min(this.h - 1, (y[i] - b) / this.s | 0) * this.w + Math.min(this.w - 1, (x[i] - a) / this.s | 0); for (let i = 0; i < n; i++) this.st[id(i) + 1]++; for (let i = 0; i < this.w * this.h; i++) this.st[i + 1] += this.st[i]; const p = this.st.slice(); this.o = new Int32Array(n); for (let i = 0; i < n; i++) this.o[p[id(i)]++] = i;
  }
  query(X, Y, k) {
    k = Math.min(k, this.x.length); const { s, w, h, st, o, x, y } = this, cx = clamp(Math.floor((X - this.a) / s), 0, w - 1), cy = clamp(Math.floor((Y - this.b) / s), 0, h - 1), I = [], Q = [], out = Math.max(0, this.a - X, X - this.a - w * s, this.b - Y, Y - this.b - h * s);
    for (let r = 0; r <= Math.max(w, h); r++) {
      if (I.length >= k && Q[k - 1] <= Math.max(0, (r - 1) * s - out) ** 2) break;
      for (let j = Math.max(0, cy - r); j <= Math.min(h - 1, cy + r); j++) { const edge = Math.abs(j - cy) === r; for (let i = Math.max(0, cx - r); i <= Math.min(w - 1, cx + r); i++) { if (!edge && Math.abs(i - cx) !== r) continue; for (let q = st[j * w + i]; q < st[j * w + i + 1]; q++) { const p = o[q], d = (x[p] - X) ** 2 + (y[p] - Y) ** 2; if (I.length === k && d >= Q[k - 1]) continue; let t = Math.min(I.length, k - 1); while (t > 0 && Q[t - 1] > d) { Q[t] = Q[t - 1]; I[t] = I[t - 1]; t--; } Q[t] = d; I[t] = p; } } }
    }
    return I;
  }
}
/** True where a point and its neighbours lie on one plane (roof) rather than scattered (foliage). */
function smooth(x, y, z, kn) {
  const o = new Uint8Array(x.length).fill(1); if (x.length < 27) return o;
  for (let i = 0; i < x.length; i++) {
    const q = kn.query(x[i], y[i], 9), k = q.length; let mx = 0, my = 0, mz = 0; for (const p of q) { mx += x[p]; my += y[p]; mz += z[p]; } mx /= k; my /= k; mz /= k;
    let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0; for (const p of q) { const X = x[p] - mx, Y = y[p] - my, Z = z[p] - mz; a += X * X; b += Y * Y; c += Z * Z; d += X * Y; e += X * Z; f += Y * Z; } a /= k; b /= k; c /= k; d /= k; e /= k; f /= k;
    const t = (a + b + c) / 3, p1 = d * d + e * e + f * f, p = Math.sqrt(((a - t) ** 2 + (b - t) ** 2 + (c - t) ** 2 + 2 * p1) / 6); if (p < 1e-9) continue;
    const A = (a - t) / p, B = (b - t) / p, C = (c - t) / p, D = d / p, E = e / p, F = f / p, r = clamp((A * (B * C - F * F) - D * (D * C - F * E) + E * (D * F - B * E)) / 2, -1, 1), l = t + 2 * p * Math.cos(Math.acos(r) / 3 + 2 * Math.PI / 3);
    if (Math.sqrt(Math.max(0, l)) >= .1) { o[i] = 0; continue; }
    const R = [[a - l, d, e], [d, b - l, f], [e, f, c - l]]; let best = 0, nz = 0; for (const [u, v] of [[0, 1], [0, 2], [1, 2]]) { const U = R[u], V = R[v], X = U[1] * V[2] - U[2] * V[1], Y = U[2] * V[0] - U[0] * V[2], Z = U[0] * V[1] - U[1] * V[0], m = X * X + Y * Y + Z * Z; if (m > best) { best = m; nz = Math.abs(Z) / Math.sqrt(m); } } if (nz <= .55) o[i] = 0;
  }
  return o;
}
function lsq(x, y, z, ix) {
  let n = ix.length, mx = 0, my = 0, mz = 0; for (const i of ix) { mx += x[i]; my += y[i]; mz += z[i]; } mx /= n; my /= n; mz /= n; let a = 0, b = 0, c = 0, d = 0, e = 0; for (const i of ix) { const X = x[i] - mx, Y = y[i] - my, Z = z[i] - mz; a += X * X; b += X * Y; c += Y * Y; d += X * Z; e += Y * Z; }
  const t = a * c - b * b; if (Math.abs(t) < 1e-9) return [0, 0, mz]; const p = (d * c - e * b) / t, q = (a * e - b * d) / t; return [p, q, mz - p * mx - q * my];
}
/** Greedy RANSAC: roof planes z = ax + by + c. */
function planesOf(x, y, z, kn, tol, most) {
  const n = x.length, lab = new Int8Array(n).fill(-1), P = [], need = Math.max(8, .05 * n); let left = Array.from({ length: n }, (_, i) => i);
  while (left.length >= need && P.length < most) {
    let best = null, bn = 0;
    for (let t = 0; t < 60; t++) {
      const i = left[rnd() * left.length | 0], q = kn.query(x[i], y[i], 20).filter(p => lab[p] < 0); if (q.length < 3) continue; const j = q[rnd() * q.length | 0], k = q[rnd() * q.length | 0];
      const X1 = x[j] - x[i], Y1 = y[j] - y[i], X2 = x[k] - x[i], Y2 = y[k] - y[i], det = X1 * Y2 - X2 * Y1; if (Math.abs(det) < .6) continue; const Z1 = z[j] - z[i], Z2 = z[k] - z[i], a = (Z1 * Y2 - Z2 * Y1) / det, b = (X1 * Z2 - X2 * Z1) / det; if (Math.hypot(a, b) >= 1.4) continue;
      const c = z[i] - a * x[i] - b * y[i]; let m = 0; for (const p of left) if (Math.abs(a * x[p] + b * y[p] + c - z[p]) < tol) m++; if (m > bn) { bn = m; best = [a, b, c]; }
    }
    if (!best || bn < need) break; let c = best, inl = left.filter(p => Math.abs(c[0] * x[p] + c[1] * y[p] + c[2] - z[p]) < tol);
    for (let r = 0; r < 2 && inl.length >= 4; r++) { c = lsq(x, y, z, inl); inl = left.filter(p => Math.abs(c[0] * x[p] + c[1] * y[p] + c[2] - z[p]) < tol * 1.3); }
    if (inl.length < need) break; for (const p of inl) lab[p] = P.length; P.push(c); left = left.filter(p => lab[p] < 0);
  }
  return { P, lab };
}
const area2 = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s; };
function simplify(r, tol) {                      // Douglas-Peucker on a closed ring
  const keep = new Uint8Array(r.length); let far = 0, fd = -1; for (let i = 0; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > fd) { fd = d; far = i; } } keep[0] = keep[far] = keep[r.length - 1] = 1;
  const st = [[0, far], [far, r.length - 1]]; while (st.length) { const [a, b] = st.pop(); if (b - a < 2) continue; let m = tol, k = -1; const X = r[b][0] - r[a][0], Y = r[b][1] - r[a][1], L = Math.hypot(X, Y) || 1e-9; for (let i = a + 1; i < b; i++) { const d = Math.abs((r[i][0] - r[a][0]) * Y - (r[i][1] - r[a][1]) * X) / L; if (d > m) { m = d; k = i; } } if (k > 0) { keep[k] = 1; st.push([a, k], [k, b]); } }
  return r.filter((_, i) => keep[i]);
}
const edge = (x, y, rings) => { let m = Infinity; for (const r of rings) for (let i = 0; i < r.length - 1; i++) { const X = r[i + 1][0] - r[i][0], Y = r[i + 1][1] - r[i][1], t = clamp(((x - r[i][0]) * X + (y - r[i][1]) * Y) / (X * X + Y * Y || 1e-9), 0, 1), d = (x - r[i][0] - t * X) ** 2 + (y - r[i][1] - t * Y) ** 2; if (d < m) m = d; } return Math.sqrt(m); };
const densify = (r, step) => { const o = []; for (let i = 0; i < r.length - 1; i++) { const n = Math.max(1, Math.ceil(Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]) / step)); for (let k = 0; k < n; k++) o.push([r[i][0] + (r[i + 1][0] - r[i][0]) * k / n, r[i][1] + (r[i + 1][1] - r[i][1]) * k / n]); } return o; };

function buildings(fr, fps, pt) {
  const st = { total: 0, lidar: 0 }, out = [], G = 8, gw = (fr.W / G | 0) + 1, gh = (fr.H / G | 0) + 1; let start, ord;
  if (pt) {
    const { E, Y, h, c, N } = pt, want = new Uint8Array(gw * gh); for (const f of fps) { let a = Infinity, b = Infinity, x = -Infinity, y = -Infinity; for (const [p, q] of f.rings[0]) { a = Math.min(a, p); x = Math.max(x, p); b = Math.min(b, q); y = Math.max(y, q); } for (let j = Math.max(0, b / G | 0); j <= Math.min(gh - 1, y / G | 0); j++) for (let i = Math.max(0, a / G | 0); i <= Math.min(gw - 1, x / G | 0); i++) want[j * gw + i] = 1; }
    const id = i => { const k = clamp(Y[i] / G | 0, 0, gh - 1) * gw + clamp(E[i] / G | 0, 0, gw - 1); return want[k] && h[i] > 1.6 && h[i] < 420 && !NOT_ROOF[c[i] & 127] ? k : -1; }; start = new Int32Array(gw * gh + 1); for (let i = 0; i < N; i++) { const k = id(i); if (k >= 0) start[k + 1]++; } for (let i = 0; i < gw * gh; i++) start[i + 1] += start[i]; ord = new Int32Array(start[gw * gh]); const p = start.slice(); for (let i = 0; i < N; i++) { const k = id(i); if (k >= 0) ord[p[k]++] = i; }
  }
  fps.forEach((f, bi) => {
    if (bi % 100 === 0) say(.82 + .17 * bi / fps.length, `Modelling building ${bi.toLocaleString()} of ${fps.length.toLocaleString()}`);
    const rings = f.rings.map(r => simplify(r, .15)).filter((r, i) => r.length > 3 || !i); if (rings[0].length < 4) return;
    const area = Math.abs(area2(rings[0]) / 2) - rings.slice(1).reduce((s, r) => s + Math.abs(area2(r) / 2), 0); if (area < 9) return;
    let ce = 0, cn = 0; { const r = rings[0], [ox, oy] = r[0]; let s = 0; for (let i = 0; i < r.length - 1; i++) { const a = r[i][0] - ox, b = r[i][1] - oy, c = r[i + 1][0] - ox, d = r[i + 1][1] - oy, k = a * d - c * b; s += k; ce += (a + c) * k; cn += (b + d) * k; } ce = ox + ce / (3 * s); cn = oy + cn / (3 * s); } if (!(ce > 2 && cn > 2 && ce < fr.W - 2 && cn < fr.H - 2)) return;
    const gz = rings.flat().map(p => fr.ground(p[0], p[1])), g0 = Math.min(...gz), gm = pct(gz, .5), xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]), bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let P = null, lab, zc = null, x, y, z, kn;
    if (pt) {
      let q = []; for (let j = Math.max(0, bb[1] / G | 0); j <= Math.min(gh - 1, bb[3] / G | 0); j++) for (let i = start[j * gw + Math.max(0, bb[0] / G | 0)], e = start[j * gw + Math.min(gw - 1, bb[2] / G | 0) + 1]; i < e; i++) { const p = ord[i], X = pt.E[p], Y = pt.Y[p]; if (X > bb[0] && X < bb[2] && Y > bb[1] && Y < bb[3] && inRings(X, Y, rings) && edge(X, Y, rings) > .25) q.push(p); }
      const roof = q.filter(p => (pt.c[p] & 127) === 6); if (roof.length > Math.max(12, .3 * q.length)) q = roof;                       // classified roof returns exclude overhanging trees
      const solid = q.filter(p => pt.c[p] & 128); if (solid.length > Math.max(12, .3 * q.length)) q = solid;                               // roofs reflect once, foliage several times
      if (q.length > 4000) { const k = q.length / 4000; q = Array.from({ length: 4000 }, (_, i) => q[(i + rnd()) * k | 0]); }
      if (q.length >= Math.max(10, .12 * area)) {
        let zz = q.map(p => pt.h[p] + fr.ground(pt.E[p], pt.Y[p])); const hi = pct(zz, .98); q = q.filter((_, i) => zz[i] < hi + 3 && zz[i] > g0 + 1.8); zz = zz.filter(v => v < hi + 3 && v > g0 + 1.8); x = Float32Array.from(q, p => pt.E[p] - ce); y = Float32Array.from(q, p => pt.Y[p] - cn); z = Float32Array.from(zz);
        if (x.length) { kn = new KNN(x, y); const s = smooth(x, y, z, kn), m = s.reduce((a, b) => a + b, 0); if (m < x.length && m > Math.max(10, .25 * x.length)) { x = x.filter((_, i) => s[i]); y = y.filter((_, i) => s[i]); z = z.filter((_, i) => s[i]); kn = new KNN(x, y); } }
        if (x.length >= 10) { const r = planesOf(x, y, z, kn, area < 900 ? .22 : .3, area < 600 ? 6 : 10); lab = r.lab; if (r.P.length) P = r.P; else zc = pct(z, .5); }
      } else if (!q.length && area > 40) return;                      // footprint without a structure at the lidar date
    }
    st.total++; if (P || zc !== null) st.lidar++; const sd = rnd(), flat = !P || P.length === 1;
    if (!P) { zc ??= gm + (f.height > 2 ? f.height : f.levels ? f.levels * 3.1 : area < 260 ? 4.2 : 6.5); P = [[0, 0, zc]]; }
    let res = rings.map(r => r.slice(0, -1)), V, Z, T;
    if (flat) { V = res.flat(); Z = V.map(p => P[0][0] * (p[0] - ce) + P[0][1] * (p[1] - cn) + P[0][2]); const c = res.map(r => r.map(p => ({ x: p[0], y: p[1], equals(o) { return o.x === this.x && o.y === this.y; } }))); T = ShapeUtils.triangulateShape(c[0], c.slice(1)).flat(); }
    else {
      const step = clamp(Math.sqrt(area / 90), 1.15, 4.5); res = rings.map(r => densify(r, step)); V = res.flat(); for (let v = bb[1] + step / 2; v < bb[3]; v += step) for (let u = bb[0] + step / 2; u < bb[2]; u += step) if (inRings(u, v, rings) && edge(u, v, rings) > .4 * step) V.push([u, v]);
      const ok = []; lab.forEach((l, i) => l >= 0 && ok.push(i)); const X = Float32Array.from(ok, i => x[i]), Y = Float32Array.from(ok, i => y[i]), k2 = new KNN(X, Y); let lo = Infinity, hi = -Infinity; for (const v of z) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      Z = V.map(([u, v]) => { u -= ce; v -= cn; const q = k2.query(u, v, 9).map(i => ok[i]), ref = pct(q.map(i => z[i]), .5), vote = {}; for (const i of q) vote[lab[i]] = (vote[lab[i]] || 0) + 1; let best = Infinity, r = 0; for (const l in vote) { const p = P[l], c = p[0] * u + p[1] * v + p[2], s = Math.abs(c - ref) - .06 * vote[l]; if (s < best) { best = s; r = c; } } return clamp(r, lo - .5, hi + .6); });
      const d = new Delaunator(Float64Array.from(V.flat())).triangles; T = []; for (let i = 0; i < d.length; i += 3) { const a = V[d[i]], b = V[d[i + 1]], c = V[d[i + 2]]; if (inRings((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, rings)) T.push(d[i], d[i + 1], d[i + 2]); }
    }
    Z = Z.map(v => Math.max(v, g0 + 1.9)); const rim = res.reduce((s, r) => s + r.length, 0), wall = Z.slice(0, rim); let eave = pct(wall, .3) - gm;
    let kind = (f.use === 'com' || area > 650 || eave > 11) && !(f.use === 'res' && area < 500) ? 1 : 0; if (area < 45 && eave < 4) kind = 2; if (kind === 1) eave = pct(wall, .85) - gm; kind += 10 * Math.floor(Math.max(0, eave) * 10);   // eave height travels with the wall type
    const o = new Float32Array((T.length + rim * 6) * 7); let w = 0; const put = (p, h, u, v) => { o[w++] = p[0]; o[w++] = p[1]; o[w++] = h; o[w++] = u; o[w++] = v; o[w++] = kind; o[w++] = sd; };
    for (let i = 0; i < T.length; i += 3) { let [a, b, c] = [T[i], T[i + 1], T[i + 2]]; if ((V[b][0] - V[a][0]) * (V[c][1] - V[a][1]) - (V[b][1] - V[a][1]) * (V[c][0] - V[a][0]) < 0) [a, c] = [c, a]; for (const q of [a, b, c]) put(V[q], Z[q], 0, -1); }
    let s = 0; res.forEach((r, ri) => {
      let zt = Z.slice(s, s + r.length); s += r.length; if ((area2(r) < 0) === (ri === 0)) { r = [...r].reverse(); zt = zt.reverse(); } let u = 0; const lo = g0 - 1, vv = h => h - gm + 1000;      // outer rings counter-clockwise, holes clockwise: walls face out
      for (let i = 0; i < r.length; i++) { const j = (i + 1) % r.length, a = r[i], b = r[j], u1 = u + Math.hypot(b[0] - a[0], b[1] - a[1]); put(a, lo, u, vv(lo)); put(b, lo, u1, vv(lo)); put(b, zt[j], u1, vv(zt[j])); put(a, lo, u, vv(lo)); put(b, zt[j], u1, vv(zt[j])); put(a, zt[i], u, vv(zt[i])); u = u1; }
    });
    out.push(o);
  });
  return { out, st };
}

const answer = ({ data: a }) => {
  try {
    const fr = new Frame(a), sm = a.sm, n = a.sw * a.sh, nd = new Float32Array(n); for (let i = 0; i < n; i++) nd[i] = (sm[i * 4 + 3] - sm[i * 4]) / Math.max(1, sm[i * 4 + 3] + sm[i * 4]);
    const bm = dilate(a.bm, a.sw, a.sh, 3); let pt = null; if (a.pts) { say(.72, 'Measuring heights above ground'); pt = heights(fr, a.pts); }
    say(.75, 'Finding individual trees'); const T = pt ? trees(fr, pt, sm, a.sw, a.sh, nd, bm, a.ever, a.ew, a.eh) : guess(fr, sm, a.sw, a.sh, nd, bm, a.ever, a.ew, a.eh), { out: list, st } = buildings(fr, a.fps, pt);
    const gr = new Map(); for (const t of list) { const k = `${Math.floor(t[0] / 400)},${Math.floor(t[1] / 400)}`; gr.has(k) ? gr.get(k).push(t) : gr.set(k, [t]); }
    const verts = list.reduce((s, t) => s + t.length / 7, 0), chunks = []; let v = 0; for (const l of gr.values()) { const c = l.reduce((s, t) => s + t.length / 7, 0); chunks.push([v, c]); v += c; }
    let j = new TextEncoder().encode(JSON.stringify({ trees: T.length / 9, verts, chunks, buildings: st.total, buildings_lidar: st.lidar, notes: a.notes, lidar: a.src })); j = new Uint8Array([...j, ...new Array(-(j.length + 4) & 3).fill(32)]);
    const buf = new ArrayBuffer(4 + j.length + T.length * 4 + verts * 28); new DataView(buf).setUint32(0, j.length, true); new Uint8Array(buf, 4).set(j); let o = 4 + j.length; new Float32Array(buf, o, T.length).set(T); o += T.length * 4; for (const l of gr.values()) for (const t of l) { new Float32Array(buf, o, t.length).set(t); o += t.length * 4; }
    out.postMessage({ done: buf }, [buf]);
  } catch (e) { out.postMessage({ error: String(e?.stack || e) }); }
};
self.onmessage = ({ data: { port } }) => { out = port; port.onmessage = answer; };
