import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadGLTF, loadBundled } from './gltf.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeWater, makeFoamMap } from './water.js';
import { planCity, mulberry32, ISLAND_R, ISL_S, ZONES, GROW, FOREST, LANDMARKS, GHOST_R, lmPos } from './layout.js';
import { setupUI } from './ui.js';
import { setupPeople } from './people.js';

// =====================================================================
// Daten: data/world.json (schreibt scripts/sim.py jeden Tag), ?demo = Beispielwelt
// =====================================================================
const params = new URLSearchParams(location.search);
const SCENE = params.get('scene');            // z. B. 'day1' = Folge 1 (feste Zeitleiste)
const RENDER = params.has('render');          // Bild-für-Bild-Aufnahme, keine Echtzeit-Schleife
const DEMO = params.has('demo') || location.hash === '#demo';
const EPISODE = params.has('episode');       // Tagesfolge: data/episode.json (scripts/episode.py)
let DATA = null, EP = null;
if (EPISODE) { EP = await (await fetch('data/episode.json', { cache: 'no-cache' })).json(); DATA = EP.world; }
else if (!SCENE || params.get('data')) {
  const SRC = params.get('data') || (location.hash.startsWith('#data=') ? location.hash.slice(6) : null);   // nur für Tests, z. B. ?data=stress
  try { DATA = await (await fetch(SRC && /^\w+$/.test(SRC) ? `data/${SRC}.json` : DEMO ? 'data/demo.json' : 'data/world.json', { cache: 'no-cache' })).json(); }
  catch (e) { console.warn('keine Weltdaten', e); }
}
const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

const TIERS = [
  { name: 'Raft hut', need: 0 },
  { name: 'Cabin', need: 40 },
  { name: 'Two-story house', need: 120 },
];
const OPTIONS = [
  { key: 'paint',   label: 'Paint',    need: 1 },
  { key: 'lantern', label: 'Lantern',  need: 2 },
  { key: 'flag',    label: 'Flag',     need: 3 },
  { key: 'garden',  label: 'Garden',   need: 4 },
  { key: 'barrels', label: 'Supplies', need: 6 },
  { key: 'boat',    label: 'Rowboat',  need: 8 },
  { key: 'chest',   label: 'Treasure', need: 12 },
];
const PAINT = ['#c8553d', '#3f7cac', '#5a9367', '#e0b84a', '#f1ece2', '#d987a6', '#7b5ea7'];
const WOOD = ['#e2c39b', '#d6b085', '#ead2ad', '#cfa47a'];

const PEOPLE = SCENE && !DATA ? [{ n: 'you', s: 'home', sc: 60, c: 6, w: 0, v: 0, d: 1, a: 'building', j: null }]
  : (DATA?.people || []).filter(p => p.s === 'home' || p.s === 'expedition');
const WAITING = SCENE && !DATA ? [] : (DATA?.people || []).filter(p => p.s === 'waiting');
const N = PEOPLE.length;
const RANKED = [...PEOPLE].sort((a, b) => b.sc - a.sc);
const RANK = new Map(RANKED.map((p, i) => [p.n, i + 1]));
const residents = PEOPLE.map(p => {
  const h = hash(p.n);
  const shells = SCENE ? 6 : p.c + p.w * 5 + p.v * 3;
  const opts = SCENE ? new Set(['lantern', 'flag']) : new Set(OPTIONS.filter((o, k) => shells >= o.need && ((h >>> (k + 3)) & 1)).map(o => o.key));
  const tier = p.sc >= TIERS[2].need ? 2 : p.sc >= TIERS[1].need ? 1 : 0;
  return { handle: p.n, h, shells, opts, tier, day: p.d, p };
});
const DAY = DATA?.day ?? 1;
const WISH_TYPE = { market: 'market', fish_trap: 'market', watchtower: 'tower', lighthouse: 'tower', garden: 'garden', tavern: 'market', dock: 'shipyard', rain_barrel: 'garden' };
const WISHES = (DATA?.wishes || []).map(w => ({ type: WISH_TYPE[w.kind] || 'special', title: w.title, by: w.by, likes: w.likes, day: w.day, kind: w.kind }));

// =====================================================================
// Renderer, Szene, Kamera
// =====================================================================
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const MOBILE = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);
const labelR = new CSS2DRenderer();
labelR.setSize(innerWidth, innerHeight);
Object.assign(labelR.domElement.style, { position: 'fixed', inset: '0', pointerEvents: 'none' });
app.appendChild(labelR.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#ffd3a0', 120, 700);
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, .3, 3000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .07;
controls.maxPolarAngle = 1.36; controls.minDistance = 5; controls.maxDistance = 420;
controls.autoRotate = true; controls.autoRotateSpeed = .25;
controls.addEventListener('start', () => { controls.autoRotate = false; });

// eigenes Render-Ziel mit MSAA: ohne das verliert der Bloom-Weg die Kantenglättung (Treppchen am Handy)
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(), { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .3, .55, .82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Himmel
const skyU = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bot: { value: new THREE.Color() } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
  vertexShader: 'varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: 'uniform vec3 top,mid,bot; varying vec3 p; void main(){ float y=p.y; vec3 c = y>0.12 ? mix(mid,top,smoothstep(.12,.65,y)) : mix(bot,mid,smoothstep(-.04,.12,y)); gl_FragColor=vec4(c,1.); }'
}));
sky.renderOrder = -1;
scene.add(sky);
const starGeo = new THREE.BufferGeometry();
{ const a = []; const r = mulberry32(5); for (let i = 0; i < 1400; i++) { const th = r() * Math.PI * 2, ph = Math.acos(r() * .95); a.push(Math.cos(th) * Math.sin(ph) * 1400, Math.cos(ph) * 1400, Math.sin(th) * Math.sin(ph) * 1400); } starGeo.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); }
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
scene.add(stars);

const hemi = new THREE.HemisphereLight('#ffeacc', '#2a5a6a', 1);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffd09a', 2.5);
sun.castShadow = true; sun.shadow.mapSize.set(MOBILE ? 2048 : 4096, MOBILE ? 2048 : 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03;
scene.add(sun, sun.target);

// Meer
const water = makeWater();
scene.add(water);

// =====================================================================
// Modelle
// =====================================================================
const MODEL_NAMES = ['structure-platform', 'structure-platform-small', 'structure', 'structure-roof', 'structure-fence-sides',
  'platform-planks', 'patch-sand-foliage', 'patch-grass-foliage', 'rocks-sand-a', 'rocks-sand-b', 'rocks-sand-c', 'rocks-b',
  'palm-detailed-bend', 'palm-detailed-straight', 'palm-straight', 'barrel', 'crate', 'crate-bottles', 'chest',
  'flag-pennant', 'flag-high-pennant', 'boat-row-small', 'boat-row-large', 'tower-base-door', 'tower-watch', 'mast',
  'ship-small', 'ship-wreck', 'ship-ghost', 'patch-sand', 'castle-gate', 'castle-wall', 'tower-base', 'grass-plant', 'grass', 'tool-paddle', 'bottle', 'tower-complete-small', 'tool-shovel'];
const loader = new GLTFLoader();
// .json-Modelle selbst dekodieren (data:-URLs sind im öffentlichen Viewer gesperrt)
loader.loadAsync = u => u.endsWith('.json') ? loadGLTF(u) : GLTFLoader.prototype.loadAsync.call(loader, u);
const models = {};
let kenneyMat = null;
async function loadModel(name) {
  const g = await loadBundled('assets/pirate/_bundle.json', name, `assets/pirate/${name}.json`);
  g.scene.updateMatrixWorld(true);
  const geos = [];
  g.scene.traverse(o => {
    if (!o.isMesh) return;
    let geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    if (geo.index) geo = geo.toNonIndexed();
    geos.push(geo);
    if (!kenneyMat) {
      kenneyMat = new THREE.MeshStandardMaterial({ map: o.material.map, roughness: .85, metalness: 0 });
    }
  });
  models[name] = { geo: mergeGeometries(geos), mat: null };
}

// Eigene Teile (Hauswände, Fenster, Laternen, Feuer)
function plankTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 16) {
    g.fillStyle = 'rgba(60,35,15,.35)'; g.fillRect(0, y, 128, 2);
    for (let k = 0; k < 6; k++) { g.fillStyle = `rgba(80,50,25,${.04 + Math.random() * .08})`; g.fillRect(Math.random() * 128, y + 3, 30 + Math.random() * 50, 11); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const MAT = {
  walls: new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: .9 }),
  darkwood: new THREE.MeshStandardMaterial({ color: '#4a3121', roughness: .9 }),
  glow: new THREE.MeshStandardMaterial({ color: '#ffd889', emissive: '#ffae4a', emissiveIntensity: .5, roughness: .6 }),
  fire: new THREE.MeshStandardMaterial({ color: '#ffb052', emissive: '#ff6a1a', emissiveIntensity: 2.5 }),
  logs: new THREE.MeshStandardMaterial({ color: '#8a5a36', roughness: .9 }),
  pool: new THREE.MeshStandardMaterial({ color: '#3fb6c9', roughness: .15, metalness: .1, emissive: '#0a4a5a', emissiveIntensity: .3 }),
};
const at = (g, x, y, z) => g.translate(x, y, z);
function proceduralModels() {
  models.walls = { geo: at(new THREE.BoxGeometry(2.0, 1.75, 2.0), 0, .875, 0), mat: MAT.walls, colored: true };
  models.door = { geo: at(new THREE.BoxGeometry(.5, 1.05, .07), -.42, .53, 1.01), mat: MAT.darkwood };
  models.windows = { geo: mergeGeometries([
      at(new THREE.BoxGeometry(.44, .38, .07), .45, 1.08, 1.01),
      at(new THREE.BoxGeometry(.07, .38, .44), 1.01, 1.08, 0),
      at(new THREE.BoxGeometry(.07, .38, .44), -1.01, 1.08, 0)]), mat: MAT.glow };
  models.lanternPost = { geo: mergeGeometries([at(new THREE.BoxGeometry(.09, 1.5, .09), 0, .75, 0), at(new THREE.BoxGeometry(.32, .06, .32), 0, 1.66, 0)]), mat: MAT.darkwood };
  models.lanternGlow = { geo: at(new THREE.BoxGeometry(.2, .24, .2), 0, 1.5, 0), mat: MAT.glow };
  // Baumstumpf, Holzstapel, Quellteich
  models.stump = { geo: at(new THREE.CylinderGeometry(.2, .26, .32, 8), 0, .16, 0), mat: MAT.darkwood };
  const logs = [];
  for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) logs.push(at(new THREE.CylinderGeometry(.13, .13, 1.4, 7).rotateX(Math.PI / 2), (i - (2 - r) / 2) * .27, .13 + r * .23, 0));
  models.logpile = { geo: mergeGeometries(logs), mat: MAT.logs };
  models.pool = { geo: new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2), mat: MAT.pool };
}

