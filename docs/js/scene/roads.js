// Road, walk, crosswalk and rail surfaces draped on the terrain. Routes and widths are mapped; asphalt grain and lane paint are generated.
import * as THREE from 'three';
import { U, patch } from './shared.js';

/** Vertex: position 3 | across, along, half width, code | junction fade, lanes + 16 x one-way, curb, seed. */
const S = 11, KIND = { dirt: 0, walk: 1, drive: 2, road: 3, cross: 4, bar: 5, rail: 6 };

/** Splits a route into short even stations with a smooth sideways direction. */
export function stations(p, z, step) {
  const o = []; let v = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[i + 1], q = p[i - 1]; let ax = 0, ay = 0, bx = 0, by = 0; if (q) { const l = Math.hypot(a[0] - q[0], a[1] - q[1]) || 1; ax = (a[0] - q[0]) / l; ay = (a[1] - q[1]) / l; } if (b) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; bx = (b[0] - a[0]) / l; by = (b[1] - a[1]) / l; }
    let dx = ax + bx, dy = ay + by, m = Math.hypot(dx, dy); if (m < .3) { dx = b ? bx : ax; dy = b ? by : ay; m = 1; } dx /= m; dy /= m; const k = q && b ? Math.min(1.6, 1 / Math.max(.4, dx * bx + dy * by)) : 1;
    o.push({ x: a[0], y: a[1], dx, dy, k, v, z: z?.[i], i }); if (!b) break;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step)); for (let j = 1; j < n; j++) o.push({ x: a[0] + (b[0] - a[0]) * j / n, y: a[1] + (b[1] - a[1]) * j / n, dx: bx, dy: by, k: 1, v: v + L * j / n, z: z ? z[i] + (z[i + 1] - z[i]) * j / n : undefined, i: i + j / n }); v += L;
  }
  return o;
}

