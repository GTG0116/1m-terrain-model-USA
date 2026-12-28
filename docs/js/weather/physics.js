// Weather physics with no drawing: precipitation type, snow, ice, rain, wind, visibility and storm electricity.
// Units are SI unless a name says otherwise: °C, m/s, mm/h of liquid water, m, J/kg.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const G = 9.81, K0 = 273.15, LAPSE = .0065;
export const ALOFT = 1524;       // the "5,000 ft up" control, m above the scene's average ground

/** Wet-bulb temperature from temperature and relative humidity (Stull 2011). Falling precipitation cools the air toward this. */
export function wetBulb(t, rh) {
  const r = clamp(rh, 5, 100), w = t * Math.atan(.151977 * Math.sqrt(r + 8.313659)) + Math.atan(t + r) - Math.atan(r - 1.676331) + .00391838 * r ** 1.5 * Math.atan(.023101 * r) - 4.686035;
  return r > 99 ? t : Math.min(t, w);
}
/** Air temperature at height z (m above average ground): the two set temperatures joined by a line, then the standard lapse rate. */
export const airAt = (w, z) => z < 0 ? w.temp - LAPSE * z : z < ALOFT ? w.temp + (w.aloft - w.temp) * z / ALOFT : w.aloft - LAPSE * (z - ALOFT);
const wetAt = (w, z) => wetBulb(airAt(w, z), w.rh + (100 - w.rh) * clamp(z / 1200, 0, 1));

/**
 * What reaches the ground at height h, by the Bourgouin (2000) energy-area method: melting energy in warm layers against refreezing energy in cold ones.
 * Returns shares that add to 1: rain, frz (freezing rain), sleet, snow.
 */
export function precipType(w, h) {
  const dz = 60, top = Math.max(6000, h + 3000); let state = 'snow', melt = 0, cold = 0, aloft = 0, last = 0;
  // walk down through the layers, adding up energy of the current warm or cold layer
  const layers = []; for (let z = top - dz / 2; z > h; z -= dz) { const t = wetAt(w, z), s = t > 0 ? 1 : -1, e = G * Math.abs(t) / (K0 + t) * dz; if (s !== last) { layers.push([s, 0]); last = s; } layers[layers.length - 1][1] += e; }
  let liquid = 0, pellet = 0;
  layers.forEach(([s, e], i) => {
    if (s > 0) { const m = i === layers.length - 1 ? ss(5.6, 13.2, e) : ss(2, 13.2, e); melt = e; const add = (1 - liquid) * m; pellet -= pellet * m; liquid += add; aloft = e; }
    else if (liquid > 0) { const f = ss(46 + .66 * aloft, 66 + .66 * aloft, e); pellet += liquid * f; liquid -= liquid * f; cold = e; }
  });
  liquid = clamp(liquid, 0, 1); pellet = clamp(pellet, 0, 1 - liquid); const g = wetAt(w, h), fz = 1 - ss(-.6, .1, g);
  return { rain: liquid * (1 - fz), frz: liquid * fz, sleet: pellet, snow: 1 - liquid - pellet, wet: g, air: airAt(w, h) };
}

// ---- drops, flakes and hail
/** Median raindrop width in mm at a rain rate (Marshall and Palmer 1948). */
export const dropSize = r => 3.67 / (4.1 * Math.max(.1, r) ** -.21);
/** Terminal fall speed of a raindrop of width d mm (Atlas 1973). */
export const rainFall = d => Math.max(.8, 9.65 - 10.3 * Math.exp(-.6 * d));
export const snowFall = t => .9 + .7 * ss(-4, 1, t);             // wet, clumped flakes fall faster
export const hailFall = cm => 9 * Math.max(.3, cm) ** .8;
/** Strongest updraft: half the parcel-theory limit, to allow for mixing and water load. */
export const updraft = cape => .5 * Math.sqrt(2 * Math.max(0, cape));
/** Largest hail in cm that the updraft can hold up long enough to reach the ground, less what melts on the way down. */
export function hailSize(cape, freezeLevel) { const v = updraft(cape); if (v < 22) return 0; const d = ((v * .75) / 9) ** 1.25 - .5 - Math.max(0, freezeLevel - 3300) / 1400; return d < .5 ? 0 : Math.min(d, 11); }
export function freezeLevel(w) { for (let z = 7000; z > 0; z -= 50) if (airAt(w, z) > 0) return z; return 0; }

