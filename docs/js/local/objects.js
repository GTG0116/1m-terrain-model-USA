// Worker: lidar points -> individual trees and roof planes. Same method as server/lidar.py.
import { nearest, box, gauss, dilate, erode, sample, resize, inRings, pct } from './grid.js';
import { uprights, streetscape } from './street.js';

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

/** Chance that each tree is dead: oddly thin for its type and height, and no live foliage in the summer photo. See server/lidar.py. */
function deadChance(q) {
  const { P, top, rad, con, gap, green, seen, lum, clear, wild } = q, out = new Float32Array(P), all = Array.from({ length: P }, (_, i) => i), tall = all.filter(i => top[i] > 5); if (!tall.length) return { out, judged: [false, false] };
  const wide = Math.max(1.25, .52 * pct(tall.map(i => rad[i]), .5)), ok = tall.filter(i => seen[i] >= 12 && rad[i] > wide); if (ok.length < 20) return { out, judged: [false, false] };      // narrower than that is a lamp post or utility pole
  const kind = i => con[i] > .5 ? 1 : 0, judged = [0, 1].map(t => { const g = ok.filter(i => kind(i) === t); return g.length >= 20 && (t === 1 || pct(g.map(i => green[i]), .5) > .24); });
  const band = i => (top[i] < 9 ? 0 : top[i] < 15 ? 1 : top[i] < 23 ? 2 : 3) + 4 * kind(i), F = [[i => gap[i], 1, .06], [i => rad[i] / top[i], -1, .03], [i => green[i], -1, .05]], st = [];
  for (let b = 0; b < 8; b++) { let g = ok.filter(i => band(i) === b); if (g.length < 40) g = ok.filter(i => kind(i) === (b > 3 ? 1 : 0)); if (g.length < 40) g = ok; st[b] = F.map(([f, , lo]) => { const v = g.map(f), m = pct(v, .5); return [m, Math.max(lo, 1.4826 * pct(v.map(x => Math.abs(x - m)), .5))]; }); }
  const dim = .7 * pct(ok.map(i => lum[i]), .5);
  for (const i of ok) {
    if (!clear[i] || lum[i] < dim || !judged[kind(i)] || kind(i) && !judged[0] && !(wild[i] > .6)) continue; const z = F.map(([f, s], k) => s * (f(i) - st[band(i)][k][0]) / st[band(i)][k][1]); let thin = clamp(z[0], -1.5, 3) + .6 * clamp(z[1], -1.5, 2.5), brown = .5 * clamp(z[2], -2, 4) + clamp((.16 - green[i]) / .07, -3, 2);
    if (con[i] > .5 && wild[i] > .6) { thin = Math.max(thin, (gap[i] - .3) / .05); brown = Math.max(brown, (.24 - green[i]) / .06); }                 // living evergreens are never this open or this grey
    if (thin >= .8 && brown >= .3) out[i] = 1 / (1 + Math.exp(-1.5 * (Math.min(thin, 2.5) + Math.min(brown, 2.5) - 2.6)));
  }
  return { out, judged };
}

