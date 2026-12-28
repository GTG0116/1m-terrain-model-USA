// Loads a selected area and runs the 3D scene.
import * as THREE from 'three';
import { api as get } from './net.js';
import { U, noiseTexture } from './scene/shared.js';
import { Terrain } from './scene/terrain.js';
import { Forest, Grass } from './scene/flora.js';
import { Buildings, assemble } from './scene/built.js';
import { Roads } from './scene/roads.js';
import { Props } from './scene/props.js';
import { Sky } from './scene/sky.js';
import { Nav } from './scene/nav.js';
import { setSeason, dateLabel } from './scene/season.js';
import { Weather } from './weather/weather.js';

const $ = id => document.getElementById(id), store = JSON.parse(localStorage.getItem('one-meter-3d') || '{}');
const O = { tod: 10.2, mon: 7, haze: 38, fov: 62, sTrees: true, sBuildings: true, sGrass: true, sRoads: true, sStreet: true, sNames: false, sBare: false, sDead: false, sHigh: true, ...store };
let R, run = 0, live = null;

function renderer() {
  if (R) return R;
  R = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance', reversedDepthBuffer: true });
  const gl = R.getContext(); globalThis.__manualLinear = !gl.getExtension('OES_texture_float_linear'); gl.getExtension('EXT_color_buffer_float');
  R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = .82; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; R.shadowMap.autoUpdate = false; R.setClearColor(0x000000, 1);
  U.tNoise.value = noiseTexture(); $('gl').addEventListener('webglcontextlost', e => { e.preventDefault(); live?.fail('The graphics card ran out of memory. Try a smaller area.'); });
  return R;
}
const blank = (r, g, b) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t; };

/** Streams an image into a mip-mapped sRGB texture in slices, so big uploads never stall a frame. */
async function imageTexture(url, signal, paced) {
  const res = await get(url, { signal }); if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Imagery is unavailable.');
  const blob = await res.blob(), opt = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }, gl = R.getContext(), max = R.capabilities.maxTextureSize; let bm = await createImageBitmap(blob, opt);
  if (Math.max(bm.width, bm.height) > max) { const k = max / Math.max(bm.width, bm.height); bm = await createImageBitmap(blob, { ...opt, resizeWidth: bm.width * k | 0, resizeHeight: bm.height * k | 0 }); }
  const { width: w, height: h } = bm, tx = gl.createTexture(), S = 1024, bind = () => { R.resetState(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); };
  bind(); gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.SRGB8_ALPHA8, w, h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 16);
  for (let y = 0; y < h; y += S) for (let x = 0; x < w; x += S) { const c = await createImageBitmap(bm, x, y, Math.min(S, w - x), Math.min(S, h - y), opt); bind(); gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, c); c.close(); R.resetState(); if (paced) await new Promise(r => setTimeout(r, 12)); if (signal.aborted) { gl.deleteTexture(tx); throw new DOMException('', 'AbortError'); } }
  bind(); gl.generateMipmap(gl.TEXTURE_2D); R.resetState(); bm.close();
  const t = new THREE.ExternalTexture(tx); t.w = w; t.h = h; t.free = () => { gl.deleteTexture(tx); t.dispose(); }; return t;
}

