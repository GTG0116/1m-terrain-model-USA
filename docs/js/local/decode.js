// Decoder worker: fetches byte ranges and turns them into plain arrays. Several run side by side.
import createLazPerf from '../../vendor/laz-perf/laz-perf.mjs';

/** Public buckets answer on more than one host name; spreading requests avoids the browser's six-per-host limit. */
let turn = Math.random() * 8 | 0;
const BUCKETS = [
  [/^https:\/\/prd-tnm\.s3\.amazonaws\.com\//, ['https://prd-tnm.s3.amazonaws.com/', 'https://s3-us-west-2.amazonaws.com/prd-tnm/', 'https://prd-tnm.s3.us-west-2.amazonaws.com/', 'https://s3.us-west-2.amazonaws.com/prd-tnm/']],
  [/^https:\/\/s3-us-west-2\.amazonaws\.com\/usgs-lidar-public\//, ['https://s3-us-west-2.amazonaws.com/usgs-lidar-public/', 'https://usgs-lidar-public.s3.us-west-2.amazonaws.com/', 'https://usgs-lidar-public.s3.amazonaws.com/', 'https://s3.us-west-2.amazonaws.com/usgs-lidar-public/']],
];
const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = h * 31 + s.charCodeAt(i) | 0; return h >>> 0; };
function shard(url, salt) { for (const [re, to] of BUCKETS) if (re.test(url)) return url.replace(re, to[hash(url + salt) % to.length]); return url; }

async function get(url, headers, salt = '', tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(i ? url : shard(url, salt), { headers, signal: AbortSignal.timeout(45000) });
      if (r.status === 404 || r.status === 403) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.arrayBuffer();
    } catch (e) { if (i + 1 >= tries) throw e; await new Promise(r => setTimeout(r, 400 * (i + 1) ** 2)); }
  }
}

const st = new Uint32Array(4097), ln = new Uint32Array(4097);
/** TIFF LZW. Every table entry is a slice of what has already been written, so no string table is needed. */
function lzw(src, out) {
  let bits = 9, next = 258, buf = 0, nb = 0, p = 0, o = 0, os = -1, ol = 0;
  const n = src.length, N = out.length;
  while (o < N) {
    while (nb < bits) { if (p >= n) return; buf = buf << 8 | src[p++]; nb += 8; }
    nb -= bits; const c = buf >>> nb & (1 << bits) - 1;
    if (c === 256) { bits = 9; next = 258; os = -1; continue; }
    if (c === 257) return;
    if (os >= 0) { st[next] = os; ln[next] = ol + 1; next++; if (next === (1 << bits) - 1 && bits < 12) bits++; }
    os = o;
    if (c < 256) { out[o++] = c; ol = 1; }
    else { let s = st[c]; ol = ln[c]; for (let k = 0; k < ol; k++) out[o++] = out[s++]; }
  }
}
const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

async function tile(raw, { tw, th, spp, float, comp, pred }) {
  const row = tw * (float ? 4 : spp), size = row * th;
  let b;
  if (comp === 5) lzw(raw, b = new Uint8Array(size)); else if (comp === 8 || comp === 32946) b = await inflate(raw); else if (comp === 1) b = raw.slice(); else throw new Error(`Compression ${comp}`);
  if (float) {
    if (pred !== 3) return new Float32Array(b.buffer, 0, tw * th);
    const f = new Uint8Array(size);
    for (let y = 0; y < th; y++) {
      const o = y * row; let a = 0;
      for (let i = 0; i < row; i++) b[o + i] = a = a + b[o + i] & 255;
      for (let x = 0, d = o; x < tw; x++, d += 4) { f[d + 3] = b[o + x]; f[d + 2] = b[o + tw + x]; f[d + 1] = b[o + 2 * tw + x]; f[d] = b[o + 3 * tw + x]; }
    }
    return new Float32Array(f.buffer);
  }
  if (pred === 2) for (let y = 0; y < th; y++) for (let i = y * row + spp, e = (y + 1) * row; i < e; i++) b[i] += b[i - spp];
  if (spp === 4) return b;
  const f = new Uint8Array(tw * th * 4);                       // 3-band files: no infrared
  for (let i = 0, j = 0; j < f.length; i += spp, j += 4) { f[j] = b[i]; f[j + 1] = b[i + 1]; f[j + 2] = b[i + 2]; f[j + 3] = 0; }
  return f;
}

