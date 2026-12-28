// Buildings: draws the geometry from houses.js. Roof shape and colour are measured; siding, brick, shingles, windows and doors are generated.
import * as THREE from 'three';
import { U, patch } from './shared.js';
import { STRIDE, PART } from './houses.js';

/** Turns building records into geometry off the main thread. */
export function assemble(records) { return new Promise((ok, no) => { const w = new Worker(new URL('./houses.js', import.meta.url), { type: 'module' }); w.onmessage = ({ data }) => { w.terminate(); ok(data); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'Buildings could not be shaped')); }; w.postMessage(records); }); }

/** What damage takes away. vDm: degree of damage 0 to 10 (the EF scale's steps for a house), flood height, power off. Part 6 is the floor, seen once the roof has gone. */
const LOST = /* glsl */`varying vec4 vDm;
  float h1(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
  bool lost(vec3 w, float part, vec4 wl){ float D = vDm.x, sd = wl.w; if (part > 5.5) return D < 5.2 || D > 9.95; if (D < 3.) return false;
    if (part == ${PART.roof}. || part == ${PART.eave}.) { if (D < 5.3) return false; return h1(floor(w.xz / 2.3) + sd * 50.) * .78 + h1(floor(w.xz / .6) + sd * 9.) * .22 < smoothstep(5.2, 8., D) * 1.03; }
    if (part == ${PART.brick}.) return D > 3.9; if (part == ${PART.metal}.) return D > 4.4 + 2. * h1(floor(w.xz / 3.)); if (part == ${PART.trim}.) return D > 4.5 + 4. * h1(floor(w.xz / 1.7) + sd);
    if (D < 6.5) return false; float r = fract(sd * 91.7 + abs(wl.z) * 3.17), edge = h1(vec2(floor(wl.x / .4), sd * 31.)) * .5 + h1(vec2(floor(wl.x / 1.7), sd * 77.)) * .9;
    float top = D > 9.9 ? -9. : r < (D - 6.3) / 2.6 ? .15 + edge * (D > 9. ? .35 : 1.) : 40.; return wl.y > top; }`;

const PARS = LOST + /* glsl */`
uniform sampler2D tC0; uniform vec4 uR0b; varying float vG; varying vec4 vWl, vK; varying vec3 vC, vFn; float glass = 0., lit = 0.;
  // antialiased box: 1 inside |q| < h
  float bx(vec2 q, vec2 h, vec2 w){ vec2 a = clamp((h - abs(q)) / max(w, vec2(1e-4)) + .5, 0., 1.); return a.x * a.y; }
  float fade(float period, float w){ return 1. - smoothstep(.1, .4, w / period); }
  // groove lines every p metres, gone once they are finer than a pixel
  float line(float x, float p, float t, float w){ float d = abs(fract(x / p + .5) - .5) * p; return clamp((t - d) / max(w, 1e-4) + .5, 0., 1.) * fade(p, w); }
  vec3 brick(vec2 q, vec3 c, vec2 fw){
    float row = floor(q.y / .076), x = q.x / .215 + .5 * mod(row, 2.), k = fade(.076, fw.y) * fade(.215, fw.x); vec2 id = vec2(floor(x), row);
    float j = max(line(q.y, .076, .006, fw.y), line(q.x + .1075 * mod(row, 2.), .215, .006, fw.x)); return mix(c * (1. + (h1(id) - .5) * .42 * k), vec3(.50, .47, .43), j * .75); }
  vec3 stone(vec2 q, vec3 c, vec2 fw){ float row = floor(q.y / .3), w = .45 + .3 * h1(vec2(row, 3.)); vec2 id = vec2(floor(q.x / w + h1(vec2(row, 7.))), row); float j = max(line(q.y, .3, .012, fw.y), line(q.x + w * h1(vec2(row, 7.)), w, .012, fw.x)); return mix(c * (1. + (h1(id) - .5) * .4 * fade(.3, fw.y)), c * .55, j); }`;

