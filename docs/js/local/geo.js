// Map projections needed to read the source files. All take degrees except where noted.
export const R = 6378137, HALF = Math.PI * R, D = Math.PI / 180;
export const merc = (lng, lat) => [lng * D * R, Math.log(Math.tan(Math.PI / 4 + lat * D / 2)) * R];
export const lnglat = (x, y) => [x / R / D, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / D];
export const tileBox = (z, x, y) => { const s = 2 * HALF / 2 ** z; return [x * s - HALF, HALF - (y + 1) * s, (x + 1) * s - HALF, HALF - y * s]; };

const f = 1 / 298.257222101, e = Math.sqrt(f * (2 - f)), n = f / (2 - f);          // GRS80
const A = R / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
const K = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180, 13 * n * n / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440, 61 * n ** 3 / 240 - 103 * n ** 4 / 140, 49561 * n ** 4 / 161280];

/** Universal Transverse Mercator (Kruger series, sub-millimetre inside a zone). */
export const utm = zone => (lng, lat) => {
  const l = (lng - (zone * 6 - 183)) * D, s = Math.sin(lat * D), t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s));
  const xi = Math.atan2(t, Math.cos(l)), et = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let X = et, Y = xi;
  for (let j = 1; j <= 4; j++) { X += K[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * et); Y += K[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * et); }
  return [500000 + .9996 * A * X, .9996 * A * Y];
};
const q = lat => { const s = Math.sin(lat * D), es = e * s; return (1 - e * e) * (s / (1 - es * es) - Math.log((1 - es) / (1 + es)) / (2 * e)); };
const m = lat => { const s = Math.sin(lat * D); return Math.cos(lat * D) / Math.sqrt(1 - e * e * s * s); };
const an = (m(29.5) ** 2 - m(45.5) ** 2) / (q(45.5) - q(29.5)), aC = m(29.5) ** 2 + an * q(29.5), rho = lat => R * Math.sqrt(aC - an * q(lat)) / an, r0 = rho(23);
/** CONUS Albers (EPSG:6350), the grid of the USGS seamless 1 m DEM. */
export const albers = (lng, lat) => { const r = rho(lat), t = an * (lng + 96) * D; return [r * Math.sin(t), r0 - r * Math.cos(t)]; };
export const geographic = (lng, lat) => [lng, lat];