let laz;
async function points({ url, box }) {
  laz ??= createLazPerf({ locateFile: f => new URL('../../vendor/laz-perf/' + f, import.meta.url).href });
  const [L, ab] = await Promise.all([laz, get(url)]);
  if (!ab) return null;
  const v = new DataView(ab), sx = v.getFloat64(131, true), sy = v.getFloat64(139, true), sz = v.getFloat64(147, true), ox = v.getFloat64(155, true), oy = v.getFloat64(163, true), oz = v.getFloat64(171, true);
  const src = L._malloc(ab.byteLength); L.HEAPU8.set(new Uint8Array(ab), src);
  const z = new L.LASZip();
  try {
    z.open(src, ab.byteLength);
    const n = z.getCount(), fm = z.getPointFormat(), dst = L._malloc(z.getPointLength()), P = new Float32Array(n * 3), F = new Uint8Array(n); let k = 0;
    for (let i = 0; i < n; i++) {
      z.getPoint(dst);
      const H = L.HEAPU8, i32 = o => H[dst + o] | H[dst + o + 1] << 8 | H[dst + o + 2] << 16 | H[dst + o + 3] << 24;
      const x = i32(0) * sx + ox, y = i32(4) * sy + oy;
      if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
      P[k * 3] = x - box[0]; P[k * 3 + 1] = y - box[1]; P[k * 3 + 2] = i32(8) * sz + oz;
      const single = fm < 6 ? (H[dst + 14] >> 3 & 7) === 1 : H[dst + 14] >> 4 === 1, c = fm < 6 ? H[dst + 15] & 31 : H[dst + 16];
      F[k++] = Math.min(c, 127) | (single ? 128 : 0);           // class, with the single-return flag on top
    }
    L._free(dst);
    return { n: k, p: P.slice(0, k * 3), f: F.slice(0, k) };
  } finally { z.delete(); L._free(src); }
}

const jobs = {
  async tiles({ url, start, end, parts, fmt }) {
    const ab = await get(url, { Range: `bytes=${start}-${end - 1}` }, start);
    if (!ab) throw new Error('missing');
    return Promise.all(parts.map(([o, n]) => tile(new Uint8Array(ab, o - start, n), fmt)));
  },
  async bytes({ url, start, end }) { return get(url, { Range: `bytes=${start}-${end - 1}` }, start); },
  /** PNG or JPEG to RGBA. */
  async img({ url }) {
    const ab = await get(url, undefined, '', 2); if (!ab || !ab.byteLength) return null;
    const bm = await createImageBitmap(new Blob([ab]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), g = new OffscreenCanvas(bm.width, bm.height).getContext('2d', { willReadFrequently: true });
    g.drawImage(bm, 0, 0); return { w: bm.width, h: bm.height, d: g.getImageData(0, 0, bm.width, bm.height).data };
  },
  points,
};
const bufs = r => !r ? [] : r instanceof ArrayBuffer ? [r] : ArrayBuffer.isView(r) ? [r.buffer] : Object.values(r).flatMap(v => v && typeof v === 'object' ? bufs(v) : []);
let out; const answer = async ({ data: { id, op, a } }) => {
  try { const r = await jobs[op](a); out.postMessage({ id, r }, [...new Set(bufs(r))]); } catch (e) { out.postMessage({ id, e: String(e?.message || e) }); }
};
self.onmessage = ({ data: { port } }) => { out = port; port.onmessage = answer; };
