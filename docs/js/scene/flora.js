// Trees placed from lidar (position, height, crown width, crown base) and grass around the viewer.
import * as THREE from 'three';
import { U, patch, dummyNormals } from './shared.js';
import { SEASON, evergreenShare } from './season.js';

function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Conifer spray, broadleaf cluster, bare twigs. Grey in red; blue holds a random number per leaf, so leaves can fall one by one. */
function leafAtlas() {
  const c = new OffscreenCanvas(1536, 512), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = 'rgba(120,120,120,0)'; g.fillRect(0, 0, 1536, 512); g.lineCap = 'round';
  const needle = (x, y, a, l, v) => { g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 2.2 + r() * 1.8; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); };
  const twig = (x0, y0, a, L, d) => {
    for (let t = 0; t < L; t += d ? 7.5 : 8) {
      const x = x0 + Math.cos(a) * t, y = y0 + Math.sin(a) * t, k = 1 - t / L * .55;
      for (const s of [-1, 1]) needle(x, y, a + s * (.55 + r() * .5), (d ? 20 : 26) * k, 95 + r() * 130 | 0);
      if (!d && t > 24 && t < L - 20 && r() < .62) for (const s of [-1, 1]) twig(x, y, a + s * (.6 + r() * .3), (L - t) * .46 * (.6 + r() * .55), 1);
    }
  };
  twig(12, 256, 0, 478, 0);
  g.save(); g.beginPath(); g.rect(520, 4, 500, 504); g.clip();
  for (let i = 0; i < 330; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * 212, x = 768 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, s = 13 + r() * 13, v = 85 + (i / 330) * 95 + r() * 55 | 0;
    g.save(); g.translate(x, y); g.rotate(r() * 6.283); g.fillStyle = `rgb(${v},${v},${50 + r() * 155 | 0})`; g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(-s * .2, -s * .85, s, 0); g.quadraticCurveTo(-s * .2, s * .85, -s, 0); g.fill();
    g.restore();
  }
  g.restore();
  const bare = (x0, y0, a, L, w, n) => { let x = x0, y = y0; const S = 8, h = r() < .5 ? 0 : 1; for (let i = 1; i <= S; i++) { a += (r() - .5) * .34; const X = x + Math.cos(a) * L / S, Y = y + Math.sin(a) * L / S, v = 150 + r() * 60 | 0; g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = Math.max(1.5, w * (1 - i / S * .75)); g.beginPath(); g.moveTo(x, y); g.lineTo(X, Y); g.stroke(); x = X; y = Y; if (n && i > 1 && r() < .8) bare(x, y, a + ((i + h) % 2 ? 1 : -1) * (.3 + r() * .55), L * (1.05 - i / S * .8) * (.4 + r() * .4), w * .5, n - 1); } };
  g.save(); g.beginPath(); g.rect(1032, 4, 500, 504); g.clip(); bare(1034, 256, 0, 480, 9, 3); g.restore();
  g.fillStyle = '#b4b4b4'; g.fillRect(0, 0, 10, 10);                       // opaque texel block used by trunks
  const d = g.getImageData(0, 0, 1536, 512), t = new THREE.DataTexture(new Uint8Array(d.data.buffer), 1536, 512, THREE.RGBAFormat);
  // spread colour into transparent texels so mip-maps do not darken edges
  for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] < 8) { t.image.data[i] = t.image.data[i + 1] = t.image.data[i + 2] = 135; }
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}

