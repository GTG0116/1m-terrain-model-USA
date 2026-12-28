// Lightning: when it strikes, what it hits, how the channel looks and when the thunder arrives.
import * as THREE from 'three';
import { U } from '../scene/shared.js';
import { flashRate, strokeCurrent, strikeRange, attach, soundSpeed } from './physics.js';
const RANGE = 12000, still = matchMedia('(prefers-reduced-motion:reduce)');

export class Lightning {
  constructor(world, sound) {
    Object.assign(this, { w: world, sound }); this.count = 0; this.last = null; this.queue = []; this.bolt = null; this.glow = 0;
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uOn: this.on = { value: 0 }, uFade: this.fade = { value: 1 } },
      vertexShader: 'attribute vec3 aD; attribute vec2 aS; varying float vS, vB; void main(){ vec3 v = position - cameraPosition; float d = length(v), w = max(.16, d * .0011) * (aS.y * .75 + .25) * 3.; vS = aS.x; vB = aS.y; gl_Position = projectionMatrix * viewMatrix * vec4(position + normalize(cross(aD, v / d) + 1e-6) * w * aS.x, 1.); }',
      fragmentShader: 'uniform float uOn, uFade; varying float vS, vB; void main(){ float a = abs(vS), c = exp(-a * a * 26.) * 5. + exp(-a * 3.6) * .55; gl_FragColor = vec4(mix(vec3(.62, .68, 1.), vec3(1.), exp(-a * a * 30.)) * c * uOn * uFade * mix(.22, 1., vB) * (1. - smoothstep(.8, 1., a)), 1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
  }
  /** Tall things that could be struck near a point: treetops and roofs. */
  targets(x, z, r) {
    const P = [], { forest: f, blds: b, T: { H } } = this.w; if (f) for (let i = Math.floor((x - r) / f.cs); i <= Math.floor((x + r) / f.cs); i++) for (let j = Math.floor((z - r) / f.cs); j <= Math.floor((z + r) / f.cs); j++) for (const k of f.cells.get(i * 4096 + j) || []) P.push([f.A[k * 4], f.A[k * 4 + 1] + f.A[k * 4 + 3], f.A[k * 4 + 2]]);
    for (let a = -r; a <= r; a += 4) for (let c = -r; c <= r; c += 4) { const y = b ? b.roof(x + a, z + c) : -1e9; P.push([x + a, Math.max(y, H.at(x + a, z + c)), z + c]); } return P;
  }
  strike(x, z, temp, top = 1500) {
    const H = this.w.T.H, kA = strokeCurrent(), r = strikeRange(kA), hit = attach(x, z, H.at(x, z), this.targets(x, z, Math.min(r, 160)), r), c = this.w.cam.position, d = Math.hypot(hit[0] - c.x, hit[1] - c.y, hit[2] - c.z); this.draw(new THREE.Vector3(...hit), x, z, H.at(x, z) + top);
    const n = 1 + Math.floor(Math.random() * 4.5); let t = 0; this.pulses = Array.from({ length: n }, (_, i) => { const at = t; t += .035 + Math.random() * .07; return [at, i ? .35 + Math.random() * .4 : 1]; }); this.age = 0; this.kA = kA; this.pos = hit; this.dist = d; this.w.wx.harm.struck(hit, kA);       // return strokes come about 60 ms apart
    this.count++; const wait = d / soundSpeed(temp); this.last = { d, wait, kA, at: performance.now() }; if (d < 16000) this.sound.thunder(d, wait); return this.last;
  }
  draw(end, x, z, top) {
    this.clear(); const seg = [], sub = (a, b, lvl, br) => { let p = [a, b]; for (let k = 0; k < lvl; k++) { const q = [p[0]]; for (let i = 0; i + 1 < p.length; i++) { const L = p[i].distanceTo(p[i + 1]), m = p[i].clone().lerp(p[i + 1], .5); m.x += (Math.random() - .5) * L * .3; m.y += (Math.random() - .5) * L * .12; m.z += (Math.random() - .5) * L * .3; q.push(m, p[i + 1]); } p = q; } for (let i = 0; i + 1 < p.length; i++) seg.push([p[i], p[i + 1], br]); return p; };
    const from = new THREE.Vector3(x + (Math.random() - .5) * 700, top, z + (Math.random() - .5) * 700), main = sub(from, end, 7, 1);
    for (let k = 0; k < 9; k++) { const i = 8 + Math.floor(Math.random() * 95), a = main[i], L = (a.y - end.y) * (.2 + Math.random() * .4), q = Math.random() * 6.28, b = a.clone().add(new THREE.Vector3(Math.cos(q) * L * .55, -L * .7, Math.sin(q) * L * .55)), m = sub(a, b, 4, .4); if (Math.random() < .6) { const c = m[8]; sub(c, c.clone().add(new THREE.Vector3((Math.random() - .5) * L * .5, -L * .3, (Math.random() - .5) * L * .5)), 3, .15); } }
    const P = [], D = [], S = []; for (const [a, b, br] of seg) { const d = b.clone().sub(a).normalize(); for (const [p, s] of [[a, -1], [b, -1], [b, 1], [a, -1], [b, 1], [a, 1]]) { P.push(p.x, p.y, p.z); D.push(d.x, d.y, d.z); S.push(s, br); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aD', new THREE.Float32BufferAttribute(D, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 2)); this.bolt = new THREE.Mesh(g, this.mat); this.bolt.frustumCulled = false; this.bolt.renderOrder = 7; this.w.scene.add(this.bolt);
  }
  clear() { if (this.bolt) { this.w.scene.remove(this.bolt); this.bolt.geometry.dispose(); this.bolt = null; } }
  update(dt, wx, fade) {
    const f = flashRate(wx); this.rate = f; let glow = 0;
    if (f.perMin && Math.random() < 1 - Math.exp(-f.perMin / 60 * dt)) { const a = Math.random() * 6.283, r = RANGE * Math.sqrt(Math.random()), c = this.w.cam.position; if (Math.random() < f.ground) this.strike(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r, wx.temp); else { this.sheet = .5 * Math.exp(-r / 6000); if (r < 9000) this.sound.thunder(r + 3000, (r + 3000) / soundSpeed(wx.temp)); } }
    if (this.pulses) { this.age += dt; let v = 0; for (const [t, k] of this.pulses) if (this.age >= t) v = Math.max(v, k * Math.exp(-(this.age - t) / .045)); const end = this.pulses.at(-1)[0] + .35; this.on.value = still.matches ? Math.max(0, .5 - this.age) : v; this.fade.value = fade(this.dist); glow = v * Math.min(1.6, this.kA / 30) / (1 + (this.dist / 1800) ** 2); if (this.age > end && (!still.matches || this.age > .5)) { this.pulses = null; this.clear(); } }
    if (this.sheet > .005) { glow += this.sheet * (.6 + .4 * Math.sin(performance.now() * .09)); this.sheet *= Math.exp(-dt / .09); }
    this.glow = still.matches ? 0 : Math.min(1.5, glow); U.uFlash.value.set(...(this.pos ? [this.pos[0], this.pos[1] + 400, this.pos[2]] : [0, 1500, 0]), this.glow);
  }
  dispose() { this.clear(); this.mat.dispose(); U.uFlash.value.w = 0; }
}
