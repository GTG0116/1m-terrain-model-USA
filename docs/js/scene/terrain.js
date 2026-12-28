// One continuous terrain: 1 m in the selection, blending into coarser rings out to the horizon.
// Geometry is a camera-centred quadtree of instanced grid patches displaced on the GPU (CDLOD), so there are no seams or pops.
import * as THREE from 'three';
import { U, LAYERS, patch, dummyNormals } from './shared.js';

const N = 64, K = 2.7;

export class Heights {
  constructor(meta, grids) {
    this.r = meta.rects; this.d = meta.dims; this.g = grids;
    this.b0 = Math.min(30, Math.min(meta.W, meta.H) * .06); this.b1 = 500;
  }
  lvl(l, x, z) {
    const r = this.r[l], [w, h] = this.d[l], g = this.g[l];
    const u = Math.min(w - 1.001, Math.max(0, (x - r[0]) / r[2] * w - .5)), v = Math.min(h - 1.001, Math.max(0, (z - r[1]) / r[3] * h - .5));
    const i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * w + i;
    return (g[o] * (1 - a) + g[o + 1] * a) * (1 - b) + (g[o + w] * (1 - a) + g[o + w + 1] * a) * b;
  }
  w(l, x, z, b) { const r = this.r[l], d = Math.min(x - r[0], z - r[1], r[0] + r[2] - x, r[1] + r[3] - z), t = Math.min(1, Math.max(0, d / b)); return t * t * (3 - 2 * t); }
  at(x, z) {
    const w0 = this.w(0, x, z, this.b0); if (w0 >= 1) return this.lvl(0, x, z);
    const w1 = this.w(1, x, z, this.b1); let h = w1 < 1 ? this.lvl(2, x, z) : 0;
    if (w1 > 0) h += (this.lvl(1, x, z) - h) * w1;
    if (w0 > 0) h += (this.lvl(0, x, z) - h) * w0;
    return h;
  }
}

/** Bakes mip-mapped normals from a height texture. */
function normals(renderer, tH, w, h, rect) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, anisotropy: 8 });
  full(renderer, rt, /* glsl */`uniform highp sampler2D t; uniform vec2 c; varying vec2 vUv;
    void main(){ ivec2 i = ivec2(gl_FragCoord.xy), m = textureSize(t, 0) - 1;
      #define H(a,b) texelFetch(t, clamp(i + ivec2(a,b), ivec2(0), m), 0).r
      float gx = (H(1,0) - H(-1,0)) * .5 + (H(1,1) - H(-1,1) + H(1,-1) - H(-1,-1)) * .25;
      float gz = (H(0,1) - H(0,-1)) * .5 + (H(1,1) - H(1,-1) + H(-1,1) - H(-1,-1)) * .25;
      vec3 n = normalize(vec3(-gx * .5 / c.x, 1., -gz * .5 / c.y)); gl_FragColor = vec4(n.xz, 0., 1.); }`,
    { t: { value: tH }, c: { value: new THREE.Vector2(rect[2] / w, rect[3] / h) } });
  return rt;
}
const quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
quad.frustumCulled = false; const qs = new THREE.Scene(); qs.add(quad); const qc = new THREE.Camera();
export function full(renderer, rt, frag, uniforms) {
  const m = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: (globalThis.__manualLinear ? '#define MANUAL_LINEAR\n' : '') + frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  quad.material = m; const old = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(qs, qc); renderer.setRenderTarget(old); return m;
}

