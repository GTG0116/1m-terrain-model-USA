import * as THREE from 'three';
import { U, SKY, WX } from './shared.js';

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Sky {
  constructor(scene) {
    this.scene = scene;
    this.dome = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, uniforms: { ...U, uInv: this.inv = { value: new THREE.Matrix4() } },
      vertexShader: 'uniform mat4 uInv; varying vec3 vD; void main(){ vD = (uInv * vec4(position.xy, 1., 1.)).xyz; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec3 vD; uniform float uTime, uNight; uniform vec2 uCl; uniform vec4 uFlash;\n${WX}\n${SKY}
        float cl(vec2 p){ return texture2D(tNoise, p * .021).r * .55 + texture2D(tNoise, p * .057).a * .27 + texture2D(tNoise, p * .16).r * .13 + texture2D(tNoise, p * .41).b * .07; }
        void main(){ vec3 d = normalize(vD), c = skyCol(d);
          if (d.y > .008) { vec2 p = d.xz / (d.y + .09) * 1.7 - uCl * 6.; float n = cl(p), th = .74 - .64 * uWx.x, k = smoothstep(th, th + .25, n) * smoothstep(.008, .2, d.y);
            float s = clamp((n - cl(p + uSun.xz * .55)) * 5. + .55, 0., 1.); vec3 cc = mix(uHor * .62 + uZen * .25, uHor * .55 + uSunCol * .3, s); float oc = smoothstep(.7, 1., uWx.x); cc = mix(cc, uHor * (.62 + .75 * (n - .5) + .2 * s) * (1. - .35 * uWx.y), oc); cc += vec3(.55, .6, .85) * uFlash.w * (.4 + n) * (.4 + .6 * max(dot(d, normalize(uFlash.xyz - cameraPosition)), 0.)); c = mix(c, cc, k * mix(.82, .97, oc)); }
          float m = dot(d, uSun); c += uSunCol * (smoothstep(.99986, .99995, m) * 9. + pow(max(m, 0.), 900.) * .7) * step(-.01, d.y) * (1. - uWx.y) * (1. - smoothstep(.75, .95, uWx.x));
          gl_FragColor = vec4(c, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.dome.frustumCulled = false; this.dome.renderOrder = -10; scene.add(this.dome);
    this.hemi = new THREE.HemisphereLight(); scene.add(this.hemi);
    const s = this.sun = new THREE.DirectionalLight(); s.castShadow = true; s.shadow.mapSize.set(4096, 4096); s.shadow.bias = -.00025; s.shadow.normalBias = .12; s.shadow.radius = 2; s.shadow.camera.near = 1; s.shadow.camera.far = 3000; scene.add(s, s.target);
  }
  /** Sun position for local solar time at this latitude. */
  set(lat, month, hour, haze, wx) {
    const r = Math.PI / 180, day = (month - 1) * 30.4 + 15, dec = -23.44 * Math.cos((day + 10) / 365.25 * 2 * Math.PI) * r, ha = (hour - 12) * 15 * r, la = lat * r;
    const sy = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha), e = -Math.cos(dec) * Math.sin(ha), n = Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(ha);
    U.uSun.value.set(e, sy, -n).normalize(); const el = this.el = Math.asin(sy) / r, d = ss(-7, 22, el), t = ss(2, 30, el), dusk = ss(-9, 0, el) * (1 - ss(4, 20, el));
    const sun = mix([1, .42, .14], [1, .955, .88], Math.pow(t, .6)), I = 3.5 * ss(-1.5, 14, el);
    const zen = mix(mix([.006, .01, .024], [.07, .12, .3], ss(-14, 0, el)), [.09, .25, .66], d), hor = mix(mix([.012, .017, .032], [.72, .4, .25], ss(-12, 1, el)), [.6, .74, .9], ss(0, 24, el));
    U.uSunCol.value.setRGB(...sun).multiplyScalar(I); U.uZen.value.setRGB(...zen); U.uHor.value.setRGB(...hor); U.uGlow.value.setRGB(...mix([1, .5, .2], [1, .93, .78], t)).multiplyScalar(ss(-6, 4, el) * (.45 + dusk * 1.1));
    U.uNight.value = 1 - ss(-3, 6, el); U.uHaze.value = 1.2e-5 * Math.pow(16, haze / 100);
    this.sun.color.setRGB(...sun); this.sun.intensity = I;
    { const a = mix(zen, hor, .55), l = a[0] * .3 + a[1] * .59 + a[2] * .11; this.hemi.color.setRGB(...mix(a, [l * 1.02, l, l * .96], .55)); } ; this.hemi.groundColor.setRGB(...mix(hor, [.4, .34, .24], .6)).multiplyScalar(.42); this.hemi.intensity = 3.1; this.base = 3.1; if (wx) this.weather(wx, el);
  }
  /** Clouds: they hide the sun, turn the light gray and even, and thick storm cloud darkens the day (after Kasten and Czeplak 1980). */
  weather({ cover, dark }, el) {
    const b = ss(.5, .97, cover), g = 1 - .75 * cover ** 3.4, dim = (.62 + .38 * g) * (1 - .38 * dark), lum = c => c.r * .3 + c.g * .59 + c.b * .11, h = U.uHor.value, z = U.uZen.value, L = (lum(h) * .8 + lum(z) * .3) * Math.min(1, dim * 1.25), grey = (c, k, t) => c.lerp(new THREE.Color(k * .97, k, k * 1.05), t);
    grey(h, L, b); grey(z, L * .72, b); U.uGlow.value.multiplyScalar(1 - b); U.uSunCol.value.multiplyScalar(1 - b); this.sun.intensity *= 1 - b;
    grey(this.hemi.color, lum(this.hemi.color) * Math.min(1.7, dim * 2.5), b * .9); this.hemi.groundColor.multiplyScalar(1 - b * (1 - Math.min(1, dim * 1.5))); U.uNight.value = Math.max(U.uNight.value, .75 * b * ss(.35, 1, dark));
  }
  /** Fits the shadow map around what the viewer is looking at. */
  follow(c, R) {
    const s = this.sun, d = U.uSun.value, k = s.shadow.camera; if (k.right !== R) { k.left = k.bottom = -R; k.right = k.top = R; k.updateProjectionMatrix(); s.shadow.normalBias = Math.max(.1, R / 700); }
    const px = 2 * R / 4096, x = new THREE.Vector3(0, 1, 0).cross(d).normalize(), y = d.clone().cross(x), a = Math.round(c.dot(x) / px) * px, b = Math.round(c.dot(y) / px) * px, q = x.multiplyScalar(a).addScaledVector(y, b).addScaledVector(d, c.dot(d));
    s.target.position.copy(q); s.position.copy(q).addScaledVector(d, 1500); s.target.updateMatrixWorld(); s.updateMatrixWorld();
  }
  view(cam) { const m = cam.matrixWorld.clone().setPosition(0, 0, 0), p = cam.projectionMatrix.elements; this.inv.value.set(1 / p[0], 0, 0, 0, 0, 1 / p[5], 0, 0, 0, 0, 0, -1, 0, 0, 0, 1).premultiply(m); }
  dispose() { this.dome.geometry.dispose(); this.dome.material.dispose(); this.sun.shadow.dispose(); }
}
