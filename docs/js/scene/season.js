// When trees leaf out, turn and drop their leaves, from latitude, longitude, elevation and date.
import { U } from './shared.js';
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Day of year for the slider value (1 = mid January, 12.5 = end of December), the same date the sun uses. */
export const dayOf = mon => (mon - 1) * 30.4 + 15;
export function dateLabel(mon) { const d = new Date(2023, 0, Math.min(365, Math.round(dayOf(mon)))); return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }); }

/** Middle of spring leaf-out and peak of autumn colour. Spring moves north about 4 days per degree and uphill about 4 days per 320 m; autumn runs the other way. */
export function timing(lat, elev) { const a = Math.min(60, Math.max(25, Math.abs(lat))), e = Math.max(0, elev); return { up: Math.max(45, 110 + (a - 40) * 4 + e / 80), peak: Math.min(345, 296 - (a - 40) * 4 - e / 90) }; }
/** Share of broadleaf trees that keep their leaves all year: high in the Deep South and tropics, live oaks in lowland California. */
export function evergreenShare(lat, lng, elev) { const a = Math.abs(lat), south = .04 + .8 * (1 - ss(25, 33, a)), cal = lng < -115 && a < 40.5 && elev < 1300 ? .5 : 0; return Math.max(south, cal); }

/** Sets the shared season uniforms. */
export function setSeason(lat, lng, elev, mon) {
  const d = dayOf(mon), { up, peak } = timing(lat, elev), mild = .35 + .65 * ss(27, 36, Math.abs(lat));
  U.uSea.value.set(d, up, peak, ss(-97, -104, lng) || (lng < -104 ? 1 : 0));
  const leaf = ss(up - 20, up + 22, d) * (1 - ss(peak - 6, peak + 34, d)), dorm = Math.min(1, 1 - ss(up - 42, up - 6, d) + ss(peak + 10, peak + 55, d)) * mild, fall = ss(peak - 26, peak - 2, d) * (1 - ss(peak + 6, peak + 30, d));
  U.uLand.value.x = leaf; U.uLand.value.y = dorm; U.uLand.value.z = fall; return { leaf, dorm, fall };
}

/** Per-tree season in GLSL. kind: 0 deciduous, .5 evergreen, 1 dead. Returns the share of leaves present and recolours c. */
export const SEASON = /* glsl */`
uniform vec4 uSea;
float season(float rnd, float kind, inout vec3 c, out vec3 bark){
  float s1 = fract(rnd * 7.31), s2 = fract(rnd * 31.7), s3 = fract(rnd * 97.3), d = uSea.x, lum = dot(c, vec3(.3, .59, .11));
  bark = mix(vec3(.36, .285, .22), vec3(.33, .31, .285), s2) * (.85 + .35 * s1);
  if (kind > .75) { bark = vec3(.44, .415, .38) * (.8 + .4 * s1); return 0.; }
  if (kind > .25) { float w = clamp(1. - smoothstep(-25., 20., d - uSea.y) + smoothstep(10., 50., d - uSea.z), 0., 1.); c = mix(c, lum * vec3(1.02, 1.03, .72), .32 * w); return 1.; }
  bool oak = s3 > .78; float up = uSea.y + (s1 - .5) * 18., pk = uSea.z + (s2 - .5) * 20. + (oak ? 9. : 0.), g = smoothstep(-13., 14., d - up), k = 1. - smoothstep(3., 25., d - pk);
  vec3 old = vec3(.17, .10, .055); if (d < up - 13.) { c = old; return oak ? .1 : 0.; }        // some oaks hold brown leaves through winter
  c = mix(c, lum * vec3(1.32, 1.42, .42), (1. - smoothstep(2., 40., d - up)) * .75);
  vec3 a = uSea.w > s2 * .9 + .05 ? (s3 < .82 ? vec3(.42, .285, .035) : vec3(.36, .15, .03)) : s3 < .17 ? vec3(.235, .062, .038) : s3 < .45 ? vec3(.33, .14, .035) : oak ? vec3(.21, .095, .04) : vec3(.40, .27, .035);
  c = mix(c, a * (.72 + .5 * s1), smoothstep(-22., -2., d - pk) * .94); c = mix(c, old, smoothstep(6., 26., d - pk) * .7);
  return max(g * k, oak && d > pk ? .1 : 0.);
}`;