class Build {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  v(p, n, u, v, ao, leaf, id = 0) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v); this.c.push(ao, leaf, id); return this.p.length / 3 - 1; }
  tube(a, b, ra, rb, seg = 6) {
    const d = b.clone().sub(a).normalize(), s = new THREE.Vector3(Math.abs(d.y) > .9 ? 1 : 0, Math.abs(d.y) > .9 ? 0 : 1, 0).cross(d).normalize(), t = d.clone().cross(s), o = [];
    for (let k = 0; k <= seg; k++) { const q = k / seg * 6.2832, n = s.clone().multiplyScalar(Math.cos(q)).addScaledVector(t, Math.sin(q)); o.push(this.v(a.clone().addScaledVector(n, ra), n, .003, .006, .75, 0), this.v(b.clone().addScaledVector(n, rb), n, .003, .006, .6, 0)); }
    for (let k = 0; k < seg; k++) { const j = k * 2; this.i.push(o[j], o[j + 2], o[j + 1], o[j + 1], o[j + 2], o[j + 3]); }
  }
  /** Flat spray of bare twigs from a along d. */
  twig(a, d, L, w, roll) {
    const s = d.clone().cross(new THREE.Vector3(.3, .9, .2)).normalize(), t = s.clone().cross(d), k = s.multiplyScalar(Math.cos(roll)).addScaledVector(t, Math.sin(roll)), n = d.clone().multiplyScalar(.5).add(new THREE.Vector3(0, .6, 0)).normalize(), o = [];
    for (const [x, y] of [[0, -1], [1, -1], [1, 1], [0, 1]]) o.push(this.v(a.clone().addScaledVector(d, L * x).addScaledVector(k, w * y), n, .674 + x * .322, .5 + y * .485, .8, 0)); this.i.push(o[0], o[1], o[2], o[0], o[2], o[3]);
  }
  geo(R, H) {
    const g = new THREE.BufferGeometry(); for (let k = 0; k < this.p.length; k += 3) { this.p[k] /= R; this.p[k + 1] /= H; this.p[k + 2] /= R; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('aL', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i);
    g.userData = { R, H }; return g;
  }
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

function conifer(seed, base) {
  const r = rng(seed), b = new Build(), H = 16, R = 3.1; b.tube(V(0, 0, 0), V(0, H * .97, 0), .23, .03, 7);
  const levels = Math.round(31 * (1 - base * .6));
  for (let l = 0; l < levels; l++) {
    const t = l / (levels - 1), y = H * (base + (1 - base) * t ** .92 * .985), rad = R * (1 - t) ** .8 * (.82 + r() * .3) * (t < .08 ? .75 : 1) + .22, n = t > .88 ? 5 : t > .5 ? 7 : 8, o = r() * 6.28;
    for (let k = 0; k < n; k++) {
      const a = o + k / n * 6.283 + (r() - .5) * .4, L = rad * (.8 + r() * .35), dir = V(Math.cos(a), 0, Math.sin(a)), side = V(-dir.z, 0, dir.x), dr = -.12 - .26 * (1 - t) + r() * .12, w = L * .4 + .16, roll = (r() - .5) * .9;
      const cols = [0, .5, 1].map(s => { const c = V(0, y, 0).addScaledVector(dir, L * s); c.y += L * (dr * s + .16 * s * s); return c; });
      const sv = side.clone().multiplyScalar(Math.cos(roll)).add(V(0, Math.sin(roll), 0)).multiplyScalar(w), id = [];
      cols.forEach((c, s) => { const ao = .34 + .66 * (s / 2) ** .8, nn = dir.clone().multiplyScalar(.75).add(V(0, .62, 0)).normalize(); for (const q of [-1, 1]) id.push(b.v(c.clone().addScaledVector(sv, q), nn.clone().addScaledVector(side, q * .3).normalize(), .008 + s / 2 * .317, .5 + q * .46, ao * (.72 + .28 * t), 1)); });
      for (let s = 0; s < 2; s++) b.i.push(id[s * 2], id[s * 2 + 1], id[s * 2 + 2], id[s * 2 + 2], id[s * 2 + 1], id[s * 2 + 3]);
    }
  }
  return b.geo(R, H);
}
function broadleaf(seed, base, bush) {
  const r = rng(seed), b = new Build(), H = bush ? 1.6 : 11, R = bush ? 1 : 4, cy = H * (base + (1 - base) * .54), ry = H * (1 - base) * .5;
  const lumps = []; const nl = bush ? 5 : 11;
  for (let k = 0; k < nl; k++) { const a = k * 2.4 + r(), e = k / nl * 1.7 - .72, q = Math.sqrt(Math.max(.1, 1 - e * e)); lumps.push([V(Math.cos(a) * q * R * .54, cy + e * ry * .64, Math.sin(a) * q * R * .54), .4 + r() * .16]); }
  const any = () => V(r() - .5, r() - .5, r() - .5).normalize();
  if (!bush) {                                                             // trunk, limbs, branches, then sprays of twigs that show once the leaves are gone
    const f0 = H * Math.max(.16, base * .9), fork = V(.1, f0, 0), crown = V(-.05, Math.min(H * .74, f0 + H * .42), .08); b.tube(V(0, 0, 0), fork, .27, .2, 7); b.tube(fork, crown, .2, .08, 6); b.tube(crown, V(0, H * .95, 0), .08, .02, 4);
    lumps.forEach(([c, q], k) => {
      const t = Math.min(.95, k / nl * .9 + r() * .08), s = fork.clone().lerp(crown, t), m = s.clone().lerp(c, .55).add(V(0, -.25 + r() * .2, 0)); b.tube(s, m, .11 - t * .04, .065, 5); b.tube(m, c, .065, .035, 4);
      for (let i = 0; i < 6; i++) { const o = c.clone().setY((c.y - cy) * 1.3).multiplyScalar(.25).add(any().multiplyScalar(1.1)).normalize(); o.y = Math.abs(o.y) * .6 + o.y * .4 + .12; o.normalize(); const e = c.clone().addScaledVector(o, R * q * .5); if (i < 3) b.tube(i ? m.clone().lerp(c, .3 + i * .3) : c, e, .034, .014, 3); b.twig(i < 3 ? m.clone().lerp(c, .8) : c, o, R * q * (i < 3 ? .78 : 1), R * q * .55, r() * 3.1); }
    });
  } else for (let i = 0; i < 16; i++) { const o = V((r() - .5) * 1.5, .75 + r() * .5, (r() - .5) * 1.5).normalize(); b.twig(V(o.x * .1, 0, o.z * .1), o, 1.1 + r() * .45, .5, r() * 3.1); }
  const cards = bush ? 60 : 210;
  for (let k = 0; k < cards; k++) {
    const [c, q] = lumps[k % nl], z = r() * 2 - 1, a = r() * 6.283, s = Math.sqrt(1 - z * z), o = V(s * Math.cos(a), z, s * Math.sin(a)), d = .62 + .42 * r(), p = c.clone().add(V(o.x * R * q * d, o.y * ry * q * 1.05 * d, o.z * R * q * d));
    const out = V(p.x / R, (p.y - cy) / ry, p.z / R), rr = Math.min(1, out.length()), n = out.clone().normalize().multiplyScalar(.75).addScaledVector(o, .5).normalize();
    const f = any().multiplyScalar(.8).add(n).normalize(), t = f.clone().cross(V(.31, .9, .3)).normalize(), u = f.clone().cross(t), w = (bush ? .33 : 1.12) * (.78 + r() * .5), ao = Math.max(.25, .22 + .8 * rr ** 1.6) * (.72 + .28 * Math.min(1, Math.max(0, (p.y - H * base) / (H * (1 - base))))), id = [], no = r();
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) id.push(b.v(p.clone().addScaledVector(t, x * w).addScaledVector(u, y * w), n, .5 + x * .157, .5 + y * .47, ao, 1, no));
    b.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
  }
  return b.geo(R, H);
}
/** Standing dead tree: bare, broken wood with few fine twigs left. */
function snag(seed, con) {
  const r = rng(seed), b = new Build(), H = 14, R = con ? 1.9 : 3;
  if (con) {
    b.tube(V(0, 0, 0), V(.12, H * .55, .05), .24, .15, 7); b.tube(V(.12, H * .55, .05), V(.05, H * .985, .16), .15, .05, 6);
    for (let k = 0; k < 40; k++) { const t = .16 + .8 * k / 40, a = k * 2.4 + r(), L = (.35 + r() * .95) * R * (1.05 - t * .72), d = V(Math.cos(a), -.28 + r() * .3, Math.sin(a)).normalize(), p = V(.1, H * t, .08), e = p.clone().addScaledVector(d, L); b.tube(p, e, .042, .012, 3); if (r() < .3) b.twig(p.clone().addScaledVector(d, L * .35), d, L * .8, L * .3, r() * 3); }
  } else {
    const f = V(.15, H * .4, 0), c = V(-.1, H * .68, .2); b.tube(V(0, 0, 0), f, .3, .21, 7); b.tube(f, c, .21, .12, 6); b.tube(c, V(.1, H * .98, 0), .12, .03, 5);
    for (let k = 0; k < 9; k++) { const a = k * 2.4 + r(), s = f.clone().lerp(c, k / 9), d = V(Math.cos(a), .75 + r() * .7, Math.sin(a)).normalize(), L = 1.8 + r() * 2.1, e = s.clone().addScaledVector(d, L); b.tube(s, e, .095, .045, 5); for (let i = 0; i < 3; i++) { const g = d.clone().add(V(r() - .5, r() * .6 - .1, r() - .5).multiplyScalar(1.5)).normalize(), p = s.clone().lerp(e, .5 + i * .24), l = .7 + r() * 1.3; b.tube(p, p.clone().addScaledVector(g, l), .034, .01, 3); if (r() < .45) b.twig(p.clone().addScaledVector(g, l * .4), g, l, l * .42, r() * 3); } }
  }
  return b.geo(R, H);
}