function trees(fr, pt, sm, sw, sh, ndvi, bm, ever, ew, eh, info, up) {
  const cell = fr.W * fr.H > 6.5e6 ? .75 : .6, W = Math.ceil(fr.W / cell), H = Math.ceil(fr.H / cell), n = W * H, { E, Y, h, c, N } = pt;
  let chm = new Float32Array(n); const at = i => clamp((fr.H - Y[i]) / cell | 0, 0, H - 1) * W + clamp(E[i] / cell | 0, 0, W - 1);
  for (let i = 0; i < N; i++) if (h[i] > .4 && h[i] < 95 && !NOT_TREE[c[i] & 127]) { const k = at(i); if (h[i] > chm[k]) chm[k] = h[i]; }
  { const v = dilate(resize(ndvi, sw, sh, W, H), W, H, 5), b = resize(bm, sw, sh, W, H), m = new Float32Array(n), a = new Float32Array(n); for (let i = 0; i < N; i++) if (h[i] > 4 && h[i] < 95 && !NOT_TREE[c[i] & 127]) { const k = at(i); a[k]++; if (!(c[i] & 128)) m[k]++; }
    const M = box(m, W, H, 5), A = box(a, W, H, 5); for (let i = 0; i < n; i++) if (v[i] < .06 && !(chm[i] > 4 && chm[i] < 45 && M[i] > .6 * Math.max(A[i], .12)) || b[i] > .3) chm[i] = 0; }     // dead trees are not green, so tall spots that split pulses stay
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
  // share of pulses that pass through each crown, and how green it is in the photo
  const seen = new Uint32Array(P), low = new Uint32Array(P), green = new Float32Array(P); for (let i = 0; i < N; i++) if (h[i] > -3 && h[i] < 95 && (c[i] & 127) !== 7 && (c[i] & 127) !== 18) { const p = own[at(i)] - 1; if (p >= 0) { seen[p]++; if (h[i] < Math.max(1, .2 * top[p])) low[p]++; } }
  { const v = resize(ndvi, sw, sh, W, H); for (let i = 0; i < n; i++) if (own[i]) green[own[i] - 1] += v[i]; for (let p = 0; p < P; p++) green[p] /= Math.max(1, area[p] / cell / cell); }
  const ch = [0, 1, 2, 3].map(k => box(Float32Array.from({ length: sw * sh }, (_, i) => sm[i * 4 + k]), sw, sh, 5)), look = (a, w, hh, e, y) => sample(a, w, hh, e / fr.W * w - .5, (1 - y / fr.H) * hh - .5);
  const nir = [], pos = []; for (let p = 0; p < P; p++) { const e = (pi[p] + .5) * cell, y = fr.H - (pj[p] + .5) * cell; pos.push([e, y]); nir.push(look(ch[3], sw, sh, e, y)); }
  const tall = nir.filter((_, p) => top[p] > 4), qs = tall.length > 50 ? [.2, .5, .8].map(q => pct(tall, q)) : null; let rows = [], q = { P, top, rad: new Float32Array(P), con: new Float32Array(P), gap: Float32Array.from(seen, (s, p) => low[p] / Math.max(1, s)), green, seen, lum: new Float32Array(P), clear: new Uint8Array(P), wild: new Float32Array(P) }, k = Math.max(1, Math.round(1.8 / fr.W * sw)), nb = dilate(bm, sw, sh, 2 * k + 1);
  const posts = new Map(); up.list.forEach(u => { const k = (u.p[0] >> 2) * 8192 + (u.p[1] >> 2); posts.has(k) ? posts.get(k).push(u) : posts.set(k, [u]); });
  const isPost = (e, y, t, r) => { if (r > (t > 25 ? 3.4 : 1.7)) return false; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const u of posts.get(((e >> 2) + i) * 8192 + (y >> 2) + j) || []) if (Math.hypot(u.p[0] - e, u.p[1] - y) < 2) return true; return false; };
  for (let p = 0; p < P; p++) {
    const [e, y] = pos[p], t = top[p], r = Math.min(Math.max(.45, Math.sqrt(area[p] / Math.PI) * 1.12), .5 * t + .8);
    let base = .2; if (cnt[p] > 8) { let a = 0, b = 0; const w = cnt[p] * .12; while (b < B - 1 && a + hist[p * B + b] < w) a += hist[p * B + b++]; base = (b + .5) / B; }
    let con = look(ever, ew, eh, e, y), sl = clamp((t / (2 * r) - 1.6) / 2.5, -.25, .35); if (qs) sl += clamp((qs[1] - nir[p]) / Math.max(12, qs[2] - qs[0]), -.6, .6) * .8; con = clamp(con + sl * (1 - Math.abs(2 * con - 1)), 0, 1);
    const rgb = [0, 1, 2].map(k => look(ch[k], sw, sh, e, y)); q.rad[p] = r; q.con[p] = con; q.lum[p] = (rgb[0] + rgb[1] + rgb[2]) / 3; q.clear[p] = look(nb, sw, sh, e, y) < .3; q.wild[p] = look(ever, ew, eh, e, y);
    if (!(t > 1.1 && area[p] > .8) || t > 4 && r < 1.25 && green[p] < .1 || t > 25 && r < .13 * t && !q.clear[p] || t > 12 && r < .075 * t || t > 5 && r < .11 * t && green[p] < .2 || isPost(e, y, t, r)) continue;      // specks; lamp posts, utility poles, roof corners; echoes from the sides of tall buildings
    rows.push([e, y, t, r, base, con, ...rgb, p]);
  }
  const { out: dead, judged } = deadChance(q); info.judged = judged;
  { const C = new Map(), key = (i, j) => i * 4096 + j, wood = p => q.con[p] > .5 && q.wild[p] > .6 && top[p] > 4; for (let p = 0; p < P; p++) if (wood(p)) { const k = key(pos[p][0] / 20 | 0, pos[p][1] / 20 | 0), v = C.get(k) || [0, 0]; v[0]++; v[1] += dead[p] > .5; C.set(k, v); }      // thin evergreens in a mostly dead stand
    for (let p = 0; p < P; p++) if (wood(p) && q.gap[p] > .3 && dead[p] < .6) { let a = 0, b = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const v = C.get(key((pos[p][0] / 20 | 0) + i, (pos[p][1] / 20 | 0) + j)); if (v) { a += v[0]; b += v[1]; } } if (b / Math.max(8, a) > .3) dead[p] = .6; } }
  rows.forEach(r => r[9] = dead[r[9]]);
  if (rows.length > 420000) rows = rows.sort((a, b) => b[2] - a[2]).slice(0, 420000);
  const out = new Float32Array(rows.length * 10); rows.forEach((r, i) => out.set(r, i * 10)); return out;
}