export class Roads {
  constructor(scene, street, meta, H, base, urban) {
    this.scene = scene; const W = meta.W, D = meta.H, fine = W * D < 3e6 ? 2 : 3, V = [], I = []; let n = 0;
    const ribbon = (st, w, code, o = {}) => {
      const hw = w / 2, m = Math.max(1, Math.ceil(w / 1.7)), at = o.at || 0; let prev = -1, sd = (st[0].x * 7.3 + st[0].y * 3.1) % 1;
      for (const s of st) {
        if (s.x < 0 || s.y < 0 || s.x > W || s.y > D) { prev = -1; continue; } let f = 0; if (o.j) for (const [a, r] of o.j) f = Math.max(f, Math.abs(a - s.v) < r ? 1 : 0); const first = n;
        for (let c = 0; c <= m; c++) { const u = -hw + w * c / m, e = s.x + s.dy * (u + at) * s.k, y = s.y - s.dx * (u + at) * s.k, X = e - W / 2, Z = D / 2 - y; V.push(X, s.z !== undefined ? s.z - base + .02 : H.at(X, Z), Z, u, s.v, hw, code, f, (o.l || 0) + 16 * (o.o ? 1 : 0), o.curb || 0, sd); n++; }
        if (prev >= 0) for (let c = 0; c < m; c++) { const a = prev + c, b = first + c; I.push(a, a + 1, b, a + 1, b + 1, b); } prev = first;
      }
    };
    const R = [...street.roads].sort((a, b) => a.c - b.c), pass = (f, g) => { for (const r of R) if (f(r)) g(r); };
    pass(r => r.c < 2, r => ribbon(stations(r.p, r.z, fine), r.w, r.u ? KIND.dirt : KIND.walk));
    pass(r => r.sw && r.c > 2 && r.c < 9, r => { for (const [b, s] of [[1, -1], [2, 1]]) if (r.sw & b) ribbon(stations(r.p, r.z, fine), 1.5, KIND.walk, { at: s * (r.w / 2 + 1.7) }); });
    pass(r => r.c === 30, r => ribbon(stations(r.p, r.z, fine), 3.4, KIND.rail));
    pass(r => r.c === 2, r => ribbon(stations(r.p, r.z, fine), r.w, r.u ? KIND.dirt : KIND.drive));
    pass(r => r.c > 2 && r.c < 10, r => { const st = stations(r.p, r.z, fine), vs = new Map(st.filter(s => Number.isInteger(s.i)).map(s => [s.i, s.v])); ribbon(r.o < 0 ? st.map(s => ({ ...s, dx: -s.dx, dy: -s.dy })) : st, r.w, r.u ? KIND.dirt : KIND.road + .1 * r.c, { l: r.l, o: r.o, curb: urban && r.c > 3 && r.c < 8 && !r.b ? 1 : 0, j: r.j?.map(([i, k]) => [vs.get(i), k]) }); });
    pass(r => r.c === 20, r => ribbon(stations(r.p, null, .8), r.w, KIND.cross, { l: r.l }));
    for (const b of street.bars) ribbon(stations([[b[0], b[1]], [b[2], b[3]]], null, 1), .45, KIND.bar);
    const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(new Float32Array(V), S), a = (k, c, o) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, c, o)); a('position', 3, 0); a('aA', 4, 3); a('aB', 4, 7);
    const N = new Float32Array(n * 3); for (let i = 1; i < N.length; i += 3) N[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1)); this.tris = I.length / 3;
    this.mat = patch(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), {
      key: 'road', gloss: '.75', vPars: 'attribute vec4 aA, aB; varying vec4 vA, vB;',
      // lifted more with distance, because far terrain is drawn coarser
      vPre: 'vec3 pos = position, nrm = normal; vA = aA; vB = aB; pos.y += .05 + distance(position, cameraPosition) * .0026;',
      fPars: /* glsl */`uniform sampler2D tC0, tN0; uniform vec4 uR0c; varying vec4 vA, vB;
        float cov(float d, float h, float w){ return clamp((h - abs(d)) / w + .5, 0., 1.) * min(1., 2. * h / w); }`,
      fColor: /* glsl */`
        vec2 p = vW.xz, uv = (p - uR0c.xy) / uR0c.zw; float code = floor(vA.w + .001), rank = floor(fract(vA.w + .001) * 10. + .5), u = vA.x, v = vA.y, hw = vA.z, dist = length(vW - cameraPosition); vec2 fw = max(fwidth(vA.xy), vec2(.002));
        vec4 n0 = texture2D(tNoise, p * .021), n1 = texture2D(tNoise, p * .31), n3 = texture2D(tNoise, p * 1.73); float close = 1. - smoothstep(8., 60., dist), al = clamp((hw - abs(u)) / max(.12, fw.x), 0., 1.);
        vec3 ph = textureLod(tC0, uv, 2.6).rgb; float pl = dot(ph, vec3(.3, .59, .11)); vec3 tint = clamp(ph / max(pl, .01), .8, 1.25), c;
        float pick = clamp((pl - .1) / .5, 0., 1.);                       // the photo decides how light the surface is, within what asphalt or concrete can be
        if (code == 3.) {
          c = mix(vec3(.075, .076, .078), vec3(.20, .195, .185), pick) * mix(vec3(1.), tint, .35) * (.8 + .4 * n0.r);
          float lanes = max(1., mod(vB.y, 16.)), one = step(16., vB.y), lw = 2. * hw / lanes; c *= 1. - .10 * smoothstep(.55, 0., abs(abs(fract((u + hw) / lw) - .5) * lw - .85)) * step(4., rank);       // tyre tracks
          c *= 1. + (n1.g - .5) * .25 + (n3.g - .5) * .5 * close; float ck = abs(n1.a - .5) + abs(n0.b - .5) * .3; c *= 1. - .35 * (1. - smoothstep(.0, .012, ck)) * close;                                  // cracks
          if (vB.z > .5) { float g = smoothstep(hw - .42 - fw.x, hw - .42, abs(u)); c = mix(c, vec3(.33, .32, .30) * (.85 + .3 * n1.g), g * (1. - smoothstep(.0, 1., vB.x))); }
          float paint = 0., yel = 0., wear = .62 + .38 * smoothstep(.25, .6, n1.r + (n3.r - .5) * .5), dash = cov(mod(v, 12.) - 1.5, 1.5, fw.y);
          if (one < .5 && rank > 4.) { yel = max(cov(abs(u) - .13, .055, fw.x), 0.); }
          if (rank > 4. || lanes > 2.) for (float i = 1.; i < 8.; i++) { if (i >= lanes) break; float x = -hw + lw * i; if (one < .5 && abs(x) < .6) continue; paint = max(paint, cov(u - x, .06, fw.x) * dash); }
          if (rank > 7. || rank > 6. && vB.z < .5) { float e = hw - (rank > 7. ? 1.2 : .45); float r = cov(u - e, .06, fw.x), l = cov(u + e, .06, fw.x); paint = max(paint, r); if (one > .5) yel = max(yel, l); else paint = max(paint, l); }
          float vis = wear * (1. - smoothstep(.0, .6, vB.x)); c = mix(c, vec3(.72, .71, .68), paint * vis); c = mix(c, vec3(.62, .40, .055), yel * vis);
        } else if (code == 4.) { float w = .3, k = vB.y > .5 ? cov(mod(v, 1.2) - .6, w, fw.y) : cov(abs(u) - hw + .16, .15, fw.x); c = vec3(.70, .69, .66); al *= k * (.6 + .4 * smoothstep(.25, .6, n1.r)); }
        else if (code == 5.) { c = vec3(.70, .69, .66); al *= .65 + .35 * n1.r; }
        else if (code == 6.) { float tie = cov(mod(v, .56) - .28, .12, fw.y) * step(abs(u), 1.28); c = vec3(.21, .195, .18) * (.6 + .8 * n3.g) * (.8 + .4 * n1.r); c = mix(c, vec3(.13, .11, .095), tie * (1. - smoothstep(60., 160., dist))); al *= smoothstep(0., .5, hw - abs(u) + (n1.g - .5) * .6); }
        else if (code == 0.) { c = mix(vec3(.20, .155, .11), ph, .55) * (.75 + .5 * n1.g) * (1. + (n3.g - .5) * .4 * close); al *= .8 * smoothstep(0., .4, hw - abs(u) + (n1.r - .5) * .5); }
        else { c = mix(vec3(.24, .235, .22), vec3(.42, .405, .38), pick) * mix(vec3(1.), tint, .3) * (.86 + .28 * n0.r) * (1. + (n1.g - .5) * .16 + (n3.g - .5) * .2 * close); float jt = max(cov(mod(v, code == 1. ? 1.5 : 3.) - .75, .012, fw.y), code == 2. ? cov(u, .012, fw.x) : 0.); c *= 1. - .45 * jt; if (code == 2.) al *= .85; }
        al *= 1. - smoothstep(420., 1100., dist); if (al < .01) discard; diffuseColor = vec4(c, al);`,
      fNormal: 'vec2 rn = texture2D(tN0, uv).rg; normal = normalize((viewMatrix * vec4(rn.x, sqrt(max(.02, 1. - dot(rn, rn))), rn.y, 0.)).xyz);',
    }, { uR0c: U.uR0 });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.receiveShadow = true; this.mesh.renderOrder = 1; this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  set visible(v) { this.mesh.visible = v; }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); }
}