// =====================================================================
// Platzieren: alles wird erst gesammelt, dann als Instanzen gebaut
// =====================================================================
const placements = [];
const UP = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
function frameAt(x, z, rot, y = 0) { return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, rot), new THREE.Vector3(1, 1, 1)); }
function local(p = [0, 0, 0], r = 0, s = 1, tilt = null) {
  const q = new THREE.Quaternion().setFromAxisAngle(UP, r);
  if (tilt) q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt[0], 0, tilt[1])));
  return new THREE.Matrix4().compose(new THREE.Vector3(...p), q, typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s));
}
function put(model, H, L, opt = {}) {
  placements.push({ model, M: new THREE.Matrix4().multiplyMatrices(H, L), lp: new THREE.Vector3().setFromMatrixPosition(L), ...opt });
}

const BASE_Y = -.48, DECK = .45;
const ISL = { x: 0, z: 0 };

function buildIsland() {
  const H = frameAt(0, 0, .3), S = ISL_S;
  const Z = (k, dx = 0, dz = 0) => [ZONES[k][0] + dx, ZONES[k][1] + dz];
  const P = ([x, z], y = .14) => [x, y, z];
  put('patch-sand-foliage', H, local([0, -.12, 0], 0, [2.05 * S, 1.2, 2.6 * S]));   // fast rund, passt zu ISLAND_R
  // Buchten füllen: zwei gedrehte Sandschichten darunter, damit nie Wasser in die Inselmitte läuft
  put('patch-sand', H, local([0, -.16, 0], 1.05, [2.25 * S, 1.3, 2.35 * S]));
  put('patch-sand', H, local([0, -.2, 0], 2.3, [2.2 * S, 1.3, 2.3 * S]));
  put('patch-grass-foliage', H, local([-1.4 * GROW, .12, -1.0 * GROW], .6, [1.15 * S, 1.3, 1.15 * S]));
  // HOLZ: Palmenwald (fester Samen, jeden Tag gleich) mit Stümpfen und Holzstapel
  const rf = mulberry32(77), F = ZONES.forest;
  put('patch-grass-foliage', H, local([F[0], .1, F[1]], 1.2, [1.25, 1.3, 1.05]));
  FOREST.forEach(([x, z, isStump], i) => {
    const kind = ['palm-detailed-bend', 'palm-detailed-straight', 'palm-straight'][i % 3];
    if (isStump) put('stump', H, local([x, .1, z], rf() * 6, 1 + rf() * .3));
    else put(kind, H, local([x, .1, z], rf() * 6, .7 + rf() * .45));
  });
  const built = SCENE !== 'day1' && N > 0;   // Steg, Holzstapel und Boot bauen erst die Bewohner
  if (built) put('logpile', H, local(P(Z('forest', 3.6, 2.4)), .5));
  if (built) put('logpile', H, local(P(Z('forest', 4.4, 1.2)), .9, .8));
  if (built) put('tool-shovel', H, local(P(Z('forest', 3.2, 1.2), .3), .4, .5, [0, 1.3]));
  // WASSER: Quelle zwischen Felsen, daneben Regentonnen
  const W = ZONES.spring;
  put('pool', H, local([W[0], .2, W[1]], 0, [1.8, 1, 1.35]));
  put('rocks-b', H, local([W[0] - 1.9, .05, W[1] + 1.4], .4, .55));
  put('rocks-sand-b', H, local([W[0] - .4, .0, W[1] - 1.7], 1.9, .5));
  put('rocks-sand-c', H, local([W[0] + .6, .0, W[1] + 1.6], 2.6, .42));
  put('barrel', H, local([W[0] - 2.6, .14, W[1] - .4], 0, .42));
  put('barrel', H, local([W[0] - 2.9, .14, W[1] - 1.2], 0, .38));
  put('grass-plant', H, local([W[0] - 1.2, .14, W[1] - 1.2], 0, .7));
  // FISCH: Steg hinaus ins Riff, Felsen im Wasser, Netzkisten
  const D = ZONES.dock, out = Math.atan2(D[0], D[1]);
  const dl = Math.hypot(D[0], D[1]), du = [D[0] / dl, D[1] / dl], dn = [-du[1], du[0]];
  if (built) for (let i = 0; i < 5; i++) { const r = dl + .6 + i * 2.4; put('structure-platform-small', H, local([du[0] * r, BASE_Y, du[1] * r], out)); }
  const tip = dl + .6 + 4 * 2.4;
  if (built) { put('lanternPost', H, local([du[0] * tip + dn[0] * .8, DECK, du[1] * tip + dn[1] * .8])); put('lanternGlow', H, local([du[0] * tip + dn[0] * .8, DECK, du[1] * tip + dn[1] * .8])); }
  if (built) put('crate-bottles', H, local([du[0] * (dl - .6) + dn[0] * 1.4, .14, du[1] * (dl - .6) + dn[1] * 1.4], .3, .36));
  if (built) put('barrel', H, local([du[0] * (dl - .9) - dn[0] * 1.3, .14, du[1] * (dl - .9) - dn[1] * 1.3], 0, .32));
  if (built) put('boat-row-small', H, local([du[0] * (dl + 5) + dn[0] * 2.3, -.1, du[1] * (dl + 5) + dn[1] * 2.3], out + .1, .62), { boat: true });
  put('rocks-sand-a', H, local([du[0] * (dl + 6) - dn[0] * 4.5, -.45, du[1] * (dl + 6) - dn[1] * 4.5], 2.3, .5));
  put('rocks-sand-c', H, local([du[0] * (dl + 10) + dn[0] * 4.2, -.5, du[1] * (dl + 10) + dn[1] * 4.2], 1.1, .45));
  put('rocks-b', H, local([du[0] * (dl + 13.5) - dn[0] * 2.5, -.55, du[1] * (dl + 13.5) - dn[1] * 2.5], .7, .4));
  put('rocks-sand-b', H, local([du[0] * (dl + 3.5) + dn[0] * 3.2, -.5, du[1] * (dl + 3.5) + dn[1] * 3.2], .3, .45));
  put('rocks-sand-a', H, local([du[0] * (dl + 8) + dn[0] * .5, -.55, du[1] * (dl + 8) + dn[1] * .5], 1.7, .38));
  // Felsen am Ufer
  put('rocks-sand-c', H, local([10.2 * GROW + 1, -.3, 2.2 * GROW], 1.1, .55));
  put('rocks-sand-a', H, local([-4.6 * GROW, -.45, 11.2 * GROW + 1.5], 2.3, .45));
  put('grass-plant', H, local([1.6 * GROW, .14, -3.2 * GROW], 0, .7));
  put('grass', H, local([-3.8 * GROW, .12, 1.4 * GROW], 0, .9));
  put('grass', H, local([3.2 * GROW, .12, 3.6 * GROW], 1, .8));
  // TREIBHOLZ: was das Meer anspült (Holzquelle am Anfang)
  const B = ZONES.beach;
  put('platform-planks', H, local([B[0] - 2.6, .02, B[1] + .4], 2.1, .38, [.05, .1]));
  put('platform-planks', H, local([B[0] + 1.0, .02, B[1] - 2.4], .4, .32, [-.06, .05]));
  put('barrel', H, local([B[0] - 1.4, .12, B[1] - 1.6], 0, .3, [1.4, 0]));
  if (SCENE === 'day1') return H;   // Tag 1: Floß kommt erst an, noch keine Hütte
  // Das Floß des Gestrandeten, schief am Strand
  put('platform-planks', H, local([B[0], .02, B[1]], .9, 1.05, [.05, -.08]));
  put('tool-paddle', H, local([B[0] + .9, .15, B[1] - .8], 1.4, .55, [0, 1.2]));
  put('chest', H, local([B[0] - .9, .2, B[1] + .6], -.4, .4));
  // Seine erste Hütte am Feuer
  const C = ZONES.camp;
  put('structure-roof', H, local([C[0] - 2.4, .14, C[1] - 1.6], .2, .9));
  put('barrel', H, local([C[0] - 3.6, .14, C[1] - .2], 0, .38));
  put('crate', H, local([C[0] - 1.0, .14, C[1] - 3.0], .5, .4));
  put('flag-high-pennant', H, local([C[0] - 3.4, .14, C[1] + 1.4], .8, .7));
  // Die ersten Wünsche stehen direkt auf der Insel
  WISHES.slice(0, ISLE_SLOTS.length).forEach((w, i) => {
    const [x, z, r] = ISLE_SLOTS[i], L = (p, rr = 0, sc = 1) => local([x + p[0], .14 + p[1], z + p[2]], r + rr, sc);
    const k = w.kind;
    if (k === 'fish_trap') { put('crate-bottles', H, L([0, 0, 0], 0, .42)); put('barrel', H, L([.7, 0, .3], 0, .36)); put('tool-paddle', H, L([-.6, .05, .2], 1.2, .5)); }
    else if (k === 'rain_barrel') { put('barrel', H, L([0, 0, 0], 0, .45)); put('barrel', H, L([.6, 0, .25], 0, .38)); }
    else if (k === 'garden') { put('patch-grass-foliage', H, L([0, -.02, 0], 0, [.35, .6, .35])); put('grass-plant', H, L([.3, 0, .3], 0, .55)); put('grass-plant', H, L([-.35, 0, -.2], 0, .5)); }
    else if (k === 'watchtower' || k === 'lighthouse') put('tower-complete-small', H, L([0, 0, 0], 0, k === 'lighthouse' ? .7 : .5));
    else if (k === 'market' || k === 'tavern') { put('structure-roof', H, L([0, 0, 0], 0, .6)); put('crate', H, L([.8, 0, .4], .4, .35)); put('barrel', H, L([-.8, 0, .4], 0, .33)); }
    else if (k === 'dock') put('platform-planks', H, L([0, -.12, 0], 0, .8));
    else { put('chest', H, L([0, 0, 0], 0, .45)); put('flag-pennant', H, L([.5, 0, -.3], 0, .45)); }
    wishLabels.push({ w, pos: new THREE.Vector3(x, 2.6, z).applyAxisAngle(UP, .3) });
  });
  return H;
}
// Bauplätze für Wünsche auf der Insel (frei von Wald, Quelle, Steg und Strand)
const ISLE_SLOTS = [[-6.2, 2.6, .4], [9.4, -.4, 1.2], [-2.6, 7.6, 2.0], [2.4, 8.8, .2], [2.2, -9.6, 1.1], [-9.0, -2.4, 2.6]].map(([x, z, r]) => [x * GROW, z * GROW, r]);
const wishLabels = [];

