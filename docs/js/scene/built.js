// Buildings: roof planes fitted to lidar and draped with the aerial photo; wall details are generated.
import * as THREE from 'three';
import { U, patch } from './shared.js';

export class Buildings {
  constructor(scene, v, chunks, meta, base) {
    this.scene = scene; this.meshes = []; const n = v.length / 7;
    this.gw = Math.ceil(meta.W); this.gh = Math.ceil(meta.H); this.ox = meta.W / 2; this.oz = meta.H / 2; this.top = new Float32Array(this.gw * this.gh).fill(-1e9);
    const mat = this.mat = patch(new THREE.MeshLambertMaterial({ flatShading: true }), {
      key: 'building', vPars: 'attribute vec4 aW; varying vec4 vWl;', vPre: 'vec3 pos = position, nrm = normal; vWl = aW;',
      fPars: /* glsl */`uniform sampler2D tC0, tNoise; varying vec4 vWl; float glass = 0., lit = 0.;
        float h1(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float bx(vec2 q, vec2 h, vec2 w){ vec2 a = smoothstep(h + w, h - w, abs(q)); return a.x * a.y; }`,
      fColor: /* glsl */`
        vec2 u0 = (vW.xz - uR0b.xy) / uR0b.zw; vec4 nz = texture2D(tNoise, vWl.y < 0. ? vW.xz * .4 : vec2(vWl.x * .11 + vWl.w * 9., vWl.y * .07)); float sd = vWl.w, kv = floor(vWl.z + .5), kd = mod(kv, 10.), eave = floor(kv / 10.) * .1;
        vec3 gn = normalize(cross(dFdx(vW), dFdy(vW))); bool step_ = vWl.y < 0. && abs(gn.y) < .5;      // vertical steps between roof levels are walls
        if (vWl.y < 0. && !step_) {
          vec3 rc = textureLod(tC0, u0, 0.).rgb; float d = length(cameraPosition - vW); float cl = 1. - smoothstep(20., 90., d);
          diffuseColor.rgb = rc * (1. + (nz.g - .5) * .35 * cl) * 1.05;
        } else {
          vec2 q = step_ ? vec2(dot(vW.xz, normalize(vec2(-gn.z, gn.x) + 1e-5)), -50.) : vec2(vWl.x, vWl.y - 1000.), fw = fwidth(q) + 1e-4; float aa = 1. - smoothstep(.25, .9, max(fw.x, fw.y));
          vec3 w; float r = fract(sd * 7.31), r2 = fract(sd * 23.7);
          if (kd < .5 || kd > 1.5) {
            w = r < .2 ? vec3(.66, .63, .56) : r < .36 ? vec3(.47, .43, .36) : r < .5 ? vec3(.36, .39, .38) : r < .62 ? vec3(.30, .15, .11) : r < .76 ? vec3(.58, .52, .42) : r < .88 ? vec3(.34, .38, .31) : vec3(.72, .71, .68);
            float ln = fract(q.y / .2), lw = clamp(fw.y / .2, .02, 1.); w *= 1. - .22 * smoothstep(.12 + lw, .0, ln) * (1. - smoothstep(.3, .8, lw));
            if (kd < .5) {
              float cw = 2.9 + r2 * 1.1; vec2 c = vec2(q.x / cw, (q.y + .25) / 2.85), id = floor(c), f = (fract(c) - .5) * vec2(cw, 2.85); f.y -= .12;
              float on = step(.3, h1(id + sd * 91.)) * step(0., id.y) * step((id.y + 1.) * 2.85 - .75, eave); vec2 hs = vec2(.5 + .22 * h1(id.yx + sd), .64);
              float fr = bx(f, hs + .1, fw) * on, gl = bx(f, hs, fw) * on, mu = 1. - bx(f - vec2(0., 0.), vec2(.025, 9.), fw) * gl;
              w = mix(w, vec3(.78), fr * aa); glass = gl * mu * aa; lit = step(.62, h1(id * 1.7 + sd * 13.));
              w = mix(w, w * .8, (1. - aa) * .5);
            }
          } else {
            w = r < .25 ? vec3(.36, .19, .14) : r < .5 ? vec3(.56, .52, .46) : r < .75 ? vec3(.62, .62, .6) : vec3(.42, .36, .29);
            float cw = 3.2 + r2 * 1.6; vec2 c = vec2(q.x / cw, q.y / 3.8), id = floor(c), f = (fract(c) - .5) * vec2(cw, 3.8);
            float gl = bx(f, vec2(cw * (.27 + .17 * fract(sd * 5.)), 1.05), fw) * step(0., id.y) * step((id.y + 1.) * 3.8 - .8, eave);
            glass = gl * aa; w = mix(w, w * .72, (1. - aa) * .6); lit = step(.45, h1(id + sd * 13.));
          }
          w *= .82 + .3 * nz.r; if (!step_) w *= .72 + .28 * smoothstep(-.2, 1.6, q.y);
          diffuseColor.rgb = mix(w, vec3(.035, .045, .05), glass);
        }`,
      fOut: /* glsl */`if (glass > 0.) { vec3 V = normalize(vW - cameraPosition), wn = normalize((vec4(normal, 0.) * viewMatrix).xyz), r = reflect(V, wn); float F = .08 + .85 * pow(1. - max(dot(-V, wn), 0.), 4.);
          vec3 en = mix(uHor * .22, skyCol(r), smoothstep(-.12, .1, r.y)); outgoingLight = mix(outgoingLight, en, F * glass) + vec3(1., .66, .32) * .8 * lit * glass * uNight; }`,
    }, { uR0b: U.uR0 });
    mat.onBeforeCompile = (f => s => { f(s); s.fragmentShader = s.fragmentShader.replace('uniform sampler2D tC0, tNoise;', 'uniform sampler2D tC0, tNoise; uniform vec4 uR0b;'); })(mat.onBeforeCompile);
    const P = new Float32Array(n * 3), W = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const o = i * 7; P[i * 3] = v[o] - this.ox; P[i * 3 + 1] = v[o + 2] - base; P[i * 3 + 2] = this.oz - v[o + 1]; W.set([v[o + 3], v[o + 4], v[o + 5], v[o + 6]], i * 4); }
    for (const [a, c] of chunks) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P.subarray(a * 3, (a + c) * 3), 3)); g.setAttribute('aW', new THREE.BufferAttribute(W.subarray(a * 4, (a + c) * 4), 4)); g.computeVertexNormals(); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; scene.add(m); this.meshes.push(m);
    }
    this.raster(P, W, n);
  }
  /** 1 m grid of roof heights for walking collisions and landing on roofs. */
  raster(P, W, n) {
    for (let i = 0; i < n; i += 3) {
      if (W[i * 4 + 1] >= 0) continue;
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = P.subarray(i * 3, i * 3 + 9), den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-6) continue;
      const x0 = Math.floor(Math.min(ax, bx, cx) + this.ox), x1 = Math.floor(Math.max(ax, bx, cx) + this.ox), z0 = Math.floor(Math.min(az, bz, cz) + this.oz), z1 = Math.floor(Math.max(az, bz, cz) + this.oz);
      for (let z = Math.max(0, z0); z <= Math.min(this.gh - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(this.gw - 1, x1); x++) {
        const px = x + .5 - this.ox, pz = z + .5 - this.oz, u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, w = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den, t = 1 - u - w;
        if (u > -.02 && w > -.02 && t > -.02) { const h = u * ay + w * by + t * cy, k = z * this.gw + x; if (h > this.top[k]) this.top[k] = h; }
      }
    }
  }
  roof(x, z) { const i = Math.floor(x + this.ox), j = Math.floor(z + this.oz); return i < 0 || j < 0 || i >= this.gw || j >= this.gh ? -1e9 : this.top[j * this.gw + i]; }
  set visible(v) { this.meshes.forEach(m => m.visible = v); }
  dispose() { this.meshes.forEach(m => { this.scene.remove(m); m.geometry.dispose(); }); this.mat.dispose(); }
}