/** No lidar: trees where the photo is green, dark and textured. Heights are estimates. */
function guess(fr, sm, W, H, ndvi, bm, ever, ew, eh) {
  const px = fr.W / W, n = W * H, lum = new Float32Array(n), gr = []; for (let i = 0; i < n; i++) { lum[i] = (sm[i * 4] + sm[i * 4 + 1] + sm[i * 4 + 2]) / 3; if (ndvi[i] > .1 && i % 7 === 0) gr.push(lum[i]); }
  if (!gr.length) return new Float32Array(0);
  const a = gauss(lum, W, H, 3 / px), tex = gauss(lum.map((v, i) => Math.abs(v - a[i])), W, H, 3 / px), sf = gauss(lum, W, H, 1.5 / px), cut = pct(gr, .45), ok = []; for (let i = 0; i < n; i++) if (ndvi[i] > .15 && sf[i] < cut && tex[i] > 5 && bm[i] < .2) ok.push(i);
  const m = Math.min(250000, ok.length * px * px / 30 | 0), o = new Float32Array(m * 10), c = [0, 1, 2].map(k => box(Float32Array.from({ length: n }, (_, i) => sm[i * 4 + k]), W, H, 5)), nor = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  for (let t = 0; t < m; t++) { const i = ok[rnd() * ok.length | 0], E = (i % W + rnd()) * px, N = fr.H - ((i / W | 0) + rnd()) * px, h = clamp(11 + 3.5 * nor(), 3, 24); o.set([E, N, h, h * (.2 + .12 * rnd()), .1 + .3 * rnd(), sample(ever, ew, eh, E / fr.W * ew - .5, (1 - N / fr.H) * eh - .5), c[0][i], c[1][i], c[2][i], 0], t * 10); }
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
/** Typical sunlit roof colour from the photo, ignoring overhanging leaves and shade. */
function roofColor(px) { const c = px.filter(v => (v[3] - v[0]) / Math.max(1, v[3] + v[0]) < .14); if (c.length < 5) return [-1, -1, -1]; const l = c.map(v => v[0] + v[1] + v[2]), a = pct(l, .45), b = pct(l, .88), k = c.filter((_, i) => l[i] >= a && l[i] <= b); return [0, 1, 2].map(q => k.reduce((s, v) => s + v[q], 0) / Math.max(1, k.length)); }

/** Things standing on a roof: chimneys on pitched roofs, equipment on flat ones. Compact groups of returns above every nearby plane. */
function onRoof(pts, P, lab, flat) {
  const hi = []; for (const p of pts) { let z = -Infinity, near = false; for (let i = 0; i < P.length; i++) { const v = P[i][0] * p[0] + P[i][1] * p[1] + P[i][2]; if (Math.abs(v - p[2]) < .35) near = true; if (v < p[2] + .35 && v > z) z = v; } if (!near && p[2] - z > (flat ? .6 : .45) && p[2] - z < (flat ? 5 : 3)) hi.push([...p, p[2] - z]); }
  const out = [], done = new Uint8Array(hi.length), R = flat ? 1.3 : .95; if (hi.length > 1500) return out;
  for (let i = 0; i < hi.length; i++) { if (done[i]) continue; const g = [i]; done[i] = 1; for (let k = 0; k < g.length; k++) for (let j = 0; j < hi.length; j++) if (!done[j] && Math.hypot(hi[j][0] - hi[g[k]][0], hi[j][1] - hi[g[k]][1]) < R) { done[j] = 1; g.push(j); }
    if (g.length < 2) continue; const q = g.map(j => hi[j]), x0 = Math.min(...q.map(v => v[0])), x1 = Math.max(...q.map(v => v[0])), y0 = Math.min(...q.map(v => v[1])), y1 = Math.max(...q.map(v => v[1])), w = Math.max(x1 - x0, y1 - y0), up = pct(q.map(v => v[3]), .85), dz = pct(q.map(v => v[2]), .9) - pct(q.map(v => v[2]), .1);
    if (w > (flat ? 9 : 2) || dz > (flat ? 1.6 : 1.1)) continue; out.push([(x0 + x1) / 2, (y0 + y1) / 2, pct(q.map(v => v[2]), .85), up, w, g.length]); }
  return out.sort((a, b) => b[5] - a[5]).slice(0, flat ? 24 : 2);
}
/** Aerial photos are often overexposed. Scales roof brightness so a typical house roof reads as shingle, keeping the differences between roofs. */
function balance(list, mapped) {
  const L = [[], []], kind = t => { let o = 22, m = 0; for (let k = 0; k < t[19]; k++) o += 1 + 2 * t[o]; for (let k = 0; k < t[20]; k++) m = Math.max(m, Math.hypot(t[o + k * 3], t[o + k * 3 + 1])); return t[20] ? m > .1 ? 0 : 1 : t[6] === 0 ? 0 : 1; }, l = t => (t[14] + t[15] + t[16]) / 3, photo = t => t[14] >= 0 && !mapped.has(t);
  const ks = list.map(kind); list.forEach((t, i) => photo(t) && L[ks[i]].push(l(t))); const g = L.map((v, i) => v.length > 4 ? Math.min(1, [108, 158][i] / pct(v, .5)) : i ? .9 : .75); list.forEach((t, i) => { if (photo(t)) for (let c = 14; c < 17; c++) t[c] *= g[ks[i]]; });
}
/** Local building habits: 0 mixed North-east, 1 Midwest, 2 South-east, 3 Texas and Oklahoma, 4 Florida and Gulf, 5 South-west and California, 6 North-west and mountains. */
const region = (lat, lng) => lat < 31 && lng > -94 ? 4 : lng < -103 ? lat < 38.5 ? 5 : 6 : lat < 37 ? lng < -91 ? 3 : 2 : lng < -80.5 ? 1 : 0;

/** Compact building records for scene/houses.js: numbers, rings, planes, samples, then ground height at each corner, things on the roof, region and driveway end. */
function buildings(fr, fps, pt, sm, sw, sh, roads, drives) {
  const st = { total: 0, lidar: 0 }, mapped = new Set(), out = [], G = 8, gw = (fr.W / G | 0) + 1, gh = (fr.H / G | 0) + 1; let start, ord;
  if (pt) {
    const { E, Y, h, c, N } = pt, want = new Uint8Array(gw * gh); for (const f of fps) { let a = Infinity, b = Infinity, x = -Infinity, y = -Infinity; for (const [p, q] of f.rings[0]) { a = Math.min(a, p); x = Math.max(x, p); b = Math.min(b, q); y = Math.max(y, q); } for (let j = Math.max(0, b / G | 0); j <= Math.min(gh - 1, y / G | 0); j++) for (let i = Math.max(0, a / G | 0); i <= Math.min(gw - 1, x / G | 0); i++) want[j * gw + i] = 1; }
    const id = i => { const k = clamp(Y[i] / G | 0, 0, gh - 1) * gw + clamp(E[i] / G | 0, 0, gw - 1); return want[k] && h[i] > 1.6 && h[i] < 420 && !NOT_ROOF[c[i] & 127] ? k : -1; }; start = new Int32Array(gw * gh + 1); for (let i = 0; i < N; i++) { const k = id(i); if (k >= 0) start[k + 1]++; } for (let i = 0; i < gw * gh; i++) start[i + 1] += start[i]; ord = new Int32Array(start[gw * gh]); const p = start.slice(); for (let i = 0; i < N; i++) { const k = id(i); if (k >= 0) ord[p[k]++] = i; }
  }
  const paved = (() => { const l = []; for (let i = 0; i < sw * sh; i += 53) l.push(sm[i * 4] + sm[i * 4 + 1] + sm[i * 4 + 2]); return pct(l, .5); })();
  fps.forEach((f, bi) => {
    if (bi % 100 === 0) say(.82 + .17 * bi / fps.length, `Modelling building ${bi.toLocaleString()} of ${fps.length.toLocaleString()}`);
    const rings = f.rings.map(r => simplify(r, .15)).filter((r, i) => r.length > 3 || !i); if (rings[0].length < 4) return;
    const area = Math.abs(area2(rings[0]) / 2) - rings.slice(1).reduce((s, r) => s + Math.abs(area2(r) / 2), 0); if (area < 9) return;
    let ce = 0, cn = 0; { const r = rings[0], [ox, oy] = r[0]; let s = 0; for (let i = 0; i < r.length - 1; i++) { const a = r[i][0] - ox, b = r[i][1] - oy, c = r[i + 1][0] - ox, d = r[i + 1][1] - oy, k = a * d - c * b; s += k; ce += (a + c) * k; cn += (b + d) * k; } ce = ox + ce / (3 * s); cn = oy + cn / (3 * s); } if (!(ce > 2 && cn > 2 && ce < fr.W - 2 && cn < fr.H - 2)) return;
    const gz = rings.flat().map(p => fr.ground(p[0], p[1])), g0 = Math.min(...gz), gm = pct(gz, .5), xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]), bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let P = null, lab, zc = null, x, y, z, kn, raw = [], dense = 0;
    if (pt) {
      let q = []; for (let j = Math.max(0, bb[1] / G | 0); j <= Math.min(gh - 1, bb[3] / G | 0); j++) for (let i = start[j * gw + Math.max(0, bb[0] / G | 0)], e = start[j * gw + Math.min(gw - 1, bb[2] / G | 0) + 1]; i < e; i++) { const p = ord[i], X = pt.E[p], Y = pt.Y[p]; if (X > bb[0] && X < bb[2] && Y > bb[1] && Y < bb[3] && inRings(X, Y, rings) && edge(X, Y, rings) > .25) q.push(p); }
      raw = q; dense = q.length / area; const roof = q.filter(p => (pt.c[p] & 127) === 6); if (roof.length > Math.max(12, .3 * q.length)) q = roof;                       // classified roof returns exclude overhanging trees
      const solid = q.filter(p => pt.c[p] & 128); if (solid.length > Math.max(12, .3 * q.length)) q = solid;                               // roofs reflect once, foliage several times
      if (q.length > 4000) { const k = q.length / 4000; q = Array.from({ length: 4000 }, (_, i) => q[(i + rnd()) * k | 0]); }
      if (q.length >= Math.max(10, .12 * area)) {
        let zz = q.map(p => pt.h[p] + fr.ground(pt.E[p], pt.Y[p])); const hi = pct(zz, .98); q = q.filter((_, i) => zz[i] < hi + 3 && zz[i] > g0 + 1.8); zz = zz.filter(v => v < hi + 3 && v > g0 + 1.8); x = Float32Array.from(q, p => pt.E[p] - ce); y = Float32Array.from(q, p => pt.Y[p] - cn); z = Float32Array.from(zz);
        if (x.length) { kn = new KNN(x, y); const s = smooth(x, y, z, kn), m = s.reduce((a, b) => a + b, 0); if (m < x.length && m > Math.max(10, .25 * x.length)) { x = x.filter((_, i) => s[i]); y = y.filter((_, i) => s[i]); z = z.filter((_, i) => s[i]); kn = new KNN(x, y); } }
        if (x.length >= 10) { const r = planesOf(x, y, z, kn, area < 900 ? .22 : .3, area < 600 ? 6 : 10); lab = r.lab; if (r.P.length) P = r.P; else zc = pct(z, .5); }
      } else if (!q.length && area > 40) return;                      // footprint without a structure at the lidar date
    }
    st.total++; if (P || zc !== null) st.lidar++; const sd = rnd(); let tall = f.height, S = []; if (zc !== null && tall <= 2) tall = Math.min(zc - gm, area < 400 ? 7.5 : 400);      // returns but no clear roof, usually trees above: height only
    if (P) { const ok = []; lab.forEach((l, i) => l >= 0 && ok.push(i)); const most = area < 600 ? 240 : 600, k = Math.max(1, ok.length / most); for (let i = 0; i < Math.min(most, ok.length); i++) { const p = ok[(i + rnd()) * k | 0] ?? ok[i]; S.push([x[p], y[p], z[p], lab[p]]); } }
    let at = S; if (!at.length) { at = []; for (let i = 0; i < 400; i++) { const u = bb[0] + rnd() * (bb[2] - bb[0]), v = bb[1] + rnd() * (bb[3] - bb[1]); if (inRings(u, v, rings)) at.push([u - ce, v - cn]); } }
    const px = at.map(([u, v]) => { const i = clamp((1 - (v + cn) / fr.H) * sh | 0, 0, sh - 1) * sw + clamp((u + ce) / fr.W * sw | 0, 0, sw - 1); return [sm[i * 4], sm[i * 4 + 1], sm[i * 4 + 2], sm[i * 4 + 3]]; }), roof = f.roof[0] >= 0 ? f.roof : roofColor(px);
    let fx = 0, fy = 0, fd = 120 * 120; for (let i = 0; i < roads.length; i += 2) { const u = roads[i] - ce, v = roads[i + 1] - cn, d = u * u + v * v; if (d < fd) { fd = d; const m = Math.max(.01, Math.sqrt(d)); fx = u / m; fy = v / m; } }
    const rs = rings.map(r => r.slice(0, -1).map(p => [p[0] - ce, p[1] - cn])), o = [0, ce, cn, gm, g0, sd, f.kind, tall, f.levels, f.shape, f.wall, ...f.color, ...roof, fx, fy, rs.length, P?.length || 0, S.length], shut = rs.map(r => [...r, r[0]]), flat = P && P.every(p => Math.hypot(p[0], p[1]) < .1), top = P && raw.length < 30000 ? onRoof(raw.map(p => [pt.E[p] - ce, pt.Y[p] - cn, pt.h[p] + fr.ground(pt.E[p], pt.Y[p])]).filter(q => edge(q[0], q[1], shut) > .3), P, lab, flat) : []; let dv = [0, 0], dd = 14; for (const [u, v] of drives) { if (Math.abs(u - ce) > 60 || Math.abs(v - cn) > 60) continue; const d = inRings(u, v, rings) ? 0 : edge(u, v, rings); if (d < dd) { dd = d; dv = [u - ce, v - cn]; } }
    // no mapped driveway: the street-side wall with pavement in front of it in the photo is where the garage goes
    if (dd === 14 && (f.kind === 0 || f.kind === 6 || f.kind < 0) && area < 500 && (fx || fy)) { const R = rs[0], w = Math.sign(area2(shut[0])) || 1; let best = .74; for (let i = 0; i < R.length; i++) { const p = R[i], q = R[(i + 1) % R.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 3.4) continue; const nx = w * (q[1] - p[1]) / L, ny = -w * (q[0] - p[0]) / L; if (nx * fx + ny * fy < -.25) continue;
      for (let u = 1.7; u <= L - 1.6; u += 1.2) { let n = 0; for (const d of [2, 3.5, 5, 7]) for (const s of [-.8, .8]) { const e = p[0] + (q[0] - p[0]) * (u + s) / L + nx * d + ce, y = p[1] + (q[1] - p[1]) * (u + s) / L + ny * d + cn, k = (clamp((1 - y / fr.H) * sh | 0, 0, sh - 1) * sw + clamp(e / fr.W * sw | 0, 0, sw - 1)) * 4, l = sm[k] + sm[k + 1] + sm[k + 2]; if ((sm[k + 3] - sm[k]) / Math.max(1, sm[k + 3] + sm[k]) < .06 && l > paved) n++; } const v = n / 8 + .1 * (nx * fx + ny * fy); if (v > best) { best = v; dv = [p[0] + (q[0] - p[0]) * u / L + nx, p[1] + (q[1] - p[1]) * u / L + ny]; } } } }
    for (const r of rs) o.push(r.length, ...r.flat()); for (const p of P || []) o.push(...p); for (const p of S) o.push(...p); for (const p of rs[0]) o.push(fr.ground(p[0] + ce, p[1] + cn)); o.push(top.length); for (const t of top) o.push(...t.slice(0, 5)); o.push(dense, region(fr.lat, fr.lng), ...dv); o[0] = o.length; const rec = Float32Array.from(o); if (f.roof[0] >= 0) mapped.add(rec); out.push(rec);
  });
  balance(out, mapped); return { out, st };
}