function buildHouse(idx, plot) {
  const r = residents[idx], H = frameAt(plot.x, plot.z, plot.rot), o = r.opts;
  const wall = new THREE.Color(o.has('paint') ? PAINT[(r.h >>> 4) % PAINT.length] : WOOD[(r.h >>> 4) % WOOD.length]);
  const own = { house: idx };
  put('structure-platform', H, local([0, BASE_Y, 0]), { ...own, phase: 'base' });
  if (r.tier === 0) {
    put('structure-roof', H, local([0, DECK, 0], (r.h & 3) * Math.PI / 2, .78), { ...own, phase: 'roof' });
    put('crate', H, local([.75, DECK, .7], .4, .33), { ...own, phase: 'extra' });
  } else {
    put('walls', H, local([0, DECK, 0]), { ...own, phase: 'body', color: wall });
    put('door', H, local([0, DECK, 0]), { ...own, phase: 'body' });
    put('windows', H, local([0, DECK, 0]), { ...own, phase: 'body' });
    put('structure', H, local([0, DECK, 0]), { ...own, phase: 'roof' });
    if (r.tier === 2) {
      put('walls', H, local([0, DECK + 2.08, 0], 0, [.82, .9, .82]), { ...own, phase: 'roof', color: wall });
      put('windows', H, local([0, DECK + 2.08, 0], 0, [.82, .9, .82]), { ...own, phase: 'roof' });
      put('structure', H, local([0, DECK + 2.08, 0], 0, [.84, .92, .84]), { ...own, phase: 'roof' });
    }
  }
  const top = r.tier === 2 ? DECK + 4.1 : r.tier === 1 ? DECK + 2.2 : DECK + 2.6;
  if (o.has('lantern')) { put('lanternPost', H, local([1.05, DECK, 1.05]), { ...own, phase: 'extra' }); put('lanternGlow', H, local([1.05, DECK, 1.05]), { ...own, phase: 'extra' }); }
  if (o.has('flag')) put(r.tier === 2 ? 'flag-pennant' : 'flag-pennant', H, r.tier === 2 ? local([0, top - .1, 0], 1.2, .55) : local([-1.08, DECK, -1.08], .8, .6), { ...own, phase: 'extra' });
  if (o.has('garden')) { put('grass-plant', H, local([-.85, DECK, .95], 0, .42), { ...own, phase: 'extra' }); put('palm-straight', H, local([-1.0, DECK, -.2], r.h % 6, .3), { ...own, phase: 'extra' }); }
  if (o.has('barrels')) { put('barrel', H, local([.9, DECK, -.9], 0, .34), { ...own, phase: 'extra' }); put('crate-bottles', H, local([.45, DECK, -1.0], .3, .32), { ...own, phase: 'extra' }); }
  if (o.has('chest')) put('chest', H, local([-.75, DECK, -.95], .5, .36), { ...own, phase: 'extra' });
  if (o.has('boat')) put('boat-row-small', H, local([2.35, -.1, -.2], Math.PI / 2 + .1, .62), { ...own, phase: 'extra', boat: true });
  return { H, labelY: top + .3 };
}

function buildPlaza(pz, wish) {
  const H = frameAt(pz.x, pz.z, pz.rot);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) put('structure-platform', H, local([i * 2.5, BASE_Y, j * 2.5]));
  const t = wish?.type;
  if (t === 'market') {
    put('structure-fence-sides', H, local([-2.4, DECK, 0], Math.PI / 2, .9));
    put('structure-fence-sides', H, local([2.4, DECK, 0], -Math.PI / 2, .9));
    put('crate', H, local([-2.1, DECK, 2.2], .3, .4)); put('crate-bottles', H, local([2.2, DECK, -2.2], .1, .4));
    put('barrel', H, local([-1.2, DECK, -2.4], 0, .38)); put('barrel', H, local([1.3, DECK, 2.4], 0, .38));
    put('flag-high-pennant', H, local([0, DECK, -2.9], 0, .7));
  } else if (t === 'tower') {
    put('tower-base-door', H, local([0, DECK, 0], 0, .8));
    put('tower-watch', H, local([0, DECK + 1.6, 0], 0, .8));
    put('flag-pennant', H, local([0, DECK + 3.8, 0], 0, .5));
  } else if (t === 'garden') {
    put('patch-grass-foliage', H, local([0, DECK - .05, 0], .3, [1.2, 1.3, 1.5]));
    put('palm-detailed-bend', H, local([-1.8, DECK, -1.4], .3, .62)); put('palm-detailed-straight', H, local([1.9, DECK, 1.2], 2.2, .55));
    put('grass-plant', H, local([1.4, DECK, -1.8], 0, .6)); put('grass-plant', H, local([-1.2, DECK, 2.0], 0, .55));
  } else if (t === 'shipyard') {
    put('boat-row-large', H, local([0, DECK, 0], .5, .9));
    put('mast', H, local([-2.2, DECK, -2.0], .4, .32));
    put('crate', H, local([2.3, DECK, 2.2], 0, .4)); put('barrel', H, local([2.6, DECK, -2.3], 0, .38));
  } else {
    put('barrel', H, local([1.8, DECK, 1.8], 0, .38));
  }
  return H;
}

