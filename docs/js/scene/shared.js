// Uniforms and GLSL shared by every material: layered terrain sampling, sky colour, aerial perspective, terrain shadows.
import * as THREE from 'three';

export const U = {
  tH0: { value: null }, tH1: { value: null }, tH2: { value: null },
  tC0: { value: null }, tC1: { value: null }, tC2: { value: null }, uC0: { value: new THREE.Vector2(1, 1) },
  tN0: { value: null }, tN1: { value: null }, tN2: { value: null },
  tMask: { value: null }, tCan: { value: null }, tNoise: { value: null }, tShade: { value: null },
  uR0: { value: new THREE.Vector4() }, uR1: { value: new THREE.Vector4() }, uR2: { value: new THREE.Vector4() },
  uB0: { value: 30 }, uB1: { value: 500 },
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
  uHaze: { value: 4e-5 }, uTime: { value: 0 }, uNight: { value: 0 }, uGrow: { value: 0 }, uBase: { value: 0 },
  uSea: { value: new THREE.Vector4(200, 110, 296, 0) },      // day of year, leaf-out day, peak autumn day, western species mix
  uLand: { value: new THREE.Vector4(1, 0, 0, .7) },          // leaves on trees, dormant grass, autumn colour, share of trees that drop leaves
};

export const BANDS = 24;
Object.assign(U, {      // weather, set by weather/weather.js
  uWind: { value: new THREE.Vector4(.77, -.64, 2.5, 2) },    // unit vector the air moves toward (east, south), steady speed, extra speed in the strongest gusts
  uGoff: { value: new THREE.Vector2() }, uGn: { value: new THREE.Vector2(.5, 3) },  // how far the gust pattern has blown, and its mean and scale
  uBand: { value: Array.from({ length: BANDS }, () => new THREE.Vector4()) }, uBr: { value: new THREE.Vector2(0, .01) },   // per elevation band: snow m, ice mm, wetness, ice round twigs mm
  uWx: { value: new THREE.Vector4(.3, 0, 0, 0) },            // cloud cover, storm darkness, unused, rain hitting surfaces
  uCl: { value: new THREE.Vector2() }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) }, tFlood: { value: null },
});
/** Weather on the ground and gusts. Gusts are one frozen pattern carried along by the wind (Taylor 1938), so the trees and the wind readout agree. */
export const WX = /* glsl */`
uniform sampler2D tNoise; uniform vec4 uWind, uWx, uBand[${BANDS}]; uniform vec2 uGoff, uGn, uBr;
vec4 band(float y){ float k = clamp((y - uBr.x) * uBr.y, 0., ${BANDS - 1}. - .001); int i = int(k); return mix(uBand[i], uBand[i + 1], k - float(i)); }
float gustAt(vec2 p){ vec2 q = p / 1600. - uGoff; return (textureLod(tNoise, q, 0.).r * .65 + textureLod(tNoise, q * 3., 0.).a * .35 - uGn.x) * uGn.y; }
float windAt(vec2 p){ return max(uWind.z * .25, uWind.z + uWind.w * gustAt(p)); }`;

export const LAYERS = /* glsl */`
uniform highp sampler2D tH0; uniform highp sampler2D tH1; uniform highp sampler2D tH2;
uniform vec4 uR0, uR1, uR2; uniform float uB0, uB1;
float inW(vec2 p, vec4 r, float b){ vec2 a = p - r.xy, c = r.xy + r.zw - p; return smoothstep(0., b, min(min(a.x, a.y), min(c.x, c.y))); }
float hTex(highp sampler2D t, vec2 uv){
#ifdef MANUAL_LINEAR
  vec2 s = vec2(textureSize(t, 0)), q = uv * s - .5, f = fract(q); ivec2 i = ivec2(floor(q)), m = ivec2(s) - 1;
  #define TX(a) texelFetch(t, clamp(i + a, ivec2(0), m), 0).r
  return mix(mix(TX(ivec2(0,0)), TX(ivec2(1,0)), f.x), mix(TX(ivec2(0,1)), TX(ivec2(1,1)), f.x), f.y);
#else
  return textureLod(t, uv, 0.).r;
#endif
}
float hAt(vec2 p){
  float w0 = inW(p, uR0, uB0);
  if (w0 >= 1.) return hTex(tH0, (p - uR0.xy) / uR0.zw);
  float w1 = inW(p, uR1, uB1), h = 0.;
  if (w1 < 1.) h = hTex(tH2, (p - uR2.xy) / uR2.zw);
  if (w1 > 0.) h = mix(h, hTex(tH1, (p - uR1.xy) / uR1.zw), w1);
  if (w0 > 0.) h = mix(h, hTex(tH0, (p - uR0.xy) / uR0.zw), w0);
  return h;
}`;