const answer = ({ data: a }) => {
  try {
    const fr = new Frame(a), sm = a.sm, n = a.sw * a.sh, nd = new Float32Array(n); for (let i = 0; i < n; i++) nd[i] = (sm[i * 4 + 3] - sm[i * 4]) / Math.max(1, sm[i * 4 + 3] + sm[i * 4]);
    const bm = dilate(a.bm, a.sw, a.sh, 3); let pt = null; if (a.pts) { say(.72, 'Measuring heights above ground'); pt = heights(fr, a.pts); }
    const info = {}, raw = Float32Array.from(nd, v => clamp(v, 0, 1)); let up = null; if (pt) { say(.74, 'Looking for poles and towers'); up = uprights(fr, pt, bm, raw, a.sw, a.sh); }
    say(.75, 'Finding individual trees'); const T = pt ? trees(fr, pt, sm, a.sw, a.sh, nd, bm, a.ever, a.ew, a.eh, info, up) : guess(fr, sm, a.sw, a.sh, nd, bm, a.ever, a.ew, a.eh), { out: list, st } = buildings(fr, a.fps, pt, sm, a.sw, a.sh, a.roads, a.feat.roads.filter(r => r.c === 2).flatMap(r => [r.p[0], r.p[r.p.length - 1]]));
    say(.99, 'Placing roads, signals and poles'); const street = streetscape(fr, a.feat, pt, up, a.fps, info);
    const floats = list.reduce((s, t) => s + t.length, 0); let dead = 0; for (let i = 9; i < T.length; i += 10) dead += T[i] > .5;
    let j = new TextEncoder().encode(JSON.stringify({ trees: T.length / 10, dead, dead_judged: info.judged || null, floats, buildings: st.total, buildings_lidar: st.lidar, notes: a.notes, lidar: a.src, unseen: info.unseen, street })); { const q = new Uint8Array(j.length + (-(j.length + 4) & 3)).fill(32); q.set(j); j = q; }
    const buf = new ArrayBuffer(4 + j.length + T.length * 4 + floats * 4); new DataView(buf).setUint32(0, j.length, true); new Uint8Array(buf, 4).set(j); let o = 4 + j.length; new Float32Array(buf, o, T.length).set(T); o += T.length * 4; for (const t of list) { new Float32Array(buf, o, t.length).set(t); o += t.length * 4; }
    out.postMessage({ done: buf }, [buf]);
  } catch (e) { out.postMessage({ error: String(e?.stack || e) }); }
};
self.onmessage = ({ data: { port } }) => { out = port; port.onmessage = answer; };