const ELS = [6, 36, 74].map(d => d * Math.PI / 180), CELL = 256;
const ALPHA = /* glsl */`float al(sampler2D t, vec2 uv, float a){ vec2 s = vec2(textureSize(t, 0)), d = max(abs(dFdx(uv * s)), abs(dFdy(uv * s))); return a * (1. + max(0., log2(max(d.x, d.y))) * .28); }`;

// How far a treetop leans downwind, m: drag grows with the square of the wind and with height, until the crown streamlines.
const BEND = `
float bend(float v, float h){ return h * .34 * (1. - exp(-v * v / 1500.)) * clamp(h / 12., .45, 1.15); }
float wxIce(float y){ return band(y).w; }
// iD: kind (1 uprooted, 2 snapped) + lean / 2.5, moment it fell, share of leaves stripped, direction it fell
float fallen(vec4 d, float h){ float k = clamp((uTime - d.y) / (.6 + sqrt(h) * .35), 0., 1.); return fract(d.x) * 2.5 * k * k; }
float breakAt(vec4 d, float h, float r){ return d.x < 2. ? 0. : h * (.12 + .3 * fract(r * 13.7)); }`;

export class Forest {
  constructor(renderer, scene, H, rows, meta) {
    this.H = H; this.scene = scene; this.n = rows.length / 10;
    this.leaf = leafAtlas();
    this.models = [conifer(11, .05), conifer(12, .2), conifer(13, .42), broadleaf(21, .1), broadleaf(22, .24), broadleaf(23, .42), broadleaf(31, .02, true), snag(41, true), snag(42, false)];
    this.bake(renderer); this.place(rows, meta); this.near(); this.uNear = { value: new THREE.Vector3(1e9, 1e9, 0) }; this.uSh = { value: new THREE.Vector3(0, 0, 0) };
    this.far(); this.last = V(1e9, 0, 0);
  }
  bake(R) {
    const n = this.models.length, mk = () => new THREE.WebGLRenderTarget(n * CELL, 6 * CELL, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.aC = mk(); this.aN = mk(); const s = new THREE.Scene(), cam = new THREE.OrthographicCamera(), old = R.getRenderTarget(), cc = new THREE.Color(), ca = R.getClearAlpha(); R.getClearColor(cc);
    const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { t: { value: this.leaf }, pass: { value: 0 }, bare: { value: 0 }, S: { value: V(1, 1, 1) } }, toneMapped: false,
      vertexShader: 'attribute vec3 aL; uniform vec3 S; uniform float bare; varying vec2 vU; varying vec3 vA, vN; void main(){ vU = uv; vA = aL; vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * S * (bare > .5 && aL.y > .5 ? 0. : 1.), 1.); }',
      fragmentShader: 'uniform sampler2D t; uniform float pass; varying vec2 vU; varying vec3 vA, vN; void main(){ vec4 c = texture2D(t, vU); if (c.a < mix(.2, .45, vA.y)) discard; gl_FragColor = pass < .5 ? vec4(c.r * vA.x, vA.y, mix(vA.z * .6 + .2, c.b, .6), 1.) : vec4(normalize(vN) * .5 + .5, 1.); }' });
    const mesh = new THREE.Mesh(this.models[0], m); mesh.frustumCulled = false; s.add(mesh);
    for (const [k, rt] of [this.aC, this.aN].entries()) {
      R.setRenderTarget(rt); R.setClearColor(0x000000, 0); R.clear(); R.autoClear = false; m.uniforms.pass.value = k;
      for (const bare of [0, 1]) this.models.forEach((g, i) => ELS.forEach((e, j) => {
        m.uniforms.bare.value = bare;
        const { R: r, H: h } = g.userData, hw = r * 1.14, hh = (h * Math.cos(e) + 2 * r * Math.sin(e)) / 2 * 1.06; mesh.geometry = g; m.uniforms.S.value.set(r, h, r);
        Object.assign(cam, { left: -hw, right: hw, top: hh, bottom: -hh, near: .1, far: 200 }); cam.position.set(0, h / 2 + Math.sin(e) * 90, Math.cos(e) * 90); cam.lookAt(0, h / 2, 0); cam.updateProjectionMatrix();
        rt.viewport.set(i * CELL, (j + bare * 3) * CELL, CELL, CELL); R.setRenderTarget(rt); R.render(s, cam);
      }));
      rt.viewport.set(0, 0, n * CELL, 6 * CELL); R.autoClear = true;
    }
    R.setRenderTarget(old); R.setClearColor(cc, ca); m.dispose();
  }
  place(t, meta) {
    const n = this.n, A = this.A = new Float32Array(n * 4), B = this.B = new Float32Array(n * 4), C = this.C = new Uint8Array(n * 4), D = this.D = new Float32Array(n * 4), lin = Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), r = rng(9), keep = evergreenShare(meta.lat, meta.lng, meta.base); let fallers = 0; this.dead = [];
    this.cs = 48; this.cells = new Map(); let hs = [];
    for (let i = 0; i < n; i++) {
      const o = i * 10, x = t[o] - meta.W / 2, z = meta.H / 2 - t[o + 1], h = t[o + 2], con = t[o + 5], bush = h < 2.3, q = r();
      A.set([x, this.H.at(x, z) - .08, z, h], i * 4);
      const c = q < con, dead = t[o + 9] > .5, ever = c || r() < keep, vr = Math.min(2, Math.max(0, Math.round((t[o + 4] - .12) / .17 + (r() - .5) * .9))); B.set([t[o + 3], r() * 6.283, dead ? (c ? 7 : 8) : bush ? 6 : (c ? 0 : 3) + vr, r()], i * 4); if (dead) this.dead.push(i); else if (!ever) fallers++;
      // imagery colour, lifted because overhead photos see mostly shaded crowns, then nudged toward foliage green
      let R = lin[t[o + 6] | 0], G = lin[t[o + 7] | 0], b = lin[t[o + 8] | 0]; const l = Math.max(.012, .3 * R + .59 * G + .11 * b), tl = Math.min(.24, Math.max(.075, l * 1.55)) * (c ? .82 : 1.08) * (.86 + r() * .28);
      const g = c ? [.62, 1.12, .52] : [.74, 1.17, .3], gr = Math.min(1, Math.max(0, (G / Math.max(R, 1e-4) - .96) * 5)), mx = ever ? .05 + .49 * gr : .54 + .3 * (1 - gr);   // autumn colour comes from the date, not from a photo taken in autumn
      [R, G, b] = [R, G, b].map((v, k) => Math.min(1, (v / l * (1 - mx) + g[k] * mx) * tl)); C.set([Math.sqrt(R) * 255, Math.sqrt(G) * 255, Math.sqrt(b) * 255, dead ? 255 : ever ? 128 : 0], i * 4);
      const k = Math.floor(x / this.cs) * 4096 + Math.floor(z / this.cs); let a = this.cells.get(k); a || this.cells.set(k, a = []); a.push(i);
    }
    U.uLand.value.w = n ? fallers / n : 0;
  }
  near() {
    const CAP = this.CAP = 1900; this.nm = [];
    const v = /* glsl */`float cr = cos(iB.y), sr = sin(iB.y); vec3 q = position; q.xz = mat2(cr, sr, -sr, cr) * q.xz * iB.x;
      vec3 pos = iA.xyz + vec3(q.x, q.y * iA.w, q.z) * uGrow;
      float wv = windAt(iA.xz), sw = q.y * q.y * iA.w * .011 * clamp(.35 + wv * .22, .35, 3.4);
      pos.xz += uWind.xy * bend(wv, iA.w) * q.y * q.y * uGrow; pos.y -= bend(wv, iA.w) * bend(wv, iA.w) / max(iA.w, 1.) * .5 * q.y * q.y; pos.xz += sw * vec2(sin(uTime * 1.1 + iA.x * .21 + q.y * 2.), cos(uTime * .9 + iA.z * .19 + q.x));
      pos.y += aL.y * length(q.xz) * .02 * clamp(.5 + wv * .18, .5, 3.) * sin(uTime * 2.3 + iA.x + q.x * 2.) - aL.y * length(q.xz) * min(.22, wxIce(iA.y) * .012);
      vec3 nrm = normal; nrm.xz = mat2(cr, sr, -sr, cr) * nrm.xz; vU = uv; vA = aL.xy; vC = iC.rgb * iC.rgb; vLf = season(iB.w, iC.a, vC, vBk) * (1. - iD.z);
      if (iD.x >= 1.) { pos = iA.xyz + vec3(q.x, q.y * iA.w, q.z); float hb = breakAt(iD, iA.w, iB.w); if (iD.x < 2. || pos.y - iA.y > hb) { float th = fallen(iD, iA.w), c = cos(th), s = sin(th); vec3 fd = vec3(cos(iD.w), 0., sin(iD.w)), r = pos - iA.xyz - vec3(0., hb, 0.); float a = dot(r, fd), n = dot(nrm, fd);
        pos += fd * (a * c + r.y * s - a) + vec3(0., r.y * c - a * s - r.y, 0.); nrm = normalize(nrm + fd * (n * c + nrm.y * s - n) + vec3(0., nrm.y * c - n * s - nrm.y, 0.)); pos.y = max(pos.y, hAt(pos.xz) + .05 + .25 * aL.y * fract(aL.z * 7.3)); } }
      if (aL.y > .5 && aL.z > vLf * 1.3) pos = vec3(0., -1e5, 0.);`;
    this.mat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true }), {
      key: 'tree', wet: '.35', snow: '.7', vPars: 'attribute vec4 iA, iB, iC, iD; attribute vec3 aL; varying vec2 vU, vA; varying vec3 vC, vBk; varying float vLf;' + BEND + SEASON, vPre: v,
      fPars: `uniform sampler2D tLeaf; varying vec2 vU, vA; varying vec3 vC, vBk; varying float vLf;\n${ALPHA}`,
      fColor: `vec4 lf = texture2D(tLeaf, vU); float a = al(tLeaf, vU, lf.a), cut = mix(.26, .5, vA.y); a = clamp((a - cut) / max(fwidth(a), .001) + .5, 0., 1.); if (vA.y > .5 && vLf < .995) a *= clamp((vLf * 1.1 - .05 - lf.b) * 6. + .5, 0., 1.); if (a < .05) discard; diffuseColor.a = a;
        diffuseColor.rgb = mix(vBk, vC * 1.95, vA.y) * lf.r * vA.x; if (vA.y < .5) diffuseColor.rgb *= .45 + 1.1 * texture2D(tNoise, vec2((vW.x + vW.z) * 1.6, vW.y * .22)).g;`,
      fNormal: 'normal = normalize(vNormal);',
      fLight: 'reflectedLight.indirectDiffuse *= .55 + .45 * vA.x; { vec3 vd = normalize(vW - cameraPosition); reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.1, 1.15, .5) * uSunCol * fs * vA.y * vA.x * pow(max(dot(vd, uSun), 0.), 3.) * .35; }',
    }, { tLeaf: { value: this.leaf } });
    for (const g0 of this.models) {
      const g = new THREE.InstancedBufferGeometry(); for (const k in g0.attributes) g.setAttribute(k, g0.attributes[k]); g.setIndex(g0.index);
      for (const [k, s, T] of [['iA', 4, Float32Array], ['iB', 4, Float32Array], ['iC', 4, Uint8Array], ['iD', 4, Float32Array]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new T(CAP * s), s, T === Uint8Array).setUsage(THREE.DynamicDrawUsage));
      g.instanceCount = 0; const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; m.receiveShadow = true; m.visible = false; this.scene.add(m); this.nm.push(m);
    }
  }
  far() {
    const g = this.fg = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); dummyNormals(g);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(this.A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(this.B, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(this.C, 4, true)); g.setAttribute('iD', new THREE.InstancedBufferAttribute(this.D, 4).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = this.n;
    const nM = this.models.length, vp = (sh) => /* glsl */`
      vec3 ctr = iA.xyz + vec3(0., iA.w * .5 * uGrow, 0.), Vd = ${sh ? 'uSun' : 'normalize(cameraPosition - ctr)'};
      bool gone = ${sh ? 'distance(ctr.xz, uSh.xy) > uSh.z' : 'distance(iA.xz, uNear.xy) < uNear.z'} || uGrow < .01;
      float e = asin(clamp(Vd.y, -1., 1.)), row = e < .366 ? 0. : e < .96 ? 1. : 2., el = row < .5 ? ${ELS[0]} : row < 1.5 ? ${ELS[1]} : ${ELS[2]};
      vec3 Rt = normalize(cross(vec3(0., 1., 0.), Vd) + vec3(1e-5, 0., 0.)), Up = cross(Vd, Rt); float fl = iB.w > .5 ? 1. : -1.;
      vec3 pos = gone ? vec3(0., -1e5, 0.) : ctr + uGrow * (Rt * position.x * iB.x * 1.14 + Up * position.y * (iA.w * cos(el) + 2. * iB.x * sin(el)) * .53);
      if (!gone) { float ty = position.y * .5 + .5; pos.xz += uWind.xy * bend(windAt(iA.xz), iA.w) * ty * ty * uGrow; }
      if (!gone && iD.x >= 1.) { float th = fallen(iD, iA.w), hb = breakAt(iD, iA.w, iB.w), y = position.y * .5 + .5; vec3 T = vec3(cos(iD.w), 0., sin(iD.w)) * sin(th) + vec3(0., cos(th), 0.), bs = iA.xyz + vec3(0., hb, 0.); Rt = normalize(cross(T, ${sh ? 'uSun' : 'cameraPosition - bs'}) + vec3(1e-4, 0., 0.)); Up = T; Vd = cross(Rt, T); row = 0.;
        pos = bs + T * y * (iA.w - hb) + Rt * position.x * iB.x * 1.14; pos.y = max(pos.y, hAt(pos.xz) + .15 + .05 * y); }
      vec3 nrm = Vd; vU = vec2((iB.z + .5 + position.x * fl * .49) / ${nM}., (row + .5 + position.y * .495) / 6.); vC = iC.rgb * iC.rgb; vLf = season(iB.w, iC.a, vC, vBk) * (1. - iD.z);`;
    const ex = { tA: { value: this.aC.texture }, tB: { value: this.aN.texture }, uNear: this.uNear, uSh: this.uSh, uSun: U.uSun };
    const vPars = 'attribute vec4 iA, iB, iC, iD; uniform vec3 uNear, uSh; varying vec2 vU; varying vec3 vC, vBk, vR, vUp, vV; varying float vF, vLf;' + BEND + SEASON;
    const mat = this.fmat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true }), {
      key: 'impostor', wet: '.35', snow: '.7', vPars, vPre: vp(false) + ' vR = Rt; vUp = Up; vV = Vd; vF = fl;',
      fPars: `uniform sampler2D tA, tB; varying vec2 vU; varying vec3 vC, vBk, vR, vUp, vV; varying float vF, vLf;\n${ALPHA}`,
      // leafy picture over the bare one; falling leaves uncover the branches
      fColor: `vec4 lf = texture2D(tA, vU); vec2 vB = vU; float a = al(tA, vU, lf.a), t = 1.; lf.rgb /= max(lf.a, .25); lf = clamp(lf, 0., 1.);
        if (vLf < .995) { vec4 lb = texture2D(tA, vU + vec2(0., .5)); float ab = al(tA, vU, lb.a) * 1.25; lb.rgb /= max(lb.a, .25);
          a *= mix(1., clamp((vLf * 1.1 - .05 - lf.b) * 2.4 + .5, 0., 1.), lf.g); t = clamp(a / max(max(a, ab), .001), 0., 1.); a = max(a, ab); if (t < .5) { vB.y += .5; lf = vec4(clamp(lb.r, 0., 1.), 0., 0., 1.); } }
        a = clamp((a - .42) / max(fwidth(a), .001) + .5, 0., 1.); if (a < .05) discard; diffuseColor.a = a;
        diffuseColor.rgb = mix(vBk, vC * 1.95, lf.g) * lf.r;`,
      fNormal: 'vec4 tq = texture2D(tB, vB); vec3 tn = tq.rgb / max(tq.a, .1) * 2. - 1.; tn.x *= vF; normal = normalize((viewMatrix * vec4(vR * tn.x + vUp * tn.y + vV * tn.z, 0.)).xyz);',
      fLight: 'reflectedLight.indirectDiffuse *= .5 + .5 * clamp(lf.r * 1.5, 0., 1.);',
    }, ex);
    this.fm = new THREE.Mesh(g, mat); this.fm.frustumCulled = false; this.fm.receiveShadow = true; this.fm.castShadow = true;
    this.fm.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { key: 'impdepth', vPars: vPars + ' uniform vec3 uSun;', vPre: vp(true), fPars: 'uniform sampler2D tA; varying vec2 vU; varying float vLf;', fAlpha: '{ vec4 q = texture2D(tA, vU); if (q.a < .45 || q.g > .5 * q.a && q.b > (vLf * 1.1 - .05) * q.a && vLf < .995) { if (vLf > .995 || texture2D(tA, vU + vec2(0., .5)).a < .4) discard; } }' }, ex);
    this.scene.add(this.fm);
    const c = new OffscreenCanvas(64, 64), q = c.getContext('2d'); q.fillStyle = '#fff'; q.beginPath(); q.arc(32, 32, 29, 0, 7); q.fill(); q.fillStyle = '#e2401b'; q.beginPath(); q.arc(32, 32, 21, 0, 7); q.fill(); const mt = this.mt = new THREE.CanvasTexture(c); mt.colorSpace = THREE.SRGBColorSpace;
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.Float32BufferAttribute(this.dead.flatMap(i => [this.A[i * 4], this.A[i * 4 + 1] + this.A[i * 4 + 3] + 1.5, this.A[i * 4 + 2]]), 3));
    this.marks = new THREE.Points(mg, new THREE.PointsMaterial({ map: mt, size: 8, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })); this.marks.frustumCulled = false; this.marks.visible = false; this.marks.renderOrder = 5; this.scene.add(this.marks);
  }
  /** Keeps full models around the viewer and billboards beyond. */
  update(c, agl, vis) {
    this.fm.visible = vis; if (!vis) { this.nm.forEach(m => m.visible = false); this.last.set(1e9, 0, 0); return; }
    if (this.last.distanceTo(c) < 5 && !this.force) return; this.last.copy(c); this.force = false;
    let R = agl > 130 ? 0 : 105; const cand = [], cs = this.cs;
    if (R) for (let i = Math.floor((c.x - R) / cs); i <= Math.floor((c.x + R) / cs); i++) for (let j = Math.floor((c.z - R) / cs); j <= Math.floor((c.z + R) / cs); j++) for (const k of this.cells.get(i * 4096 + j) || []) { const d = Math.hypot(this.A[k * 4] - c.x, this.A[k * 4 + 2] - c.z); if (d < R) cand.push([d, k]); }
    if (cand.length > 1850) { cand.sort((a, b) => a[0] - b[0]); R = cand[1850][0]; cand.length = 1850; }
    const cnt = new Array(this.nm.length).fill(0);
    for (const [, k] of cand) { const m = this.B[k * 4 + 2], a = this.nm[m].geometry.attributes, o = cnt[m]++; for (let q = 0; q < 4; q++) { a.iA.array[o * 4 + q] = this.A[k * 4 + q]; a.iB.array[o * 4 + q] = this.B[k * 4 + q]; a.iC.array[o * 4 + q] = this.C[k * 4 + q]; a.iD.array[o * 4 + q] = this.D[k * 4 + q]; } }
    this.nm.forEach((m, i) => { m.visible = cnt[i] > 0; m.geometry.instanceCount = cnt[i]; for (const k of ['iA', 'iB', 'iC', 'iD']) { const a = m.geometry.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, cnt[i] * 4); a.needsUpdate = true; } });
    this.uNear.value.set(c.x, c.z, R);
  }
  /** Canopy cover map for shade and leaf litter below the trees. */
  canopy(meta) {
    const s = Math.min(2048, Math.max(meta.W, meta.H)) / Math.max(meta.W, meta.H), w = Math.ceil(meta.W * s), h = Math.ceil(meta.H * s), c = new OffscreenCanvas(w, h), g = c.getContext('2d'), dot = k => { const d = new OffscreenCanvas(32, 32), q = d.getContext('2d'), gr = q.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, `rgba(255,${k},0,.95)`); gr.addColorStop(.6, `rgba(255,${k},0,.8)`); gr.addColorStop(1, `rgba(255,${k},0,0)`); q.fillStyle = gr; q.fillRect(0, 0, 32, 32); return d; }, dots = [dot(0), dot(255)];          // red: tree cover, green: trees that drop their leaves
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < this.n; i++) { if (this.A[i * 4 + 3] < 2) continue; const r = this.B[i * 4] * 1.25 * s; g.drawImage(dots[this.C[i * 4 + 3] === 128 ? 0 : 1], (this.A[i * 4] + meta.W / 2) * s - r, (this.A[i * 4 + 2] + meta.H / 2) * s - r, r * 2, r * 2); }
    const t = new THREE.CanvasTexture(c); t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
  }
  dispose() { this.mt.dispose(); this.marks.material.dispose(); [...this.nm, this.fm, this.marks].forEach(m => { this.scene.remove(m); m.geometry.dispose(); }); this.mat.dispose(); this.fmat.dispose(); this.fm.customDepthMaterial.dispose(); this.aC.dispose(); this.aN.dispose(); this.leaf.dispose(); }
}

