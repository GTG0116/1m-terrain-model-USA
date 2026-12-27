// Small image-processing toolkit on flat typed arrays (row major, top row first).
/** Nearest seed for every cell (exact Euclidean). Returns index of the seed and squared distance in cells. */
export function nearest(seed, w, h) {
  const INF = 1e9, g = new Float32Array(w * h), ix = new Int32Array(w * h), row = new Int32Array(w * h).fill(-1);
  for (let x = 0; x < w; x++) {
    let s = -1; for (let y = 0; y < h; y++) { const i = y * w + x; if (seed[i]) s = y; row[i] = s; }
    s = -1; for (let y = h - 1; y >= 0; y--) { const i = y * w + x; if (seed[i]) s = y; if (s >= 0 && (row[i] < 0 || s - y < y - row[i])) row[i] = s; g[i] = row[i] < 0 ? INF : (row[i] - y) ** 2; }
  }
  const v = new Int32Array(w), z = new Float64Array(w + 1), d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w; let k = -1;
    for (let q = 0; q < w; q++) {
      if (g[o + q] >= INF) continue; let s = -Infinity;
      while (k >= 0) { const p = v[k]; s = (g[o + q] + q * q - g[o + p] - p * p) / (2 * (q - p)); if (s > z[k]) break; k--; s = -Infinity; }
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    if (k < 0) { for (let q = 0; q < w; q++) { d[o + q] = INF; ix[o + q] = -1; } continue; }
    for (let q = 0, j = 0; q < w; q++) { while (z[j + 1] < q) j++; const p = v[j]; d[o + q] = (q - p) ** 2 + g[o + p]; ix[o + q] = row[o + p] * w + p; }
  }
  return { ix, d };
}
function sep(a, w, h, kernel) {          // horizontal then vertical, clamped edges
  const r = kernel.length >> 1, t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) { let s = 0; for (let k = -r; k <= r; k++) { const q = x + k; s += kernel[k + r] * a[y * w + (q < 0 ? 0 : q >= w ? w - 1 : q)]; } t[i] = s; }
  for (let y = 0; y < h; y++) for (let k = -r; k <= r; k++) { const q = y + k, c = kernel[k + r], b = (q < 0 ? 0 : q >= h ? h - 1 : q) * w, i = y * w; for (let x = 0; x < w; x++) o[i + x] += c * t[b + x]; }
  return o;
}
export const box = (a, w, h, n) => sep(a, w, h, new Float32Array(n).fill(1 / n));
export function gauss(a, w, h, s) { const r = Math.max(1, Math.ceil(s * 3)), k = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s))), t = k.reduce((x, y) => x + y); return sep(a, w, h, k.map(v => v / t)); }
function ext(a, w, h, n, sign) {
  const r = n >> 1, t = new Float32Array(w * h), o = new Float32Array(w * h).fill(-Infinity);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = -Infinity; for (let q = Math.max(0, x - r), e = Math.min(w - 1, x + r); q <= e; q++) { const v = sign * a[y * w + q]; if (v > m) m = v; } t[y * w + x] = m; }
  for (let y = 0; y < h; y++) for (let q = Math.max(0, y - r), e = Math.min(h - 1, y + r); q <= e; q++) for (let x = 0, i = y * w, j = q * w; x < w; x++) if (t[j + x] > o[i + x]) o[i + x] = t[j + x];
  if (sign < 0) for (let i = 0; i < o.length; i++) o[i] = -o[i];
  return o;
}
export const dilate = (a, w, h, n) => ext(a, w, h, n, 1), erode = (a, w, h, n) => ext(a, w, h, n, -1);
/** Bilinear lookup at pixel coordinates (0 = centre of first pixel). */
export function sample(g, w, h, u, v, ch = 1, c = 0) {
  u = u < 0 ? 0 : u > w - 1 ? w - 1 : u; v = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
  const i = Math.min(w - 2, u | 0), j = Math.min(h - 2, v | 0), a = u - i, b = v - j, o = (j * w + i) * ch + c, p = w * ch;
  return (g[o] * (1 - a) + g[o + ch] * a) * (1 - b) + (g[o + p] * (1 - a) + g[o + p + ch] * a) * b;
}
export function resize(a, w, h, W, H) { const o = new Float32Array(W * H); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++) o[i++] = sample(a, w, h, (x + .5) * w / W - .5, (y + .5) * h / H - .5); return o; }
export function inRings(x, y, rings) { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; }
export const pct = (a, p) => { const s = Float32Array.from(a).sort(); if (!s.length) return NaN; const k = (s.length - 1) * p, i = k | 0; return s[i] + ((s[i + 1] ?? s[i]) - s[i]) * (k - i); };
