// Runs the weather: eases between settings, keeps ground totals, and feeds the sky, plants, flood water, rain, lightning and sound.
import * as THREE from 'three';
import { U, BANDS } from '../scene/shared.js';
import * as P from './physics.js';
import { Flood } from './flood.js';
import { Precip } from './precip.js';
import { Lightning } from './lightning.js';
import { Sound } from './sound.js';
import { Damage } from './damage.js';

const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const EASE = ['cover', 'rate', 'wind', 'gust', 'fog', 'cape'], SNAP = ['temp', 'aloft', 'rh'], TILE = 1600;
// slider position <-> value, where a plain scale would crowd the useful end
const CURVE = { rate: [v => 150 * (v / 100) ** 2.5, x => 100 * (x / 150) ** .4], fog: [v => .4 * (v / 100) ** 2.2, x => 100 * (x / .4) ** (1 / 2.2)] };
const SLIDERS = ['cover', 'rate', 'temp', 'aloft', 'rh', 'wind', 'gust', 'dir', 'fog', 'cape', 'soilWet', 'stage'];

export class Weather {
  constructor(world, O, save, R) {
    Object.assign(this, { w: world, O, save, R }); O.wx = { ...P.FAIR, ...O.wx }; O.wxRate ||= 1; O.wxHarm ??= true; this.cur = { ...O.wx }; const { meta, T, scene } = world;
    let lo = 1e9, hi = -1e9; for (const g of T.H.g) for (let i = 0; i < g.length; i += 3) { const v = g[i]; if (v < lo) lo = v; if (v > hi) hi = v; } this.lo = lo; this.dz = Math.max(10, hi - lo) / (BANDS - 1); U.uBr.value.set(lo, 1 / this.dz);
    this.bands = Array.from({ length: BANDS }, () => new P.Ground()); this.src = new Float32Array(BANDS); this.types = []; this.clock = 0; this.off = [0, 0]; this.noise(); this.met = new P.Anemometer();
    this.flood = Flood.make(R, scene, T, meta); this.rain = new Precip(scene); this.sound = new Sound(); this.bolt = new Lightning(world, this.sound); this.harm = new Damage(world, O, save); this.profile(); this.paint(); this.ms = 16; this.fresh = true;
  }
  /** Mean and near-maximum of the gust pattern, so the strongest gusts in ten minutes come out at the chosen speed. */
  noise() { this.px = U.tNoise.value.image; const a = []; let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; U.uGn.value.set(0, 1); for (let i = 0; i < 12000; i++) a.push(this.raw(r(), r())); const m = a.reduce((x, y) => x + y) / a.length; a.sort((x, y) => x - y); U.uGn.value.set(m, 1 / (a[Math.floor(a.length * .985)] - m)); }
  raw(u, v) { const { data: d, width: N } = this.px, f = (u, v, c) => { u = (u - Math.floor(u)) * N - .5; v = (v - Math.floor(v)) * N - .5; const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, g = (x, y) => d[(((y + N) % N) * N + (x + N) % N) * 4 + c]; return ((g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b) / 255; }; return f(u, v, 0) * .65 + f(u * 3, v * 3, 3) * .35; }
  /** Wind 10 m up at a point: the same formula the plants use, before the shape of the land. */
  gust(x, z, ox = this.off[0], oz = this.off[1]) { const n = U.uGn.value, c = this.cur, g = (this.raw(x / TILE - ox, z / TILE - oz) - n.x) * n.y; return Math.max(c.wind * .25, c.wind + Math.max(0, c.gust - c.wind) * g); }
  get dir() { const a = this.O.wx.dir * Math.PI / 180; return [-Math.sin(a), Math.cos(a)]; }
  profile() { this.types = this.bands.map((_, i) => P.precipType(this.cur, this.lo + i * this.dz)); this.hail = P.hailSize(this.cur.cape, P.freezeLevel(this.cur)); }
  /** What the sky needs to know. */
  sky() { const c = this.cur; return { cover: c.cover, dark: clamp(.75 * ss(1.5, 60, c.rate) + .5 * ss(400, 3500, c.cape), 0, 1) }; }
  at(h) { const k = clamp((h - this.lo) / this.dz, 0, BANDS - 1.001), i = k | 0, f = k - i, a = this.bands[i], b = this.bands[i + 1], o = {}; for (const q of ['depth', 'swe', 'fall', 'ice', 'radial', 'liquid', 'rainMm', 'wet', 'src']) o[q] = a[q] + (b[q] - a[q]) * f; return o; }
  /** Sends ground totals to the shaders. */
  paint() { this.bands.forEach((g, i) => U.uBand.value[i].set(Math.min(3, g.depth), g.ice, g.wet, g.radial)); }

  update(dt, raw, p, g, agl) {
    const o = this.O.wx, c = this.cur; let moved = this.fresh; const k = 1 - Math.exp(-dt / 1.1); for (const q of EASE) { const d = o[q] - c[q]; if (d) { c[q] = Math.abs(d) < 1e-3 * (Math.abs(o[q]) + .01) ? o[q] : c[q] + d * k; moved = true; } } for (const q of SNAP) if (o[q] !== c[q]) { c[q] = o[q]; moved = true; } for (const q of ['soil', 'soilWet', 'stage', 'dir']) c[q] = o[q];
    if (moved) { this.profile(); if (!this.fresh) this.w.relight(); this.fresh = false; }
    this.ms += (Math.min(60, raw) - this.ms) * .05;
    // wind carries the gust pattern and the clouds along
    const [dx, dz] = this.dir; this.off[0] = (this.off[0] + dx * c.wind * dt / TILE) % 1; this.off[1] = (this.off[1] + dz * c.wind * dt / TILE) % 1; U.uGoff.value.set(...this.off); U.uWind.value.set(dx, dz, c.wind, Math.max(0, c.gust - c.wind)); const cl = U.uCl.value; cl.x += dx * (3 + c.wind * 1.5) * dt / 5200; cl.y += dz * (3 + c.wind * 1.5) * dt / 5200;
    this.lay = P.terrainWind(this.w.T.H, p.x, p.z, [dx, dz]); if (this.reset10) { this.reset10 = false; this.history(p); } const v10 = this.gust(p.x, p.z) * this.lay; this.met.add(v10, dt); this.v10 = v10;
    // ground totals and flood water share one storm clock; when the graphics card cannot keep up, the clock slows
    const want = dt * this.O.wxRate, src = this.src; this.bands.forEach((b, i) => src[i] = b.src); let got = want; if (this.flood) { got = this.flood.step(want, src, P.soak(c), c.stage, this.ms); if (c.temp <= 1 && !c.stage) got = want; /* little runs off in a freeze, so ice and snow need not wait for the water */ this.flood.mesh.visible = this.flood.active; this.flood.measure(p, performance.now()); }
    this.pace = (this.pace ?? 1) + ((got / want) - (this.pace ?? 1)) * .05; this.clock += got; this.bands.forEach((b, i) => b.step(got, c, this.types[i], c.rate, c.wind)); this.paint();
    // seeing distance, thinned from Overview so the ground stays visible
    const t = this.type = P.precipType(c, g), here = this.at(g), ex = P.extinction(c, t, c.rate, c.wind, here.depth); this.vis = 3000 / Math.max(.03, ex.total); let sg = ex.total / 1000; this.thin = false; if (this.w.nav.mode === 'orbit' && !this.O.wxVis) { const m = .3 / Math.max(80, this.w.nav.o.d); if (sg > m) { sg = m; this.thin = true; } } U.uHaze.value = this.w.haze() + sg;
    U.uWx.value.set(c.cover, this.sky().dark, 0, Math.min(1, c.rate * (t.rain + t.frz) / 25));
    // falling particles
    const liq = c.rate * (t.rain + t.frz), d = P.dropSize(liq), up = P.windProfile(v10, clamp(agl, 1, 300)); this.drops = this.rain.update(dt, [liq, c.rate * t.snow, c.rate * t.sleet, this.hail && c.rate > 5 ? this.hail * 14 : 0], [P.rainFall(d), P.snowFall(t.wet), 4.5, P.hailFall(this.hail)], [Math.max(.0011, d / 1300), .0055, .0024, Math.max(.004, this.hail / 200)], [dx * up, dz * up], agl);
    this.bolt.update(dt, c, m => Math.max(.12, Math.exp(-m * U.uHaze.value * .8))); this.w.sky.hemi.intensity = this.w.sky.base + this.bolt.glow * 5; this.sound.update(liq + (this.hail ? 20 : 0), P.windProfile(v10, 3)); this.here = here; this.harm.update(dt, p, performance.now());
    const under = agl < (this.flood?.here.h || 0) - .05; if (under !== this.under) { this.under = under; $('under').hidden = !under; }
  }
  /** Fills the wind record with the ten minutes of air that has just passed. */
  history(p) { const m = this.met = new P.Anemometer(), [dx, dz] = this.dir, v = this.cur.wind = this.O.wx.wind; this.cur.gust = this.O.wx.gust; for (let t = 600; t > 0; t -= .5) m.add(this.gust(p.x, p.z, this.off[0] - dx * v * t / TILE, this.off[1] - dz * v * t / TILE) * this.lay, .5); }
  clear() { this.bands.forEach(b => b.reset()); this.flood?.clear(); this.clock = 0; this.bolt.count = 0; this.bolt.last = null; this.met.peak = 0; }
  strikeNow() { const { cam, nav, T } = this.w, d = cam.getWorldDirection(new THREE.Vector3()), a = Math.atan2(d.z, d.x) + (Math.random() - .5) * .5, near = nav.mode === 'orbit' ? nav.o.d : 300, r = near * (.8 + Math.random() * 1.1); return this.bolt.strike(cam.position.x + Math.cos(a) * r, cam.position.z + Math.sin(a) * r, this.cur.temp, Math.max(900, cam.position.y - T.H.at(cam.position.x, cam.position.z) + 500)); }

  // ---- words and numbers
  fmt() {
    const ft = this.w.ctx.api.S.feet, r = (v, n) => v.toLocaleString('en-US', { maximumFractionDigits: n, minimumFractionDigits: 0 }); return {
      temp: t => ft ? `${Math.round(t * 1.8 + 32)}°F` : `${r(t, 1)}°C`, speed: v => ft ? `${Math.round(v * 2.23694)} mph` : `${r(v, 1)} m/s`, flow: v => ft ? `${r(v * 3.28084, 1)} ft/s` : `${r(v, 1)} m/s`, mm: v => ft ? `${r(v / 25.4, v < 25.4 ? 2 : 1)} in` : `${r(v, 1)} mm`, rate: v => ft ? `${r(v / 25.4, 2)} in/hr` : `${r(v, 1)} mm/h`,
      depth: h => ft ? (h < .6 ? `${r(h * 39.37, 1)} in` : `${r(h * 3.28084, 1)} ft`) : (h < 1 ? `${r(h * 100, 1)} cm` : `${r(h, 1)} m`), far: d => ft ? (d < 400 ? `${Math.round(d * 3.28084 / 50) * 50} ft` : d > 16000 ? 'Over 10 mi' : `${r(d / 1609.34, d < 1609 ? 2 : 1)} mi`) : (d < 1000 ? `${Math.round(d / 10) * 10} m` : d > 16000 ? 'Over 16 km' : `${r(d / 1000, 1)} km`), area: a => ft ? `${r(a / 4046.86, a < 40000 ? 1 : 0)} acres` : `${r(a / 10000, 1)} ha`, vol: v => ft ? `${r(v / 1233.48, 1)} acre-feet` : `${r(v, 0)} m³` };
  }
  words() {
    const t = this.type, r = this.cur.rate; if (!t || r < .05) return this.cur.fog > .01 ? 'Fog' : this.cur.cover > .85 ? 'Overcast' : this.cur.cover > .5 ? 'Mostly cloudy' : this.cur.cover > .15 ? 'Partly cloudy' : 'Clear';
    const k = [['rain', 'rain'], ['frz', 'freezing rain'], ['sleet', 'sleet'], ['snow', 'snow']].filter(([q]) => t[q] > .12).sort((a, b) => t[b[0]] - t[a[0]]).map(q => q[1]), snow = t.snow > .5, s = snow ? (r < 1 ? 'light ' : r < 2.5 ? '' : 'heavy ') : r < 2.5 ? 'light ' : r < 7.6 ? '' : r < 50 ? 'heavy ' : 'violent ', x = s + k.slice(0, 2).join(' and ') + (this.hail && r > 5 ? ' and hail' : ''); return x[0].toUpperCase() + x.slice(1);
  }
  facts() {
    const f = this.fmt(), c = this.cur, h = this.here, m = this.met, F = this.flood, L = []; if (!h) return L; const fall = c.rate > .05;
    L.push(['Now', this.words() + (fall ? `, ${f.rate(c.rate)}${this.type.snow > .5 ? ' as water' : ''}` : '')]); if (this.hail && c.rate > 5) L.push(['Hail', `up to ${f.depth(this.hail / 100)} across`]);
    L.push(['Wind here', `${P.compass(this.O.wx.dir)} ${f.speed(m.mean)}, gusts ${f.speed(m.gust)}`], ['', P.beaufort(m.mean)], ['Air here', `${f.temp(this.type.air)}, feels like ${f.temp(P.feelsLike(this.type.air, c.rh, m.mean))}`], ['Visibility', f.far(this.vis) + (this.thin ? ', thinned in Overview' : '')]);
    if (this.clock > 0 && (h.liquid > .05 || h.depth > .001)) { const H = Math.floor(this.clock / 3600), M = Math.floor(this.clock / 60) % 60; L.push(['Storm time', H ? `${H} hr ${M} min` : `${M} min`], ['Total fallen', `${f.mm(h.liquid)} of water`]); }
    if (h.fall > .001 || h.depth > .001) L.push(['Snow and sleet', `${f.depth(h.depth)} on the ground, ${f.depth(h.fall)} fell`]); if (h.radial > .13) L.push(['Ice', `${f.mm(h.radial)} around wires and twigs${h.radial > 12.7 ? ', enough to bring down trees and lines' : h.radial > 6.4 ? ', enough to break branches' : ''}`]);
    if (F?.active) { const w = F.here, s = Math.hypot(w.u, w.v), risk = P.floodRisk(w.h, s); if (w.h > .015) L.push(['Water here', `${f.depth(w.h)} deep, ${f.flow(s)}${risk ? '. ' + risk : ''}`]); if (F.stats.max > .05) L.push(['Flooded ground', `${f.area(F.stats.area)} over ${this.w.ctx.api.S.feet ? '6 in' : '15 cm'} deep`], ['Deepest', f.depth(F.stats.max)], ['Water held', f.vol(F.stats.vol)]); }
    if (this.bolt.rate?.perMin > .05 || this.bolt.last) { const q = this.bolt.last; L.push(['Lightning', `${this.bolt.rate.perMin < 1 ? 'Under 1 flash' : Math.round(this.bolt.rate.perMin) + ' flashes'} a minute, ${this.bolt.count} ground strike${this.bolt.count === 1 ? '' : 's'}`]); if (q) L.push(['Last strike', `${f.far(q.d)} away, ${Math.round(q.kA)} kA, thunder ${q.wait < 1 ? 'under 1 second' : Math.round(q.wait) + ' s'} later`]); }
    return [...L, ...this.harm.facts(f)];
  }
  show() {
    const f = this.fmt(), o = this.O.wx, S = { cover: `${Math.round(o.cover * 100)}%`, rate: o.rate < .05 ? 'None' : f.rate(o.rate), temp: f.temp(o.temp), aloft: f.temp(o.aloft), rh: `${Math.round(o.rh)}%`, wind: f.speed(o.wind), gust: f.speed(o.gust), dir: `${P.compass(o.dir)}, ${Math.round(o.dir)}°`, fog: o.fog < .003 ? 'None' : o.fog < .02 ? 'Mist' : o.fog < .1 ? 'Fog' : 'Dense', cape: o.cape < 150 ? 'No lightning' : `${Math.round(o.cape)} J/kg`, soilWet: `${Math.round(o.soilWet * 100)}%`, stage: o.stage < .05 ? 'Normal' : `+${f.depth(o.stage)}` };
    $('wAloftL').textContent = this.w.ctx.api.S.feet ? 'Temperature 5,000 ft up' : 'Temperature 1,500 m up'; for (const k of SLIDERS) { $('w_' + k).value = CURVE[k] ? CURVE[k][1](o[k]) : o[k]; $('w_' + k + 'O').value = S[k]; } $('wSoil').value = o.soil; $('wPreset').value = this.O.wxName || 'fair'; for (const b of $('wRate').children) b.setAttribute('aria-checked', +b.dataset.v === this.O.wxRate);
  }
  readout() {
    const f = this.fmt(), L = this.facts(), row = Object.fromEntries(L), h = this.here, busy = this.cur.rate > .05 || this.cur.fog > .01 || this.cur.wind > 8 || this.flood?.active || h?.depth > .005 || h?.radial > .13, A = [];
    if (busy && L.length) { A.push(`${row.Now}, ${f.temp(this.type.air)}`, `Wind ${row['Wind here']}`); if (h.depth > .005) A.push(`Snow and sleet ${f.depth(h.depth)}`); if (h.radial > .13) A.push(`Ice ${f.mm(h.radial)}`); if (row['Water here']) A.push(`Water ${row['Water here']}`); } for (const k of ['Trees down', 'Buildings', 'Power lines']) if (row[k]) A.push(k === 'Trees down' ? `Trees down: ${row[k].split('.')[0]}` : `${k}: ${row[k]}`); const t = A.join('\n'); if ($('wxHud').textContent !== t) $('wxHud').textContent = t;
    this.harm.readout(f, this.w.cam, this.w.nav.mode); if ($('weather').hidden) return; const s = JSON.stringify(L); if (s === this.lf) return; this.lf = s; $('wxFacts').replaceChildren(...L.flatMap(([a, b]) => { const x = document.createElement('dt'), y = document.createElement('dd'); x.textContent = a; y.textContent = b; return [x, y]; })); $('wPace').textContent = this.pace < .85 && this.O.wxRate > 1 ? `Running at about ${Math.max(1, Math.round(this.pace * this.O.wxRate))}×, as fast as this computer can move the water.` : '';
  }
  ui(on) {
    this.harm.ui(on);
    $('wPreset').replaceChildren(...Object.entries(P.PRESETS).map(([k, [n]]) => new Option(n, k)), new Option('Custom', 'custom')); const change = () => { this.show(); this.save(); };
    on($('wPreset'), 'change', e => { const q = P.PRESETS[e.target.value]; this.O.wxName = e.target.value; if (q) { const { soil, soilWet, stage } = this.O.wx; this.O.wx = { ...P.FAIR, soil, soilWet, stage, ...q[1] }; this.reset10 = true; this.w.pr = this.w.prMax; this.w.size(); } change(); });
    for (const k of SLIDERS) on($('w_' + k), 'input', e => { const o = this.O.wx, v = +e.target.value; o[k] = CURVE[k] ? CURVE[k][0](v) : v; if (k === 'wind') { o.gust = Math.max(o.gust, v * 1.25); this.reset10 = true; } if (k === 'gust') { o.wind = Math.min(o.wind, v); this.reset10 = true; } if (k === 'rate' && o.rate > .05) o.cover = Math.max(o.cover, .9); if (k === 'stage' && v > 0 && this.flood?.mask && !this.anyWater()) this.w.ctx.api.toast('No river, lake or shore is mapped in this area, so there is nothing to rise.'); if (!['soilWet', 'stage'].includes(k)) this.O.wxName = 'custom'; change(); });
    on($('wSoil'), 'change', e => { this.O.wx.soil = e.target.value; change(); }); on($('wRate'), 'click', e => { if (e.target.dataset.v) { this.O.wxRate = +e.target.dataset.v; change(); } }); on($('wRate'), 'keydown', this.w.ctx.api.seg('wRate'));
    on($('wStrike'), 'click', () => this.strikeNow()); on($('wClear'), 'click', () => { this.clear(); this.O.wx.stage = 0; change(); }); $('wSound').checked = false; on($('wSound'), 'change', e => this.sound.set(e.target.checked)); $('wVis').checked = !!this.O.wxVis; on($('wVis'), 'change', e => { this.O.wxVis = e.target.checked; this.save(); }); this.reset10 = true; this.show(); $('wxHud').textContent = ''; $('under').hidden = true;
  }
  anyWater() { const k = this.flood.mask; for (let i = 2; i < k.length; i += 4) if (k[i] > 127) return true; return false; }
  dispose() { this.harm.dispose(); this.flood?.dispose(); this.rain.dispose(); this.bolt.dispose(); this.sound.dispose(); }
}
