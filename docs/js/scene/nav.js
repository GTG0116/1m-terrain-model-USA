// Overview, fly, walk and guided tour, with smooth hand-offs between them.
import * as THREE from 'three';
const EYE = 1.7, D2R = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;

export class Nav {
  constructor(cam, el, terrain, meta) {
    Object.assign(this, { cam, el, T: terrain, H: terrain.H, meta }); this.keys = new Set(); this.mode = 'orbit'; this.vel = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.speed = 1; this.vy = 0; this.bob = 0; this.bobY = 0; this.roofs = null;
    const s = Math.max(meta.W, meta.H); this.o = { t: new THREE.Vector3(0, this.H.at(0, 0), 0), d: s * .95, az: 35 * D2R, el: 30 * D2R }; this.g = { t: this.o.t.clone(), d: s * .72, az: 20 * D2R, el: 27 * D2R };
    this.opening(); this.ac = new AbortController(); this.bind(); this.orbitPose(1);
  }
  /** Picks an opening view that is clear of the terrain, trying lower angles first. */
  opening() {
    const g = this.g, d = g.d, t = g.t; let best = null;
    for (const el of [27, 34, 42, 52]) for (let k = 0; k < 8; k++) {
      const az = (20 + k * 45) * D2R, e = el * D2R, x = t.x + Math.sin(az) * Math.cos(e) * d, z = t.z + Math.cos(az) * Math.cos(e) * d, y = t.y + Math.sin(e) * d; let c = 1e9;
      for (let q = .12; q <= 1.25; q += .06) c = Math.min(c, (t.y + (y - t.y) * q - this.H.at(t.x + (x - t.x) * q, t.z + (z - t.z) * q)) / (q * d));
      const s = c - Math.abs(k > 4 ? 8 - k : k) * .012 - el * .0035; if (!best || s > best.s) best = { s, c, az, e };
      if (c > .3 && k === 0) { g.az = az; g.el = e; this.o.az = az + .26; this.o.el = e + .05; return; }
    }
    g.az = best.az; g.el = best.e; this.o.az = g.az + .26; this.o.el = g.el + .05;
  }
  bind() {
    const o = { signal: this.ac.signal }, on = (t, k, f, x = {}) => t.addEventListener(k, f, { ...o, ...x }), P = new Map(); let moved = 0, pin = 0;
    on(this.el, 'contextmenu', e => e.preventDefault());
    on(this.el, 'pointerdown', e => { this.el.focus({ preventScroll: true }); this.el.setPointerCapture?.(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; this.interacting = true; });
    on(this.el, 'pointermove', e => {
      if (document.pointerLockElement === this.el) return this.look(e.movementX, e.movementY, .0021);
      const p = P.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; P.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
      if (this.mode === 'orbit') {
        if (P.size === 2) { const [a, b] = [...P.values()], q = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pin) this.zoom(pin / q); pin = q; this.pan(dx / 2, dy / 2); }
        else if (e.buttons & 2 || e.buttons & 4 || e.shiftKey) this.pan(dx, dy);
        else { this.g.az -= dx * .0052; this.g.el = clamp(this.g.el + dy * .0045, .06, 1.5); }
      } else this.look(-dx, -dy, .0034);
    });
    const up = e => { P.delete(e.pointerId); pin = 0; this.interacting = P.size > 0; }; on(this.el, 'pointerup', e => { const tap = P.has(e.pointerId) && moved < 4 && e.button === 0; up(e); if (tap && e.pointerType === 'mouse' && (this.mode === 'walk' || this.mode === 'fly') && !document.pointerLockElement) this.el.requestPointerLock?.()?.catch?.(() => {}); }); on(this.el, 'pointercancel', up);
    on(this.el, 'dblclick', e => { if (this.mode !== 'orbit') return; const p = this.pick(e); if (p) this.onland?.(p); });
    on(this.el, 'wheel', e => {
      e.preventDefault(); const k = Math.exp(clamp(e.deltaY * (e.deltaMode ? 18 : 1), -160, 160) * .0016);
      if (this.mode === 'orbit') { const p = this.pick(e), z = this.g.d; this.zoom(k); if (p) this.g.t.lerp(p, clamp(1 - this.g.d / z, -.25, .5)); this.keep(); } else { this.speed = clamp(this.speed / k, .2, 8); this.onspeed?.(this.speed); }
    }, { passive: false });
    on(window, 'keydown', e => { if (e.target.matches?.('input,button,dialog *') && e.code !== 'Escape' && !/^(Key[WASDEQ])$/.test(e.code) || e.metaKey || e.ctrlKey) return; if (/^(Key[WASDEQC]|Arrow|Space|Shift)/.test(e.code)) { this.keys.add(e.code); if (/Arrow|Space/.test(e.code)) e.preventDefault(); } });
    on(window, 'keyup', e => this.keys.delete(e.code)); on(window, 'blur', () => this.keys.clear());
  }
  pick(e) { const r = this.el.getBoundingClientRect(), v = new THREE.Vector3((e.clientX - r.x) / r.width * 2 - 1, 1 - (e.clientY - r.y) / r.height * 2, .5).unproject(this.cam).sub(this.cam.position).normalize(); return this.T.hit(this.cam.position, v); }
  zoom(k) { this.g.d = clamp(this.g.d * k, 25, Math.max(this.meta.W, this.meta.H) * 2.4); }
  pan(dx, dy) { const k = this.o.d * .0013, c = Math.cos(this.o.az), s = Math.sin(this.o.az); this.g.t.x += (-dx * c - dy * s) * k; this.g.t.z += (dx * s - dy * c) * k; this.keep(); }
  keep() { const t = this.g.t, a = this.meta.W * .6, b = this.meta.H * .6; t.x = clamp(t.x, -a, a); t.z = clamp(t.z, -b, b); t.y = this.H.at(t.x, t.z); }
  look(dx, dy, k) { this.yaw -= dx * k; this.pitch = clamp(this.pitch - dy * k, -1.54, 1.5); }
  floor(x, z, y) { const g = this.H.at(x, z), r = this.roofs ? this.roofs.roof(x, z) : -1e9; return r > g && y > r - .7 ? r : g; }
  blocked(x, z, y) { if (!this.roofs) return false; for (const [a, b] of [[0, 0], [.35, 0], [-.35, 0], [0, .35], [0, -.35]]) { const r = this.roofs.roof(x + a, z + b); if (r > this.H.at(x + a, z + b) + .5 && y < r - .7) return true; } return false; }
  orbitPose(k) {
    const o = this.o, g = this.g; for (const q of ['d', 'az', 'el']) o[q] += (g[q] - o[q]) * k; o.t.lerp(g.t, k); const c = Math.cos(o.el), p = this.cam.position; p.set(o.t.x + Math.sin(o.az) * c * o.d, o.t.y + Math.sin(o.el) * o.d, o.t.z + Math.cos(o.az) * c * o.d);
    const m = this.H.at(p.x, p.z) + 4; if (p.y < m) p.y = m; this.cam.lookAt(o.t); this.fromCam();
  }
  fromCam() { const e = new THREE.Euler().setFromQuaternion(this.cam.quaternion, 'YXZ'); this.yaw = e.y; this.pitch = clamp(e.x, -1.5, 1.4); }
  apply() { this.cam.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')); }
  /** Moves into a mode; the camera glides from where it is. */
  go(mode, at) {
    if (document.pointerLockElement) document.exitPointerLock(); const p0 = this.cam.position.clone(), q0 = this.cam.quaternion.clone(), prev = this.mode; this.mode = mode; this.vel.set(0, 0, 0); this.vy = 0; this.speed = 1; const p = this.cam.position;
    if (mode === 'walk') {
      let t = at || (prev === 'orbit' ? this.o.t : this.ahead()); let x = clamp(t.x, -this.meta.W / 2 + 3, this.meta.W / 2 - 3), z = clamp(t.z, -this.meta.H / 2 + 3, this.meta.H / 2 - 3);
      if (this.roofs) for (let r = 0; r < 90 && this.roofs.roof(x, z) > this.H.at(x, z) + .5; r++) { x += Math.cos(r * 2.4) * (1 + r * .35); z += Math.sin(r * 2.4) * (1 + r * .35); }
      p.set(x, this.H.at(x, z) + EYE, z); this.bobY = 0; this.pitch = 0; this.apply();
    } else if (mode === 'fly') { if (at) p.set(at.x, at.y + 25, at.z); const m = this.floor(p.x, p.z, 1e9) + 2; if (prev === 'walk') p.y += 18; if (p.y < m) p.y = m; this.pitch = clamp(this.pitch, -.7, .3); this.apply(); }
    else if (mode === 'orbit') { const t = at || this.ahead(); this.g.t.copy(t); this.keep(); this.o.t.copy(this.g.t); this.g.d = this.o.d = clamp(p.distanceTo(t) * 1.3, 260, Math.max(this.meta.W, this.meta.H)); this.g.az = this.o.az = this.yaw; this.g.el = this.o.el = .5; this.orbitPose(1); }
    else { this.path(); this.tt = this.near(p); this.tourPose(0, 1); }
    const p1 = p.clone(), q1 = this.cam.quaternion.clone(), d = p0.distanceTo(p1); if (still || d < .5) return; const lift = d * .12; p.copy(p0); this.cam.quaternion.copy(q0); this.tw = { p0, q0, p1, q1, t: 0, T: clamp(.9 + d / 1600, .9, 2.4), lift: mode === 'walk' || prev === 'walk' ? lift * .4 : 0 };
  }
  ahead() { const d = this.cam.getWorldDirection(new THREE.Vector3()), h = d.y < -.05 ? this.T.hit(this.cam.position, d, 3000) : null, p = h || this.cam.position.clone(); p.x = clamp(p.x, -this.meta.W / 2, this.meta.W / 2); p.z = clamp(p.z, -this.meta.H / 2, this.meta.H / 2); p.y = this.H.at(p.x, p.z); return p; }
  path() {
    if (this.curve) return; const n = 14, a = this.meta.W * .33, b = this.meta.H * .33, P = [];
    for (let i = 0; i < n; i++) { const q = i / n * 6.283, k = i % 2 ? .62 : 1.08, x = Math.sin(q) * a * k, z = -Math.cos(q) * b * k; let h = -1e9; for (let u = -60; u <= 60; u += 20) for (let v = -60; v <= 60; v += 20) h = Math.max(h, this.floor(x + u, z + v, 1e9)); P.push(new THREE.Vector3(x, h + 32 + (i % 3) * 16, z)); }
    this.curve = new THREE.CatmullRomCurve3(P, true, 'centripetal'); this.curve.arcLengthDivisions = 600; this.len = this.curve.getLength();
  }
  near(p) { let b = 0, m = 1e18; for (let i = 0; i < 200; i++) { const d = this.curve.getPointAt(i / 200).distanceToSquared(p); if (d < m) { m = d; b = i / 200; } } return b; }
  tourPose(dt, k) {
    this.tt = (this.tt + dt * 26 * this.speed / this.len) % 1; const p = this.curve.getPointAt(this.tt), q = this.curve.getPointAt((this.tt + 110 / this.len) % 1); const m = this.floor(p.x, p.z, 1e9) + 22; if (p.y < m) p.y = m; this.cam.position.lerp(p, k);
    if (this.interacting) { this.apply(); return; } const d = q.sub(p); let y = Math.atan2(-d.x, -d.z); y = this.yaw + (((y - this.yaw) % 6.2832) + 9.4248) % 6.2832 - 3.14159; const e = Math.min(1, k * .35); this.yaw += (y - this.yaw) * e; this.pitch += (-.2 - this.pitch) * e; this.apply();
  }
  update(dt) {
    const p = this.cam.position; if (this.tw) { const w = this.tw; w.t = Math.min(1, w.t + dt / w.T); const s = w.t * w.t * w.t * (w.t * (w.t * 6 - 15) + 10); p.lerpVectors(w.p0, w.p1, s); p.y += Math.sin(s * Math.PI) * w.lift; const m = this.H.at(p.x, p.z) + EYE; if (p.y < m) p.y = m; this.cam.quaternion.slerpQuaternions(w.q0, w.q1, s); if (w.t >= 1) this.tw = null; return; }
    const K = this.keys, f = (K.has('KeyW') || K.has('ArrowUp')) - (K.has('KeyS') || K.has('ArrowDown')), r = (K.has('KeyD') || K.has('ArrowRight')) - (K.has('KeyA') || K.has('ArrowLeft')), run = K.has('ShiftLeft') || K.has('ShiftRight');
    if (this.mode === 'orbit') { if (f || r) this.pan(-r * 700 * dt, f * 700 * dt); if (K.has('KeyQ')) this.g.az -= dt; if (K.has('KeyE')) this.g.az += dt; return this.orbitPose(1 - Math.exp(-dt * 7)); }
    if (this.mode === 'tour') return this.tourPose(dt, 1 - Math.exp(-dt * 3));
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), want = new THREE.Vector3();
    if (this.mode === 'fly') {
      const agl = Math.max(2, p.y - this.H.at(p.x, p.z)), v = clamp(agl * .55, 7, 170) * (run ? 3 : 1) * this.speed, cp = Math.cos(this.pitch); want.set(-s * cp * f + c * r, Math.sin(this.pitch) * f + (K.has('Space') || K.has('KeyE')) - (K.has('KeyC') || K.has('KeyQ')), -c * cp * f - s * r); if (want.lengthSq() > 1) want.normalize(); want.multiplyScalar(v);
      this.vel.lerp(want, 1 - Math.exp(-dt * 4)); p.addScaledVector(this.vel, dt); const L = 6000 + Math.max(this.meta.W, this.meta.H); p.x = clamp(p.x, -L, L); p.z = clamp(p.z, -L, L); const m = this.floor(p.x, p.z, p.y) + 1.6; if (p.y < m) p.y += (m - p.y) * Math.min(1, dt * 14); p.y = Math.max(p.y, this.H.at(p.x, p.z) + .5); p.y = Math.min(p.y, this.H.at(0, 0) + 9000); return this.apply();
    }
    want.set(-s * f + c * r, 0, -c * f - s * r); if (want.lengthSq() > 1) want.normalize(); const eps = .8, g0 = this.floor(p.x, p.z, p.y), gd = want.lengthSq() ? (this.floor(p.x + want.x * eps, p.z + want.z * eps, p.y) - g0) / eps : 0; want.multiplyScalar(3.6 * (run ? 3.2 : 1) * this.speed / (1 + clamp(gd, 0, 3) * 1.1));
    this.vel.lerp(want, 1 - Math.exp(-dt * 9)); const feet = p.y - EYE - this.bobY; let nx = p.x + this.vel.x * dt, nz = p.z + this.vel.z * dt; const W = this.meta.W / 2 + 500, Hh = this.meta.H / 2 + 500; nx = clamp(nx, -W, W); nz = clamp(nz, -Hh, Hh);
    const inside = this.blocked(p.x, p.z, feet); if (inside || !this.blocked(nx, nz, feet)) { p.x = nx; p.z = nz; } else if (!this.blocked(nx, p.z, feet)) p.x = nx; else if (!this.blocked(p.x, nz, feet)) p.z = nz;
    const gr = this.floor(p.x, p.z, feet + .1); let y = feet; const air = y > gr + .06; if (!air && K.has('Space')) this.vy = 4.6; if (air || this.vy > 0) { this.vy -= 9.81 * dt; y += this.vy * dt; if (y <= gr) { y = gr; this.vy = 0; } } else y += (gr - y) * (1 - Math.exp(-dt * 16)); y = Math.max(y, gr - .3);
    const sp = Math.hypot(this.vel.x, this.vel.z); this.bob += sp * dt * 1.55; this.bobY = still || air ? 0 : Math.sin(this.bob * 2) * .022 * Math.min(1, sp / 3); p.y = y + EYE + this.bobY; this.apply();
  }
  dispose() { this.ac.abort(); if (document.pointerLockElement) document.exitPointerLock(); }
}