// =====================================================================
// Welt bauen
// =====================================================================
const plan = planCity(N + 30);
const plots = plan.plots.slice(0, N);
const cutoff = N ? plots[N - 1].cost + 2.5 : 6;
// Stege nur dort, wo an ihnen schon jemand wohnt (bis zum letzten Haus des Stegs)
const streetReach = new Map();
for (const p of plots) if (p.street >= 0) streetReach.set(p.street, Math.max(streetReach.get(p.street) ?? -1, p.cost));
for (let id of [...streetReach.keys()]) {   // Abzweigungen brauchen den Hauptsteg bis zur Abzweigstelle
  for (let st = plan.streets[id]; st && st.parent !== undefined; st = plan.streets[st.parent])
    streetReach.set(st.parent, Math.max(streetReach.get(st.parent) ?? -1, st.start));
}
const tilesShown = SCENE === 'day1' || !N ? [] : plan.tiles.filter(t => t.cost <= cutoff && streetReach.has(t.street) && t.cost <= streetReach.get(t.street) + .5);
const plazasShown = SCENE === 'day1' || !N ? [] : plan.plazas.filter(p => p.cost <= cutoff && streetReach.has(p.street) && p.cost <= streetReach.get(p.street));
const houseInfo = [];
const labelsList = [];
const foamShapes = [{ x: 0, z: 0, w: ISLAND_R * 2.05, circle: true }];

function buildWorld() {
  buildIsland();
  tilesShown.forEach((t, i) => {
    const H = frameAt(t.x, t.z, t.rot);
    put('structure-platform-small', H, local([0, BASE_Y, 0]));
    if (t.n % 4 === 2) { put('lanternPost', H, local([.82, DECK, 0])); put('lanternGlow', H, local([.82, DECK, 0])); }
    foamShapes.push({ x: t.x, z: t.z, w: 1.9, d: 2.5, rot: t.rot });
  });
  plazasShown.forEach((p, i) => {
    buildPlaza(p, WISHES[i + ISLE_SLOTS.length]);
    foamShapes.push({ x: p.x, z: p.z, w: 7.6, d: 7.6, rot: p.rot });
  });
  plots.forEach((p, i) => {
    houseInfo.push(buildHouse(i, p));
    foamShapes.push({ x: p.x, z: p.z, w: 2.5, d: 2.5, rot: p.rot });
    if (residents[i].opts.has('boat')) {
      const bx = p.x + Math.cos(-p.rot) * 2.35, bz = p.z + Math.sin(-p.rot) * 2.35;
      foamShapes.push({ x: bx, z: bz, w: 1.4, circle: true });
    }
  });
}

// Instanzen
const batches = {};
const houseParts = [];
const boatParts = [];
function instantiate() {
  const groups = {};
  for (const p of placements) (groups[p.model] ||= []).push(p);
  for (const [name, list] of Object.entries(groups)) {
    const m = models[name];
    const mesh = new THREE.InstancedMesh(m.geo, m.mat || kenneyMat, list.length);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.owner = new Int32Array(list.length).fill(-1);
    list.forEach((p, i) => {
      mesh.setMatrixAt(i, p.M);
      if (m.colored) mesh.setColorAt(i, p.color || new THREE.Color('#ffffff'));
      if (p.house !== undefined) {
        mesh.userData.owner[i] = p.house;
        (houseParts[p.house] ||= []).push({ mesh, i, M: p.M, phase: p.phase, lp: p.lp });
      }
      if (p.boat) boatParts.push({ mesh, i, M: p.M, seed: i * 1.7, house: p.house });
    });
    mesh.computeBoundingSphere();
    batches[name] = mesh;
    scene.add(mesh);
  }
}

// =====================================================================
// Leben: Möwen, Boote, Schiffe, ferne Inseln, Wolken, Regen
// =====================================================================
const life = { gulls: [], boats: [], ships: [], clouds: [] };
function makeGull() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: .7, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.ConeGeometry(.12, .7, 5).rotateX(Math.PI / 2), white);
  const wingGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -.12, 0, 0, .18, .9, 0, -.05], 3));
  wingGeo.computeVertexNormals();
  const L = new THREE.Mesh(wingGeo, white), R = new THREE.Mesh(wingGeo, white);
  R.scale.x = -1;
  g.add(body, L, R); g.userData.wings = [L, R];
  return g;
}

let cityR = 30;
function addLife() {
  const rnd = mulberry32(77);
  for (let i = 0; i < (SCENE ? 5 : 16); i++) {
    const g = makeGull(); g.scale.setScalar(.9 + rnd() * .5);
    g.userData.p = { r: 8 + rnd() * (cityR + 10), h: 7 + rnd() * 12, sp: (.12 + rnd() * .18) * (rnd() < .5 ? -1 : 1), a: rnd() * 7, ph: rnd() * 9 };
    scene.add(g); life.gulls.push(g);
  }
  const mk = (name, s) => { const m = new THREE.Mesh(models[name].geo, kenneyMat); m.scale.setScalar(s); m.castShadow = true; m.receiveShadow = true; return m; };
  for (let i = 0; i < (SCENE ? 0 : 4); i++) {
    const b = mk(i % 2 ? 'boat-row-large' : 'boat-row-small', .62);
    b.userData.p = { r: cityR + 6 + i * 5, sp: (.010 + rnd() * .01) * (i % 2 ? 1 : -1), a: rnd() * 7 };
    scene.add(b); life.boats.push(b);
  }
  // Das Wrack, von dem er kam: liegt draußen vor dem Treibholzstrand, schief und halb versunken
  const wreck = mk('ship-wreck', 1.3);
  const [wx, wz] = lmPos('wreck');
  wreck.position.set(wx, -1.0, wz);
  wreck.rotation.set(.16, Math.atan2(wx, wz) + 2.1, -.26);
  scene.add(wreck); life.wreck = wreck;
  if (!SCENE) addMystic(mk);
  // Ferne Inseln am Horizont (die Story geht weiter)
  [[260, -180, 1.6], [-300, -120, 1.1], [120, 310, 1.3]].forEach(([x, z, s], k) => {
    const g = new THREE.Group();
    g.add(mk('patch-sand-foliage', s * 1.4));
    const rock = mk(k === 0 ? 'rocks-sand-b' : 'rocks-sand-a', s); rock.position.set(1, 0, -1); g.add(rock);
    const palm = mk('palm-detailed-bend', s * .9); palm.position.set(-2, .2, 1); g.add(palm);
    g.position.set(x, -.2, z); scene.add(g); (life.far ||= []).push(g);
  });
}