export async function open(b, api, leave) {
  const id = ++run; live?.dispose(); live = null; renderer();
  const q = b.map(v => v.toFixed(6)).join(','), ac = new AbortController(), sig = ac.signal, url = (p, x = '') => `/api/scene/${p}?b=${q}${x}`;
  $('hud').hidden = true; $('load3d').classList.remove('off'); $('settings').hidden = $('weather').hidden = true;
  const steps = { height: ['Terrain', 'Reading 1 m elevation'], image: ['Aerial imagery', 'Reading NAIP'], around: ['Surrounding land', 'Reading the horizon'] }, li = {};
  $('lsteps').replaceChildren(...Object.entries(steps).map(([k, [n, m]]) => { const l = document.createElement('li'), B = document.createElement('b'), e = document.createElement('em'), i = document.createElement('i'); B.append(n, e); e.textContent = m; l.append(B, i); li[k] = l; return l; }));
  const set = (k, p, m) => { li[k].style.setProperty('--p', p); if (m) li[k].querySelector('em').textContent = m; if (p >= 1) { li[k].classList.add('ok'); li[k].querySelector('em').textContent = 'Ready'; } };
  const quit = () => { ac.abort(); clearInterval(poll); live?.dispose(); live = null; run++; leave(); }; $('lback').onclick = $('exit3d').onclick = quit;
  let bgp = null; const poll = setInterval(async () => { try { const p = await (await get(url('progress'), { signal: sig })).json(); if (p.image && !li.image.classList.contains('ok')) set('image', p.image.f * .95, p.image.msg); bgp?.(p); } catch { } }, 700);
  const j = async p => { const r = await get(p, { signal: sig }); const d = await r.json(); if (!r.ok) throw new Error(d.error || 'The data service did not answer.'); return d; }, buf = async p => { const r = await get(p, { signal: sig }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'A USGS data service did not answer. Try again in a moment.'); return r.arrayBuffer(); };
  try {
    const meta = await j(url('meta')); let nearDone = 0;
    const [h0, i0, [h1, h2, i1, i2]] = await Promise.all([
      buf(url('height')).then(r => { set('height', 1); return r; }), imageTexture(url('image'), sig).then(r => { set('image', 1); return r; }),
      Promise.all([buf(url('height', '&lvl=1')), buf(url('height', '&lvl=2')), imageTexture(url('image', '&lvl=1'), sig), imageTexture(url('image', '&lvl=2'), sig)].map(p => p.then(r => { set('around', ++nearDone / 4); return r; })))]);
    if (id !== run) return;
    live = new World(meta, [h0, h1, h2].map(x => new Float32Array(x)), [i0, i1, i2], { b, q, url, sig, buf, j, api, quit }); bgp = p => live?.progress(p);
    await live.start(); $('load3d').classList.add('off'); $('hud').hidden = false; $('gl').focus();
    live.enrich().finally(() => clearInterval(poll));
  } catch (e) { clearInterval(poll); if (e.name === 'AbortError' || id !== run) return; ac.abort(); throw e; }
}

class World {
  constructor(meta, grids, images, ctx) {
    Object.assign(this, { meta, ctx }); this.dead = false; const g0 = grids[0]; let s = 0, c = 0; for (let i = 0; i < g0.length; i += 97) { s += g0[i]; c++; } this.base = meta.base = Math.round(s / c);
    let lo = 1e9; grids.forEach((g, k) => { for (let i = 0; i < g.length; i++) { g[i] -= this.base; if (!k && g[i] < lo) lo = g[i]; } }); U.uBase.value = lo;
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(O.fov, 1, .3, 70000); this.img = images; images.forEach((t, i) => U['tC' + i].value = t); U.uC0.value.set(images[0].w, images[0].h);
    this.blanks = [blank(0, 60, 0), blank(0, 0, 0)]; U.tMask.value = this.blanks[0]; U.tCan.value = this.blanks[1]; U.uGrow.value = 0;
    this.T = new Terrain(R, meta, grids); this.scene.add(this.T.mesh); this.sky = new Sky(this.scene); this.nav = new Nav(this.cam, $('gl'), this.T, meta); this.nav.onland = p => this.mode('walk', p); this.nav.onspeed = v => this.hint(`Speed ×${v.toFixed(1)}`, 1200);
    this.pr = Math.min(devicePixelRatio, 2); this.prMax = this.pr; this.ft = []; this.shAt = new THREE.Vector3(1e9, 0, 0); this.clock = performance.now(); this.t0 = this.clock; this.wx = new Weather(this, O, () => localStorage.setItem('one-meter-3d', JSON.stringify(O)), R); this.ui(); this.light();
  }
  async start() { this.size(); this.nav.update(.001); this.cam.updateMatrixWorld(); this.T.update(this.cam); await R.compileAsync(this.scene, this.cam).catch(() => {}); R.setAnimationLoop(t => this.frame(t)); await new Promise(r => setTimeout(r, 60)); this.mode('orbit', null, true); }
  size() { const w = innerWidth, h = innerHeight; R.setPixelRatio(this.pr); R.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.dirty = true; }
  haze() { return 1.2e-5 * Math.pow(16, O.haze / 100); }
  relight() { this.sky.set(this.meta.lat, O.mon, O.tod, O.haze, this.wx.sky()); }
  light() { this.relight(); setSeason(this.meta.lat, this.meta.lng, this.base, O.mon); this.T.shade(); this.dirty = true; }