export const SKY = /* glsl */`
uniform vec3 uSun, uSunCol, uZen, uHor, uGlow; uniform float uHaze, uBase;
vec3 skyCol(vec3 d){
  float y = max(d.y, 0.), m = max(dot(d, uSun), 0.);
  vec3 c = mix(uHor, uZen, 1. - exp(-y * 4.2));
  return c + uGlow * (pow(m, 5.) * .22 * (1. - y) + pow(m, 48.) * .4);
}
vec3 aerial(vec3 c, vec3 wp, vec3 cam){
  vec3 v = wp - cam; float d = length(v); vec3 rd = v / max(d, .001);
  float dens = uHaze * exp(-max(0., (wp.y + cam.y) * .5 - uBase) / 2200.);
  vec3 ext = exp(-d * dens * vec3(.72, .92, 1.25));
  return c * ext + skyCol(normalize(vec3(rd.x, max(rd.y, 0.) + .03, rd.z))) * (1. - ext);
}`;

const SHADE = /* glsl */`
uniform sampler2D tShade; uniform vec4 uR1s, uFlash; uniform vec2 uCl;
float farShade(vec2 p){       // hills, and drifting cloud shadows
  float t = .8 - .66 * uWx.x, n = textureLod(tNoise, p / 5200. - uCl, 0.).r * .8 + textureLod(tNoise, p / 1300. - uCl * 4., 0.).a * .2;
  return texture2D(tShade, (p - uR1s.xy) / uR1s.zw).r * (1. - .72 * smoothstep(t, t + .12, n) * smoothstep(.05, .4, uWx.x)); }`;
U.uR1s = U.uR1;

// Snow, ice glaze and wetness on any surface. A material can scale each with GLSL in h.snow, h.ice, h.wet (darkening) and h.gloss (shine).
const COVER = h => /* glsl */`
vec3 wxN = normalize((vec4(normal, 0.) * viewMatrix).xyz); vec4 wxB = band(vW.y); float wxS = 0., wxW = wxB.z * (${h.wet ?? '1.'}), wxI = max(wxB.y, wxB.w) * (${h.ice ?? '1.'});
if (wxB.x > 0.) { float n = texture2D(tNoise, vW.xz * .37).g * .5 + texture2D(tNoise, vW.xz * .06).r * .5; wxS = smoothstep(.0, .03, wxB.x * (.35 + 1.3 * n)) * smoothstep(.12, .62, wxN.y + (n - .5) * .3) * (${h.snow ?? '1.'}); }
diffuseColor.rgb *= mix(1., .66, wxW * (1. - wxS)); wxI = smoothstep(.1, 5., wxI); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .82 + vec3(.05, .058, .066), wxI * (1. - wxS));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.60, .63, .68), wxS);`;
const SHEEN = h => h.gloss === '0.' ? '' : /* glsl */`
{ float g = max(wxI * .9, wxW * smoothstep(.2, .9, wxN.y) * (${h.gloss ?? '.25'})) * (1. - wxS); if (g > .005) { vec3 V = normalize(cameraPosition - vW), r = reflect(-V, wxN); r.y = abs(r.y); float F = .03 + .97 * pow(1. - max(dot(V, wxN), 0.), 5.); outgoingLight = mix(outgoingLight, skyCol(r) * .85, F * g) + uSunCol * fs * pow(max(dot(r, uSun), 0.), 90.) * g * 1.2; } }`;

