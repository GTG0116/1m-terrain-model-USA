// Damage: finds what the weather breaks, moves it, and keeps the account of what happened and why.
import * as THREE from 'three';
import { U, patch } from '../scene/shared.js';
import { terrainWind } from './physics.js';
import * as S from './strength.js';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), fract = v => v - Math.floor(v), $ = id => document.getElementById(id);
const WHY = { wet: 'Soaked soil lost its grip on the roots', root: 'The wind levered the roots out of the ground', snap: 'The trunk broke before the roots let go', ice: 'The weight of ice brought it down', snow: 'The weight of wet snow brought it down', flood: 'Fast floodwater tore it out', bolt: 'Lightning split the trunk' };
const DEBRIS = 36000;

export class Damage {
  constructor(world, O, save) { Object.assign(this, { w: world, O, save }); this.i = this.k = 0; this.reset(true); }
  reset(first) {
    this.max = 0; this.felled = { wet: 0, root: 0, snap: 0, ice: 0, snow: 0, flood: 0, bolt: 0 }; this.down = this.broke = 0; this.hits = 0; this.lines = 0; this.poles = 0; this.out = 0; this.nD = this.nS = 0; if (first) return;
    if (this.tr) { this.tr.D.fill(0); this.tr.v.fill(0); this.tr.why.fill(0); this.send(); } this.bl?.forEach(b => Object.assign(b, { d: 0, show: 0, water: 0, tree: 0, cause: '', gust: 0, made: 0, off: 0 })); if (this.bl) { this.w.blds.mend(); this.tDmg.image.data.fill(0); this.tDmg.needsUpdate = true; }
    this.pr?.forEach(p => { p.down = 0; }); if (this.pr) { const d = this.w.props.state.image.data; for (let i = 0; i < this.pr.length; i++) { d[i * 8 + 3] = 0; d.fill(0, i * 8 + 4, i * 8 + 8); } this.w.props.state.needsUpdate = true; } this.w.props?.spans.forEach((s, i) => { if (s.broken) { s.broken = false; this.w.props.drop(i, 1e9); } });
    for (const m of [this.stumps, this.bits]) if (m) m.geometry.instanceCount = 0; this.w.dirty = true;
  }
  /** Picks up trees, buildings and street objects as each finishes loading. */
  join() {
    const { forest: f, blds: b, props: p, scene } = this.w;
    if (f && !this.tr) { this.tr = { D: f.D, v: new Float32Array(f.n), why: new Uint8Array(f.n), lay: new Float32Array(f.n), dir: 1e9 }; this.stumps = this.make(scene, new THREE.CylinderGeometry(.82, 1, 1, 14).translate(0, .5, 0), Math.min(f.n, 50000), 'stump', /* glsl */`
        float k = clamp((uTime - iS.w) / 1.6, 0., 1.); k *= k; vec3 f = vec3(cos(iT.w), 0., sin(iT.w)), pos, nrm = normal; vC = iT.x > .5 ? vec3(.15, .11, .078) : normal.y > .5 ? vec3(.5, .37, .22) : vec3(.15, .115, .085);
        if (iT.x > .5) { vec3 ax = normalize(mix(vec3(0., 1., 0.), f, k)), s = vec3(-f.z, 0., f.x), t = cross(s, ax); float qa = atan(position.z, position.x), w = length(position.xz) * (.82 + .2 * sin(qa * 3. + iS.x) + .14 * sin(qa * 5. + iS.z)) / max(length(position.xz), .01); pos = iS.xyz + vec3(0., iT.y * .45 * k - .25, 0.) - f * iT.y * .3 * k + ax * (position.y - .5) * iT.z + (s * position.x + t * position.z) * iT.y * w; nrm = ax * normal.y + s * normal.x + t * normal.z; }
        else pos = iS.xyz + vec3(position.x * iT.y, position.y * iT.z + step(.9, position.y) * (sin(position.x * 7. + iS.x) + sin(position.z * 11.)) * iT.y * .5, position.z * iT.y);`); }
    if (b && !this.bl) { this.tDmg = b.state; this.bl = b.list.map(q => ({ ...q, f: S.buildingFactor(q), snow: S.snowLimit(q), hail: S.hailLimit(q), d: 0, show: 0, water: 0, tree: 0, cause: '', gust: 0, made: 0, off: 0 })); this.bits = this.make(scene, new THREE.BoxGeometry(1, 1, 1), DEBRIS, 'debris', /* glsl */`
        float k = clamp((uTime - iS.w) / 1.8, 0., 1.), c = cos(iT.x + (1. - k) * 9.), s = sin(iT.x + (1. - k) * 9.), a = iT.y + (1. - k) * 7.; vec3 q = position * vec3(iT.z, .035 + iT.w * .12, iT.w), n = normal; q = vec3(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a), q.z); n = vec3(n.x * cos(a) - n.y * sin(a), n.x * sin(a) + n.y * cos(a), n.z);
        vec3 pos = iS.xyz + vec3(q.x * c - q.z * s, q.y, q.x * s + q.z * c) + iV.xyz * (1. - k) + vec3(0., sin(k * 3.1416) * 5., 0.), nrm = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c); int ci = int(iV.w); vC = ci == 0 ? vec3(.44, .32, .19) : ci == 1 ? vec3(.36, .25, .15) : ci == 2 ? vec3(.52, .42, .28) : ci == 3 ? vec3(.07) : ci == 4 ? vec3(.6, .58, .53) : vec3(.55, .27, .3);`); }
    if (p && !this.pr) { this.pr = p.list.map((q, i) => ({ ...q, i, down: 0, lim: (S.PROP[q.k] || 1e9) * Math.exp(.13 * S.normal(q.x * .37 + q.z * .11)) })); this.grid(); }
  }
  make(scene, g0, cap, key, vPre) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', g0.attributes.position); g.setAttribute('normal', g0.attributes.normal); g.setIndex(g0.index); for (const k of ['iS', 'iT', 'iV']) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = 0;
    const h = { key, vPars: 'attribute vec4 iS, iT, iV; varying vec3 vC;', vPre, fPars: 'varying vec3 vC;', fColor: 'diffuseColor.rgb = vC * (.8 + .4 * texture2D(tNoise, vW.xz * .9).g);' }, m = new THREE.Mesh(g, patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), h)); m.frustumCulled = false; m.receiveShadow = true; m.cap = cap; scene.add(m); return m;
  }
  put(m, n, s, t, v = [0, 0, 0, 0]) { const i = n % m.cap, a = m.geometry.attributes; a.iS.array.set(s, i * 4); a.iT.array.set(t, i * 4); a.iV.array.set(v, i * 4); m.geometry.instanceCount = Math.min(m.cap, Math.max(m.geometry.instanceCount, i + 1)); m.fresh = true; }
  /** Which poles share a circuit, and which homes hang off it. A real line trips as a whole when one part is broken. */
  grid() {
    const P = this.pr, root = P.map((_, i) => i), find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }; this.w.props.spans.forEach(s => { if (s.i !== s.j) root[find(s.i)] = find(s.j); }); P.forEach((p, i) => p.net = p.k === 'pole' ? find(i) : -1); this.cut = new Set(); this.wired = false;
  }
  wire() { this.wired = true; const poles = this.pr.filter(p => p.k === 'pole'); for (const b of this.bl) { let m = 90 * 90, n = -1; for (const p of poles) { const d = (p.x - b.x) ** 2 + (p.z - b.z) ** 2; if (d < m) { m = d; n = p.net; } } b.net = n; } for (const p of this.pr) if (p.k === 'lamp' || p.k === 'signal') { let m = 90 * 90; for (const q of poles) { const d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2; if (d < m) { m = d; p.net = q.net; } } } }
  trip(net) { if (net < 0 || this.cut.has(net)) return; this.cut.add(net); const d = this.w.props.state.image.data; for (const p of this.pr) if (p.net === net) d[p.i * 8 + 3] = 1; this.w.props.state.needsUpdate = true; }
  snapSpan(i) { const s = this.w.props.spans[i]; if (s.broken) return; s.broken = true; if (s.i !== s.j) { this.lines++; this.trip(this.pr[s.i].net); } this.w.props.drop(i, U.uTime.value); }

  /** Strongest gust to pass a point in this step, mph. Hills count for half of their full effect, since damage is done over a whole crown or roof, not at the crest itself. */
  gust(x, z, lay) { const wx = this.w.wx, n = this.O.wxRate > 1 ? 1 + Math.round(Math.log2(this.O.wxRate) / 2) : 1; let g = wx.gust(x, z); for (let i = 1; i < n; i++) g = Math.max(g, wx.gust(x + Math.random() * 1600, z + Math.random() * 1600)); return g * (.5 + .5 * lay) * S.MPH; }       // a fast storm clock lets more gusts pass
  water(x, z) { const f = this.w.wx.flood; if (!f?.cells) return null; const i = Math.floor((x + f.meta.W / 2) / f.meta.W * f.nx / 8), j = Math.floor((z + f.meta.H / 2) / f.meta.H * f.ny / 8); if (i < 0 || j < 0 || i >= f.sum.width || j >= f.sum.height) return null; const o = (j * f.sum.width + i) * 4; return [f.cells[o + 2] / 64, f.cells[o + 3] * .7]; }

  update(dt, p, now) {
    this.join(); if (!this.O.wxHarm || U.uGrow.value < 1) return; const wx = this.w.wx, [dx, dz] = wx.dir, top = wx.cur.gust * S.MPH * 1.9; this.dirA = Math.atan2(dz, dx); this.dx = dx; this.dz = dz;
    const busy = top > 55 || wx.flood?.active || wx.here?.radial > 5 || wx.here?.depth > .1; if (busy) { this.trees(dt); this.houses(dt); this.street(dt); }
    if (this.bl) this.settle(dt); if (this.moved && now - (this.sent || 0) > 180) { this.sent = now; this.moved = false; this.send(); }
    for (const m of [this.stumps, this.bits]) if (m?.fresh) { m.fresh = false; for (const k of ['iS', 'iT', 'iV']) m.geometry.attributes[k].needsUpdate = true; }
    if (now < (this.shadeUntil || 0) && now - (this.shaded || 0) > 250) { this.shaded = now; this.w.dirty = true; }
  }
  trees(dt) {
    const f = this.w.forest, t = this.tr; if (!t || !f.n) return; const wx = this.w.wx, H = this.w.T.H, d = [this.dx, this.dz], leaf = U.uLand.value.x; if (Math.abs(t.dir - this.dirA) > .08) { t.dir = this.dirA; t.lay.fill(0); }
    for (let c = Math.min(f.n, Math.max(150, Math.ceil(f.n * dt))); c > 0; c--) {
      const i = this.i = (this.i + 1) % f.n, o = i * 4; if (t.D[o] >= 1) continue; const x = f.A[o], y = f.A[o + 1], z = f.A[o + 2], h = f.A[o + 3], ever = f.C[o + 3] === 128, dead = f.C[o + 3] === 255, lay = t.lay[i] ||= Math.min(1.5, terrainWind(H, x, z, d)), g = this.gust(x, z, lay), a = wx.at(y); if (g > this.max) this.max = g;
      const wet = clamp(wx.cur.soilWet + a.rainMm / 150, 0, 1), L = S.treeLimits({ h, leafy: dead ? 0 : ever ? 1 : leaf, ever, dead, seed: f.B[o + 3] * 1000 + i * .01 }, { wet, frozen: wx.cur.temp < -3, ice: a.radial, swe: a.swe }), lim = Math.min(L.uproot, L.snap) / S.WOODS, loss = lim > 0 ? S.stripped(g, lim) : .7;
      if (loss > t.D[o + 2] + .04) { t.D[o + 2] = loss; this.moved = true; }
      const q = this.w.wx.flood?.active ? this.water(x, z) : null, fl = q && q[0] > .5 && q[0] * q[1] > 4; if (g < lim && !fl) continue;
      const up = fl || L.ice >= .6 && L.uproot <= L.snap; this.fell(i, up, fl ? 'flood' : L.ice < .6 ? 'ice' : L.snow < .6 ? 'snow' : up ? wet > .75 ? 'wet' : 'root' : 'snap', g);
    }
  }
  /** Brings one tree down, and finds what it lands on. */
  fell(i, up, why, g) {
    const f = this.w.forest, t = this.tr, o = i * 4, [x, y, z, h] = f.A.subarray(o, o + 4), B = this.w.blds, a = this.dirA + (fract(f.B[o + 3] * 37.7) - .5) * .7, cx = Math.cos(a), cz = Math.sin(a), hs = up ? 0 : h * (.12 + .3 * fract(f.B[o + 3] * 13.7)), len = h - hs; let th = up ? 1.52 : Math.min(2.3, hs < len ? Math.acos(-hs / len) : 2.3), hit = -1;
    if (B && h > 4) for (let s = 1; s < len; s += 1) { const r = B.roof(x + cx * s, z + cz * s); if (r > y + 1.5) { const q = Math.atan2(s, r - y - hs); if (q < th) { th = q; hit = B.who(x + cx * s, z + cz * s); } } }
    t.D[o] = (up ? 1 : 2) + clamp(th / 2.5, .02, .96); t.D[o + 1] = U.uTime.value; t.D[o + 3] = a; t.v[i] = g; t.why[i] = Object.keys(WHY).indexOf(why) + 1; this.felled[why]++; this.down++; if (!up) this.broke++; this.moved = true; this.shadeUntil = performance.now() + 5000;
    if (h > 3) { const r = .05 + h * .0115; up ? this.put(this.stumps, this.nS++, [x, y, z, U.uTime.value], [1, clamp(h * .062, .35, 1.9), .4, a]) : this.put(this.stumps, this.nS++, [x, y, z, -1e3], [0, r, hs, a]); }
    if (hit >= 0 && this.bl && h > 7) { const b = this.bl[hit]; if (b) { this.hits++; b.tree++; this.harm(b, Math.min(5.9, 3.3 + h * .05 + (b.use === 6 ? 2 : 0)), 'A falling tree hit it', g); } }
    if (h > 6 && this.w.props) { const P = this.w.props.spans, x2 = x + cx * h, z2 = z + cz * h; for (let k = 0; k < P.length; k++) { const s = P[k]; if (s.broken || s.i === s.j) continue; const [ax, ay, az] = s.a, [bx, , bz] = s.b, D = (x2 - x) * (bz - az) - (z2 - z) * (bx - ax); if (Math.abs(D) < 1e-6) continue; const u = ((ax - x) * (bz - az) - (az - z) * (bx - ax)) / D, v = ((ax - x) * (z2 - z) - (az - z) * (x2 - x)) / D; if (u > 0 && u < 1 && v > 0 && v < 1 && Math.hypot(ax + (bx - ax) * v - x, ay - y) < h) this.snapSpan(k); } }
  }
  /** A lightning strike at this point; big currents split the tree they hit. */
  struck(p, kA) { const f = this.w.forest; if (!this.tr || !this.O.wxHarm || kA < 18) return; for (const i of f.cells.get(Math.floor(p[0] / f.cs) * 4096 + Math.floor(p[2] / f.cs)) || []) if (Math.abs(f.A[i * 4] - p[0]) < .01 && Math.abs(f.A[i * 4 + 2] - p[2]) < .01 && this.tr.D[i * 4] < 1) return this.fell(i, false, 'bolt', 0); }
  harm(b, d, cause, g) { if (d <= b.d + .02) return; b.d = d; b.cause = cause; b.gust = g; }
  houses(dt) {
    const L = this.bl; if (!L?.length) return; const wx = this.w.wx, d = [this.dx, this.dz]; for (let c = Math.min(L.length, Math.max(20, Math.ceil(L.length * dt * 1.5))); c > 0; c--) {
      const b = L[this.k = (this.k + 1) % L.length]; if (b.lt !== this.dirA) { b.lt = this.dirA; b.lay = Math.min(1.5, terrainWind(this.w.T.H, b.x, b.z, d)); } const g = this.gust(b.x, b.z, b.lay), a = wx.at(b.y); if (g > this.max) this.max = g; this.harm(b, S.windDamage(g, b.f, b.top > 20), 'Wind', g);
      if (wx.hail > b.hail && wx.cur.rate > 5 && wx.cur.temp > 5) this.harm(b, Math.min(3.4, 1.8 + (wx.hail - b.hail) * .5), 'Hail bruised and split the shingles', g); if (a.swe > b.snow && b.top < 20) this.harm(b, 6.6, 'The weight of snow broke the roof', g);
      const q = wx.flood?.active ? this.water(b.x, b.z) : null; if (q) { if (q[0] > b.water + .02) { b.water = q[0]; b.dirty = true; } if (b.top < 13) this.harm(b, S.floodDamage(q[0], q[1], b), 'Fast, deep floodwater', g); }
    }
  }
  /** Eases each building toward its damage and scatters what came off it downwind. */
  settle(dt) {
    const D = this.tDmg.image.data, T = U.uTime.value; let ch = false; if (this.pr && !this.wired) this.wire(); for (const b of this.bl) {
      const off = b.d >= 4 && b.use !== 6 || this.cut?.has(b.net) ? 1 : 0; if (off !== b.off) { b.off = off; b.dirty = true; } if (b.show === b.d && !b.dirty) continue; b.dirty = false; ch = true; b.show = Math.min(b.d, b.show + dt * 3.2); D[b.id * 4] = b.show; D[b.id * 4 + 1] = b.water; D[b.id * 4 + 2] = b.off; if (b.show > 3) this.shadeUntil = performance.now() + 1500;
      if (b.show >= 7.5 && !b.open) { b.open = true; this.w.blds.raze(b.id); }
      const want = Math.min(420, Math.round(Math.sqrt(b.area) * (b.show < 2 ? 0 : b.show < 5.5 ? (b.show - 2) * 1.3 : 5 + (b.show - 5.5) * 5.5))), R = Math.sqrt(b.area) / 2, H = this.w.T.H; for (; b.made < want; b.made++) {
        const r = Math.random, e = r(), near = b.show > 6 && e < .55, far = near ? 0 : R + (4 + b.show * 3.2) * r() ** 1.6, s = near ? [(r() - .5) * 1.9 * R, (r() - .5) * 1.9 * R] : [this.dx * far + (r() - .5) * (R * 1.8 + far * .5), this.dz * far + (r() - .5) * (R * 1.8 + far * .5)], x = b.x + s[0], z = b.z + s[1], g = near ? b.y + r() * (b.show > 7 ? 1.1 : .4) + .15 : H.at(x, z) + .06, roof = b.show < 5.5, big = !roof && r() < .3;
        this.put(this.bits, this.nD++, [x, g, z, T + r() * .5], [r() * 6.28, near ? (r() - .5) * 1.1 : (r() - .5) * .25, roof ? .35 + r() * .6 : 1 + r() * 2.8, roof ? .3 + r() * .3 : big ? .8 + r() * .8 : .1 + r() * .14], [-s[0] * .8, Math.max(2, b.top * .8), -s[1] * .8, roof ? r() < .8 ? 3 : 1 : big ? [4, 4, 5, 2][r() * 4 | 0] : r() * 3 | 0]);
      }
    }
    if (ch) this.tDmg.needsUpdate = true;
  }
  street() {
    const P = this.pr; if (!P?.length) return; const wx = this.w.wx, d = [this.dx, this.dz], st = this.w.props.state; for (let c = Math.min(P.length, 40); c > 0; c--) {
      const p = P[this.pk = ((this.pk || 0) + 1) % P.length]; if (p.down || p.lim > 1e6) continue; const g = this.gust(p.x, p.z, Math.min(1.5, terrainWind(this.w.T.H, p.x, p.z, d))) * .92, ice = wx.at(p.y).radial, wired = p.k === 'pole' || p.k === 'pylon', q = wx.flood?.active ? this.water(p.x, p.z) : null; if (g < p.lim * (wired ? S.iceOnLines(ice) : 1) && !(q && q[0] * q[1] > 5 && p.h < 20)) continue;
      const mid = p.k === 'pole' ? .12 + .25 * Math.random() : p.k === 'pylon' || p.k === 'tower' ? .38 : p.k === 'palm' ? .3 : 0, hb = p.h * mid, len = p.h - hb, th = mid && hb < len ? Math.acos(-hb / len) : 1.53, o = p.i * 8; p.down = 1; p.gust = g; this.poles += wired ? 1 : 0; st.image.data.set([th, this.dirA + (Math.random() - .5) * .5, U.uTime.value, hb], o + 4); st.image.data[o + 3] = 1; st.needsUpdate = true; this.shadeUntil = performance.now() + 5000;
      this.w.props.spans.forEach((s, k) => { if (s.i === p.i || s.j === p.i) this.snapSpan(k); });
    }
  }
  send() { const f = this.w.forest; f.fg.attributes.iD.needsUpdate = true; f.force = true; }
  vis(trees, blds) { this.showT = trees; this.showB = blds; if (this.stumps) this.stumps.visible = trees; if (this.bits) this.bits.visible = blds; }

  // ---- the account
  facts(f) {
    const L = [], n = v => v.toLocaleString('en-US'), T = this.tr ? this.w.forest.n : 0; if (!this.O.wxHarm) return L; const m = this.max / S.MPH; if (this.max > 40) L.push(['Strongest gust', `${f.speed(m)} on the most exposed ground${S.EF(this.max) ? `, as in an ${S.EF(this.max)} tornado` : ''}`]);
    if (this.down) { const sn = this.broke, up = this.down - sn; L.push(['Trees down', `${n(this.down)} of ${n(T)} (${Math.max(1, Math.round(this.down / T * 100))}%). ${n(up)} uprooted, ${n(sn)} snapped`]); }
    if (this.bl) { let a = 0, b = 0, c = 0, w = 0, o = 0; for (const q of this.bl) { if (q.d >= 7) c++; else if (q.d >= 4) b++; else if (q.d >= 1.5) a++; if (q.water > .3) w++; o += q.off; } if (a + b + c) L.push(['Buildings', `${[[a, 'damaged'], [b, 'badly damaged'], [c, 'destroyed']].filter(q => q[0]).map(q => `${n(q[0])} ${q[1]}`).join(', ')}, of ${n(this.bl.length)}`]); if (this.hits) L.push(['Trees on roofs', n(this.hits)]); if (w) L.push(['Water indoors', `${n(w)} building${w > 1 ? 's' : ''}`]); if (o) L.push(['Without power', `${n(o)} buildings`]); }
    if (this.poles || this.lines) L.push(['Power lines', `${n(this.poles)} poles and towers down, ${n(this.lines)} wires on the ground`]); return L;
  }
  lessons(f) {
    const L = [], F = this.felled, g = this.max, wx = this.w.wx; if (!this.O.wxHarm) return L; if (g > 65) L.push(`Wind force grows with the square of speed. A ${f.speed(g / S.MPH)} gust pushes ${(g * g / 2500).toFixed(g > 150 ? 0 : 1)} times as hard as a ${f.speed(50 / S.MPH)} one.`);
    if (F.wet > 5) L.push('Rain comes first, then the wind. Soaked soil holds roots loosely, so whole trees tip over with the soil still attached.'); if (F.snap > 20 && F.snap > (F.wet + F.root) * .5) L.push('When roots hold firm, the trunk fails instead and leaves a broken stump.'); if (F.ice > 0 || wx.here?.radial > 10) L.push('Half an inch of ice can add 500 pounds to one span of wire, and makes branches many times heavier.'); if (F.snow > 0) L.push('Snow is worst while leaves are still on, because they catch far more of it than bare twigs.');
    if (this.bl?.some(b => b.d >= 6)) L.push('A roof ties the walls together. Once wind gets in through a broken window or garage door it pushes the roof up from inside, and walls with no roof soon fall.'); if (this.bl?.some(b => b.water > .3)) L.push('FEMA says a single inch of water in a home can cause $25,000 of damage.'); if (this.cut?.size) L.push('One broken wire can shut off a whole neighborhood. Treat every fallen line as live and stay well away.'); return L.slice(0, 5);
  }
  /** Explains the damaged thing nearest the middle of the view. */
  look(cam, f) {
    const p = cam.position, v = cam.getWorldDirection(this.v ??= new THREE.Vector3()); let best = .11, out = ''; const see = (x, y, z, R, say) => { const X = x - p.x, Y = y - p.y, Z = z - p.z, d = Math.hypot(X, Y, Z); if (d > R || d < 1) return; const a = Math.acos(clamp((X * v.x + Y * v.y + Z * v.z) / d, -1, 1)) + d * .0006; if (a < best) { best = a; out = say(); } };
    const F = this.w.forest, t = this.tr, s = g => f.speed(g / S.MPH); if (t && this.down && this.showT) for (let i = Math.floor((p.x - 60) / 48); i <= Math.floor((p.x + 60) / 48); i++) for (let j = Math.floor((p.z - 60) / 48); j <= Math.floor((p.z + 60) / 48); j++) for (const k of F.cells.get(i * 4096 + j) || []) { if (t.D[k * 4] < 1 || F.A[k * 4 + 3] < 3) continue; const o = k * 4, h = F.A[o + 3], l = h * .25; see(F.A[o] + Math.cos(t.D[o + 3]) * l, F.A[o + 1] + 1, F.A[o + 2] + Math.sin(t.D[o + 3]) * l, 60, () => `${f.depth(h)} tree, ${t.D[o] < 2 ? 'uprooted' : 'snapped'}${t.v[k] > 5 ? ` in a ${s(t.v[k])} gust` : ''}. ${Object.values(WHY)[t.why[k] - 1]}.`); }
    if (this.bl && this.showB) for (const b of this.bl) if (b.d >= 1.5 || b.water > .3) see(b.x, b.y + b.top * .4, b.z, 130, () => { const L = []; if (b.d >= 1.5) L.push(`${b.cause.startsWith('A falling') ? 'Roof crushed' : S.STATE[Math.floor(b.d)]}. ${b.cause === 'Wind' ? `Gusts reached ${s(b.gust)} here. ${S.BECAUSE(b.d).slice(0, -1)}` : b.cause}${b.cause !== 'Wind' && b.tree > 1 ? `, one of ${b.tree}` : ''}.`); if (b.water > .3) L.push(`Water rose ${f.depth(b.water)} deep.`); return L.join(' '); });
    if (this.pr) for (const q of this.pr) if (q.down) see(q.x, q.y + 1, q.z, 60, () => `${{ pole: 'Utility pole', pylon: 'Transmission tower', lamp: 'Street light', signal: 'Traffic light', tower: 'Tower' }[q.k] || 'This'} down in a ${s(q.gust)} gust${q.k === 'pole' ? '. Ice on the wires and falling trees make poles fail sooner' : ''}.`); return out;
  }
  ui(on) {
    $('wHarm').checked = this.O.wxHarm; on($('wHarm'), 'change', e => { this.O.wxHarm = e.target.checked; if (!e.target.checked) this.mend(); this.save(); }); on($('wMend'), 'click', () => this.mend()); $('why').hidden = true;
    $('wLadder').replaceChildren(...S.LADDER.map(([v, t]) => { const l = document.createElement('li'), b = document.createElement('b'); l.dataset.v = v; l.append(b, ' ' + t); return l; }));
  }
  mend() { this.reset(); this.bl?.forEach(b => b.open = false); if (this.pr) this.cut = new Set(); $('why').hidden = true; this.txt = ''; }
  readout(f, cam, mode) {
    const g = this.w.wx.cur.gust * S.MPH, say = this.O.wxHarm && (mode === 'walk' || mode === 'fly') ? this.look(cam, f) : ''; if (say !== this.txt) { this.txt = say; $('why').textContent = say; } $('why').hidden = !say || innerWidth < 760 && !$('weather').hidden; if ($('weather').hidden) return;
    let at = null; for (const l of $('wLadder').children) { l.firstChild.textContent = f.speed(l.dataset.v / S.MPH); if (g >= l.dataset.v - 1) at = l; l.classList.remove('now'); } at?.classList.add('now'); const L = this.lessons(f), k = JSON.stringify(L); if (k !== this.lk) { this.lk = k; $('wWhy').replaceChildren(...L.map(t => { const p = document.createElement('p'); p.textContent = t; return p; })); }
  }
  dispose() { for (const m of [this.stumps, this.bits]) if (m) { this.w.scene.remove(m); m.geometry.dispose(); m.material.dispose(); } $('why').hidden = true; }
}