// Draußen auf dem Meer: Dinge, die man erst sieht, wenn man weit rauszoomt
function addMystic(mk) {
  const mats = life.mysticMats = [];
  const glowMat = (color, emissive, base, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: base, roughness: .5, ...extra }); mats.push([m, base]); return m; };
  const stone = new THREE.MeshStandardMaterial({ color: '#7f877f', roughness: .95, flatShading: true });
  const moss = new THREE.MeshStandardMaterial({ color: '#4f6b3e', roughness: 1, flatShading: true });
  const polar = (a, r, y = 0) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  const anim = [];

  // 1) Geisterschiff: zieht leuchtend und halb durchsichtig seine Runden
  const ghost = mk('ship-ghost', 1.6);
  ghost.material = glowMat('#9ff0dc', '#2fd3a6', .7, { transparent: true, opacity: .5, depthWrite: false });
  ghost.castShadow = false;
  const gp = { r: GHOST_R, a: 2.2 };
  scene.add(ghost);
  anim.push((t, dt) => {
    gp.a += dt * .006;
    ghost.position.copy(polar(gp.a, gp.r, -.3 + Math.sin(t * .7) * .3));
    ghost.rotation.set(Math.sin(t * .5) * .04, -gp.a + Math.PI, Math.sin(t * .4) * .05);
    ghost.material.opacity = .32 + .2 * (.5 + .5 * Math.sin(t * 1.3)) * (.6 + .4 * Math.sin(t * 7.1));
  });

  // 3) Versunkene Ruinen: Mauern und ein Turm ragen aus dem Wasser, Fenster glimmen
  const ruins = new THREE.Group();
  const add = (name, sc, x, y, z, ry = 0, rz = 0) => { const m = mk(name, sc); m.position.set(x, y, z); m.rotation.set(0, ry, rz); ruins.add(m); return m; };
  add('castle-gate', 3, 0, -2.2, 0, 0, .05);
  add('castle-wall', 3, -6.2, -3.4, .4, .12, -.08);
  add('castle-wall', 3, 6.4, -4.2, -.6, -.2, .1);
  add('tower-base', 3.2, 11, -2.6, -2.5, .5, .06);
  add('rocks-sand-a', 2.4, -10, -.6, 2, 1.1);
  const winMat = glowMat('#9fe7ff', '#46c8ff', .8);
  [[-1.1, 3.3], [1.1, 3.3]].forEach(([x, y]) => { const w = new THREE.Mesh(new THREE.PlaneGeometry(.9, 1.3), winMat); w.position.set(x, y, 1.62); ruins.add(w); });
  const [rx, rz] = lmPos('ruins');
  ruins.position.set(rx, 0, rz); ruins.rotation.y = Math.atan2(-rx, -rz);
  scene.add(ruins);
  anim.push((t) => { winMat.emissiveIntensity = (.5 + cur.glow * 1.3) * (.8 + .2 * Math.sin(t * 1.7)); });

  // 4) Felsbogen mit schwebendem Kristall
  const arch = new THREE.Group();
  const a1 = new THREE.Mesh(new THREE.TorusGeometry(9, 2.2, 6, 14, Math.PI), stone); a1.castShadow = true; arch.add(a1);
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.8), glowMat('#d8b8ff', '#9a5cff', 1.4, { flatShading: true }));
  crystal.scale.y = 1.7; arch.add(crystal);
  scene.add(arch);
  anim.push((t) => { const p = polar(LANDMARKS.arch.a, LANDMARKS.arch.r, -1.5); arch.position.copy(p); arch.rotation.y = Math.atan2(p.x, p.z); crystal.position.y = 4.8 + Math.sin(t * 1.1) * .6; crystal.rotation.y = t * .7; });

  // 5) Laternen steigen von einer fernen Insel auf
  const LN = 26, lanterns = new THREE.InstancedMesh(new THREE.SphereGeometry(.45, 8, 6), glowMat('#ffd7a0', '#ff9a3a', 2.2), LN);
  lanterns.frustumCulled = false; scene.add(lanterns);
  const lseed = Array.from({ length: LN }, (_, i) => [Math.random() * 6.28, 2 + Math.random() * 9, Math.random(), .6 + Math.random() * .5]);
  const LM = new THREE.Matrix4(), LQ = new THREE.Quaternion(), LS = new THREE.Vector3(), LP = new THREE.Vector3();
  anim.push((t) => {
    for (let i = 0; i < LN; i++) {
      const [a, r, ph, sp] = lseed[i], k = (t * .025 * sp + ph) % 1;
      LP.set(260 + Math.cos(a + t * .05) * r, 2 + k * 70, -180 + Math.sin(a + t * .05) * r);
      LS.setScalar(Math.sin(k * Math.PI) * 1.1);
      lanterns.setMatrixAt(i, LM.compose(LP, LQ, LS));
    }
    lanterns.instanceMatrix.needsUpdate = true;
  });

  // 6) Flaschenpost dicht an der Insel
  const bottle = mk('bottle', .9); scene.add(bottle);
  anim.push((t) => { const p = polar(2.3 + t * .004, ISLAND_R + 7, -.05 + Math.sin(t * 1.6) * .07); bottle.position.copy(p); bottle.rotation.set(1.2 + Math.sin(t * 1.3) * .15, t * .2, .2); });

  life.mystic = (t, dt) => anim.forEach(f => f(t, dt));
}

// Wolken: weiche Billboards in einer Schicht über der Stadt; beim Rauszoomen fliegt man hindurch
function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'); const r = mulberry32(3);
  for (let i = 0; i < 18; i++) {
    const x = 60 + r() * 136, y = 80 + r() * 90, rad = 30 + r() * 55;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function addClouds() {
  const tex = cloudTexture(); const rnd = mulberry32(21);
  for (let i = 0; i < 70; i++) {
    const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, color: '#ffffff', opacity: 0 });
    const s = new THREE.Sprite(m);
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 420;
    s.position.set(Math.cos(a) * d, 85 + rnd() * 40, Math.sin(a) * d);
    s.scale.set(70 + rnd() * 70, 35 + rnd() * 30, 1);
    s.userData.base = .55 + rnd() * .45; s.userData.drift = .6 + rnd() * .8;
    scene.add(s); life.clouds.push(s);
  }
}
const RAIN_N = 3500;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(RAIN_N * 6);
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: '#d6e6f2', transparent: true, opacity: 0, fog: true }));
rain.frustumCulled = false;
scene.add(rain);
const rainSeed = Array.from({ length: RAIN_N }, (_, i) => [Math.random(), Math.random(), Math.random()]);

// =====================================================================
// Tageszeit + Wetter
// =====================================================================
const TOD = {
  day:    { top: '#4f9fe0', mid: '#a9d6f2', hor: '#dcefff', sun: '#fff4e0', sunI: 3.0, elev: .95, hemiS: '#ffffff', hemiG: '#4a7f8a', hemiI: 1.15, deep: '#1a7fb0', shallow: '#5fe0d0', glow: .2, bloom: .12, exp: 1.0, stars: 0 },
  golden: { top: '#6c9fd0', mid: '#f4c39a', hor: '#ffcf98', sun: '#ffc98a', sunI: 2.7, elev: .38, hemiS: '#ffe6c4', hemiG: '#3b6e7a', hemiI: .95, deep: '#1d6a92', shallow: '#56cfc6', glow: .8, bloom: .28, exp: 1.05, stars: 0 },
  dusk:   { top: '#24315e', mid: '#7a5f86', hor: '#e8936a', sun: '#ff9a6a', sunI: 1.3, elev: .12, hemiS: '#c9a7c2', hemiG: '#203c55', hemiI: .7, deep: '#123c5c', shallow: '#2f7d8a', glow: 1.8, bloom: .5, exp: 1.05, stars: .2 },
  moon:   { top: '#071331', mid: '#16295a', hor: '#33497e', sun: '#a9c1ff', sunI: 1.0, elev: .75, hemiS: '#4d66a6', hemiG: '#0e1d36', hemiI: .75, deep: '#0a2a48', shallow: '#1b5a73', glow: 3.0, bloom: .75, exp: 1.15, stars: .9 },
  night:  { top: '#040a1c', mid: '#0f1d40', hor: '#26355f', sun: '#9fb6ff', sunI: .55, elev: .7, hemiS: '#3a4f88', hemiG: '#0a1426', hemiI: .45, deep: '#06203a', shallow: '#164a62', glow: 3.2, bloom: .85, exp: 1.0, stars: 1 },
};
const WEATHER = {
  sun:    { gray: 0, sunK: 1, cloud: .55, rain: 0, fog: 1 },
  clouds: { gray: .45, sunK: .55, cloud: .95, rain: 0, fog: .8 },
  rain:   { gray: .72, sunK: .28, cloud: 1, rain: 1, fog: .5 },
  storm:  { gray: .88, sunK: .12, cloud: 1, rain: 1.6, fog: .38 },
  mist:   { gray: .4, sunK: .55, cloud: .6, rain: 0, fog: .22 },
};
const state = { tod: params.get('time') || 'golden', weather: params.get('weather') || 'sun' };
window.__driftState = state;   // Wetter-Geräusche (index.html) lesen das
const cur = {};
function target(tod = state.tod, weather = state.weather) {
  const t = TOD[tod], w = WEATHER[weather];
  const dark = tod === 'night' || tod === 'moon';
  const gray = new THREE.Color(dark ? '#1b2233' : '#9aa6b0');
  const c = k => new THREE.Color(t[k]).lerp(gray, w.gray);
  return {
    top: c('top'), mid: c('mid'), hor: c('hor'), sun: new THREE.Color(t.sun), sunI: t.sunI * w.sunK, elev: t.elev,
    hemiS: c('hemiS'), hemiG: new THREE.Color(t.hemiG), hemiI: t.hemiI * (1 - w.gray * .25),
    deep: new THREE.Color(t.deep).lerp(gray, w.gray * .35), shallow: new THREE.Color(t.shallow).lerp(gray, w.gray * .45),
    glow: t.glow, bloom: t.bloom, exp: t.exp, stars: t.stars * (1 - w.gray), cloud: w.cloud,
    cloudCol: dark ? new THREE.Color('#3a4566').lerp(new THREE.Color('#222a3d'), w.gray) : new THREE.Color('#ffffff').lerp(new THREE.Color('#7d8792'), w.gray),
    rain: w.rain, fog: w.fog,
  };
}
function mixEnv(A, B, s) {
  const o = {};
  for (const k of Object.keys(A)) o[k] = A[k] instanceof THREE.Color ? A[k].clone().lerp(B[k], s) : A[k] + (B[k] - A[k]) * s;
  return o;
}
function applyEnv(k, T = target()) {
  for (const [key, v] of Object.entries(T)) {
    if (v instanceof THREE.Color) { cur[key] ||= v.clone(); cur[key].lerp(v, k); }
    else { cur[key] = cur[key] === undefined ? v : cur[key] + (v - cur[key]) * k; }
  }
  skyU.top.value.copy(cur.top); skyU.mid.value.copy(cur.mid); skyU.bot.value.copy(cur.hor);
  scene.fog.color.copy(cur.hor);
  // Nebel wandert mit der Kamera: beim Rauszoomen bleibt die Welt sichtbar, ganz draußen wird es dunstig
  const cd = SCENE ? 0 : camera.position.distanceTo(controls.target);
  scene.fog.near = Math.max(cityR * 3 + 40, cd * .75) * cur.fog; scene.fog.far = Math.max(cityR * 9 + 650, cd * 2.6 + 200) * cur.fog;
  hemi.color.copy(cur.hemiS); hemi.groundColor.copy(cur.hemiG); hemi.intensity = cur.hemiI;
  sun.color.copy(cur.sun); sun.intensity = cur.sunI;
  const el = cur.elev;
  sun.position.set(Math.cos(.7) * Math.cos(el) * 150, Math.sin(el) * 150, Math.sin(.7) * Math.cos(el) * 150);
  const wu = water.material.uniforms;
  wu.uSunDir.value.copy(sun.position).normalize(); wu.uSunColor.value.copy(cur.sun).multiplyScalar(Math.min(1, cur.sunI / 2.5));
  wu.uDeep.value.copy(cur.deep); wu.uShallow.value.copy(cur.shallow); wu.uSkyTop.value.copy(cur.top); wu.uHorizon.value.copy(cur.hor);
  wu.uNight.value = cur.stars;
  MAT.glow.emissiveIntensity = cur.glow;
  bloom.strength = cur.bloom;
  renderer.toneMappingExposure = cur.exp;
  stars.material.opacity = cur.stars;
  rain.material.opacity = Math.min(.7, cur.rain * .45);
  for (const [m, b] of life.mysticMats || []) if (m.emissive && b < 1.5) m.emissiveIntensity = b * (.7 + cur.glow * .5);
  fireLight.intensity = (10 + cur.glow * 6) * fireOn;
}
let fireOn = 1;