export class Grass {
  constructor(scene) {
    this.scene = scene; const g = new THREE.InstancedBufferGeometry(), r = rng(3), p = [], t = [], n = this.n = 100000, L = 56;
    for (let b = 0; b < 7; b++) { const a = r() * 6.28, x = (r() - .5) * .42, z = (r() - .5) * .42, w = .0045 + r() * .0055, h = .55 + r() * .45, le = .12 + r() * .35, dx = Math.cos(a) * w, dz = Math.sin(a) * w, q = r() * 6.28; p.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + Math.cos(q) * le * h * .6, h, z + Math.sin(q) * le * h * .6); t.push(0, 0, 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1)); dummyNormals(g);
    const o = new Float32Array(n * 4); for (let i = 0; i < n; i++) o.set([r() * L, r() * L, r(), r()], i * 4); g.setAttribute('iO', new THREE.InstancedBufferAttribute(o, 4)); g.instanceCount = n;
    this.mat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
      key: 'grass', wet: '.4', snow: '.85', vPars: 'attribute float aT; attribute vec4 iO; uniform sampler2D tC0, tMask, tCan, tN0; uniform vec4 uLand; varying vec3 vC; varying float vT;',
      vPre: /* glsl */`
        vec2 c = cameraPosition.xz, w = iO.xy + floor((c - iO.xy) / ${L}. + .5) * ${L}.; vec2 uv0 = (w - uR0.xy) / uR0.zw;
        float d = distance(w, c), inn = inW(w, uR0, 4.); vec4 m = textureLod(tMask, uv0, 0.); vec2 nn = textureLod(tN0, uv0, 1.).rg;
        float veg = smoothstep(.1, .55, m.g), nz = textureLod(tNoise, w * .035, 0.).r, can = textureLod(tCan, uv0, 0.).r;
        float want = (.12 + .88 * veg) * step(m.r, .12) * step(m.b, .2) * inn * (1. - smoothstep(.25, .5, dot(nn, nn))) * (1. - .72 * can) * step(.004, m.g) * smoothstep(.12, .5, nz + veg * .4);
        float s = step(iO.z, want) * (1. - smoothstep(${L / 2 - 12}., ${L / 2 - 1}., d)) * (.7 + .6 * iO.w);
        float hh = mix(.2, .34, nz) * s, a = iO.w * 40.; vec3 q = position; q.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xz * (1. + d * .06);
        vec2 wind = vec2(sin(uTime * 1.7 + w.x * .23 + w.y * .11), cos(uTime * 1.3 + w.y * .2)) * .07 * aT; { float gv = windAt(w); wind = wind * clamp(.5 + gv * .15, .5, 1.7) + uWind.xy * aT * min(.3, gv * gv * .0011); }
        vec3 pos = s > .05 ? vec3(w.x + q.x * s + wind.x * hh * 3., hAt(w + q.xz * s) + q.y * hh - .01, w.y + q.z * s + wind.y * hh * 3.) : vec3(0., -1e5, 0.);
        vec3 nrm = normalize(vec3(nn.x, 1., nn.y)); vec3 im = textureLod(tC0, uv0, 1.).rgb; float lm = dot(im, vec3(.3, .59, .11)); im = mix(im, (lm * 1.55 + .006) * vec3(1.06, 1.02, .76), (1. - smoothstep(.015, .11, lm)) * .75); lm = dot(im, vec3(.3, .59, .11));
        vC = mix(im, lm * vec3(.92, 1.12, .5), .18 + .22 * veg); vC = mix(vC, lm * vec3(1.34, 1.08, .62), uLand.y * .85) * (.8 + iO.w * .55); vT = aT;`,
      fPars: 'varying vec3 vC; varying float vT;', fColor: 'diffuseColor.rgb = vC * mix(.62, 1.45, vT);', fNormal: 'normal = normalize(vNormal);',
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; scene.add(this.mesh);
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); }
}
