// How strong things are, with no drawing: the gust, ice, snow or flood that breaks a tree, a building or a pole.
// Speeds are 3-second gusts in mph, the unit used by the Enhanced Fujita (EF) damage scale (Texas Tech University, 2006).
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const MPH = 2.23694;
/** Repeatable normally distributed number from any seed. */
export function normal(seed) { const f = k => { const s = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); }; return clamp(Math.sqrt(-2 * Math.log(1 - f(1) * .9999)) * Math.cos(6.2832 * f(2)), -2.6, 2.6); }

/**
 * Gust that uproots and gust that snaps one tree. Medians are set so that few healthy trees fail near 80 mph, about half near 120 and nearly all by 160,
 * in keeping with the EF scale's ranges for trees (uprooting 73 to 118 mph, snapped trunks 88 to 134) once shelter and variety across a whole wood are allowed for.
 * t: height, leafy (0 to 1), ever, dead, seed. g: wet (0 to 1 soil), frozen, ice (mm round twigs), swe (mm of water in lying snow).
 */
export function treeLimits(t, g) {
  const size = clamp((16 / Math.max(1, t.h)) ** .3, .8, 1.5) * (t.h < 3 ? 1.8 : 1), sail = 1.12 - .12 * t.leafy;             // tall trees have more leverage; bare crowns catch less wind
  const own = Math.exp(.32 * normal(t.seed + 3.3)), ice = clamp(1 - g.ice / (45 * own), 0, 1), snow = clamp(1 - g.swe / (own * (t.ever ? 170 : t.leafy > .4 ? 70 : 420)), 0, 1), load = ice * snow;
  return { uproot: 125 * size * sail * load * (1.12 - .24 * g.wet) * (g.frozen ? 1.25 : 1) * Math.exp(.22 * normal(t.seed)), snap: 140 * size * sail * load * (t.dead ? .7 : 1) * Math.exp(.22 * normal(t.seed + 7.7)), ice, snow };
}
/** Share of leaves and small branches stripped by a gust, against the gust that would bring the tree down. */
export const stripped = (gust, limit) => Math.max(ss(.6, 1.05, gust / Math.max(1, limit)) * .7, ss(85, 160, gust));

/** Expected gust for each degree of damage to a wood-frame house, from the EF scale's one- and two-family home indicator. */
export const HOUSE = [0, 65, 79, 96, 97, 121, 122, 132, 152, 170, 200];
export const STATE = ['No damage', 'Light damage', 'Shingles lost', 'Windows broken', 'Roof covering torn off, chimney down', 'Shifted on its foundation', 'Large parts of the roof gone', 'Outside walls collapsed', 'Most walls down', 'All walls down', 'Swept from its foundation'];
/** Why a house fails that way. */
export const BECAUSE = d => d < 3 ? 'Wind lifts shingles at the edges first, where suction is strongest.' : d < 4 ? 'Flying debris breaks windows and lets the wind inside.' : d < 6 ? 'Wind rushing over a roof pulls it upward, like a wing.' : d < 7 ? 'Wind got inside and pushed up while suction pulled from above.' : d < 9 ? 'With the roof gone, nothing held the tops of the walls.' : 'Only a small inside room, a basement or a shelter would protect anyone here.';
/** Strength against a wood-frame house: 0 house, 2 flats, 3 shop, 4 plant, 5 civic, 6 shed. Large framed buildings hold up far better. */
export function buildingFactor(b) { return ({ 0: 1, 2: 1.06, 3: 1.1, 4: 1.03, 5: 1.15, 6: .78 }[b.use] ?? 1) * (b.top > 13 ? 1.28 : b.area > 900 ? 1.12 : 1) * Math.exp(.12 * normal(b.seed * 100)); }
/** Degree of damage, 0 to 10 with fractions. SHELTER: streets and neighbours slow the wind that the open-ground gust describes. */
export const SHELTER = .78, WOODS = .83;
export function windDamage(gust, f, tall) { const v = gust * SHELTER / f; let i = 0; while (i < 10 && v >= HOUSE[i + 1]) i++; const a = HOUSE[i], c = HOUSE[i + 1] ?? 201, d = v < 65 ? 0 : Math.min(10, i + (v - a) / Math.max(4, c - a)); return tall ? Math.min(d, 4.9) : d; }
/** Water carries away wood-frame houses near 7 m²/s of depth × speed and damages them from 3 (Clausen and Clark 1990). */
export function floodDamage(h, v, b) { const q = h * v / (b.use === 0 || b.use === 6 ? 1 : 2.2); return v < 1.5 ? 0 : q > 7 ? 9.2 : q > 3 ? 5 + (q - 3) / 4 : 0; }
/** Hail, cm across, that ruins this roof: about an inch and a quarter for worn shingles, two inches or more for sound ones. */
export const hailLimit = b => 4 * Math.exp(.3 * normal(b.seed * 83));
/** Lying snow, mm of water, that a roof can bear: about 20 lb/ft² by design, with typical reserve. Roofs hold about 70% of the snow on the ground. */
export const snowLimit = b => 98 * (b.use === 3 || b.use === 4 ? 1.7 : 2.1) * Math.exp(.18 * normal(b.seed * 57)) / .7;

/** Gust that brings down street objects; poles, light poles and towers from their EF-scale indicators, the rest estimated. */
export const PROP = { signal: 125, stop: 100, yield: 100, lamp: 118, pole: 118, pylon: 141, tower: 133, watertower: 165, tank: 155, silo: 115, stack: 135, flag: 98, turbine: 145, bus: 105, palm: 140 };
/** Ice makes wires heavier and gives the wind more to push on. */
export const iceOnLines = mm => 1 / (1 + mm / 14);

export const EF = v => v < 65 ? '' : v < 86 ? 'EF0' : v < 111 ? 'EF1' : v < 136 ? 'EF2' : v < 166 ? 'EF3' : v <= 200 ? 'EF4' : 'EF5';
export const LADDER = [[40, 'Twigs snap and walking is hard'], [58, 'Large limbs break. Official "severe" wind'], [75, 'Shingles peel off and weak trees go over'], [95, 'Windows break, chimneys fall, some trees are down'], [118, 'Power poles snap and up to a quarter of trees fall'], [140, 'Roofs tear off homes, steel pylons fold and about half of trees are down'], [160, 'Walls collapse and most trees are down'], [195, 'Whole neighborhoods are leveled, and hardly a tree stands'], [230, 'Homes are swept from their foundations']];