/** Snow landing density, kg/m³ (Hedstrom and Pomeroy 1998). */
export const freshSnow = t => clamp(67.92 + 51.25 * Math.exp(Math.min(t, 1.5) / 2.59), 50, 200);
/** Fraction of the falling freezing rain that can freeze, given the heat the wind carries off. k scales for wires against flat ground. */
function freezeCap(wet, v, rate, k) { const h = 1.5 * (5.7 + 3.8 * v) * k; return rate > 0 ? clamp(h * Math.max(0, -wet) * 3600 / 334000 / rate, 0, 1) : 0; }

/** One elevation band of ground: snowpack, ice and running totals. */
export class Ground {
  constructor() { this.reset(); }
  reset() { this.swe = 0; this.rho = 100; this.pellets = 0; this.ice = 0; this.radial = 0; this.rainMm = 0; this.liquid = 0; this.fall = 0; this.wet = 0; this.src = 0; this.lying = 0; }
  /** Snow, sleet and hail depth in m. */
  get depth() { return this.swe / this.rho + this.pellets / 450; }
  /** Advances dt seconds. Leaves src: liquid water reaching the surface, mm/h. */
  step(dt, w, p, rate, v) {
    const hr = dt / 3600, sn = rate * p.snow * hr, sl = rate * p.sleet * hr, fz = rate * p.frz, rn = rate * p.rain; let out = rn;
    if (sn > 0) { const f = freshSnow(p.wet), d = this.swe / this.rho + sn / f; this.swe += sn; this.rho = this.swe / d; this.fall += sn / f; }
    this.pellets += sl; this.fall += sl / 450; this.liquid += rate * hr;
    if (fz > 0) {
      const a = freezeCap(p.wet, v, fz, 1); this.ice += fz * a * hr / .917; out += fz * (1 - a);
      // Ice thickness all round a wire or twig: rain falling plus rain blown sideways (Jones 1998)
      const lwc = .067 * fz ** .846, flux = Math.hypot(fz, 3.6 * v * lwc), hw = 4 * Math.max(.5, v) ** .6 / .03 ** .4 * 4.7, b = clamp(hw * Math.max(0, -p.wet) * 3600 / 334000 / flux, 0, 1); this.radial += flux * b * hr / (.917 * Math.PI);
    }
    // settling under its own weight and by crystal change (Anderson 1976)
    if (this.swe > 0) { const c = Math.min(0, p.air); this.rho = Math.min(550, this.rho * Math.exp(hr * (.01 * this.swe / 10 * Math.exp(.08 * c - .021 * this.rho) + (this.rho < 150 ? .01 : .01 * Math.exp(-.046 * (this.rho - 150))) * Math.exp(.04 * c)))); }
    if (p.air > 0 && this.swe + this.pellets + this.ice + this.radial > 0) {
      const liq = rn + fz, F = p.air * 1.8;                       // rain on open snow: US Army Corps of Engineers EM 1110-2-1406, in/day; otherwise a degree-day rate
      let m = (liq > .1 ? (.09 + (.029 + .0084 * v * 2.237 + .007 * liq * 24 / 25.4) * F) * 25.4 : 4 * p.air) / 24 * hr;
      for (const k of ['pellets', 'swe', 'ice']) { const q = Math.min(this[k], m); this[k] -= q; m -= q; out += q / hr; }
      this.radial = Math.max(0, this.radial - (.12 * (5.7 + 3.8 * v) * p.air * 3600 / 334000 / .917) * hr);
      if (this.swe < .01) this.swe = 0;
    }
    this.rainMm += (rn + fz) * hr; const target = out > .05 ? Math.min(1, .55 + out / 12) : 0; this.wet += (target - this.wet) * (1 - Math.exp(-dt / (target > this.wet ? 90 : 2400 * 60 / (60 + 4 * v * Math.max(5, 100 - w.rh))))); this.src = out;
  }
}

// ---- seeing distance
/** Light lost per km from rain, snow, blowing snow, fog droplets and damp air. Visibility is 3.0 divided by this. */
export function extinction(w, p, rate, v, snowOnGround) {
  const haze = 3 / (60 * Math.exp(-2.5 * (clamp(w.rh, 15, 95) - 15) / 80)), liq = rate * (p.rain + p.frz), sn = rate * p.snow, ice = rate * p.sleet;
  const th = 9.43 + .18 * p.air + .0033 * p.air ** 2, drift = p.air < 1 && (snowOnGround > .02 || sn > .2) ? 1.6 * Math.max(0, v / Math.max(6.5, th) - 1) ** 1.6 * 12 : 0;      // wind needed to lift dry snow: Li and Pomeroy 1997
  return { total: (rate > 0 || w.fog > 0 ? haze : 0) + .24 * liq ** .63 + 4.6 * sn ** .75 + .7 * ice ** .7 + 144.7 * w.fog ** .88 + drift, drift };
}