const COLOR = /* glsl */`
  float part = floor(vK.w + .5), sd = vWl.w, eave = vK.y, L = vWl.z; vec3 c = vC * vC; vec2 q = vWl.xy; if (lost(vW, part, vWl)) discard;
  float dist = length(cameraPosition - vW); vec3 gn = normalize(vFn); if (gn.y < 0.) gn = -gn;
  if (part > 5.5) { vec4 n0 = texture2D(tNoise, vW.xz * .23), n1 = texture2D(tNoise, vW.xz * 1.1); c = mix(vec3(.24, .17, .10), vec3(.42, .40, .36), step(.52, n0.b)) * (.55 + .9 * n1.g); }
  else if (part == ${PART.roof}. || part == ${PART.eave}.) {
    float sl = sqrt(max(0., 1. - gn.y * gn.y)); vec4 n0 = texture2D(tNoise, vW.xz * .09), n1 = texture2D(tNoise, vW.xz * .9);
    if (sl < .07) {                                               // flat roofs keep some of the photo, which shows their real equipment and patches
      vec3 rc = textureLod(tC0, (vW.xz - uR0b.xy) / uR0b.zw, 0.).rgb; float lr = dot(rc, vec3(.3, .59, .11)), lc = dot(c, vec3(.3, .59, .11)); rc *= clamp(lr, lc * .55, lc * 1.6) / max(lr, .004);
      c = mix(c, rc, .5) * (.86 + .28 * n0.r) * (1. + (n1.g - .5) * .16);
    } else {
      // the aerial photo adds this roof's own marks: vents, skylights, patches, panels, moss. Broad light and shade are divided out
      vec2 pu = (vW.xz - uR0b.xy) / uR0b.zw; vec3 hi = textureLod(tC0, pu, 0.).rgb + .012, lo = textureLod(tC0, pu, 3.2).rgb + .012; vec3 rt = hi / lo; float rl = dot(rt, vec3(.3, .59, .11)); c *= mix(vec3(rl), rt, .45) / max(rl, .01) * mix(1., clamp(rl, .5, 1.7), part == ${PART.roof}. ? .8 : .3);
      vec2 dir = normalize(gn.xz + 1e-6); vec2 r = vec2(dot(vW.xz, vec2(-dir.y, dir.x)), dot(vW.xz, dir) / max(gn.y, .2)), fw = fwidth(r) + 1e-4; float lum = dot(vC, vec3(.33));
      bool metal = lum > .74 || sd > .965, tile = !metal && vC.r > vC.b * 1.45 && vC.r > .45;
      if (metal) { float g = line(r.x, .42, .022, fw.x); c *= 1. + g * .28 - line(r.x + .035, .42, .02, fw.x) * .35; }
      else if (tile) { float w = fract(r.x / .24); c *= 1. + (sin(w * 6.283) * .3 - .06) * fade(.24, fw.x); c *= 1. - .4 * line(r.y, .36, .025, fw.y); c *= 1. + (h1(floor(r / vec2(.24, .36))) - .5) * .3 * fade(.24, fw.x); }
      else { float row = floor(r.y / .143), o = h1(vec2(row, 1.7)); vec2 id = vec2(floor(r.x / .31 + o), row); float k = fade(.143, fw.y);
        c *= 1. + (h1(id) - .5) * .34 * k; c *= 1. - .42 * line(r.y, .143, .012, fw.y) - .22 * line(r.x + o * .31, .31, .006, fw.x) * k; c *= 1. + (n1.g - .5) * .18 * (1. - smoothstep(20., 70., dist)); }
      c *= .84 + .32 * n0.r;
    }
    if (vDm.x > .9) { float torn = smoothstep(.9, 5.2, vDm.x) * .92, k = clamp((texture2D(tNoise, vW.xz * .047 + sd).r * .55 + texture2D(tNoise, vW.zx * .19 + sd * 3.).g * .45 - .5) * 2.4 + .5, 0., 1.) * .88 + h1(floor(vW.xz / vec2(.3, .17)) + sd * 3.) * .12; if (k < torn) c = k < torn * .45 ? vec3(.40, .29, .17) * (.8 + .4 * n1.g) : vec3(.035, .035, .038); }      // shingles gone: black felt, then bare boards
  } else if (part == ${PART.trim}.) c *= .96 + .08 * texture2D(tNoise, vW.xz * .5 + vW.y).g;
  else if (part == ${PART.brick}.) { vec2 b = vec2(vW.x + vW.z, vW.y); c = brick(b, c, fwidth(b) + 1e-4); }
  else if (part == ${PART.metal}.) c *= 1. - .3 * line(vW.y, .12, .02, fwidth(vW.y));
  else {
    float fin = floor(vK.x + .5), mat = floor(fin / 10.), use = fin - mat * 10., aL = abs(L); vec2 fw = fwidth(q) + 1e-4; vec4 nz = texture2D(tNoise, vec2(q.x * .11 + sd * 9., q.y * .07)); float r1 = fract(sd * 37.7), r2 = fract(sd * 71.3), r3 = fract(sd * 113.9);
    vec3 trim = dot(vC, vec3(.33)) > .84 && r1 < .35 ? vec3(.07, .075, .08) : vec3(.80, .79, .75);
    if (mat < .5) { float p = .17; c *= 1. - .34 * line(q.y, p, .011, fw.y); c *= 1. + .1 * (fract(q.y / p) - .5) * fade(p, fw.y); if (use < 1. || use > 5.) c = mix(c, trim, max(step(q.x, .11), step(aL - .11, q.x)) * step(0., L) * .85); }
    else if (mat < 1.5) c = brick(q, c, fw); else if (mat < 2.5) c *= 1. + (texture2D(tNoise, q * .7).g - .5) * .12; else if (mat < 3.5) c *= 1. - .32 * line(q.x, .3, .03, fw.x) + .16 * line(q.x + .05, .3, .03, fw.x); else c = stone(q, c, fw);
    if (use > 1. && use < 6. && mat != 3.) c *= 1. - .16 * line(q.y, use < 2.5 ? 2.9 : 3.8, .07, fw.y);
    // floors and bays are fitted to the wall, so openings are evenly spaced and never cut by a corner
    float fh0 = use < .5 ? 2.75 : use < 2.5 ? 2.95 : use > 5.5 ? 2.4 : 3.7, fl = max(1., floor((eave + .55) / fh0)), fh = clamp(eave / fl, fh0 * .85, fh0 * 1.25);
    float bay = use < .5 ? 2.5 + 1.1 * r2 : use < 2.5 ? 2.9 + .7 * r2 : use < 3.5 ? 3.2 + 1.6 * r2 : use < 4.5 ? 5. : 3.3, m = floor((aL - (use < .5 ? .9 : .5)) / bay), dc = vK.z, gt = floor(dc / 1000.), du = dc - gt * 1000.; bool front = dc > 0.;
    vec3 back = c; float win = 0., frame = 0.;
    if ((L > 0. || eave > 0.) && m > .5 && q.y > vG && use < 5.5) {
      float cw = aL / m; vec2 id = vec2(floor(q.x / cw), floor(q.y / fh)); vec2 f = vec2((fract(q.x / cw) - .5) * cw, q.y - id.y * fh); float ok = step(id.y, fl - 1.), hr = h1(id + sd * 91.);
      vec2 hs; float sill;
      if (use < .5) { hs = vec2(r3 < .5 ? .46 : .55, .68); if (hr > .84 && cw > 2.6 && id.y < .5) hs.x = .95; else if (hr < .12) hs = vec2(.36, .42); sill = 2.12 - 2. * hs.y; if (!front && h1(id * 3. + sd * 17.) < .22) ok = 0.; }
      else if (use < 2.5) { hs = vec2(hr > .5 ? .75 : .55, .72); sill = .75; }
      else if (use < 3.5) { bool shop = id.y < .5 && fl < 4.; if (shop && !front) { hs = vec2(.6, .5); sill = 1.7; ok *= step(.55, hr); } else { hs = shop ? vec2(cw * .5 - .17, 1.3) : vec2(cw * (r1 < .5 ? .5 : .33) - .04, r1 < .5 ? .85 : .95); sill = shop ? .35 : .95; } }
      else if (use < 4.5) { hs = vec2(.9, .4); sill = max(1.8, eave - 1.5); f.y = q.y; ok = step(.5, hr); }
      else { hs = vec2(min(1.25, cw * .5 - .4), .98); sill = .85; }
      if (id.y < 0.) ok *= step(vG + .35, id.y * fh + sill);      // daylight basement on the downhill side
      f.y -= sill + hs.y;
      if (front && id.y < .5) { float gw = gt == 1. ? 2.6 : gt == 2. ? 1.45 : 0., gu = aL - gw - (use < .5 ? .75 : .5), cx = (id.x + .5) * cw; if (gt > 0. && abs(cx - gu) < gw + hs.x + .15 || du > 0. && abs(cx - du) < hs.x + (use < .5 ? .75 : 1.3)) ok = 0.; }
      float tw = use < .5 ? .1 : .06; vec3 vd = (vW - cameraPosition) / dist; vec2 rec = vec2(dot(vd, vec3(gn.z, 0., -gn.x)), vd.y) * (use < 2.5 ? .1 : .16) / max(.22, abs(dot(vd, gn))) * step(0., L); vec2 fg = f + rec; /* glass sits behind the wall face */ frame = bx(f, hs + tw, fw) * ok; float pane = bx(f, hs - .035, fw) * ok, sash = 0., deep = bx(fg, hs - .035, fw);
      if (use < 2.5) { sash = max(bx(fg, vec2(hs.x, .022), fw), hs.x > .8 ? bx(vec2(abs(fg.x) - hs.x * .33, fg.y), vec2(.03, hs.y), fw) : 0.); if (r2 > .6 && use < .5) sash = max(sash, max(bx(vec2(fg.x, fg.y - hs.y * .5), vec2(hs.x, .012), fw), bx(vec2(fg.x, fg.y - hs.y * .5), vec2(.012, hs.y * .5), fw))); }
      else sash = max(bx(vec2(mod(fg.x + hs.x, hs.x * 2. / max(1., floor(hs.x * 1.6))) - .0, fg.y), vec2(.03, hs.y), fw), bx(vec2(fg.x, fg.y - hs.y * .45), vec2(hs.x, .025), fw));
      glass = pane * (1. - sash) * deep; c = mix(c, use < 2.5 ? trim : vec3(.10, .105, .11), frame); c *= 1. - .5 * pane * (1. - deep);
      if (use < .5 && r3 > .72 && hs.x < .6 && mat != 3.) { float s = bx(vec2(abs(f.x) - hs.x - tw - .2, f.y), vec2(.18, hs.y + .04), fw) * ok; vec3 sc = r1 < .3 ? vec3(.02, .025, .03) : r1 < .55 ? vec3(.03, .06, .10) : r1 < .8 ? vec3(.04, .09, .06) : vec3(.09, .035, .03); c = mix(c, sc * (1. - .4 * line(f.y, .07, .012, fw.y)), s * step(1.7, cw - hs.x)); }
      c *= 1. - .35 * bx(vec2(f.x, f.y + hs.y + tw + .05), vec2(hs.x + tw, .05), fw) * ok; float in_ = step(.35, h1(id * 1.7 + sd * 13.)), up = smoothstep(-.3, 1., f.y / hs.y);
      vec3 room = mix(vec3(.018, .022, .026), vec3(.34, .32, .28) * (.75 + .25 * sin(f.x * 42.)), use < 2.5 ? in_ * step(hs.x * .55, abs(f.x)) * .55 + step(.72, hr) * step(.1, f.y) * .5 : 0.); c = mix(c, room * (1. - .45 * smoothstep(hs.y - .22, hs.y, f.y)), glass); lit = step(use < 2.5 ? .55 : .4, h1(id * 1.7 + sd * 29.));
    }
    if (front && L > 0.) {
      if (du > 0.) { vec2 hs = use < .5 || use > 5.5 ? vec2(.46, 1.03) : vec2(.95, 1.15), f = vec2(q.x - du, q.y - hs.y - .16); float fr = bx(f, hs + .11, fw), d = bx(f, hs, fw); vec3 dcx = r2 < .2 ? vec3(.14, .02, .018) : r2 < .4 ? vec3(.02, .04, .08) : r2 < .55 ? vec3(.03, .06, .04) : r2 < .75 ? vec3(.06, .032, .018) : r2 < .9 ? vec3(.7, .68, .63) : vec3(.02);
        c = mix(c, trim, fr); glass *= 1. - fr; if (use < .5 || use > 5.5) { vec2 p = abs(vec2(abs(f.x) - .22, mod(f.y + 1.03, .69) - .345)); float g = clamp((.02 - abs(max(p.x - .13, p.y - .24))) / max(fw.x, .001) + .5, 0., 1.); c = mix(c, dcx * (1. - .4 * g * fade(.3, fw.x)), d); float k = bx(vec2(f.x, f.y - .72), vec2(.3, .15), fw) * step(.4, r3); c = mix(c, vec3(.02), k); glass = max(glass, k); lit = max(lit, k); }
        else { float g = bx(vec2(abs(f.x) - .475, f.y), vec2(.40, 1.06), fw); c = mix(c, mix(vec3(.08), vec3(.02), g), d); glass = max(glass, g); lit = max(lit, g); } }
      if (gt > 0.) { float gw = gt == 1. ? 2.45 : 1.3, gu = aL - gw - (use < .5 ? .9 : .5), gh = use == 4. ? 1.75 : 1.07; if (use > 5.5) gu = aL * .5; vec2 f = vec2(q.x - gu, q.y - gh); float fr = bx(f, vec2(gw + .12, gh + .12), fw), d = bx(f, vec2(gw, gh), fw); vec3 gc = r3 < .65 ? vec3(.74, .73, .70) : r3 < .85 ? vec3(.40, .36, .30) : vec3(.16, .10, .07);
        c = mix(c, trim, fr); glass *= 1. - fr; float g = max(line(f.y + gh, .53, .014, fw.y), use == 4. ? 0. : line(f.x, .61, .012, fw.x) * .5); c = mix(c, gc * (1. - .45 * g), d); c *= 1. - .35 * d * smoothstep(gh - .3, gh, f.y); }
    }
    if (vDm.x > 2.6 && glass > 0. && h1(floor(q / vec2(1.6, 1.5)) + sd * 7.) < (vDm.x - 2.6) / 1.9) { c = mix(c, vec3(.008) + .05 * step(.75, h1(floor(q / .12))), glass); glass = 0.; lit = 0.; } lit *= 1. - vDm.z;
    if (vDm.x > 5.2 && !gl_FrontFacing) { c = mix(vec3(.50, .48, .43), vec3(.33, .23, .14), line(q.x, .41, .04, fw.x) * step(.5, h1(floor(q / 1.2) + sd))) * (.8 + .4 * nz.g); glass = 0.; }          // inside of a wall: plaster and studs
    if (vDm.y > .02) { float m = vDm.y + (nz.g - .5) * .05; c = mix(c, vec3(.17, .125, .075), .62 * (1. - smoothstep(m - .02, m + .01, q.y))); c *= 1. - .45 * line(q.y - m, 1e3, .03, fw.y); }      // mud line left by the highest water
    if (q.y < vG + .24 && use != 4. && L > 0.) { c = mix(vec3(.36, .35, .33), c, clamp((q.y - vG - .22) / fw.y + .5, 0., 1.)); }
    c *= .86 + .24 * nz.r; c *= .74 + .26 * smoothstep(-.2, 1.3, q.y - vG); if (L > 0. && q.y < eave) c *= 1. - .3 * smoothstep(eave - .55, eave, q.y) * (1. - glass);      // grime at the base, shade under the eaves
  }
  diffuseColor.rgb = c;`;