// Feuer auf der Insel
const fire = new THREE.Group();
{
  const logs = new THREE.Mesh(new THREE.CylinderGeometry(.5, .55, .18, 7), MAT.darkwood);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(.32, .85, 6), MAT.fire); flame.position.y = .5;
  const stones = new THREE.Mesh(new THREE.TorusGeometry(.62, .12, 5, 9).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8b8b86', roughness: 1, flatShading: true }));
  fire.add(logs, flame, stones); fire.userData.flame = flame;
}
const fireLight = new THREE.PointLight('#ff8a3d', 14, 22, 1.5);

// =====================================================================
// Namen, Karte, Suche
// =====================================================================
const card = document.getElementById('card');
function label(text, pos, cls = '') {
  const el = document.createElement('div'); el.className = 'label ' + cls; el.textContent = text;
  const o = new CSS2DObject(el); o.position.copy(pos); scene.add(o); return o;
}
let namesOn = N <= 400;
const namesBtn = document.getElementById('names');
const setNames = v => { namesOn = v; namesBtn.textContent = 'Names: ' + (v ? 'on' : 'off'); };

const ring = new THREE.Mesh(new THREE.TorusGeometry(2.3, .08, 8, 48).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#ffd166', emissive: '#ffb020', emissiveIntensity: 1.8 }));
ring.visible = false; scene.add(ring);
let hitIdx = -1;
function highlight(idx) {
  if (hitIdx >= 0) labelsList[hitIdx].element.classList.remove('hit');
  hitIdx = idx ?? -1; ring.visible = hitIdx >= 0;
  if (hitIdx >= 0) { labelsList[hitIdx].element.classList.add('hit'); ring.position.set(plots[hitIdx].x, DECK + .05, plots[hitIdx].z); }
}
let ui = null;
function showCard(idx) { ui?.showCard(idx, highlight); highlight(idx); }
function focusHouse(idx, dur = 1.6) {
  const p = plots[idx]; const out = new THREE.Vector3(p.x, 0, p.z).normalize();
  const side = new THREE.Vector3(-out.z, 0, out.x);
  flyTo(new THREE.Vector3(p.x + out.x * 11 + side.x * 5, 9, p.z + out.z * 11 + side.z * 5), new THREE.Vector3(p.x, 1.2, p.z), dur);
}
document.getElementById('search').onsubmit = e => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim().replace(/^@/, '').toLowerCase();
  if (!q) return;
  const idx = residents.findIndex(r => r.handle.toLowerCase() === q);
  if (idx >= 0) { showCard(idx); focusHouse(idx); return; }
  highlight(null); ui?.notHere(q.replace(/[^a-z0-9._]/g, ''));
};

// Kamera-Fahrten
let tween = null;
function flyTo(pos, tgt, dur = 1.6) {
  tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: tgt, start: performance.now(), dur: dur * 1000 };
  controls.autoRotate = false;
}
// Übersicht: so weit weg, dass die ganze Welt ins Bild passt (auch im Hochformat am Handy)
const overview = () => {
  const vf = THREE.MathUtils.degToRad(camera.fov), hf = 2 * Math.atan(Math.tan(vf / 2) * camera.aspect);
  const d = (cityR + 3) / Math.sin(Math.min(vf, hf) / 2) * .92;
  const dir = new THREE.Vector3(.9, 1.05, 1.35).normalize();
  return { pos: dir.multiplyScalar(Math.max(d, 30)), tgt: new THREE.Vector3(0, 0, 0) };
};

// =====================================================================
// Einzugs-Animation
// =====================================================================
const ease = {
  inOut: x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2,
  back: x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  bounce: x => { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + .75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + .9375; return n * (x -= 2.625 / d) * x + .984375; },
};
const clamp01 = x => Math.max(0, Math.min(1, x));
const arrivals = new Map(); // idx -> startzeit (ms) oder -1 = versteckt
const splashes = [];
const A = new THREE.Matrix4(), T1 = new THREE.Matrix4(), T2 = new THREE.Matrix4(), OUT = new THREE.Matrix4();
function partMatrix(part, t) {
  // t in Sekunden seit Start; t < 0 = noch versteckt
  const lp = part.lp;
  if (t < 0) { A.makeScale(0, 0, 0); }
  else if (part.phase === 'base') { const y = -3.2 * (1 - ease.back(clamp01(t / .9))); A.makeTranslation(0, y, 0); }
  else if (part.phase === 'body') { const k = clamp01((t - .75) / .6); const s = Math.max(.0001, ease.back(k)); A.makeScale(1, s, 1); if (k <= 0) A.makeScale(0, 0, 0); }
  else if (part.phase === 'roof') { const k = clamp01((t - 1.15) / .75); if (t < 1.15) A.makeScale(0, 0, 0); else A.makeTranslation(0, 5 * (1 - ease.bounce(k)), 0); }
  else { const k = clamp01((t - 1.8 - (lp.x + lp.z) * .04) / .45); const s = Math.max(.0001, ease.back(k)); T1.makeTranslation(lp.x, lp.y, lp.z); T2.makeTranslation(-lp.x, -lp.y, -lp.z); A.makeScale(s, s, s).premultiply(T1).multiply(T2); if (k <= 0) A.makeScale(0, 0, 0); }
  // M' = H * A * H^-1 * M ; H = Hausrahmen
  const H = houseInfo[part.house ?? 0].H;
  OUT.copy(H).multiply(A).multiply(houseInfo[part.house ?? 0].Hinv).multiply(part.M);
  return OUT;
}
function setHouse(idx, t) {
  for (const part of houseParts[idx] || []) { part.house = idx; part.mesh.setMatrixAt(part.i, t === null ? part.M : partMatrix(part, t)); part.mesh.instanceMatrix.needsUpdate = true; }
}
const splashMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false });
function splash(x, z) {
  const m = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 40).rotateX(-Math.PI / 2), splashMat.clone());
  m.position.set(x, .25, z); scene.add(m); splashes.push({ m, t0: performance.now() });
}
async function playArrivals(k = 5) {
  const list = [...Array(Math.min(k, N)).keys()].map(i => N - 1 - i).reverse();
  for (const idx of list) { arrivals.set(idx, -1); setHouse(idx, -1); labelsList[idx].visible = false; }
  card.style.display = 'none'; highlight(null);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (const idx of list) {
    focusHouse(idx, 1.3); await sleep(1300);
    arrivals.set(idx, performance.now());
    setTimeout(() => splash(plots[idx].x, plots[idx].z), 450);
    await sleep(2600);
  }
  const o = overview(); flyTo(o.pos, o.tgt, 2.4);
}