// ---- wind
/** Wind at height z over ground of roughness z0, from the standard 10 m wind. */
export const windProfile = (u10, z, z0 = .05) => u10 * Math.log((Math.max(z, .3) + z0) / z0) / Math.log((10 + z0) / z0);
/** Speed-up on crests and shelter in hollows and lee slopes, after Jackson and Hunt (1975). H is the height lookup, d the unit vector the air moves toward. */
export function terrainWind(H, x, z, d, L = 220) {
  const h = H.at(x, z), up = H.at(x - d[0] * L, z - d[1] * L), dn = H.at(x + d[0] * L, z + d[1] * L), a = H.at(x - d[1] * L, z + d[0] * L), b = H.at(x + d[1] * L, z - d[0] * L);
  const crest = (h - (up + dn) / 2) / L, side = (h - (a + b) / 2) / L, lee = Math.max(0, (up - h) / L); return clamp(1 + 1.3 * crest + .3 * side - .9 * lee, .3, 1.9);
}
const BF = [[.5, 'Calm'], [1.6, 'Light air'], [3.4, 'Light breeze'], [5.5, 'Gentle breeze'], [8, 'Moderate breeze'], [10.8, 'Fresh breeze'], [13.9, 'Strong breeze'], [17.2, 'Near gale'], [20.8, 'Gale'], [24.5, 'Strong gale'], [28.5, 'Storm'], [32.7, 'Violent storm']];
export const beaufort = v => { for (const [m, n] of BF) if (v < m) return n; return v < 43 ? 'Hurricane force, category 1' : v < 50 ? 'Hurricane force, category 2' : v < 58 ? 'Hurricane force, category 3' : v < 70 ? 'Hurricane force, category 4' : 'Hurricane force, category 5'; };
export const compass = d => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

/** Feels-like temperature: National Weather Service wind chill and heat index, °C. */
export function feelsLike(t, rh, v) {
  const F = t * 1.8 + 32, m = v * 2.237; let r = F;
  if (F <= 50 && m >= 3) r = 35.74 + .6215 * F - 35.75 * m ** .16 + .4275 * F * m ** .16;
  else if (F >= 80 && rh >= 40) r = -42.379 + 2.04901523 * F + 10.14333127 * rh - .22475541 * F * rh - .00683783 * F * F - .05481717 * rh * rh + .00122874 * F * F * rh + .00085282 * F * rh * rh - .00000199 * F * F * rh * rh;
  return (r - 32) / 1.8;
}

/** Wind statistics as a weather station reports them: 2-minute average, and highest 3-second gust of the last 10 minutes. */
export class Anemometer {
  constructor() { this.s = []; this.t = 0; this.acc = 0; this.n = 0; this.now = this.mean = this.gust = this.peak = 0; }
  add(v, dt) {
    this.now = v; this.acc += v * dt; this.t += dt; this.n += dt; if (this.n < .5) return; this.s.push(this.acc / this.n); this.acc = this.n = 0; if (this.s.length > 1200) this.s.shift();
    const a = this.s, k = a.slice(-240); this.mean = k.reduce((x, y) => x + y, 0) / k.length; const g = a.slice(-6).reduce((x, y) => x + y, 0) / Math.min(6, a.length); (this.g ??= []).push(g); if (this.g.length > 1200) this.g.shift(); this.gust = this.g.reduce((x, y) => Math.max(x, y), 0); this.peak = Math.max(this.peak, g);
  }
}

// ---- lightning
export const soundSpeed = t => 331.3 + .606 * t;
/** Cloud flashes per minute and the share that reach the ground, from storm energy (Price and Rind 1992, 1993). */
export function flashRate(w) {
  if (w.cape < 150) return { perMin: 0, ground: 0, top: 0 }; const perMin = Math.min(120, 5e-6 * updraft(w.cape) ** 4.54), top = (perMin / 3.44e-5) ** (1 / 4.9), d = clamp(top - freezeLevel(w) / 1000, 5.5, 14), z = .021 * d ** 4 - .648 * d ** 3 + 7.49 * d ** 2 - 36.54 * d + 63.09;
  return { perMin, ground: 1 / (1 + Math.max(.5, z)), top };
}
/** Peak return-stroke current in kA: log-normal, median 30. */
export const strokeCurrent = (r = Math.random) => clamp(30 * Math.exp(.61 * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.2832 * r())), 4, 200);
/** Distance in m from which an object can draw in the leader (electrogeometric model, as used for lightning protection). */
export const strikeRange = kA => 10 * kA ** .65;
/** Which point the leader reaches first as it comes straight down at (x, z). points: [x, y, z]. */
export function attach(x, z, ground, points, range) { let best = [x, ground, z], top = ground + range; for (const p of points) { const d = Math.hypot(p[0] - x, p[2] - z); if (d >= range) continue; const y = p[1] + Math.sqrt(range * range - d * d); if (y > top) { top = y; best = p; } } return best; }

