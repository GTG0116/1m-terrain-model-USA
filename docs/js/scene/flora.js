// Trees placed from lidar (position, height, crown width, crown base) and grass around the viewer.
import * as THREE from 'three';
import { U, patch, dummyNormals } from './shared.js';

function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Left half: conifer spray. Right half: broadleaf cluster. Greyscale; colour comes from aerial imagery per tree. */
function leafAtlas() {
  const c = new OffscreenCanvas(1024, 512), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = 'rgba(120,120,120,0)'; g.fillRect(0, 0, 1024, 512); g.lineCap = 'round';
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
    g.save(); g.translate(x, y); g.rotate(r() * 6.283); g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(-s * .2, -s * .85, s, 0); g.quadraticCurveTo(-s * .2, s * .85, -s, 0); g.fill();
    g.strokeStyle = `rgba(0,0,0,.18)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-s, 0); g.lineTo(s, 0); g.stroke(); g.restore();
  }
  g.restore();
  g.fillStyle = '#b4b4b4'; g.fillRect(0, 0, 10, 10);                       // opaque texel block used by trunks
  const d = g.getImageData(0, 0, 1024, 512), t = new THREE.DataTexture(new Uint8Array(d.data.buffer), 1024, 512, THREE.RGBAFormat);
  // spread colour into transparent texels so mip-maps do not darken edges
  for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] < 8) { t.image.data[i] = t.image.data[i + 1] = t.image.data[i + 2] = 135; }
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}

class Build {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  v(p, n, u, v, ao, leaf) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v); this.c.push(ao, leaf); return this.p.length / 3 - 1; }
  tube(a, b, ra, rb, seg = 6) {
    const d = b.clone().sub(a).normalize(), s = new THREE.Vector3(Math.abs(d.y) > .9 ? 1 : 0, Math.abs(d.y) > .9 ? 0 : 1, 0).cross(d).normalize(), t = d.clone().cross(s), o = [];
    for (let k = 0; k <= seg; k++) { const q = k / seg * 6.2832, n = s.clone().multiplyScalar(Math.cos(q)).addScaledVector(t, Math.sin(q)); o.push(this.v(a.clone().addScaledVector(n, ra), n, .003, .006, .75, 0), this.v(b.clone().addScaledVector(n, rb), n, .003, .006, .6, 0)); }
    for (let k = 0; k < seg; k++) { const j = k * 2; this.i.push(o[j], o[j + 2], o[j + 1], o[j + 1], o[j + 2], o[j + 3]); }
  }
  geo(R, H) {
    const g = new THREE.BufferGeometry(); for (let k = 0; k < this.p.length; k += 3) { this.p[k] /= R; this.p[k + 1] /= H; this.p[k + 2] /= R; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('aL', new THREE.Float32BufferAttribute(this.c, 2)); g.setIndex(this.i);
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
      cols.forEach((c, s) => { const ao = .34 + .66 * (s / 2) ** .8, nn = dir.clone().multiplyScalar(.75).add(V(0, .62, 0)).normalize(); for (const q of [-1, 1]) id.push(b.v(c.clone().addScaledVector(sv, q), nn.clone().addScaledVector(side, q * .3).normalize(), .012 + s / 2 * .476, .5 + q * .46, ao * (.72 + .28 * t), 1)); });
      for (let s = 0; s < 2; s++) b.i.push(id[s * 2], id[s * 2 + 1], id[s * 2 + 2], id[s * 2 + 2], id[s * 2 + 1], id[s * 2 + 3]);
    }
  }
  return b.geo(R, H);
}
function broadleaf(seed, base, bush) {
  const r = rng(seed), b = new Build(), H = bush ? 1.6 : 11, R = bush ? 1 : 4, cy = H * (base + (1 - base) * .54), ry = H * (1 - base) * .5;
  const lumps = []; const nl = bush ? 5 : 11;
  for (let k = 0; k < nl; k++) { const a = k * 2.4 + r(), e = k / nl * 1.7 - .72, q = Math.sqrt(Math.max(.1, 1 - e * e)); lumps.push([V(Math.cos(a) * q * R * .54, cy + e * ry * .64, Math.sin(a) * q * R * .54), .4 + r() * .16]); }
  if (!bush) { const fork = V(0, H * Math.max(.16, base * .95), 0); b.tube(V(0, 0, 0), fork, .27, .19, 7); lumps.forEach(([c], k) => k % 2 || b.tube(fork, c, .12, .03, 5)); }
  const cards = bush ? 60 : 210;
  for (let k = 0; k < cards; k++) {
    const [c, q] = lumps[k % nl], z = r() * 2 - 1, a = r() * 6.283, s = Math.sqrt(1 - z * z), o = V(s * Math.cos(a), z, s * Math.sin(a)), d = .62 + .42 * r(), p = c.clone().add(V(o.x * R * q * d, o.y * ry * q * 1.05 * d, o.z * R * q * d));
    const out = V(p.x / R, (p.y - cy) / ry, p.z / R), rr = Math.min(1, out.length()), n = out.clone().normalize().multiplyScalar(.75).addScaledVector(o, .5).normalize();
    const f = V(r() - .5, r() - .5, r() - .5).normalize().multiplyScalar(.8).add(n).normalize(), t = f.clone().cross(V(.31, .9, .3)).normalize(), u = f.clone().cross(t), w = (bush ? .33 : 1.12) * (.78 + r() * .5), ao = Math.max(.25, .22 + .8 * rr ** 1.6) * (.72 + .28 * Math.min(1, Math.max(0, (p.y - H * base) / (H * (1 - base))))), id = [];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) id.push(b.v(p.clone().addScaledVector(t, x * w).addScaledVector(u, y * w), n, .75 + x * .235, .5 + y * .47, ao, 1));
    b.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
  }
  return b.geo(R, H);
}

const ELS = [6, 36, 74].map(d => d * Math.PI / 180), CELL = 256;
const ALPHA = /* glsl */`float al(sampler2D t, vec2 uv, float a){ vec2 s = vec2(textureSize(t, 0)), d = max(abs(dFdx(uv * s)), abs(dFdy(uv * s))); return a * (1. + max(0., log2(max(d.x, d.y))) * .28); }`;

export class Forest {
  constructor(renderer, scene, H, rows, meta) {
    this.H = H; this.scene = scene; this.n = rows.length / 9;
    this.leaf = leafAtlas();
    this.models = [conifer(11, .05), conifer(12, .2), conifer(13, .42), broadleaf(21, .1), broadleaf(22, .24), broadleaf(23, .42), broadleaf(31, .02, true)];
    this.bake(renderer); this.place(rows, meta); this.near(); this.uNear = { value: new THREE.Vector3(1e9, 1e9, 0) }; this.uSh = { value: new THREE.Vector3(0, 0, 0) };
    this.far(); this.last = V(1e9, 0, 0);
  }
  bake(R) {
    const n = this.models.length, mk = () => new THREE.WebGLRenderTarget(n * CELL, 3 * CELL, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.aC = mk(); this.aN = mk(); const s = new THREE.Scene(), cam = new THREE.OrthographicCamera(), old = R.getRenderTarget(), cc = new THREE.Color(), ca = R.getClearAlpha(); R.getClearColor(cc);
    const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { t: { value: this.leaf }, pass: { value: 0 }, S: { value: V(1, 1, 1) } }, toneMapped: false,
      vertexShader: 'attribute vec2 aL; uniform vec3 S; varying vec2 vU, vA; varying vec3 vN; void main(){ vU = uv; vA = aL; vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * S, 1.); }',
      fragmentShader: 'uniform sampler2D t; uniform float pass; varying vec2 vU, vA; varying vec3 vN; void main(){ vec4 c = texture2D(t, vU); if (c.a < .45) discard; gl_FragColor = pass < .5 ? vec4(c.r * vA.x, vA.y, 0., 1.) : vec4(normalize(vN) * .5 + .5, 1.); }' });
    const mesh = new THREE.Mesh(this.models[0], m); mesh.frustumCulled = false; s.add(mesh);
    for (const [k, rt] of [this.aC, this.aN].entries()) {
      R.setRenderTarget(rt); R.setClearColor(0x000000, 0); R.clear(); R.autoClear = false; m.uniforms.pass.value = k;
      this.models.forEach((g, i) => ELS.forEach((e, j) => {
        const { R: r, H: h } = g.userData, hw = r * 1.14, hh = (h * Math.cos(e) + 2 * r * Math.sin(e)) / 2 * 1.06; mesh.geometry = g; m.uniforms.S.value.set(r, h, r);
        Object.assign(cam, { left: -hw, right: hw, top: hh, bottom: -hh, near: .1, far: 200 }); cam.position.set(0, h / 2 + Math.sin(e) * 90, Math.cos(e) * 90); cam.lookAt(0, h / 2, 0); cam.updateProjectionMatrix();
        rt.viewport.set(i * CELL, j * CELL, CELL, CELL); R.setRenderTarget(rt); R.render(s, cam);
      }));
      rt.viewport.set(0, 0, n * CELL, 3 * CELL); R.autoClear = true;
    }
    R.setRenderTarget(old); R.setClearColor(cc, ca); m.dispose();
  }
  place(t, meta) {
    const n = this.n, A = this.A = new Float32Array(n * 4), B = this.B = new Float32Array(n * 4), C = this.C = new Uint8Array(n * 4), lin = Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), r = rng(9);
    this.cs = 48; this.cells = new Map(); let hs = [];
    for (let i = 0; i < n; i++) {
      const o = i * 9, x = t[o] - meta.W / 2, z = meta.H / 2 - t[o + 1], h = t[o + 2], con = t[o + 5], bush = h < 2.3, q = r();
      A.set([x, this.H.at(x, z) - .08, z, h], i * 4);
      const c = q < con, vr = Math.min(2, Math.max(0, Math.round((t[o + 4] - .12) / .17 + (r() - .5) * .9))); B.set([t[o + 3], r() * 6.283, bush ? 6 : (c ? 0 : 3) + vr, r()], i * 4);
      // imagery colour, lifted because overhead photos see mostly shaded crowns, then nudged toward foliage green
      let R = lin[t[o + 6] | 0], G = lin[t[o + 7] | 0], b = lin[t[o + 8] | 0]; const l = Math.max(.012, .3 * R + .59 * G + .11 * b), tl = Math.min(.24, Math.max(.075, l * 1.55)) * (c ? .82 : 1.08) * (.86 + r() * .28);
      const g = c ? [.62, 1.12, .52] : [.74, 1.17, .3], mx = .05 + .49 * Math.min(1, Math.max(0, (G / Math.max(R, 1e-4) - .96) * 5));   // keep autumn colour when the photo shows it
      [R, G, b] = [R, G, b].map((v, k) => Math.min(1, (v / l * (1 - mx) + g[k] * mx) * tl)); C.set([Math.sqrt(R) * 255, Math.sqrt(G) * 255, Math.sqrt(b) * 255, 255], i * 4);
      const k = Math.floor(x / this.cs) * 4096 + Math.floor(z / this.cs); let a = this.cells.get(k); a || this.cells.set(k, a = []); a.push(i);
    }
  }
  near() {
    const CAP = this.CAP = 1900; this.nm = [];
    const v = /* glsl */`float cr = cos(iB.y), sr = sin(iB.y); vec3 q = position; q.xz = mat2(cr, sr, -sr, cr) * q.xz * iB.x;
      vec3 pos = iA.xyz + vec3(q.x, q.y * iA.w, q.z) * uGrow;
      float sw = q.y * q.y * iA.w * .011; pos.xz += sw * vec2(sin(uTime * 1.1 + iA.x * .21 + q.y * 2.), cos(uTime * .9 + iA.z * .19 + q.x));
      pos.y += aL.y * length(q.xz) * .02 * sin(uTime * 2.3 + iA.x + q.x * 2.);
      vec3 nrm = normal; nrm.xz = mat2(cr, sr, -sr, cr) * nrm.xz; vU = uv; vA = aL; vC = iC * iC; vS = iB.w;`;
    this.mat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true }), {
      key: 'tree', vPars: 'attribute vec4 iA, iB; attribute vec3 iC; attribute vec2 aL; varying vec2 vU, vA; varying vec3 vC; varying float vS;', vPre: v,
      fPars: `uniform sampler2D tLeaf, tNoise; varying vec2 vU, vA; varying vec3 vC; varying float vS;\n${ALPHA}`,
      fColor: `vec4 lf = texture2D(tLeaf, vU); float a = al(tLeaf, vU, lf.a); a = clamp((a - .5) / max(fwidth(a), .001) + .5, 0., 1.); if (a < .05) discard; diffuseColor.a = a;
        diffuseColor.rgb = mix(vec3(.30, .235, .18) * 1.3, vC * 1.95, vA.y) * lf.r * vA.x; if (vA.y < .5) diffuseColor.rgb *= .45 + 1.1 * texture2D(tNoise, vec2((vW.x + vW.z) * 1.6, vW.y * .22)).g;`,
      fNormal: 'normal = normalize(vNormal);',
      fLight: 'reflectedLight.indirectDiffuse *= .55 + .45 * vA.x; { vec3 vd = normalize(vW - cameraPosition); reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.1, 1.15, .5) * uSunCol * fs * vA.y * vA.x * pow(max(dot(vd, uSun), 0.), 3.) * .35; }',
    }, { tLeaf: { value: this.leaf } });
    for (const g0 of this.models) {
      const g = new THREE.InstancedBufferGeometry(); for (const k in g0.attributes) g.setAttribute(k, g0.attributes[k]); g.setIndex(g0.index);
      for (const [k, s, T] of [['iA', 4, Float32Array], ['iB', 4, Float32Array], ['iC', 4, Uint8Array]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new T(CAP * s), s, T === Uint8Array).setUsage(THREE.DynamicDrawUsage));
      g.instanceCount = 0; const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; m.receiveShadow = true; m.visible = false; this.scene.add(m); this.nm.push(m);
    }
  }
  far() {
    const g = this.fg = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); dummyNormals(g);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(this.A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(this.B, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(this.C, 4, true)); g.instanceCount = this.n;
    const nM = this.models.length, vp = (sh) => /* glsl */`
      vec3 ctr = iA.xyz + vec3(0., iA.w * .5 * uGrow, 0.), Vd = ${sh ? 'uSun' : 'normalize(cameraPosition - ctr)'};
      bool gone = ${sh ? 'distance(ctr.xz, uSh.xy) > uSh.z' : 'distance(iA.xz, uNear.xy) < uNear.z'} || uGrow < .01;
      float e = asin(clamp(Vd.y, -1., 1.)), row = e < .366 ? 0. : e < .96 ? 1. : 2., el = row < .5 ? ${ELS[0]} : row < 1.5 ? ${ELS[1]} : ${ELS[2]};
      vec3 Rt = normalize(cross(vec3(0., 1., 0.), Vd) + vec3(1e-5, 0., 0.)), Up = cross(Vd, Rt); float fl = iB.w > .5 ? 1. : -1.;
      vec3 pos = gone ? vec3(0., -1e5, 0.) : ctr + uGrow * (Rt * position.x * iB.x * 1.14 + Up * position.y * (iA.w * cos(el) + 2. * iB.x * sin(el)) * .53);
      vec3 nrm = Vd; vU = vec2((iB.z + .5 + position.x * fl * .49) / ${nM}., (row + .5 + position.y * .495) / 3.);`;
    const ex = { tA: { value: this.aC.texture }, tB: { value: this.aN.texture }, uNear: this.uNear, uSh: this.uSh, uSun: U.uSun };
    const vPars = 'attribute vec4 iA, iB; attribute vec3 iC; uniform vec3 uNear, uSh; varying vec2 vU; varying vec3 vC, vR, vUp, vV; varying float vF, vY;';
    const mat = this.fmat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true }), {
      key: 'impostor', vPars, vPre: vp(false) + ' vC = iC * iC; vR = Rt; vUp = Up; vV = Vd; vF = fl; vY = position.y * .5 + .5;',
      fPars: `uniform sampler2D tA, tB; varying vec2 vU; varying vec3 vC, vR, vUp, vV; varying float vF, vY;\n${ALPHA}`,
      fColor: `vec4 lf = texture2D(tA, vU); float a = al(tA, vU, lf.a); a = clamp((a - .42) / max(fwidth(a), .001) + .5, 0., 1.); if (a < .05) discard; diffuseColor.a = a;
        lf.rg /= max(lf.a, .25); lf.r = clamp(lf.r, 0., 1.); diffuseColor.rgb = mix(vec3(.30, .235, .18) * 1.3, vC * 1.95, clamp(lf.g, 0., 1.)) * lf.r;`,
      fNormal: 'vec4 tq = texture2D(tB, vU); vec3 tn = tq.rgb / max(tq.a, .1) * 2. - 1.; tn.x *= vF; normal = normalize((viewMatrix * vec4(vR * tn.x + vUp * tn.y + vV * tn.z, 0.)).xyz);',
      fLight: 'reflectedLight.indirectDiffuse *= .5 + .5 * clamp(lf.r * 1.5, 0., 1.);',
    }, ex);
    this.fm = new THREE.Mesh(g, mat); this.fm.frustumCulled = false; this.fm.receiveShadow = true; this.fm.castShadow = true;
    this.fm.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { key: 'impdepth', vPars: vPars + ' uniform vec3 uSun;', vPre: vp(true), fPars: 'uniform sampler2D tA; varying vec2 vU;', fAlpha: 'if (texture2D(tA, vU).a < .45) discard;' }, ex);
    this.scene.add(this.fm);
  }
  /** Keeps full models around the viewer and billboards beyond. */
  update(c, agl, vis) {
    this.fm.visible = vis; if (!vis) { this.nm.forEach(m => m.visible = false); this.last.set(1e9, 0, 0); return; }
    if (this.last.distanceTo(c) < 5 && !this.force) return; this.last.copy(c); this.force = false;
    let R = agl > 130 ? 0 : 105; const cand = [], cs = this.cs;
    if (R) for (let i = Math.floor((c.x - R) / cs); i <= Math.floor((c.x + R) / cs); i++) for (let j = Math.floor((c.z - R) / cs); j <= Math.floor((c.z + R) / cs); j++) for (const k of this.cells.get(i * 4096 + j) || []) { const d = Math.hypot(this.A[k * 4] - c.x, this.A[k * 4 + 2] - c.z); if (d < R) cand.push([d, k]); }
    if (cand.length > 1850) { cand.sort((a, b) => a[0] - b[0]); R = cand[1850][0]; cand.length = 1850; }
    const cnt = new Array(this.nm.length).fill(0);
    for (const [, k] of cand) { const m = this.B[k * 4 + 2], a = this.nm[m].geometry.attributes, o = cnt[m]++; for (let q = 0; q < 4; q++) { a.iA.array[o * 4 + q] = this.A[k * 4 + q]; a.iB.array[o * 4 + q] = this.B[k * 4 + q]; a.iC.array[o * 4 + q] = this.C[k * 4 + q]; } }
    this.nm.forEach((m, i) => { m.visible = cnt[i] > 0; m.geometry.instanceCount = cnt[i]; for (const k of ['iA', 'iB', 'iC']) { const a = m.geometry.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, cnt[i] * 4); a.needsUpdate = true; } });
    this.uNear.value.set(c.x, c.z, R);
  }
  /** Canopy cover map for shade and leaf litter below the trees. */
  canopy(meta) {
    const s = Math.min(2048, Math.max(meta.W, meta.H)) / Math.max(meta.W, meta.H), w = Math.ceil(meta.W * s), h = Math.ceil(meta.H * s), c = new OffscreenCanvas(w, h), g = c.getContext('2d'), d = document.createElement('canvas'); d.width = d.height = 32;
    const q = d.getContext('2d'), gr = q.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(.6, 'rgba(255,255,255,.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = gr; q.fillRect(0, 0, 32, 32);
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < this.n; i++) { if (this.A[i * 4 + 3] < 2) continue; const r = this.B[i * 4] * 1.25 * s; g.drawImage(d, (this.A[i * 4] + meta.W / 2) * s - r, (this.A[i * 4 + 2] + meta.H / 2) * s - r, r * 2, r * 2); }
    const t = new THREE.CanvasTexture(c); t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
  }
  dispose() { [...this.nm, this.fm].forEach(m => { this.scene.remove(m); m.geometry.dispose(); }); this.mat.dispose(); this.fmat.dispose(); this.fm.customDepthMaterial.dispose(); this.aC.dispose(); this.aN.dispose(); this.leaf.dispose(); }
}

export class Grass {
  constructor(scene) {
    this.scene = scene; const g = new THREE.InstancedBufferGeometry(), r = rng(3), p = [], t = [], n = this.n = 100000, L = 56;
    for (let b = 0; b < 7; b++) { const a = r() * 6.28, x = (r() - .5) * .42, z = (r() - .5) * .42, w = .0045 + r() * .0055, h = .55 + r() * .45, le = .12 + r() * .35, dx = Math.cos(a) * w, dz = Math.sin(a) * w, q = r() * 6.28; p.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + Math.cos(q) * le * h * .6, h, z + Math.sin(q) * le * h * .6); t.push(0, 0, 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1)); dummyNormals(g);
    const o = new Float32Array(n * 4); for (let i = 0; i < n; i++) o.set([r() * L, r() * L, r(), r()], i * 4); g.setAttribute('iO', new THREE.InstancedBufferAttribute(o, 4)); g.instanceCount = n;
    this.mat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
      key: 'grass', vPars: 'attribute float aT; attribute vec4 iO; uniform sampler2D tC0, tMask, tCan, tN0, tNoise; varying vec3 vC; varying float vT;',
      vPre: /* glsl */`
        vec2 c = cameraPosition.xz, w = iO.xy + floor((c - iO.xy) / ${L}. + .5) * ${L}.; vec2 uv0 = (w - uR0.xy) / uR0.zw;
        float d = distance(w, c), inn = inW(w, uR0, 4.); vec4 m = textureLod(tMask, uv0, 0.); vec2 nn = textureLod(tN0, uv0, 1.).rg;
        float veg = smoothstep(.1, .55, m.g), nz = textureLod(tNoise, w * .035, 0.).r, can = textureLod(tCan, uv0, 0.).r;
        float want = (.12 + .88 * veg) * step(m.r, .12) * step(m.b, .2) * inn * (1. - smoothstep(.25, .5, dot(nn, nn))) * (1. - .72 * can) * step(.004, m.g) * smoothstep(.12, .5, nz + veg * .4);
        float s = step(iO.z, want) * (1. - smoothstep(${L / 2 - 12}., ${L / 2 - 1}., d)) * (.7 + .6 * iO.w);
        float hh = mix(.2, .34, nz) * s, a = iO.w * 40.; vec3 q = position; q.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xz * (1. + d * .06);
        vec2 wind = vec2(sin(uTime * 1.7 + w.x * .23 + w.y * .11), cos(uTime * 1.3 + w.y * .2)) * .07 * aT;
        vec3 pos = s > .05 ? vec3(w.x + q.x * s + wind.x * hh * 3., hAt(w + q.xz * s) + q.y * hh - .01, w.y + q.z * s + wind.y * hh * 3.) : vec3(0., -1e5, 0.);
        vec3 nrm = normalize(vec3(nn.x, 1., nn.y)); vec3 im = textureLod(tC0, uv0, 1.).rgb; float lm = dot(im, vec3(.3, .59, .11)); im = mix(im, (lm * 1.55 + .006) * vec3(1.06, 1.02, .76), (1. - smoothstep(.015, .11, lm)) * .75); lm = dot(im, vec3(.3, .59, .11));
        vC = mix(im, lm * vec3(.92, 1.12, .5), .18 + .22 * veg) * (.8 + iO.w * .55); vT = aT;`,
      fPars: 'varying vec3 vC; varying float vT;', fColor: 'diffuseColor.rgb = vC * mix(.62, 1.45, vT);', fNormal: 'normal = normalize(vNormal);',
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; scene.add(this.mesh);
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); }
}