// Der nächste freie Bauplatz: leuchtet und lädt zum Folgen ein
let nextHome = null;
function addNextHome() {
  const p = plan.plots[N]; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = p.rot;
  const mat = new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: .35, depthWrite: false });
  const edge = new THREE.LineBasicMaterial({ color: '#ffe2a8', transparent: true, opacity: .9 });
  const box = new THREE.BoxGeometry(2.1, 1.8, 2.1).translate(0, 1.35, 0);
  g.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), edge));
  const roof = new THREE.ConeGeometry(1.7, 1.1, 4).rotateY(Math.PI / 4).translate(0, 2.8, 0);
  g.add(new THREE.LineSegments(new THREE.EdgesGeometry(roof), edge));
  const pad = new THREE.Mesh(new THREE.CircleGeometry(1.7, 32).rotateX(-Math.PI / 2).translate(0, .06, 0), mat); g.add(pad);
  scene.add(g); nextHome = { g, mat, edge };
  const el = label('📍 Your home could be here', new THREE.Vector3(p.x, 7.5, p.z), 'next');
  el.element.innerHTML = '📍 Your home could be here<small>Follow @drift.island_ to claim it</small>';
  el.element.onclick = () => window.open('https://www.instagram.com/drift.island_/', '_blank');
}

// =====================================================================
// Start
// =====================================================================
async function init() {
  // erst das Intro zeichnen lassen (CSS-Animationen laufen dann auf der GPU weiter), dann die schwere Arbeit
  if (!SCENE) await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await Promise.all(MODEL_NAMES.map(loadModel));
  proceduralModels();
  buildWorld();
  instantiate();
  houseInfo.forEach(h => { h.Hinv = h.H.clone().invert(); });

  fire.position.set(ZONES.camp[0], .14, ZONES.camp[1]).applyAxisAngle(UP, .3); scene.add(fire);
  fireLight.position.copy(fire.position).add(new THREE.Vector3(0, 1.4, 0)); scene.add(fireLight);

  // Größe der Welt
  cityR = ISLAND_R + 4;
  for (const p of [...plots, ...tilesShown, ...plazasShown]) cityR = Math.max(cityR, Math.hypot(p.x, p.z) + 4);
  const fr = { x0: -cityR - 12, z0: -cityR - 12, size: (cityR + 12) * 2 };
  const wu = water.material.uniforms;
  wu.uFoam.value = makeFoamMap(foamShapes, fr, cityR > 120 ? 4096 : 2048);
  wu.uIsleR.value = ISLAND_R * .84;
  wu.uFoamRect.value.set(fr.x0, fr.z0, fr.size, 1);
  const sc = sun.shadow.camera; const R = cityR + 10;
  sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 1; sc.far = 400; sc.updateProjectionMatrix();

  addLife(); addClouds();

  // Namen
  residents.forEach((r, i) => labelsList.push(label((r.p.s === 'expedition' ? '⛵ ' : '') + (r.handle.startsWith('#') ? '🏠 Castaway ' + r.handle : '@' + r.handle), new THREE.Vector3(plots[i].x, houseInfo[i].labelY, plots[i].z))));
  if (!SCENE) {
    const zw = (k, y, f = 1) => new THREE.Vector3(ZONES[k][0] * f, y, ZONES[k][1] * f).applyAxisAngle(UP, .3);
    if (N > 0) label('🔥 The first light', zw('camp', 3.4), 'founder');   // Tag 0: die Haus-Markierung steht hier, sonst überdecken sich die Schilder
    farHide.push(label('🌴 Forest · wood', zw('forest', 6.2), 'zone'));
    farHide.push(label('💧 Spring · water', zw('spring', 2.6), 'zone'));
    farHide.push(label('🎣 Reef · fish', zw('dock', 2.2, 1.55), 'zone'));
    farHide.push(label('🪵 Driftwood beach', zw('beach', 2.2), 'zone'));
  }
  if (!SCENE) addNextHome();
  wishLabels.forEach(({ w, pos }) => farHide.push(label(`${w.title} · @${w.by} (${w.likes} ♥)`, pos, 'wish')));
  plazasShown.forEach((p, i) => { const w = WISHES[i + ISLE_SLOTS.length]; if (w) farHide.push(label(`${w.title} · wished by @${w.by} (${w.likes} ♥)`, new THREE.Vector3(p.x, 6.5, p.z), 'wish')); });
  setNames(namesOn);

  const o = overview(); camera.position.copy(o.pos); controls.target.copy(o.tgt);
  applyEnv(1);
  if (params.has('arrivals')) playArrivals(+params.get('arrivals') || 5);
  if (!SCENE && !EPISODE) {
    ui = setupUI({ DATA, residents, RANK, onFocus: i => { showCard(i); focusHouse(i); }, onOverview: () => {} });
    // Intro: Kamera kreist hoch über dem Meer, Klick fliegt rein
    const o2 = overview();
    { const h = new THREE.Vector3(o2.pos.x, 0, o2.pos.z).normalize().multiplyScalar(cityR * 2.4 + 22); camera.position.set(h.x, 7 + cityR * .25, h.z); controls.target.set(0, 3, 0); controls.autoRotate = true; controls.autoRotateSpeed = .5; }
    const enter = document.getElementById('enter');
    enter.disabled = false; enter.textContent = N ? 'Enter the island' : 'Visit the island';
    const go = () => { document.getElementById('intro').classList.add('gone'); document.body.classList.remove('intro'); flyTo(o2.pos, o2.tgt, 3.2); setTimeout(() => { controls.autoRotate = true; controls.autoRotateSpeed = .25; }, 3400); };
    enter.onclick = go;
    if (params.has('skip')) go();
    // Figuren, Boot, Flöße: erst nach dem ersten Bild laden
    setTimeout(async () => {
      try {
        people = await setupPeople({ THREE, scene, loader, models, kenneyMat, residents, plots, plan, DATA, cityR, hash, fire: fire.position.clone() });
        if (people.raftCenter) label(`🛶 ${people.raftCount} waiting on rafts`, people.raftCenter, 'sea');
        if (people.ship && DATA?.expedition) label(`⛵ Crew → ${DATA.expedition.to} · back Day ${DATA.expedition.back}`, people.ship.position.clone().add(new THREE.Vector3(0, 4, 0)), 'sea');
      } catch (e) { console.warn('Figuren', e); }
    }, 50);
  }
  if (SCENE) {
    document.getElementById('intro').remove(); document.body.classList.remove('intro');
    const mod = await import(`./${SCENE}.js`);
    director = await mod.setup({ THREE, scene, camera, models, kenneyMat, MAT, fire, fireLight, plots, houseInfo, setHouse, labelsList, life,
      env: (A, B, s, wA = 'sun', wB = 'sun') => applyEnv(1, mixEnv(target(A, wA), target(B, wB), s)), setFire: v => { fireOn = v; }, loader, ISLAND_R, residents, DATA, label, state, plan, houseLabelY: houseInfo.map(h => h.labelY) });
    for (const sel of ['.hud', '.tools', '.bottom', '#drawer', '#sound', '#cornerLogo']) document.querySelector(sel).style.display = 'none';
  }
  if (EPISODE) {
    document.getElementById('intro').remove(); document.body.classList.remove('intro');
    for (const sel of ['.hud', '.tools', '.bottom', '#drawer', '#sound', '#cornerLogo']) document.querySelector(sel).style.display = 'none';
    people = await setupPeople({ THREE, scene, loader, models, kenneyMat, residents, plots, plan, DATA, cityR, hash, fire: fire.position.clone() });
    for (const o of farHide) o.visible = false;
    const mod = await import('./episode.js');
    director = await mod.setup({ THREE, camera, plots, setHouse, labelsList, residents, cityR, overview, state, EP });
  }
  if (RENDER) { window.__drift.ready = true; return; }
  requestAnimationFrame(frame);
}

// UI
namesBtn.onclick = () => setNames(!namesOn);
document.getElementById('home').onclick = () => { const o = overview(); flyTo(o.pos, o.tgt, 2); highlight(null); card.style.display = 'none'; };
const todBtn = document.getElementById('tod'), wxBtn = document.getElementById('wx');
const TOD_ORDER = ['golden', 'day', 'night'], TOD_LABEL = { golden: '🌅 Golden hour', day: '☀️ Day', night: '🌙 Night' };
const WX_ORDER = ['sun', 'clouds', 'rain', 'storm', 'mist'], WX_LABEL = { sun: '🌤 Clear', clouds: '☁️ Cloudy', rain: '🌧 Rain', storm: '⛈ Storm', mist: '🌫 Mist' };
const short = l => innerWidth <= 700 ? l.split(' ')[0] : l;
const syncBtns = () => { todBtn.textContent = short(TOD_LABEL[state.tod]); wxBtn.textContent = short(WX_LABEL[state.weather]); };
todBtn.onclick = () => { state.tod = TOD_ORDER[(TOD_ORDER.indexOf(state.tod) + 1) % 3]; syncBtns(); };
wxBtn.onclick = () => { state.weather = WX_ORDER[(WX_ORDER.indexOf(state.weather) + 1) % WX_ORDER.length]; syncBtns(); };
syncBtns();

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects([...Object.values(batches), ...(people?.pickables() || [])], true);
  for (const h of hits) {
    if (h.object.userData.fig !== undefined) { showCard(h.object.userData.fig); return; }
    const o = h.object.userData.owner?.[h.instanceId]; if (o >= 0) { showCard(o); return; }
  }
});