// ---- soils, for how fast water soaks in (Rawls 1983): conductivity mm/h, suction mm, pore space
export const SOIL = { sand: [117.8, 49.5, .417], sandyloam: [10.9, 110.1, .412], loam: [3.4, 88.9, .434], clayloam: [1, 208.8, .309], clay: [.3, 316.3, .385] };
/** Green-Ampt parameters for the flood solver: conductivity m/s and suction × dryness m. Frozen soil takes in a tenth. */
export function soak(w) { const [k, psi, po] = SOIL[w.soil] || SOIL.loam; return [k / 3.6e6 * (w.temp < -1 ? .1 : 1), psi * po * (1 - clamp(w.soilWet, 0, .98)) / 1000]; }

/** What flowing water of this depth (m) and speed (m/s) does, by National Weather Service and Australian hazard guides. */
export function floodRisk(h, v) { const q = h * v; return h < .05 ? '' : h > 1.2 || q > .6 ? 'Deadly. No one could stand in this.' : h > .6 ? 'Would carry away most vehicles.' : h > .3 || q > .3 ? 'Would float a small car.' : h > .15 ? 'Could knock an adult down if moving fast.' : 'Shallow water over the ground.'; }

export const PRESETS = {
  fair: ['Fair', {}],
  wind: ['High wind', { cover: .5, temp: 9, aloft: 0, rh: 45, wind: 19, gust: 30, dir: 290 }],
  fog: ['Dense fog', { cover: .9, temp: 9, aloft: 9, rh: 100, wind: 1, gust: 2, fog: .09 }],
  rain: ['Light rain', { cover: 1, rate: 2, temp: 13, aloft: 6, rh: 92, wind: 4, gust: 7, dir: 160 }],
  heavy: ['Heavy rain', { cover: 1, rate: 18, temp: 17, aloft: 10, rh: 96, wind: 7, gust: 13, dir: 150 }],
  storm: ['Thunderstorm', { cover: 1, rate: 38, temp: 24, aloft: 16, rh: 88, wind: 8, gust: 20, dir: 240, cape: 1900 }],
  severe: ['Severe thunderstorm', { cover: 1, rate: 65, temp: 25, aloft: 15, rh: 88, wind: 15, gust: 34, dir: 250, cape: 3600 }],
  flash: ['Flash flood', { cover: 1, rate: 100, temp: 23, aloft: 17, rh: 98, wind: 4, gust: 11, dir: 170, cape: 900, soilWet: .9 }],
  cat5: ['Category 5 hurricane', { cover: 1, rate: 55, temp: 27, aloft: 19, rh: 98, wind: 72, gust: 90, dir: 100, cape: 600, soilWet: .9 }],
  hurricane: ['Category 1 hurricane', { cover: 1, rate: 45, temp: 26, aloft: 18, rh: 97, wind: 36, gust: 46, dir: 90, cape: 500 }],
  snow: ['Snow', { cover: 1, rate: 1.8, temp: -3, aloft: -8, rh: 92, wind: 3.5, gust: 7, dir: 30 }],
  blizzard: ['Blizzard', { cover: 1, rate: 3.5, temp: -8, aloft: -12, rh: 90, wind: 18, gust: 27, dir: 340 }],
  sleet: ['Sleet', { cover: 1, rate: 3, temp: -6, aloft: 2.5, rh: 92, wind: 5, gust: 10, dir: 40 }],
  ice: ['Ice storm', { cover: 1, rate: 5, temp: -2, aloft: 5, rh: 95, wind: 4, gust: 8, dir: 50 }],
};
export const FAIR = { cover: .3, rate: 0, temp: 20, aloft: 10, rh: 50, wind: 2.5, gust: 4.5, dir: 230, fog: 0, cape: 0, soil: 'loam', soilWet: .5, stage: 0 };