const VPARS = 'attribute float aG, aB; varying float vG; attribute vec4 aW, aK; attribute vec3 aC; varying vec4 vWl, vK, vDm; varying vec3 vC, vFn; uniform highp sampler2D tDmg;', VPRE = 'vec3 pos = position, nrm = normal; vFn = normal; vWl = aW; vK = aK; vC = aC; vG = aG; { int bi = int(aB + .5); vDm = texelFetch(tDmg, ivec2(bi % 256, bi / 256), 0); }';

export class Buildings {
  constructor(scene, { v, chunks, ranges = [] }, meta, base) {
    this.scene = scene; this.meshes = []; const rows = Math.ceil((ranges.length + 1) / 256); this.state = new THREE.DataTexture(new Float32Array(256 * rows * 4), 256, rows, THREE.RGBAFormat, THREE.FloatType); this.state.needsUpdate = true; this.list = []; const tDmg = { value: this.state }; let ri = 0;
    this.gw = Math.ceil(meta.W); this.gh = Math.ceil(meta.H); this.ox = meta.W / 2; this.oz = meta.H / 2; this.top = new Float32Array(this.gw * this.gh).fill(-1e9); this.own = new Int32Array(this.gw * this.gh).fill(-1);
    this.mat = patch(new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide }), {
      key: 'building', wet: '.7', gloss: '.4', vPars: VPARS, vPre: VPRE, fPars: PARS, fColor: COLOR,
      fOut: /* glsl */`if (glass > 0.) { vec3 V = normalize(vW - cameraPosition), wn = normalize((vec4(normal, 0.) * viewMatrix).xyz), r = reflect(V, wn); float F = .07 + .8 * pow(1. - max(dot(-V, wn), 0.), 4.);
          vec3 en = mix(uHor * .2, skyCol(r), smoothstep(-.12, .1, r.y)); outgoingLight = mix(outgoingLight, en, F * glass) + vec3(1., .66, .32) * .8 * lit * glass * uNight; }`,
    }, { uR0b: U.uR0, tDmg });
    this.dm = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { key: 'buildingdepth', vPars: VPARS, vPre: VPRE, fPars: 'varying vec4 vWl, vK;' + LOST, fAlpha: 'if (lost(vW, floor(vK.w + .5), vWl)) discard;' }, { tDmg });
    for (const [a, c0] of chunks) {
      // the floor of each building is its roof outline laid flat at ground-floor height
      const mine = []; while (ri < ranges.length && ranges[ri][0] < a + c0) mine.push([...ranges[ri], ri++]); const fl = []; for (const [s, n, gm, id] of mine) for (let i = s; i < s + n; i++) if (v[i * STRIDE + 10] === PART.roof) fl.push([i, gm, id]);
      const c = c0 + fl.length, B = new Float32Array(c); for (const [s, n, , id] of mine) B.fill(id, s - a, s - a + n);
      const P = new Float32Array(c * 3), W = new Float32Array(c * 4), K = new Float32Array(c * 4), C = new Uint8Array(c * 3), F = new Float32Array(c);
      for (let i = 0; i < c; i++) { const f = i < c0 ? null : fl[i - c0], o = (f ? f[0] : a + i) * STRIDE; P[i * 3] = v[o] - this.ox; P[i * 3 + 1] = v[o + 2] - base; P[i * 3 + 2] = this.oz - v[o + 1]; for (let k = 0; k < 4; k++) { W[i * 4 + k] = v[o + 3 + k]; K[i * 4 + k] = v[o + 7 + k]; } F[i] = v[o + 14]; for (let k = 0; k < 3; k++) C[i * 3 + k] = Math.min(255, Math.max(0, v[o + 11 + k])); if (f) { P[i * 3 + 1] = f[1] - base + .08; K[i * 4 + 3] = 6; B[i] = f[2]; } }
      for (const [s, n, gm, id] of mine) { let x = 0, z = 0, A = 0, top = -1e9, use = 0; for (let i = s - a; i < s - a + n; i += 3) { if (K[i * 4 + 3] === PART.wall) { use = Math.round(K[i * 4]) % 10; continue; } if (K[i * 4 + 3] !== PART.roof) continue; const q = P.subarray(i * 3, i * 3 + 9), w = Math.abs((q[3] - q[0]) * (q[8] - q[2]) - (q[6] - q[0]) * (q[5] - q[2])) / 2; A += w; x += w * (q[0] + q[3] + q[6]) / 3; z += w * (q[2] + q[5] + q[8]) / 3; top = Math.max(top, q[1], q[4], q[7]); } A ||= 1; this.list[id] = { id, x: x / A, y: gm - base, z: z / A, area: A, top: top - gm + base, use, seed: v[s * STRIDE + 6] || id * .0137 % 1 }; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aW', new THREE.BufferAttribute(W, 4)); g.setAttribute('aK', new THREE.BufferAttribute(K, 4)); g.setAttribute('aC', new THREE.BufferAttribute(C, 3, true)); g.setAttribute('aG', new THREE.BufferAttribute(F, 1)); g.setAttribute('aB', new THREE.BufferAttribute(B, 1)); g.computeVertexNormals(); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.mat); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = this.dm; scene.add(m); this.meshes.push(m); this.raster(P, K, c, B);
    }
  }
  /** 1 m grid of roof heights for walking collisions and landing on roofs. */
  raster(P, K, n, B) {
    for (let i = 0; i < n; i += 3) {
      if (K[i * 4 + 3] !== PART.roof) continue;
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = P.subarray(i * 3, i * 3 + 9), den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-6) continue;
      const x0 = Math.floor(Math.min(ax, bx, cx) + this.ox), x1 = Math.floor(Math.max(ax, bx, cx) + this.ox), z0 = Math.floor(Math.min(az, bz, cz) + this.oz), z1 = Math.floor(Math.max(az, bz, cz) + this.oz);
      for (let z = Math.max(0, z0); z <= Math.min(this.gh - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(this.gw - 1, x1); x++) {
        const px = x + .5 - this.ox, pz = z + .5 - this.oz, u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, w = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den, t = 1 - u - w;
        if (u > -.02 && w > -.02 && t > -.02) { const h = u * ay + w * by + t * cy, k = z * this.gw + x; if (h > this.top[k]) { this.top[k] = h; this.own[k] = B[i]; } }
      }
    }
  }
  roof(x, z) { const i = Math.floor(x + this.ox), j = Math.floor(z + this.oz); return i < 0 || j < 0 || i >= this.gw || j >= this.gh ? -1e9 : this.top[j * this.gw + i]; }
  /** Which building covers a point, or -1. */
  who(x, z) { const i = Math.floor(x + this.ox), j = Math.floor(z + this.oz); return i < 0 || j < 0 || i >= this.gw || j >= this.gh ? -1 : this.own[j * this.gw + i]; }
  /** Opens the space where a building stood, for walking and falling trees; mend puts it back. */
  raze(id) { this.full ??= this.top.slice(); const b = this.list[id], r = Math.ceil(Math.sqrt(b.area) * 2 + 10), x0 = Math.floor(b.x + this.ox), z0 = Math.floor(b.z + this.oz); for (let z = Math.max(0, z0 - r); z < Math.min(this.gh, z0 + r); z++) for (let x = Math.max(0, x0 - r); x < Math.min(this.gw, x0 + r); x++) { const k = z * this.gw + x; if (this.own[k] === id) this.top[k] = -1e9; } }
  mend() { if (this.full) this.top.set(this.full); }
  set visible(v) { this.meshes.forEach(m => m.visible = v); }
  dispose() { this.meshes.forEach(m => { this.scene.remove(m); m.geometry.dispose(); }); this.mat.dispose(); this.dm.dispose(); this.state.dispose(); }
}