// =====================================================================
// Loop
// =====================================================================
const clock = new THREE.Clock();
let people = null;
const farHide = [];
let director = null, simT = +(params.get('t') || 0);
const tmpV = new THREE.Vector3();
const BOAT = new THREE.Matrix4();
function frame() {
  const dt = Math.min(clock.getDelta(), .05);
  if (SCENE && !params.has('hold')) simT += dt;
  step(SCENE ? simT : clock.elapsedTime, dt);
  requestAnimationFrame(frame);
}
// Gewitter: Blitze hellen Himmel + Licht kurz auf
const boltGeo = new THREE.BufferGeometry(); boltGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 24), 3));
const bolt = new THREE.Line(boltGeo, new THREE.LineBasicMaterial({ color: '#f4f7ff', fog: false, transparent: true }));
bolt.visible = false; bolt.frustumCulled = false; scene.add(bolt);
let flash = 0, flashT = 2, flash2 = 0;
const WHITE = new THREE.Color('#ffffff');
function storm(dt) {
  if (state.weather !== 'storm') { bolt.visible = false; flash = 0; return; }
  flashT -= dt;
  if (flashT <= 0) {
    flash = 1; flash2 = Math.random() < .5 ? .35 : 0; flashT = 2.5 + Math.random() * 6;
    const a = Math.random() * 6.28, r = cityR + 60 + Math.random() * 120, p = boltGeo.attributes.position;
    let x = Math.cos(a) * r, z = Math.sin(a) * r;
    for (let i = 0; i < 24; i++) { p.setXYZ(i, x, 140 - i * 6.1, z); x += (Math.random() - .5) * 9; z += (Math.random() - .5) * 9; }
    p.needsUpdate = true;
    if (!SCENE) dispatchEvent(new CustomEvent('drift:bolt', { detail: { r } }));
  }
  if (flash2 > 0 && flash < .45) { flash = .8; flash2 = 0; }
  flash = Math.max(0, flash - dt * 3.4);
  const f = flash * flash;
  bolt.visible = flash > .5; bolt.material.opacity = flash;
  hemi.intensity += f * 2.4; renderer.toneMappingExposure += f * .45;
  skyU.top.value.lerp(WHITE, f * .35); skyU.mid.value.lerp(WHITE, f * .4); skyU.bot.value.lerp(WHITE, f * .3);
}

function step(t, dt) {
  if (!SCENE) { applyEnv(1 - Math.pow(.02, dt)); storm(dt); }
  if (life.mystic) life.mystic(t, dt);
  water.material.uniforms.uTime.value = t;
  if (nextHome) { const k = .5 + .5 * Math.sin(t * 2.2); nextHome.mat.opacity = .18 + .25 * k; nextHome.edge.opacity = .5 + .5 * k; nextHome.g.position.y = Math.sin(t * 1.3) * .05; }

  // Feuer
  const fl = fire.userData.flame; fl.scale.set(1 + Math.sin(t * 17) * .08, 1 + Math.sin(t * 11) * .18 + Math.sin(t * 6.3) * .1, 1);
  fireLight.intensity *= .9 + Math.sin(t * 13) * .1;

  // Einzüge
  const now = performance.now();
  for (const [idx, st] of arrivals) {
    if (st < 0) continue;
    const s = (now - st) / 1000;
    setHouse(idx, s);
    if (s > 1.9 && !labelsList[idx].visible) { labelsList[idx].visible = true; labelsList[idx].element.classList.add('pop'); }
    if (s > 2.8) { setHouse(idx, null); arrivals.delete(idx); }
  }
  for (let i = splashes.length - 1; i >= 0; i--) {
    const sp = splashes[i], k = (now - sp.t0) / 1100;
    sp.m.scale.setScalar(1 + k * 2.4); sp.m.material.opacity = Math.max(0, 1 - k);
    if (k >= 1) { scene.remove(sp.m); splashes.splice(i, 1); }
  }
  // Boote an den Häusern schaukeln
  for (const b of boatParts) {
    if (arrivals.has(b.house)) continue;
    BOAT.makeTranslation(0, Math.sin(t * 1.3 + b.seed) * .07, 0).multiply(b.M);
    b.mesh.setMatrixAt(b.i, BOAT); b.mesh.instanceMatrix.needsUpdate = true;
  }
  // Möwen
  for (const g of life.gulls) {
    const p = g.userData.p; if (SCENE) p.a = p.ph + p.sp * t; else p.a += p.sp * dt;
    g.position.set(Math.cos(p.a) * p.r, p.h + Math.sin(t * .7 + p.ph) * 1.2, Math.sin(p.a) * p.r);
    g.rotation.set(0, -p.a + (p.sp > 0 ? Math.PI : 0), (p.sp > 0 ? 1 : -1) * .25);
    const f = Math.sin(t * 6 + p.ph) * .5; g.userData.wings[0].rotation.z = f; g.userData.wings[1].rotation.z = -f;
  }
  for (const b of life.boats) {
    const p = b.userData.p; p.a += p.sp * dt * 6;
    b.position.set(Math.cos(p.a) * p.r, -.05 + Math.sin(t * 1.2 + p.r) * .08, Math.sin(p.a) * p.r);
    b.rotation.set(Math.sin(t * 1.1 + p.r) * .05, -p.a + (p.sp > 0 ? 0 : Math.PI), Math.sin(t * .9) * .04);
  }
  for (const s of life.ships) {
    const p = s.userData.p; p.a += p.sp * dt;
    s.position.set(Math.cos(p.a) * p.r, -.1 + Math.sin(t) * .1, Math.sin(p.a) * p.r);
    s.rotation.set(Math.sin(t * .8) * .03, -p.a + Math.PI, Math.sin(t * .6) * .04);
  }
  // Wolken: treiben, werden beim Durchfliegen durchsichtig
  for (const c of life.clouds) {
    if (SCENE) { c.userData.x0 ??= c.position.x; c.position.x = ((c.userData.x0 + c.userData.drift * t * 1.2 + 440) % 880) - 440; }
    else { c.position.x += c.userData.drift * dt * 1.2; if (c.position.x > 440) c.position.x = -440; }
    const d = camera.position.distanceTo(c.position);
    const above = clamp01((c.position.y + 25 - camera.position.y) / 40);   // von oben: Wolken unter der Kamera ausblenden
    c.material.opacity = cur.cloud * c.userData.base * clamp01((d - 10) / 45) * (SCENE ? 1 : above);
    c.material.color.copy(cur.cloudCol);
  }
  // Regen um die Kamera
  if (cur.rain > .01) {
    const cp = camera.position;
    for (let i = 0; i < RAIN_N; i++) {
      const s = rainSeed[i];
      const y = 60 - ((t * 55 + s[1] * 60) % 60);
      const x = cp.x + (s[0] - .5) * 120, z = cp.z + (s[2] - .5) * 120, yy = cp.y - 25 + y;
      rainPos.set([x, yy, z, x + .25, yy + 1.6, z], i * 6);
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
  if (ring.visible) ring.scale.setScalar(1 + Math.sin(t * 4) * .05);

  if (people) people.update(t, dt);
  if (director) director.update(t);
  if (tween && !director) {
    const k = Math.min(1, (now - tween.start) / tween.dur), e = ease.inOut(k);
    camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.t0, tween.t1, e);
    if (k >= 1) tween = null;
  }
  if (!director) controls.update();
  sun.target.position.copy(director ? director.focus : controls.target);
  if (director) { sun.position.add(director.focus); sun.shadow.camera.updateProjectionMatrix(); }
  // Namen nur in der Nähe
  for (let i = 0; i < labelsList.length; i++) {
    const o = labelsList[i];
    if (arrivals.get(i) !== undefined && !(arrivals.get(i) > 0 && (now - arrivals.get(i)) > 1900)) { o.visible = false; continue; }
    if (director) continue;
    o.visible = i === hitIdx || (namesOn && camera.position.distanceTo(o.position) < 60);
  }
  if (!director) for (const o of farHide) o.visible = camera.position.distanceTo(o.position) < 70;
  composer.render();
  labelR.render(scene, camera);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labelR.setSize(innerWidth, innerHeight);
});
window.__drift = { renderFrame: t => { step(t, 1 / 30); return true; }, residents, playArrivals, showCard, focusHouse, state, flyTo, camera, controls, water, scene, cur };
init().catch(e => { console.error(e); const b = document.getElementById('enter'); if (b) b.textContent = 'Error: ' + e.message; });

addEventListener('hashchange', () => location.reload());
