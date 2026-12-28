// Falling rain, snow, sleet and hail around the viewer, and splashes on the ground.
import * as THREE from 'three';
import { U, LAYERS, SKY, dummyNormals } from '../scene/shared.js';
const N = 15000, SP = 1400, KIND = 4;      // rain, snow, sleet, hail
const quads = (n, seed) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); const a = new Float32Array(n * 4); let s = seed; for (let i = 0; i < a.length; i++) a[i] = (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; g.setAttribute('iR', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = 0; return dummyNormals(g); };
const pre = () => globalThis.__manualLinear ? '#define MANUAL_LINEAR\n' : '';

export class Precip {
  constructor(scene) {
    this.scene = scene; this.off = Array.from({ length: KIND }, () => new THREE.Vector3()); this.vel = Array.from({ length: KIND }, () => new THREE.Vector3());
    this.u = { uOff: { value: this.off }, uVel: { value: this.vel }, uMix: { value: new THREE.Vector4(1, 0, 0, 0) }, uSize: { value: new THREE.Vector4(.002, .006, .003, .02) }, uBright: { value: 1 } };
    const mat = (vs, fs) => new THREE.ShaderMaterial({ uniforms: { ...U, ...this.u }, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: `${pre()}attribute vec4 iR; varying vec2 vP; varying float vA, vK; uniform float uTime; uniform vec3 uOff[4], uVel[4]; uniform vec4 uMix, uSize;\n${LAYERS}\n${vs}`, fragmentShader: `varying vec2 vP; varying float vA, vK; uniform float uBright;\n${SKY}\n${fs}\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` });
    this.fall = new THREE.Mesh(quads(N, 11), mat(/* glsl */`void main(){
        float r = iR.w; int k = r < uMix.x ? 0 : r < uMix.y ? 1 : r < uMix.z ? 2 : 3; float s = fract(r * 173.31), B = k == 1 ? 26. : 34.;
        vec3 v = uVel[k], p = iR.xyz * B + uOff[k] * (.85 + .3 * s); if (k == 1) p += vec3(sin(uTime * 1.3 + r * 900.), sin(uTime * 1.9 + r * 500.) * .4, cos(uTime * 1.1 + r * 700.)) * .28;
        p = mod(p - cameraPosition + B * .5, B) - B * .5; float d = length(p); vec3 w = p + cameraPosition, V = p / max(d, .01);
        // drops smear along their path in one camera exposure; flakes stay round
        float wide = max(uSize[k] * (.6 + .8 * s), d * (k == 1 ? .0011 : .00055)), len = k == 1 ? wide * 2. : max(wide * 2., length(v) * (k == 0 ? .022 : .007)); vec3 T = k == 1 ? normalize(cross(V, vec3(.3, .1, 1.))) : normalize(v), S = normalize(cross(T, V) + 1e-5);
        vec3 q = w + S * position.x * wide + T * (position.y - .5) * len; vP = position.xy; vK = float(k);
        vA = smoothstep(.4, 1.6, d) * (1. - smoothstep(B * .36, B * .5, d)) * min(1., uSize[k] / wide * 1.6) * (k == 0 ? .5 : k == 1 ? .95 : .9);
        gl_Position = w.y < hAt(w.xz) ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(q, 1.); }`,
      /* glsl */`void main(){ float a = vA; if (vK > .5 && vK < 1.5 || vK > 2.5) { vec2 c = vec2(vP.x, vP.y * 2. - 1.); a *= 1. - smoothstep(.35, 1., length(c)); } else a *= (1. - abs(vP.x)) * smoothstep(0., .25, vP.y) * smoothstep(1., .7, vP.y);
        if (a < .01) discard; vec3 c = (uHor * .85 + uZen * .25 + uSunCol * .1 + .012) * (vK < .5 ? 1.05 : 1.3) * uBright; gl_FragColor = vec4(c, a);`));
    this.splash = new THREE.Mesh(quads(SP, 5), mat(/* glsl */`uniform sampler2D tFlood; void main(){
        float cyc = uTime * (3.2 + iR.w) + iR.z * 7., n = floor(cyc), t = fract(cyc), L = 18.; vec2 h = fract(iR.xy + vec2(n * .7548, n * .5698)), c = cameraPosition.xz, w = h * L + floor((c - h * L) / L + .5) * L; float y = hAt(w); vec2 f = (w - uR0.xy) / uR0.zw; y += textureLod(tFlood, f, 0.).r;
        vec3 o = vec3(w.x, y, w.y), V = normalize(cameraPosition - o), S = normalize(cross(vec3(0., 1., 0.), V)); float s = (.012 + .03 * t) * (.6 + iR.w); vP = position.xy; vK = t; vA = (1. - t) * .4 * (1. - smoothstep(5., 9., distance(o, cameraPosition)));
        gl_Position = projectionMatrix * viewMatrix * vec4(o + S * position.x * s * 1.6 + vec3(0., position.y * s * 1.7, 0.), 1.); }`,
      /* glsl */`void main(){ float r = length(vec2(vP.x, vP.y * .9)), a = vA * smoothstep(.45, .75, r) * (1. - smoothstep(.8, 1., r)); if (a < .01) discard; gl_FragColor = vec4((uHor + uSunCol * .1 + .01) * uBright, a);`));
    for (const m of [this.fall, this.splash]) { m.frustumCulled = false; m.renderOrder = 6; m.visible = false; scene.add(m); }
  }
  /** mm: rate of each kind, v: fall speeds, wind: [x, z] m/s at the viewer. */
  update(dt, mm, v, size, wind, agl, ground) {
    const w = [7 * mm[0] ** .62, 60 * mm[1] ** .7, 9 * mm[2] ** .7, mm[3]].map((x, i) => mm[i] > 0 ? x : 0), tot = w[0] + w[1] + w[2] + w[3], on = tot > 0 && agl < 1500; this.fall.visible = on; this.splash.visible = on && mm[0] > .2 && agl < 14;
    if (!on) return; const n = this.fall.geometry.instanceCount = Math.min(N, Math.round(600 + tot * 115)); let c = 0; this.u.uMix.value.fromArray(w.map(x => c += x / tot)); this.u.uSize.value.fromArray(size);
    for (let i = 0; i < KIND; i++) { this.vel[i].set(wind[0], -v[i], wind[1]); this.off[i].addScaledVector(this.vel[i], dt); } if (this.splash.visible) this.splash.geometry.instanceCount = Math.min(SP, Math.round(120 + mm[0] * 34)); return n;
  }
  dispose() { for (const m of [this.fall, this.splash]) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); } }
}