/** Adds our hooks to a Lambert (or depth) material. All geometry is authored directly in world space. */
export function patch(mat, h, extra = {}) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, extra);
    if (globalThis.__manualLinear) mat.defines = { ...mat.defines, MANUAL_LINEAR: 1 };
    const pre = globalThis.__manualLinear ? '#define MANUAL_LINEAR\n' : '';
    s.vertexShader = pre + s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${LAYERS}\n${WX}\nfloat snowAt(vec2 p){ return band(hAt(p)).x * (.75 + .5 * textureLod(tNoise, p * .021, 0.).a); }\nuniform float uTime, uGrow;\n${h.vPars || ''}`)
      .replace('#include <beginnormal_vertex>', h.vPre ? `${h.vPre}\nvec3 objectNormal = nrm;` : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `${mat.isMeshDepthMaterial ? h.vPre || 'vec3 pos = position;' : h.vPre ? '' : 'vec3 pos = position;'}\nvec3 transformed = pos; vW = pos;`);
    if (mat.isMeshDepthMaterial) {
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${h.fPars || ''}`).replace('#include <alphatest_fragment>', h.fAlpha || '');
      return;
    }
    s.fragmentShader = pre + s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${h.layersF ? LAYERS : ''}\n${SKY}\n${WX}\n${SHADE}\nuniform float uTime, uNight;\n${h.fPars || ''}`)
      .replace('#include <map_fragment>', h.fColor || '')
      .replace('#include <normal_fragment_maps>', `${h.fNormal || ''}\n${COVER(h)}`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\nfloat fs = farShade(vW.xz); reflectedLight.directDiffuse *= fs;\n${h.fLight || ''}
if (uFlash.w > 0.) { vec3 fv = uFlash.xyz - vW; reflectedLight.directDiffuse += diffuseColor.rgb * vec3(.8, .86, 1.) * uFlash.w * (.3 + .7 * max(dot(wxN, normalize(fv)), 0.)); }`)
      .replace('#include <opaque_fragment>', `${h.fOut || ''}\n${SHEEN(h)}\noutgoingLight = aerial(outgoingLight, vW, cameraPosition);\n#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => h.key;
  return mat;
}

/** Tileable value-noise texture: R broad, G fine grain, B clumps, A second broad field. */
export function noiseTexture(N = 512) {
  const o = new Uint8Array(N * N * 4), f = [];
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const field = octs => {
    const a = new Float32Array(N * N); let tot = 0;
    for (const [g, amp] of octs) {
      const l = new Float32Array(g * g).map(rnd), st = N / g; tot += amp;
      for (let y = 0; y < N; y++) {
        const v = y / st, j = v | 0, fy = v - j, sy = fy * fy * (3 - 2 * fy), j0 = j * g, j1 = ((j + 1) % g) * g;
        for (let x = 0; x < N; x++) {
          const u = x / st, i = u | 0, fx = u - i, sx = fx * fx * (3 - 2 * fx), i1 = (i + 1) % g;
          a[y * N + x] += amp * ((l[j0 + i] * (1 - sx) + l[j0 + i1] * sx) * (1 - sy) + (l[j1 + i] * (1 - sx) + l[j1 + i1] * sx) * sy);
        }
      }
    }
    let lo = 9, hi = -9; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return a.map(v => (v - lo) / (hi - lo));
  };
  f[0] = field([[4, 1], [8, .5], [16, .3], [32, .2], [64, .1]]); f[1] = field([[64, .5], [128, 1], [256, 1]]);
  f[2] = field([[16, 1], [32, 1], [64, .5]]); f[3] = field([[5, 1], [10, .5], [20, .3], [40, .2], [80, .1]]);
  for (let i = 0; i < N * N; i++) for (let k = 0; k < 4; k++) o[i * 4 + k] = f[k][i] * 255;
  const t = new THREE.DataTexture(o, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}

/** three.js switches to flat shading when a geometry has no normals, so instanced geometry carries placeholder ones. */
export function dummyNormals(g) { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 1; i < a.length; i += 3) a[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(a, 3)); return g; }