  // ---- things that arrive after you are already in the scene
  progress(p) { const o = p.objects, im = p.image; if (this.objDone && this.imgDone) return; const s = !this.objDone ? o : im; if (s) { $('bg').hidden = false; $('bg').style.setProperty('--p', s.f); $('bg').firstElementChild.style.setProperty('--p', s.f); $('bg').lastElementChild.textContent = s.msg; } }
  async enrich() {
    const { url, sig, buf, api } = this.ctx, guard = (n, f) => f().catch(e => { if (e.name !== 'AbortError' && !this.dead) { console.warn(n, e); api.toast(`${n} could not be loaded, so the scene continues without it.`); } });
    $('bg').hidden = false; $('bg').lastElementChild.textContent = 'Adding trees and buildings'; $('bg').firstElementChild.style.setProperty('--p', 0);
    const small = Math.max(this.meta.W, this.meta.H), px = O.sHigh ? Math.min(8192, R.capabilities.maxTextureSize) : 4096;
    await Promise.all([
      guard('Water and roads', async () => { const bl = await get(url('mask'), { signal: sig }); if (!bl.ok) throw new Error('mask'); const bm = await createImageBitmap(await bl.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); if (this.dead) return; const t = this.mask = new THREE.Texture(bm); t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.needsUpdate = true; U.tMask.value = t; this.wx.flood?.ground(bm); this.grass = new Grass(this.scene); this.vis(); }),
      guard('Trees and buildings', async () => {
        const a = await buf(url('objects')); if (this.dead) return; const n = new DataView(a).getUint32(0, true), head = this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(a, 4, n))), T = new Float32Array(a, 4 + n, head.trees * 10), B = new Float32Array(a, 4 + n + head.trees * 40, head.floats);
        if (head.floats) { const g = await assemble(B); if (this.dead) return; this.blds = new Buildings(this.scene, g, this.meta, this.base); this.nav.roofs = this.blds; this.nav.curve = null; if (this.nav.mode === 'tour') this.nav.path(); }
        await new Promise(r => setTimeout(r, 30)); if (this.dead) return;
        if (head.street) try { this.roads = new Roads(this.scene, head.street, this.meta, this.T.H, this.base, head.buildings / (this.meta.W * this.meta.H / 1e6) > 250); await new Promise(r => setTimeout(r, 10)); if (this.dead) return; this.props = new Props(this.scene, head.street, this.meta, this.T.H, this.base, this.blds); } catch (e) { console.warn('Streets', e); }
        if (head.trees) { this.forest = new Forest(R, this.scene, this.T.H, T, this.meta); this.can = this.forest.canopy(this.meta); U.tCan.value = this.can; this.forest.force = true; }
        this.wx.flood?.ground(null, this.blds, this.forest); this.vis(); $('deadN').textContent = head.dead ? ` (${head.dead.toLocaleString()})` : ''; this.growT = performance.now(); this.objDone = true; if (head.notes.length) console.info(head.notes);
      }),
      guard('Full-resolution imagery', async () => { if (small / Math.max(this.img[0].w, this.img[0].h) > .32) { const t = await imageTexture(url('image', `&px=${px}`), sig, true); if (this.dead) return t.free(); const o = this.img[0]; this.img[0] = t; U.tC0.value = t; U.uC0.value.set(t.w, t.h); o.free(); } this.imgDone = true; }),
    ]);
    $('bg').hidden = true; if (!this.dead) this.src = await this.ctx.j(url('sources')).catch(() => ({}));
  }
  vis() { const bare = O.sBare; this.wx.harm.join(); this.wx.harm.vis(O.sTrees && !bare, O.sBuildings && !bare); if (this.blds) this.blds.visible = O.sBuildings && !bare; this.nav.roofs = O.sBuildings && !bare ? this.blds : null; if (this.grass) this.grass.on = O.sGrass && !bare; if (this.roads) this.roads.visible = O.sRoads && !bare; if (this.props) this.props.visible = O.sStreet && !bare; this.treesOn = O.sTrees && !bare; this.T.uBare.value = this.treesOn ? 0 : 1; if (this.forest) { this.forest.force = true; this.forest.marks.visible = this.treesOn && O.sDead; this.forest.marks.material.size = 8 * Math.min(devicePixelRatio, 2); } this.dirty = true; }

  frame(t) {
    if (this.dead) return; const raw = t - this.clock, dt = Math.min(.1, Math.max(.0001, raw / 1000)); this.clock = t; if (innerWidth !== this.lw || innerHeight !== this.lh) { this.lw = innerWidth; this.lh = innerHeight; this.size(); }
    this.nav.update(dt); const c = this.cam, p = c.position, g = this.T.H.at(p.x, p.z), agl = p.y - g; U.uTime.value = (t - this.t0) / 1000;
    if (this.growT) { const k = Math.min(1, (t - this.growT) / 1600); U.uGrow.value = 1 - (1 - k) ** 3; this.dirty = true; if (k >= 1) this.growT = 0; }
    const near = Math.min(6, Math.max(.12, agl * .08)); if (Math.abs(near / c.near - 1) > .15) { c.near = near; c.updateProjectionMatrix(); } c.updateMatrixWorld();
    this.T.update(c); this.forest?.update(p, agl, this.treesOn); if (this.grass) this.grass.mesh.visible = this.grass.on && agl < 45; this.sky.view(c);
    this.wx.update(dt, raw, p, g, agl);
    const S = agl < 40 ? 130 : Math.min(1500, Math.max(130, agl * 2.2)), sz = [130, 220, 380, 650, 1050, 1500].find(v => v >= S - 1), f = c.getWorldDirection(new THREE.Vector3()), at = p.clone().addScaledVector(f.setY(0).normalize(), sz * .62); at.y = this.T.H.at(at.x, at.z);
    if (this.dirty || at.distanceTo(this.shAt) > sz * .035 || sz !== this.sz) { this.sz = sz; this.shAt.copy(at); this.sky.follow(at, sz); this.forest?.uSh.value.set(at.x, at.z, sz * 1.5); R.shadowMap.needsUpdate = true; this.dirty = false; }
    this.draw(); this.props?.tags(c, $('tags'), O.sNames && !O.sBare); this.adapt(raw); if (!(this.fc = (this.fc || 0) + 1 & 7)) this.readout(p, g, agl); if (!(this.fc & 1)) this.mini();
  }
  /** Alpha-to-coverage leaves partial alpha on the canvas, so force it opaque afterwards. */
  draw() { R.render(this.scene, this.cam); const gl = R.getContext(); gl.colorMask(false, false, false, true); gl.clear(gl.COLOR_BUFFER_BIT); gl.colorMask(true, true, true, true); }
  /** Trades resolution for smoothness when frames run long, and takes it back when there is room. */
  adapt(ms) { if (ms > 250 || document.hidden) return; this.ft.push(ms); if (this.ft.length < 45) return; const a = [...this.ft].sort((x, y) => x - y)[30]; this.ft = []; this.ms = a; const o = this.pr; if (a > 21 && this.pr > .75) this.pr = Math.max(.75, this.pr * .87); else if (a < 12.5 && this.pr < this.prMax && ++this.good > 3) { this.pr = Math.min(this.prMax, this.pr * 1.08); this.good = 0; } if (a >= 12.5) this.good = 0; if (o !== this.pr) this.size(); }
  ll(x, z) { const m = this.meta, X = m.cx + x * m.k, Y = m.cy - z * m.k, r = 6378137, d = 180 / Math.PI; return [X / r * d, (2 * Math.atan(Math.exp(Y / r)) - Math.PI / 2) * d]; }
  readout(p, g, agl) { const [x, y] = this.ll(p.x, p.z), f = this.ctx.api.fmtE; $('rElev').textContent = f((this.nav.mode === 'walk' ? g : p.y) + this.base); $('rAgl').textContent = this.nav.mode === 'walk' ? 'ground elevation' : `${f(agl)} above ground`; $('rPos').textContent = `${y.toFixed(5)}, ${x.toFixed(5)}`; this.wx.readout(); }
  mini() {
    const c = $('mini').firstElementChild, g = c.getContext('2d'), m = this.meta, k = 360 / Math.max(m.W, m.H), ox = (360 - m.W * k) / 2, oy = (360 - m.H * k) / 2; g.clearRect(0, 0, 360, 360); if (this.mimg?.complete) g.drawImage(this.mimg, ox, oy, m.W * k, m.H * k);
    const p = this.cam.position, x = Math.min(352, Math.max(8, (p.x + m.W / 2) * k + ox)), y = Math.min(352, Math.max(8, (p.z + m.H / 2) * k + oy)), d = this.cam.getWorldDirection(new THREE.Vector3()), a = Math.atan2(d.z, d.x), h = this.cam.fov * this.cam.aspect * .0065;
    g.fillStyle = '#ffffff55'; g.beginPath(); g.moveTo(x, y); g.arc(x, y, 64, a - h, a + h); g.fill(); g.fillStyle = '#a4501f'; g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.stroke();
  }
  hint(h, ms = 7000) { const e = $('hint'); e.innerHTML = h; e.style.opacity = 1; clearTimeout(this.ht); this.ht = setTimeout(() => e.style.opacity = 0, ms); }
  mode(m, at, first) {
    if (!first) this.nav.go(m, at); for (const b of $('nav').children) b.setAttribute('aria-checked', b.dataset.v === m); const k = s => `<kbd>${s}</kbd>`;
    this.hint({ orbit: 'Drag to turn, right-drag to move, scroll to zoom. Double-click a spot to walk there.', fly: `${k('W')}${k('A')}${k('S')}${k('D')} to fly, ${k('Space')} up, ${k('C')} down, ${k('Shift')} faster. Drag or click to look, scroll for speed.`, walk: `${k('W')}${k('A')}${k('S')}${k('D')} to walk, ${k('Shift')} run, ${k('Space')} jump. Drag to look, or click to look freely.`, tour: 'Sit back. Drag to look around, scroll to change speed.' }[m]);
  }
  ui() {
    const sg = this.uiAc = new AbortController(), on = (e, k, f) => e.addEventListener(k, f, { signal: sg.signal }), save = () => localStorage.setItem('one-meter-3d', JSON.stringify(O));
    this.mimg = new Image(); get(this.ctx.url('image')).then(r => r.blob()).then(b => { const u = URL.createObjectURL(b); this.mimg.onload = () => URL.revokeObjectURL(u); this.mimg.src = u; }).catch(() => {});
    const show = () => { const h = Math.floor(O.tod), m = Math.floor((O.tod % 1) * 60); $('todO').value = `${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; $('monO').value = dateLabel(O.mon); $('hazeO').value = O.haze < 20 ? 'Very clear' : O.haze < 50 ? 'Clear' : O.haze < 75 ? 'Hazy' : 'Thick'; $('fovO').value = `${O.fov}°`; }; show();
    let q; for (const k of ['tod', 'mon', 'haze', 'fov']) { $(k).value = O[k]; on($(k), 'input', e => { O[k] = +e.target.value; show(); save(); if (k === 'fov') { this.cam.fov = O.fov; this.cam.updateProjectionMatrix(); } else if (!q) q = requestAnimationFrame(() => { q = 0; this.light(); }); }); }
    for (const k of ['sTrees', 'sBuildings', 'sGrass', 'sRoads', 'sStreet', 'sNames', 'sBare', 'sDead', 'sHigh']) { $(k).checked = O[k]; on($(k), 'change', e => { O[k] = e.target.checked; save(); if (k === 'sHigh') { this.prMax = Math.min(devicePixelRatio, O.sHigh ? 2 : 1); this.pr = this.prMax; this.size(); } else this.vis(); }); } if (!O.sHigh) this.pr = this.prMax = 1;
    on($('nav'), 'click', e => { if (e.target.dataset.v) { this.mode(e.target.dataset.v); $('gl').focus(); } }); on($('nav'), 'keydown', this.ctx.api.seg('nav'));
    const panes = { opts: 'settings', wopts: 'weather' }; for (const k in panes) on($(k), 'click', () => { const o = $(panes[k]).hidden; for (const q in panes) { $(panes[q]).hidden = q !== k || !o; $(q).setAttribute('aria-expanded', q === k && o); } }); this.wx.ui(on);
    on(window, 'keydown', e => { if (e.target.matches?.('input,dialog *')) return; const m = { Digit1: 'orbit', Digit2: 'fly', Digit3: 'walk', Digit4: 'tour' }[e.code]; if (m) this.mode(m); });
    on($('mini'), 'click', e => { const r = $('mini').getBoundingClientRect(), m = this.meta, k = 360 / Math.max(m.W, m.H), x = ((e.clientX - r.x) / r.width * 360 - (360 - m.W * k) / 2) / k - m.W / 2, z = ((e.clientY - r.y) / r.height * 360 - (360 - m.H * k) / 2) / k - m.H / 2; if (Math.abs(x) > m.W / 2 || Math.abs(z) > m.H / 2) return; const p = new THREE.Vector3(x, this.T.H.at(x, z), z), md = this.nav.mode === 'tour' ? 'fly' : this.nav.mode; this.mode(md, p); });
    on($('shot'), 'click', () => { this.draw(); $('gl').toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `terrain-${this.meta.lat.toFixed(4)}_${this.meta.lng.toFixed(4)}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }); });
    on($('about'), 'click', () => this.about());
  }
  about() {
    const h = this.head, s = this.src || {}, n = v => v.toLocaleString(), L = [];
    L.push(['Ground', `Measured. ${(s.demsrc || ['USGS 3DEP elevation'])[0]}, sampled every meter. This is bare earth, so bridges are added separately from the map and lidar.`]);
    L.push(['Color', s.imgsrc ? `Photographed. USDA NAIP aerial imagery from ${s.imgsrc.date}, ${s.imgsrc.gsd} m per pixel. Shadows in the photo stay in place when you move the sun.` : 'Photographed. USGS aerial imagery.']);
    if (!h) L.push(['Trees and buildings', 'Still loading.']); else {
      L.push(['Trees', h.lidar ? `${n(h.trees)} trees and shrubs. Position, height and crown width are measured from ${n(h.lidar.points)} lidar points (${h.lidar.name}${h.lidar.year ? ', ' + h.lidar.year : ''}). Species type is inferred from land cover and shape. Branches and leaves are generated; leaf-out, fall color and leaf drop follow typical dates for this latitude and elevation.` : `${n(h.trees)} trees placed from green areas in the photo. No open lidar was found here, so heights are guesses.`]);
      if (h.lidar) { const [bl, co] = h.dead_judged || []; L.push(['Likely dead trees', `${n(h.dead || 0)} flagged. These crowns let through more lidar pulses or are narrower than similar trees here, and look brown or gray in the photo. It is an estimate: a flagged tree may also have been cut since the ${h.lidar.year || 'lidar'} survey, or be a pole.${bl === false && co ? ' Broadleaf trees could not be judged here because the photo shows too little green, as in autumn.' : !bl && !co ? ' There was not enough to judge here.' : ''}`]); }
      L.push(['Buildings', `${n(h.buildings)} footprints from FEMA USA Structures and OpenStreetMap. ${n(h.buildings_lidar)} have roof shape and height from lidar${h.buildings > h.buildings_lidar ? `; ${n(h.buildings - h.buildings_lidar)} use listed or typical heights` : ''}. Roof color and markings are from the aerial photo, with brightness evened out. Chimneys and rooftop equipment are placed from lidar where it is dense enough. Garages face a mapped driveway or pavement seen in the photo, and doors face the nearest street. No open data shows walls from the side, so wall materials, windows, doors and porches are invented in the style of the region, except where OpenStreetMap lists the real material or color.`]);
    }
    if (h?.street) { const c = h.street.count, W = [['signal', 'traffic light arms'], ['stop', 'stop signs'], ['lamp', 'street lights'], ['pole', 'utility poles'], ['pylon', 'transmission towers'], ['tower', 'cell and radio towers'], ['steps', 'outdoor stairways'], ['hydrant', 'fire hydrants'], ['watertower', 'water towers'], ['palm', 'palm trees']].filter(([k]) => c[k]).map(([k, t]) => `${n(c[k])} ${t}`);
      L.push(['Streets', `${W.length ? W.join(', ') + '. ' : ''}Locations are from OpenStreetMap and FCC tower lists, so unmapped items can be missing.${c.found ? ` ${n(c.found)} of the poles, lights and masts were found only in lidar; which kind they are is a guess from height, wires and distance to a road.` : ''}${h.unseen ? ` ${n(h.unseen)} listed towers are left out because lidar shows nothing that tall there.` : ''} Traffic lights are mapped per junction, so where each arm stands is estimated. Their timing is invented.`]); }
    L.push(['Water and roads', 'Mapped. USGS 3D Hydrography Program and OpenStreetMap. Road widths come from lane counts or typical values. Lane paint, asphalt texture and ripples are generated. Bridge heights are from lidar where available.'], ['Grass and close-up ground texture', 'Generated, using the photo for color and near-infrared for where plants grow.'], ['Horizon', 'Measured, at about 4 m to 50 m detail, out to 26 km.'],
      ['Weather', 'Simulated from the settings you choose. It is not a forecast or a record of real weather. Rain, sleet, freezing rain or snow follows from the temperatures at the ground and aloft. Flood water flows over the measured ground and slows where it meets woods and buildings, but storm drains, culverts and water arriving from upstream are not known, so do not use it to judge real flood risk.'],
      ['Damage', 'Simulated. Each tree, building and pole gets a breaking point near typical values from the Enhanced Fujita damage scale and engineering guides, adjusted for height, leaves, wet soil and ice, plus some chance. Real strength depends on construction, age, roots and disease that no open data shows, so it says nothing about how any actual building here would fare.']);
    $('provbody').replaceChildren(...L.map(([a, b]) => { const p = document.createElement('p'), t = document.createElement('strong'); t.textContent = a + '. '; p.append(t, b); return p; })); $('prov').showModal();
  }
  fail(m) { this.ctx.quit(); this.ctx.api.toast(m, 9000); }
  dispose() {
    if (this.dead) return; this.dead = true; R.setAnimationLoop(null); this.uiAc.abort(); this.nav.dispose(); clearTimeout(this.ht); this.wx.dispose(); this.T.dispose(); this.sky.dispose(); this.forest?.dispose(); this.grass?.dispose(); this.blds?.dispose(); this.roads?.dispose(); this.props?.dispose(); $('tags').hidden = true; this.img.forEach(t => t.free()); this.mask?.dispose(); this.can?.dispose(); this.blanks.forEach(t => t.dispose());
  }
}
export const _debug = { get world() { return live; }, get R() { return R; }, U, O };
globalThis.__v3 = _debug;
