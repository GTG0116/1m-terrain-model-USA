// Flood water on the graphics card: two-dimensional shallow-water flow over the measured ground.
// Local-inertial form of the Saint-Venant equations (Bates, Horritt and Fewtrell 2010) with de Almeida's smoothing, Manning friction and Green-Ampt soaking.
import * as THREE from 'three';
import { U, WX, patch } from '../scene/shared.js';
import { erode } from '../local/grid.js';

const tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))); tri.frustumCulled = false;
const sc = new THREE.Scene(); sc.add(tri); const cam = new THREE.Camera();
const pass = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `precision highp float; precision highp sampler2D;\n${frag}`, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
const u = v => ({ value: v }), RED = 8;

export class Flood {
  /** Returns null on graphics cards that cannot draw to 32-bit textures. */
  static make(R, scene, T, meta) { return R.getContext().getExtension('EXT_color_buffer_float') ? new Flood(R, scene, T, meta) : null; }
  constructor(R, scene, T, meta) {
    Object.assign(this, { R, scene, T, meta }); const m = Math.max(meta.W, meta.H), n = Math.min(1024, Math.ceil(m)); this.dx = m / n; this.nx = Math.max(16, Math.round(meta.W / this.dx)); this.ny = Math.max(16, Math.round(meta.H / this.dx));
    const { nx, ny } = this, rt = (w, h, type = THREE.FloatType, filter = THREE.NearestFilter) => new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, generateMipmaps: false });
    this.S = [rt(nx, ny), rt(nx, ny)]; this.F = [rt(nx, ny), rt(nx, ny)]; this.view = rt(nx, ny, THREE.HalfFloatType, THREE.LinearFilter); this.sum = rt(Math.ceil(nx / RED), Math.ceil(ny / RED)); this.spot = rt(1, 1);
    this.bed = new Float32Array(nx * ny * 4); this.tBed = new THREE.DataTexture(this.bed, nx, ny, THREE.RGBAFormat, THREE.FloatType); this.tBed.minFilter = this.tBed.magFilter = THREE.NearestFilter;
    this.t = 0; this.active = false; this.hmax = 0; this.budget = 14e6; this.stats = { area: 0, max: 0, vol: 0, speed: 0 }; this.here = { h: 0, u: 0, v: 0 }; this.stage = 0; this.staged = false; this.last = 0;
    const N = u(new THREE.Vector2(nx, ny)), c = { tS: u(null), tF: u(null), tB: u(this.tBed), dt: u(.1), dx: u(this.dx), N };
    const LIB = `uniform sampler2D tS, tF, tB; uniform float dt, dx; uniform vec2 N; ivec2 I(){ return ivec2(gl_FragCoord.xy); }`;
    this.pF = pass(`${LIB}
      float face(ivec2 a, ivec2 b, float q0, float qm, float qp){
        vec4 A = texelFetch(tB, a, 0), B = texelFetch(tB, b, 0); float h0 = texelFetch(tS, a, 0).r, h1 = texelFetch(tS, b, 0).r, e0 = A.r + h0, e1 = B.r + h1, hf = max(e0, e1) - max(A.r, B.r);
        if (hf < 2e-4) return 0.; float n = .5 * (A.g + B.g), q = .8 * q0 + .1 * (qm + qp);
        q = (q - 9.81 * hf * dt * (e1 - e0) / dx) / (1. + 9.81 * dt * n * n * abs(q0) / pow(hf, 7. / 3.));
        float fr = hf * sqrt(9.81 * hf), give = (q > 0. ? h0 : h1) * dx / (4. * dt); return clamp(q, -min(fr, give), min(fr, give)); }     // no faster than critical flow, and never more water than the cell holds
      void main(){ ivec2 i = I(), n = ivec2(N) - 1, X = ivec2(1, 0), Y = ivec2(0, 1); vec2 q = texelFetch(tF, i, 0).rg, o = vec2(0.);
        if (i.x < n.x) o.x = face(i, i + X, q.x, i.x > 0 ? texelFetch(tF, i - X, 0).r : q.x, i.x < n.x - 1 ? texelFetch(tF, i + X, 0).r : q.x);
        if (i.y < n.y) o.y = face(i, i + Y, q.y, i.y > 0 ? texelFetch(tF, i - Y, 0).g : q.y, i.y < n.y - 1 ? texelFetch(tF, i + Y, 0).g : q.y);
        gl_FragColor = vec4(o, 0., 1.); }`, { ...c });
    // state: water depth, water soaked in so far, deepest so far
    this.pS = pass(`${LIB} ${WX} uniform vec2 soil; uniform vec2 stage; uniform float uSrc[24];
      void main(){ ivec2 i = I(), n = ivec2(N) - 1; vec4 s = texelFetch(tS, i, 0), b = texelFetch(tB, i, 0); vec2 q = texelFetch(tF, i, 0).rg; float l = i.x > 0 ? texelFetch(tF, i - ivec2(1, 0), 0).r : 0., t = i.y > 0 ? texelFetch(tF, i - ivec2(0, 1), 0).g : 0.;
        float h = max(0., s.r + dt / dx * (l - q.x + t - q.y)), k = clamp((b.r - uBr.x) * uBr.y, 0., 22.999); int j = int(k); h += mix(uSrc[j], uSrc[j + 1], k - float(j)) * dt;
        float f = min(h, soil.x * (1. + soil.y / max(s.g, .001)) * dt * max(b.b, 0.)); h -= f; s.g += f;
        if (stage.y > .5 && b.a > .5 && b.a < 1.5) h = max(0., stage.x + b.b);                                             // mapped rivers and lakes held at the chosen rise
        if (i.x == 0 || i.y == 0 || i == ivec2(n.x, i.y) || i == ivec2(i.x, n.y)) h = b.a > .5 && b.a < 1.5 && stage.y > .5 ? h : 0.;       // water leaves at the edge of the area
        gl_FragColor = vec4(h, s.g, max(s.b, h), 1.); }`, { ...c, uBand: U.uBand, uBr: U.uBr, uWind: U.uWind, uGoff: U.uGoff, uGn: U.uGn, uWx: U.uWx, tNoise: U.tNoise, uSrc: this.src = u(new Float32Array(24)), soil: this.soil = u(new THREE.Vector2(1e-6, .02)), stage: this.uStage = u(new THREE.Vector2()) });
    const vel = `vec2 vel(ivec2 i, float h){ vec2 a = texelFetch(tF, i, 0).rg, b = vec2(i.x > 0 ? texelFetch(tF, i - ivec2(1, 0), 0).r : 0., i.y > 0 ? texelFetch(tF, i - ivec2(0, 1), 0).g : 0.); return h > .003 ? clamp((a + b) * .5 / max(h, .02), -12., 12.) : vec2(0.); }`;
    this.pV = pass(`${LIB} ${vel}
      void main(){ ivec2 i = I(), n = ivec2(N) - 1; float h = texelFetch(tS, i, 0).r, wall = texelFetch(tB, i, 0).a; if (wall > 1.5) { float m = 0.; for (int k = 0; k < 4; k++) { ivec2 j = clamp(i + ivec2(k == 0 ? 1 : k == 1 ? -1 : 0, k == 2 ? 1 : k == 3 ? -1 : 0), ivec2(0), n); if (texelFetch(tB, j, 0).a < 1.5) m = max(m, texelFetch(tS, j, 0).r); } h = m; }  // carry the surface under walls so it meets them
        gl_FragColor = vec4(h, vel(i, h), wall > 1.5 ? 0. : 1.); }`, { ...c });
    this.pR = pass(`${LIB} ${vel} void main(){ ivec2 o = I() * ${RED}, n = ivec2(N); float mx = 0., wet = 0., tot = 0., sp = 0.;
        for (int y = 0; y < ${RED}; y++) for (int x = 0; x < ${RED}; x++) { ivec2 i = o + ivec2(x, y); if (i.x >= n.x || i.y >= n.y) continue; float h = texelFetch(tS, i, 0).r, a = texelFetch(tB, i, 0).a; tot += h; mx = max(mx, h); if (a < .5 && h > .15) wet += 1.; if (h > .1) sp = max(sp, length(vel(i, h))); } gl_FragColor = vec4(mx, wet, tot, sp); }`, { ...c });
    this.pP = pass(`${LIB} ${vel} uniform vec2 at; void main(){ ivec2 i = ivec2(at); float h = texelFetch(tS, i, 0).r; gl_FragColor = vec4(h, vel(i, h), texelFetch(tS, i, 0).b); }`, { ...c, at: this.at = u(new THREE.Vector2()) });
    this.pC = pass('void main(){ gl_FragColor = vec4(0., 0., 0., 1.); }', {});
    this.ground(); this.clear(); U.tFlood.value = this.view.texture; this.surface();
  }
  run(m, target, s, f) { if (m.uniforms.tS) { m.uniforms.tS.value = s.texture; m.uniforms.tF.value = f.texture; } tri.material = m; this.R.setRenderTarget(target); this.R.render(sc, cam); }
  /** Buildings slow the water rather than stop it: past a 30 cm doorstep it gets inside, so they do not act as dams.
   *  Bed height, friction, share that soaks in, and kind (1 mapped water, 2 building) for every cell. */
  ground(mask, roofs, forest) {
    if (mask) { const c = new OffscreenCanvas(this.nx, this.ny), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(mask, 0, 0, this.nx, this.ny); this.mask = g.getImageData(0, 0, this.nx, this.ny).data; } if (roofs) this.roofs = roofs; if (forest) this.can = this.canopy(forest);
    const { nx, ny, bed: b, mask: k, meta: m, T: { H } } = this, sx = m.W / nx, sz = m.H / ny;
    for (let j = 0, i = 0; j < ny; j++) for (let x = 0; x < nx; x++, i += 4) {
      const px = (x + .5) * sx - m.W / 2, pz = (j + .5) * sz - m.H / 2, h = H.at(px, pz), road = k ? k[i] / 255 : 0, wat = k ? k[i + 2] > 127 : false, r = this.roofs ? this.roofs.roof(px, pz) : -1e9, wall = r > h + 1;
      b[i] = wall ? h + .3 : h; b[i + 1] = wall ? .3 : wat ? .033 : .055 * (1 - road) + .016 * road + (this.can?.[i >> 2] ? .055 * (1 - road) : 0); b[i + 2] = wall || wat ? 0 : 1 - .95 * road; b[i + 3] = wall ? 2 : wat ? 1 : 0;
    }
    // a rise is measured from the lowest ground within 8 m of each mapped water cell (stored as a negative share), because mapped streams can overlap their banks
    const r = Math.max(1, Math.round(8 / this.dx)), z = new Float32Array(nx * ny); for (let i = 0; i < z.length; i++) z[i] = b[i * 4]; const low = erode(z, nx, ny, 2 * r + 1); for (let i = 0; i < z.length; i++) if (b[i * 4 + 3] === 1) b[i * 4 + 2] = low[i] - z[i];
    this.tBed.needsUpdate = true;
  }
  canopy(f) { const o = new Uint8Array(this.nx * this.ny), m = this.meta; for (let i = 0; i < f.n; i++) { const r = Math.ceil(f.B[i * 4] / this.dx), x = (f.A[i * 4] + m.W / 2) / m.W * this.nx | 0, y = (f.A[i * 4 + 2] + m.H / 2) / m.H * this.ny | 0; for (let b = Math.max(0, y - r); b <= Math.min(this.ny - 1, y + r); b++) for (let a = Math.max(0, x - r); a <= Math.min(this.nx - 1, x + r); a++) o[b * this.nx + a] = 1; } return o; }
  clear() { const old = this.R.getRenderTarget(); for (const t of [...this.S, ...this.F, this.view]) this.run(this.pC, t); this.R.setRenderTarget(old); this.active = false; this.hmax = 0; this.stage = 0; this.staged = false; this.stats = { area: 0, max: 0, vol: 0, speed: 0 }; this.here = { h: 0, u: 0, v: 0, top: 0 }; this.gen = (this.gen || 0) + 1; this.cells = null; }
  /** Longest stable step for the deepest water, with room for it to deepen before the next reading. */
  limit() { return Math.min(5, .45 * this.dx / Math.sqrt(9.81 * Math.max(.3, this.hmax * 1.4 + .15, this.stage + .2))); }
  /** Advances up to `want` seconds and returns how many it managed. src: mm/h of water per elevation band. */
  step(want, src, soil, rise, frameMs) {
    let top = 0; for (let i = 0; i < 24; i++) { this.src.value[i] = src[i] / 3.6e6; top = Math.max(top, src[i]); }
    if (rise > 0) this.staged = true; if (top > 0 || this.staged) this.dry = 0; else if (this.active && this.hmax < .004 && this.dry++ > 180) { this.clear(); this.dry = 0; }
    if (!this.active && top <= 0 && !this.staged) return want; this.active = true;
    const lim = this.limit(), max = Math.max(3, Math.floor(this.budget / (this.nx * this.ny))), need = Math.ceil(want / lim), n = Math.min(max, need), dt = Math.min(lim, want / n), old = this.R.getRenderTarget();
    if (frameMs > 20) this.budget = Math.max(3e6, this.budget * .97); else if (need > max && frameMs < 17.5) this.budget = Math.min(3e7, this.budget * 1.005);          // more steps only when the storm clock needs them
    this.soil.value.set(...soil);
    for (let k = 0; k < n; k++) {
      this.stage += Math.max(-.01 * dt, Math.min(.01 * dt, rise - this.stage)); this.uStage.value.set(this.stage, this.staged ? 1 : 0); if (this.staged && rise <= 0 && this.stage <= 1e-4) { this.staged = false; this.stage = 0; }       // rivers rise and fall 1 cm a second of storm time
      this.pF.uniforms.dt.value = this.pS.uniforms.dt.value = dt; this.run(this.pF, this.F[1], this.S[0], this.F[0]); this.F.reverse(); this.run(this.pS, this.S[1], this.S[0], this.F[0]); this.S.reverse();
    }
    this.run(this.pV, this.view, this.S[0], this.F[0]); this.R.setRenderTarget(old); this.t += n * dt; return n * dt;
  }
  /** Reads totals and the water at the viewer without stalling the frame. */
  async measure(p, now) {
    if (this.busy || !this.active || now - this.last < 350) return; this.busy = true; this.last = now; const { R, sum, spot, meta: m } = this, g = this.gen, x = Math.floor((p.x + m.W / 2) / m.W * this.nx), y = Math.floor((p.z + m.H / 2) / m.H * this.ny), inside = x >= 0 && y >= 0 && x < this.nx && y < this.ny, old = R.getRenderTarget();
    this.at.value.set(Math.min(this.nx - 1, Math.max(0, x)), Math.min(this.ny - 1, Math.max(0, y))); this.run(this.pR, sum, this.S[0], this.F[0]); this.run(this.pP, spot, this.S[0], this.F[0]); R.setRenderTarget(old);
    try {
      const a = new Float32Array(sum.width * sum.height * 4), b = new Float32Array(4); await Promise.all([R.readRenderTargetPixelsAsync(sum, 0, 0, sum.width, sum.height, a), R.readRenderTargetPixelsAsync(spot, 0, 0, 1, 1, b)]); if (this.dead || g !== this.gen) return;
      let mx = 0, c = 0, v = 0, sp = 0; for (let i = 0; i < a.length; i += 4) { mx = Math.max(mx, a[i]); c += a[i + 1]; v += a[i + 2]; sp = Math.max(sp, a[i + 3]); } const cell = m.W / this.nx * m.H / this.ny; this.hmax = mx; this.cells = a; this.stats = { max: mx, area: c * cell, vol: v * cell, speed: sp }; this.here = inside ? { h: b[0], u: b[1], v: b[2], top: b[3] } : { h: 0, u: 0, v: 0, top: 0 };
    } catch { /* context lost */ } finally { this.busy = false; }
  }
  /** Water drawn with the terrain's own grid, lifted by the depth, so it always meets the ground cleanly. */
  surface() {
    const K = 2.7; this.mat = patch(new THREE.MeshLambertMaterial({ transparent: true, side: THREE.DoubleSide }), {
      key: 'flood', snow: '0.', ice: '0.', wet: '0.', gloss: '0.', vPars: 'attribute vec4 iP; uniform sampler2D tFlood;',
      vPre: /* glsl */`
        vec2 gi = position.xz, st = vec2(iP.z / 64.), wp = iP.xy + gi * st; vec3 q0 = vec3(wp.x, hAt(wp), wp.y); float mk = clamp((distance(q0, cameraPosition) / iP.w - .72) / .26, 0., 1.); wp -= fract(gi * .5) * 2. * st * mk;
        vec2 fu = (wp - uR0.xy) / uR0.zw; float dp = all(greaterThan(fu, vec2(0.))) && all(lessThan(fu, vec2(1.))) ? textureLod(tFlood, fu, 0.).r : 0.;
        vec3 pos = vec3(wp.x, hAt(wp) + snowAt(wp) + dp + (dp > .01 ? .012 + distance(q0, cameraPosition) * .0028 * smoothstep(.01, .12, dp) : -.4), wp.y), nrm = vec3(0., 1., 0.);`,
      fPars: 'uniform sampler2D tFlood; uniform vec4 uR0f; vec2 rip(vec2 p, vec2 v, float t){ return (texture2D(tNoise, p * .31 - v * t * .31).ga - .5) + (texture2D(tNoise, p * .083 - v * t * .083).br - .5); }',
      fColor: /* glsl */`
        vec2 fuv = (vW.xz - uR0f.xy) / uR0f.zw; if (any(lessThan(fuv, vec2(0.))) || any(greaterThan(fuv, vec2(1.)))) discard; vec4 fl = texture2D(tFlood, fuv); float dep = fl.r, fs0 = length(fl.gb); if (dep < .015) discard;
        float murk = clamp(.35 + fs0 * .5, 0., 1.); vec3 mud = mix(vec3(.052, .06, .045), vec3(.15, .105, .062), murk);
        float ft = fract(uTime * .45), ft2 = fract(ft + .5), fd = 1. - smoothstep(60., 500., length(vW - cameraPosition)); vec2 rp = mix(rip(vW.xz, fl.gb, ft / .45), rip(vW.xz + 37., fl.gb, ft2 / .45), abs(ft * 2. - 1.)) * (.05 + .16 * min(fs0, 2.5) + .02 * min(uWind.z, 20.)) * (.25 + .75 * fd);
        if (uWx.w > 0. && fd > 0.) { vec2 rc = floor(vW.xz * 3.), rf = fract(vW.xz * 3.) - .5; vec4 rn = texture2D(tNoise, rc * .0137 + floor(uTime * 3. + fract(dot(rc, vec2(.37, .71)))) * .113); float rt = fract(uTime * 3. + fract(dot(rc, vec2(.37, .71)))), rr = length(rf + (rn.rb - .5) * .4); rp += normalize(rf + 1e-4) * sin((rr - rt * .5) * 45.) * exp(-abs(rr - rt * .5) * 22.) * (1. - rt) * step(1. - uWx.w, rn.g) * .5 * fd; }
        float foam = smoothstep(.9, 3.2, fs0) * smoothstep(.45, .8, texture2D(tNoise, vW.xz * .23 - fl.gb * ft / .45 * .23).g) * fd;
        diffuseColor = vec4(mix(mud, vec3(.5, .48, .42), foam * .6), smoothstep(.015, .06, dep) * (1. - exp(-dep * (3. + 6. * murk)) * .75));`,
      fNormal: 'vec3 fwn = normalize(vec3(rp.x, 1., rp.y)); normal = normalize((viewMatrix * vec4(fwn, 0.)).xyz);',
      fOut: '{ vec3 V = normalize(cameraPosition - vW), r = reflect(-V, fwn); r.y = abs(r.y); float F = .02 + .98 * pow(1. - max(dot(V, fwn), 0.), 5.); outgoingLight = mix(outgoingLight, skyCol(r) * .9, F) + uSunCol * fs * pow(max(dot(r, uSun), 0.), 300.) * 8.; diffuseColor.a = max(diffuseColor.a, F * smoothstep(.015, .06, dep)); }',
    }, { tFlood: U.tFlood, uR0f: U.uR0 });
    this.mesh = new THREE.Mesh(this.T.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 3; this.mesh.visible = false; this.scene.add(this.mesh);
  }
  dispose() { this.dead = true; this.scene.remove(this.mesh); this.mat.dispose(); [...this.S, ...this.F, this.view, this.sum, this.spot, this.tBed, this.pF, this.pS, this.pV, this.pR, this.pP, this.pC].forEach(x => x.dispose()); U.tFlood.value = null; }
}