export class Terrain {
  constructor(renderer, meta, grids) {
    this.R = renderer; this.meta = meta; this.H = new Heights(meta, grids);
    this.disposables = [];
    const T = grids.map((g, i) => {
      const t = new THREE.DataTexture(g, ...meta.dims[i], THREE.RedFormat, THREE.FloatType);
      t.minFilter = t.magFilter = globalThis.__manualLinear ? THREE.NearestFilter : THREE.LinearFilter; t.needsUpdate = true; this.disposables.push(t); return t;
    });
    [U.tH0.value, U.tH1.value, U.tH2.value] = T;
    meta.rects.forEach((r, i) => U['uR' + i].value.set(...r));
    U.uB0.value = this.H.b0; U.uB1.value = this.H.b1;
    T.forEach((t, i) => { const rt = normals(renderer, t, ...meta.dims[i], meta.rects[i]); U['tN' + i].value = rt.texture; this.disposables.push(rt); });
    this.shadeRT = new THREE.WebGLRenderTarget(2048, 2048, { format: THREE.RedFormat, depthBuffer: false, generateMipmaps: false }); U.tShade.value = this.shadeRT.texture; this.disposables.push(this.shadeRT);

    const g = this.geo = new THREE.InstancedBufferGeometry(), p = [], ix = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) p.push(i, 0, j);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; (i + j) & 1 ? ix.push(a, c, b, b, c, d) : ix.push(a, c, d, a, d, b); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); dummyNormals(g);
    this.inst = new THREE.InstancedBufferAttribute(new Float32Array(4 * 3000), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('iP', this.inst);
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    patch(m, {
      key: 'terrain', layersF: true, snow: '1. - water', ice: '(1. - water)', wet: '(1. - water)', gloss: '(1. - water) * mix(.16, .7, paved)',
      vPars: 'attribute vec4 iP;',
      vPre: /* glsl */`
        vec2 gi = position.xz, st = vec2(iP.z / ${N}.);
        vec2 wp = iP.xy + gi * st; vec3 q = vec3(wp.x, hAt(wp), wp.y);
        float mk = clamp((distance(q, cameraPosition) / iP.w - .72) / .26, 0., 1.);
        wp -= fract(gi * .5) * 2. * st * mk;
        vec3 pos = vec3(wp.x, hAt(wp) + snowAt(wp), wp.y), nrm = vec3(0., 1., 0.);`,
      fPars: /* glsl */`
        uniform sampler2D tC0, tC1, tC2, tN0, tN1, tN2, tMask, tCan; uniform vec2 uC0; uniform float uBare; uniform vec4 uLand;
        vec3 Nw; float water = 0., aoC = 1.;
        vec3 cubic(sampler2D t, vec2 uv, vec2 s){
          vec2 q = uv * s - .5, f = fract(q), i = floor(q) + .5, f2 = f * f, f3 = f2 * f;
          vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
          vec2 a = w0 + w1, b = w2 + w3, pa = (i - 1. + w1 / a) / s, pb = (i + 1. + w3 / b) / s;
          return (textureLod(t, vec2(pa.x, pa.y), 0.).rgb * a.x + textureLod(t, vec2(pb.x, pa.y), 0.).rgb * b.x) * a.y
               + (textureLod(t, vec2(pa.x, pb.y), 0.).rgb * a.x + textureLod(t, vec2(pb.x, pb.y), 0.).rgb * b.x) * b.y;
        }`,
      fColor: /* glsl */`
        vec2 p = vW.xz, u0 = (p - uR0.xy) / uR0.zw, u1 = (p - uR1.xy) / uR1.zw, u2 = (p - uR2.xy) / uR2.zw;
        float w0 = inW(p, uR0, uB0), w1 = inW(p, uR1, uB1), dist = length(vW - cameraPosition);
        vec3 c0 = texture2D(tC0, u0).rgb, c1 = texture2D(tC1, u1).rgb, c2 = texture2D(tC2, u2).rgb;
        vec2 fw = fwidth(u0) * uC0; float mag = 1. - smoothstep(.35, .9, max(fw.x, fw.y));
        if (mag > 0. && w0 > 0.) c0 = mix(c0, cubic(tC0, u0, uC0), mag);
        vec3 col = mix(mix(c2, c1, w1), c0, w0);
        vec2 nx = mix(mix(texture2D(tN2, u2).rg, texture2D(tN1, u1).rg, w1), texture2D(tN0, u0).rg, w0);
        Nw = vec3(nx.x, sqrt(max(.02, 1. - dot(nx, nx))), nx.y);
        vec4 mk = texture2D(tMask, u0) * w0; vec2 cv = texture2D(tCan, u0).rg * w0; float can = cv.r, gone = cv.g * (1. - uLand.x) * (1. - uBare);
        water = smoothstep(.45, .75, mk.b); float paved = mk.r * (1. - water);
        float near = 1. - smoothstep(12., 170., dist), close = 1. - smoothstep(6., 45., dist);
        vec4 n1 = texture2D(tNoise, p * .31), n2 = texture2D(tNoise, p * .043), n3 = texture2D(tNoise, p * 1.73);
        float steep = smoothstep(.16, .42, 1. - Nw.y);
        if (steep > 0.) {                                    // cliffs: overhead photos smear here, so add side-projected texture
          vec3 aw = abs(Nw); aw.y *= .4; aw /= aw.x + aw.y + aw.z;
          vec4 s1 = texture2D(tNoise, vW.zy * vec2(.19, .33)) * aw.x + texture2D(tNoise, vW.xy * vec2(.19, .33)) * aw.z + n1 * aw.y;
          vec4 s3 = texture2D(tNoise, vW.zy * 1.1) * aw.x + texture2D(tNoise, vW.xy * 1.1) * aw.z + n3 * aw.y;
          n1 = mix(n1, s1, steep); n3 = mix(n3, s3, steep);
        }
        { // seasons on the ground: dormant grass, and turning or bare woods beyond the modelled trees
          float gl = dot(col, vec3(.3, .59, .11)), grn = smoothstep(-.02, .14, (col.g - max(col.r, col.b)) / (gl + .01)) * (1. - water) * (1. - paved), lawn = smoothstep(.028, .085, gl);
          vec3 away = mix(col, gl * mix(vec3(1.18, 1., .84), vec3(1.75, .95, .3), uLand.z), max(uLand.z * .75, 1. - uLand.x) * uLand.w * .8 * (1. - lawn));
          col = mix(col, mix(away, gl * vec3(1.3, 1.07, .68) * 1.12, uLand.y * .8 * lawn), grn);
        }
        float amt = mix(1., .3, paved) * (1. - water);
        float grain = (n1.g - .5) * .55 + (n3.g - .5) * .5 * close + (n1.b - .5) * .5 + (n2.r - .5) * .35;
        col *= max(.25, 1. + near * amt * grain * (1. + steep * .5));
        float fl = max(can * near, gone) * (1. - uBare) * (1. - paved);
        col = mix(col, vec3(.085, .064, .042) * (.55 + n1.b * .7 + n3.g * .5) + col * .22, fl * mix(.7, .88, gone));   // leaf litter under real canopy
        aoC = 1. - (can - gone * .75) * .5 * (1. - uBare) * (1. - smoothstep(150., 700., dist));
        Nw = normalize(Nw + near * amt * vec3(n1.r - n1.b, 0., n1.a - n1.g) * (.32 + steep * .7) + close * amt * vec3(n3.r - n3.g, 0., n3.b - n3.a) * .28);
        float l = dot(col, vec3(.3, .59, .11)), sh = max(1. - smoothstep(.015, .11, l), smoothstep(.02, .3, (col.b - col.r) / (l + .02)) * (1. - smoothstep(.09, .24, l))); col = mix(col, (l * 1.55 + .006) * vec3(1.06, 1.02, .76), sh * .75 * (1. - water));  // lift bluish shadows baked into the photo
        l = dot(col, vec3(.3, .59, .11)); col = max(vec3(0.), mix(vec3(l), col, 1.14));
        diffuseColor.rgb = col * 1.08;`,
      fNormal: /* glsl */`
        vec3 wn = Nw;
        if (water > 0.) {
          vec2 p2 = mat2(.8, .6, -.6, .8) * p; float wf = 1. - smoothstep(150., 900., dist);
          vec2 a = (texture2D(tNoise, p * .0071 + uTime * vec2(.0021, .0012)).ra - .5) * .45 + (texture2D(tNoise, p2 * .0293 - uTime * vec2(.006, .004)).bg - .5) * .5 * (.35 + .65 * wf) + (texture2D(tNoise, p * .137 + uTime * vec2(.02, .027)).ra - .5) * .9 * near;
          float chop = .16 * clamp(.45 + uWind.z * .16, .45, 3.2); wn = normalize(mix(Nw, vec3(a.x * chop, 1., a.y * chop), water));
        }
        normal = normalize((viewMatrix * vec4(wn, 0.)).xyz);`,
      fLight: 'reflectedLight.indirectDiffuse *= aoC;',
      fOut: /* glsl */`
        if (water > 0.) {
          vec3 V = normalize(cameraPosition - vW), r = reflect(-V, wn); r.y = abs(r.y);
          float F = .03 + .97 * pow(1. - max(dot(V, wn), 0.), 5.);
          vec3 deep = outgoingLight * .7 + vec3(.008, .02, .022) * (uHor + .1);
          vec3 sp = uSunCol * fs * pow(max(dot(r, uSun), 0.), 420.) * 14.;
          outgoingLight = mix(outgoingLight, mix(deep, skyCol(r) * .92, F) + sp, water);
        }`,
    }, { uBare: this.uBare = { value: 0 } });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true;
    this.mm = new Map(); this.frustum = new THREE.Frustum(); this.pm = new THREE.Matrix4(); this.box = new THREE.Box3();
    const r = meta.rects[2]; this.root = [r[0], r[1], r[2]]; this.max = Math.round(Math.log2(r[2] / 48));
  }
  bounds(x, z, s) {
    const k = `${x.toFixed(0)},${z.toFixed(0)},${s | 0}`; let v = this.mm.get(k); if (v) return v;
    let lo = 1e9, hi = -1e9; const n = 8;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const h = this.H.at(x + s * i / n, z + s * j / n); if (h < lo) lo = h; if (h > hi) hi = h; }
    const pad = Math.min(120, s * .08 + (hi - lo) * .15); v = [lo - pad, hi + pad]; if (this.mm.size > 60000) this.mm.clear(); this.mm.set(k, v); return v;
  }
  update(cam) {
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pm, cam.coordinateSystem, cam.reversedDepth);
    const a = this.inst.array, c = cam.position; let n = 0;
    const go = (x, z, s, d) => {
      const [lo, hi] = this.bounds(x, z, s); this.box.min.set(x, lo, z); this.box.max.set(x + s, hi, z + s);
      if (!this.frustum.intersectsBox(this.box)) return;
      if (d < this.max && this.box.distanceToPoint(c) < s * K) { const h = s / 2; go(x, z, h, d + 1); go(x + h, z, h, d + 1); go(x, z + h, h, d + 1); go(x + h, z + h, h, d + 1); return; }
      if (n < 3000) { a[n * 4] = x; a[n * 4 + 1] = z; a[n * 4 + 2] = s; a[n * 4 + 3] = 2 * K * s; n++; }
    };
    go(...this.root, 0);
    this.geo.instanceCount = n; this.inst.clearUpdateRanges(); this.inst.addUpdateRange(0, n * 4); this.inst.needsUpdate = true;
  }
  /** Ray-marches the height field toward the sun so mountains and ridges cast long, soft shadows. */
  shade() {
    full(this.R, this.shadeRT, `precision highp float; varying vec2 vUv; uniform vec3 uSun;\n${LAYERS}
      void main(){ vec2 p = uR1.xy + vUv * uR1.zw; float h = hAt(p) + 1.2, s = 1., t = 5.; vec2 d = uSun.xz; float y = uSun.y;
        if (y < -.01) { gl_FragColor = vec4(0.); return; }
        for (int i = 0; i < 90; i++) { vec2 q = p + d * t; float c = h + y * t - hAt(q); s = min(s, .5 + c / (t * .022 + .4)); if (s <= 0. || t > 26000.) break; t += max(3., t * .055 + clamp(c, 0., 60.) * .4); }
        gl_FragColor = vec4(smoothstep(0., 1., clamp(s, 0., 1.)), 0., 0., 1.); }`, U).dispose();
  }
  /** First hit of a ray with the ground, or null. */
  hit(o, d, max = 40000) {
    let t = 0, prev = 0;
    for (let i = 0; i < 900 && t < max; i++) { const y = o.y + d.y * t - this.H.at(o.x + d.x * t, o.z + d.z * t); if (y < 0) { let a = prev, b = t; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; o.y + d.y * m - this.H.at(o.x + d.x * m, o.z + d.z * m) < 0 ? b = m : a = m; } return o.clone().addScaledVector(d, b); } prev = t; t += Math.max(.4, y * .45); }
    return null;
  }
  dispose() { this.disposables.forEach(d => d.dispose()); this.geo.dispose(); this.mesh.material.dispose(); }
}
