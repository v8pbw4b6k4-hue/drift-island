// Folge 2 "Day 2": die ersten 5 Follower als echte Bewohner mit Namen. Feste Zeitleiste (VO audio/ep02/vo_phrases.json).
// Aufruf: ?scene=day2&data=day2&render   update(t) ist deterministisch.
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ZONES, FOREST, ISLAND_R } from './layout.js';

const clamp01 = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const range = (t, a, b) => clamp01((t - a) / (b - a));
const backOut = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const CHARS = ['male-a', 'male-b', 'male-c', 'male-d', 'male-e', 'male-f', 'male-g'];
// Figur passend zum Namen (Alex, Ali, Kaidann = Männer). Unbekannte bekommen erst eine Figur, wenn der Name feststeht.
// Nur Inselleute in Freizeitkleidung: kein Polizist (male-c), kein Anzug (male-d), kein Bauhelm (worker). Keeper = male-b.
const LOOK = { kai: 4, alex: 0, ali: 5, c1: 1, c2: 6 };   // Keeper = male-a (sitzt am Feuer, weit weg von Alex)

export async function setup(ctx) {
  const { THREE, scene, camera, models, kenneyMat, MAT, fire, fireLight, plots, setHouse, labelsList, life, env, setFire, loader, residents, label, plan, houseLabelY } = ctx;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const UP = V(0, 1, 0);
  const isl = (x, y, z) => V(x, y, z).applyAxisAngle(UP, .3);
  const mk = (name, s = 1) => { const m = new THREE.Mesh(models[name].geo, models[name].mat || kenneyMat); m.scale.setScalar(s); m.castShadow = m.receiveShadow = true; return m; };
  const GROUND = .14, DECK = .45;
  const FIRE = fire.position.clone();
  const idx = h => residents.findIndex(r => r.handle === h);
  const HOUSE = i => V(plots[i].x, 0, plots[i].z);
  for (const o of life.far || []) o.visible = false;

  // ---------------- Orte ----------------
  const Dk = ZONES.dock, dl = Math.hypot(Dk[0], Dk[1]), du = [Dk[0] / dl, Dk[1] / dl], dn = [-du[1], du[0]];
  const DOCK_TIP = isl(du[0] * (dl + 8.6) + dn[0] * .8, DECK, du[1] * (dl + 8.6) + dn[1] * .8);
  const DOCK_OUT = isl(dn[0], 0, dn[1]).normalize();
  const DOCK_DIR = isl(du[0], 0, du[1]).normalize();
  const SPRING = isl(ZONES.spring[0], GROUND, ZONES.spring[1]);
  const C = ZONES.camp;
  const FARM = isl(C[0] + 5.2, GROUND, C[1] - 5.6);                 // freies Land zwischen Feuer und Quelle
  { const sp = isl(ZONES.spring[0], GROUND, ZONES.spring[1]); FARM.add(FARM.clone().sub(sp).setY(0).normalize().multiplyScalar(4.5)); }   // weg von Quelle + Ali-Teich
  const FOR = ZONES.forest;
  const palms = FOREST.filter(f => !f[2]).map(([x, z]) => isl(x, GROUND, z));
  // Palme am Waldrand Richtung Feuer (die fällt)
  const PALM = palms.reduce((b, p) => (p.distanceTo(FIRE) < b.distanceTo(FIRE) ? p : b)).clone().add(V(.9, 0, .9));
  const CHOP = PALM.clone().add(FIRE.clone().sub(PALM).setY(0).normalize().multiplyScalar(1.05));
  // Boden unter einem Punkt (Insel ist hügelig: Figuren sonst im Gras versunken)
  const ray = new THREE.Raycaster(); ray.camera = camera;
  const groundAt = p => { ray.set(V(p.x, 30, p.z), V(0, -1, 0)); const h = ray.intersectObjects(scene.children, true).find(i => i.object.isMesh && !i.object.isSkinnedMesh && i.face && i.face.normal.y > .6 && i.point.y < 3); return h ? h.point.y : p.y; };
  const NEXT = plan.plots[residents.length];                       // nächster freier Bauplatz

  // ---------------- Figuren ----------------
  const gl = {};
  const load = async k => (gl[k] ||= await loader.loadAsync(`assets/chars/character-${CHARS[k]}.glb`));
  async function actor(k, s = .95) {
    const g = await load(k);
    const fig = cloneSkinned(g.scene);
    const b = new THREE.Box3().setFromObject(g.scene); fig.scale.setScalar(s / (b.max.y - b.min.y));
    fig.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(fig);
    const mixer = new THREE.AnimationMixer(fig), acts = {};
    for (const c of g.animations) { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); acts[c.name] = a; }
    // Werkzeug sitzt in der rechten Hand: Ende des Knochens arm-right (Ruhepose: Arm zeigt nach -x)
    const arm = fig.getObjectByName('arm-right');
    const hand = new THREE.Group(); hand.position.set(-.27, -.01, 0); hand.scale.setScalar(1 / fig.scale.x); (arm || fig).add(hand);
    return { fig, hand, pose(list) {
      for (const a of Object.values(acts)) a.setEffectiveWeight(0);
      for (const [n, tt, w] of list) { const a = acts[n] || acts.idle; a.setEffectiveWeight(w); a.time = tt % a.getClip().duration; }
      mixer.update(0);
    } };
  }
  const R = { kai: idx('kaidann1122'), alex: idx('alex.sam.g'), ali: idx('ali_athar_2007_'), c1: idx('fiinn354'), c2: idx('favyassin_') };
  const A = {};
  CHOP.y = Math.max(CHOP.y, groundAt(CHOP));
  for (const k of Object.keys(R)) A[k] = await actor(LOOK[k]);
  const keeper = await actor(0, 1.06);
  const propMat = c => new THREE.MeshStandardMaterial({ color: c, roughness: .8 });
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(.012, .02, 1.7, 5), propMat('#5b3a22')); rod.position.set(0, .7, 0); A.alex.hand.add(rod);
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(.11, .085, .2, 10), propMat('#6b4a2e')); A.ali.hand.add(bucket);
  const bucketWater = new THREE.Mesh(new THREE.CylinderGeometry(.1, .1, .02, 14), new THREE.MeshStandardMaterial({ color: '#3aa6d8', roughness: .1, emissive: '#0d4a6b', emissiveIntensity: .35 })); bucketWater.position.y = .09; bucket.add(bucketWater);
  const hoe = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, .9, 5), propMat('#7a4a26')); hoe.position.y = .3; A.kai.hand.add(hoe);
  const axe = new THREE.Group(); { const h = new THREE.Mesh(new THREE.CylinderGeometry(.018, .02, .6, 5), propMat('#7a4a26')); const b = new THREE.Mesh(new THREE.BoxGeometry(.05, .14, .18), propMat('#9aa3ad')); b.position.y = .27; b.position.z = .07; axe.add(h, b); axe.position.y = .18; } A.c1.hand.add(axe);
  const hammer = new THREE.Group(); { const h = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, .38, 5), propMat('#7a4a26')); const b = new THREE.Mesh(new THREE.BoxGeometry(.13, .06, .06), propMat('#6c737c')); b.position.y = .18; hammer.add(h, b); hammer.position.y = .1; } A.c2.hand.add(hammer);
  const fish = new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 8).scale(1.7, .6, .55), new THREE.MeshStandardMaterial({ color: '#f0a040', roughness: .4, metalness: .2 })); scene.add(fish);

  // ---------------- Farm (Wunsch von kaidann) ----------------
  const farm = new THREE.Group(); farm.position.copy(FARM).setY(.1); farm.rotation.y = Math.atan2(FIRE.x - FARM.x, FIRE.z - FARM.z); scene.add(farm);
  const soil = new THREE.Mesh(new THREE.BoxGeometry(4.2, .04, 3.0), new THREE.MeshStandardMaterial({ color: '#7a5434', roughness: 1 })); soil.receiveShadow = true; farm.add(soil);
  const rows = [];
  for (let i = 0; i < 4; i++) { const r = new THREE.Mesh(new THREE.CapsuleGeometry(.16, 3.5, 4, 10).rotateZ(Math.PI / 2).scale(1, .45, 1), new THREE.MeshStandardMaterial({ color: '#5a3b22', roughness: 1 })); r.position.set(0, .07, -1.05 + i * .7); r.castShadow = true; farm.add(r); rows.push(r); }
  const sprouts = [];
  { const cg = await loader.loadAsync('assets/cc0/plants_quaternius.glb'), fg = await loader.loadAsync('assets/cc0/fern_quaternius.glb');
    for (let i = 0; i < 16; i++) {
      const src = (i % 3 ? cg : fg).scene, o = src.clone(true);
      const bb = new THREE.Box3().setFromObject(src); const h = bb.max.y - bb.min.y || 1;
      o.traverse(m => { if (m.isMesh) { m.castShadow = true; } });
      const g = new THREE.Group(); o.scale.setScalar(.42 / h); g.add(o);
      g.position.set(-1.5 + (i % 4) * 1.0, .16, -1.05 + (i >> 2) * .7); g.rotation.y = i * 1.7; farm.add(g); sprouts.push(g);
    } }
  const stakes = [[-2.2, -1.6], [2.2, -1.6], [2.2, 1.6], [-2.2, 1.6]].map(([x, z]) => { const s = new THREE.Mesh(new THREE.CylinderGeometry(.06, .07, .9, 6), propMat('#8a5a32')); s.position.set(x, .45, z); s.castShadow = true; farm.add(s); return s; });
  const ropeMat = propMat('#d9c39a');
  const ropes = [0, 1, 2, 3].map(i => { const a = stakes[i].position, b = stakes[(i + 1) % 4].position; const L = a.distanceTo(b);
    const r = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, L, 4).rotateZ(Math.PI / 2), ropeMat); r.position.copy(a).lerp(b, .5).setY(.75); r.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x); farm.add(r); return r; });
  // Holzstapel neben der Farm: 5 Stämme, dann +2
  const LOGS = [];
  const logGeo = new THREE.CylinderGeometry(.13, .14, 1.5, 8).rotateZ(Math.PI / 2);
  for (let i = 0; i < 7; i++) { const l = new THREE.Mesh(logGeo, MAT.darkwood || propMat('#6b4426')); l.castShadow = true; const row = i < 3 ? 0 : i < 5 ? 1 : 2, k = i < 3 ? i : i < 5 ? i - 3 : i - 5;
    l.userData.home = V(2.9, .2 + row * .25, -.6 + k * .3 + row * .15); farm.add(l); LOGS.push(l); }
  const farmLabel = label('🌾 Farm · @kaidann1122', V(), 'vidw');
  const woodLabel = label('🪵 5 / 12 wood', V(), 'vidw');

  // ---------------- Fallende Palme ----------------
  const palmG = new THREE.Group(); palmG.position.copy(PALM).setY(.1); scene.add(palmG);
  const palmM = mk('palm-detailed-straight', .95); palmG.add(palmM);
  const FALL_DIR = Math.atan2(FIRE.x - PALM.x, FIRE.z - PALM.z) + .9;
  const chips = Array.from({ length: 14 }, (_, i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(.07, .04, .1), propMat(i % 2 ? '#c99a62' : '#8a5a32')); m.userData.a = i * 2.4; m.userData.v = .9 + (i % 5) * .25; scene.add(m); return m; });
  const dust = new THREE.Mesh(new THREE.RingGeometry(.6, 1.1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f3e3c4', transparent: true, depthWrite: false })); scene.add(dust);

  // ---------------- Namensschilder über den Köpfen ----------------
  const tag = (txt, q) => { const o = label(txt, V(), 'vid' + (q ? ' q' : '')); o.visible = false; return o; };
  const T = { alex: tag('@alex.sam.g 🎣'), ali: tag('@ali_athar_2007_ 💧'), kai: tag('@kaidann1122 🌾'), c1: tag('@fiinn354 🪓'), c2: tag('@favyassin_ 🔨') };
  const nextLabel = label('🏠 Your house? Follow', V(NEXT.x, 4.2, NEXT.z), 'vidn');
  const nextRing = new THREE.Mesh(new THREE.TorusGeometry(1.9, .09, 8, 48).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#ffd166', emissive: '#ffb020', emissiveIntensity: 2.2 }));
  nextRing.position.set(NEXT.x, .25, NEXT.z); scene.add(nextRing);
  labelsList.forEach((l, i) => { l.element.className = 'label vidh'; });
  const kaiHouse = labelsList[R.kai];

  // Sprechblase (Brot-Traum)
  const bub = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
    x.fillStyle = 'rgba(255,248,232,.97)'; x.strokeStyle = 'rgba(60,35,15,.5)'; x.lineWidth = 4; x.beginPath(); x.roundRect(10, 10, 108, 84, 30); x.fill(); x.stroke();
    x.beginPath(); x.arc(44, 106, 8, 0, 7); x.fill(); x.stroke(); x.beginPath(); x.arc(30, 120, 5, 0, 7); x.fill();
    x.font = '56px "Apple Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('🍞', 64, 54);
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthWrite: false })); s.renderOrder = 5; scene.add(s); return s; })();

  // ---------------- Figuren je Zeit ----------------
  const face = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  const place = (a, p, yaw, list) => { a.fig.position.copy(p); a.fig.rotation.set(0, yaw, 0); a.pose(list); };
  const ALI_A = SPRING.clone().add(FIRE.clone().sub(SPRING).setY(0).normalize().multiplyScalar(2.5)), ALI_B = FIRE.clone().lerp(SPRING, .55).setY(GROUND).add(V(-.8, 0, .6));
  // Wasserstelle direkt vor Ali (die Quelle hinter den Felsen sieht man aus dieser Kamera nicht)
  const POND = (() => { const d = FIRE.clone().sub(SPRING).setY(0).normalize(), s = V(-d.z, 0, d.x); return ALI_A.clone().addScaledVector(s, -1.15).addScaledVector(d, -.35); })();
  const pondG = new THREE.Group(); scene.add(pondG);
  { POND.y = groundAt(POND);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(.72, .66, .05, 32), new THREE.MeshStandardMaterial({ color: '#3aa6d8', roughness: .12, metalness: .15, emissive: '#0d4a6b', emissiveIntensity: .35 }));
    water.position.copy(POND).add(V(0, .03, 0)); water.receiveShadow = true; pondG.add(water);
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#8f8a80', roughness: .9 });
    for (let i = 0; i < 11; i++) { const a = i / 11 * Math.PI * 2, st = new THREE.Mesh(new THREE.DodecahedronGeometry(.13 + (i % 3) * .03), stoneMat);
      st.position.copy(POND).add(V(Math.cos(a) * .8, .05, Math.sin(a) * .8)); st.scale.y = .6; st.rotation.y = i; st.castShadow = true; pondG.add(st); } }
  const ALICAM = (() => { const d = FIRE.clone().sub(SPRING).setY(0).normalize(), s = V(-d.z, 0, d.x); return ALI_A.clone().addScaledVector(s, -3.2).addScaledVector(d, 1.4); })();
  const KAI = FARM.clone().add(FIRE.clone().sub(FARM).setY(0).normalize().multiplyScalar(-1.1)).add(V(.4, 0, 0));
  const C2 = FIRE.clone().add(V(-2.6, 0, 2.4)).setY(GROUND);
  const C2_FACE = face(C2, FIRE.clone().add(V(-8, 0, 8)));
  const plankW = new THREE.Mesh(new THREE.BoxGeometry(.75, .07, .26), propMat('#c79a63')); plankW.castShadow = true; plankW.position.copy(C2).add(V(Math.sin(C2_FACE) * .32 + Math.cos(C2_FACE) * .42, .25, Math.cos(C2_FACE) * .32 - Math.sin(C2_FACE) * .42)); plankW.rotation.y = C2_FACE; scene.add(plankW);
  const crateW = mk('crate', .32); crateW.position.copy(plankW.position).setY(.12); scene.add(crateW); plankW.position.y = .42;
  const STAND = FIRE.clone().add(V(1.05, 0, .7)).setY(.44);
  const EAST = V(1, 0, -.35).normalize();
  const SHORE = EAST.clone().multiplyScalar(ISLAND_R * .7).setY(GROUND);
  const stump = mk('stump', .5); stump.position.copy(STAND).setY(.12); scene.add(stump);

  function figures(t) {
    // alex: sitzt am Stegende, holt bei 6.9 einen Fisch raus
    const pull = range(t, 6.6, 7.4);
    place(A.alex, DOCK_TIP, face(DOCK_TIP, DOCK_TIP.clone().add(DOCK_OUT)), pull > 0 && pull < 1 ? [['sit', 1.0, 1 - pull], ['pick-up', .2 + pull * .8, pull]] : t > 7.4 && t < 8.7 ? [['emote-yes', (t - 7.4) * 1.2, 1]] : [['sit', 1.0, 1]]);
    if (A.alex.fig.position.y) A.alex.fig.position.y = DECK - .02;
    rod.visible = t < 7.4 || t > 8.7;
    { const k = range(t, 6.7, 7.5); const base = DOCK_TIP.clone().addScaledVector(DOCK_OUT, 2.3);
      fish.position.copy(base.lerp(DOCK_TIP.clone().add(V(0, .9, 0)), smooth(k))); fish.position.y += Math.sin(k * Math.PI) * 1.4;
      fish.rotation.set(0, t * 3, Math.sin(t * 25) * .6); fish.visible = k > 0 && t < 8.8; if (t > 7.5) fish.position.copy(A.alex.fig.position).add(V(0, 1.15, 0)); }
    // ali: schöpft Wasser, trägt den Eimer Richtung Feuer
    if (t < 10.3) place(A.ali, ALI_A, face(ALI_A, POND), [['pick-up', Math.min(.33, (t - 8.6) * .45), 1]]);
    else { const k = range(t, 10.3, 14.5); place(A.ali, ALI_A.clone().lerp(ALI_B, k), face(ALI_A, ALI_B), k < 1 ? [['walk', t * 1.3, 1]] : [['idle', t, 1]]); }
    bucket.position.set(-.06, -.02, 0); bucket.scale.setScalar(1.25); bucketWater.visible = t > 9.4;
    // kaidann: hackt auf der Farm
    place(A.kai, KAI, face(KAI, FARM) + .4, [['interact-right', t * 1.1, 1]]);
    // Castaway 1: fällt die Palme
    place(A.c1, CHOP, face(CHOP, PALM), t < 31.4 ? [['attack-melee-right', Math.min(((t - 19.6) % .8 + .8) % .8, .41), 1]] : t < 33 ? [['emote-yes', (t - 31.4) * 1.1, 1]] : [['idle', t, 1]]);
    // Castaway 2: hämmert am eigenen Haus
    place(A.c2, C2, C2_FACE, [['interact-right', t * 1.2, 1]]);
    // Keeper: sitzt am Feuer, im Sturm steht er am Ufer und schaut nach Osten
    if (t < 33.4) { place(keeper, STAND, face(STAND, FIRE), [['sit', 1.0, 1]]); }
    else { const k = range(t, 33.4, 34.6); place(keeper, STAND.clone().setY(GROUND).lerp(SHORE, smooth(k * .0 + 1)), face(SHORE, SHORE.clone().add(EAST)), [['idle', t, 1]]); }
  }

  // ---------------- Kamera ----------------
  const CEN = plots.slice(0, residents.length).reduce((s, p) => s.add(V(p.x, 0, p.z)), FIRE.clone().setY(0)).multiplyScalar(1 / (residents.length + 1));
  const H0 = HOUSE(R.kai), H0o = H0.clone().normalize(), H0s = V(-H0o.z, 0, H0o.x);
  const HY = houseLabelY[R.kai];
  const at = (p, dir, dist, side, h) => p.clone().addScaledVector(dir, dist).addScaledVector(V(-dir.z, 0, dir.x), side).add(V(0, h, 0));
  const fromCam = p => p.clone().setY(0).normalize();
  const SHOTS = [
    // A Hook: dicht am Namensschild, Rückfahrt über die ganze Insel
    { a: 0, b: 4.4, cut: true, f: t => { const k = smooth(range(t, .35, 4.35));
        const p0 = at(H0, H0o.clone().negate(), 5.5, 1.2, HY + .5), p1 = CEN.clone().addScaledVector(H0o, 31).addScaledVector(H0s, 9).add(V(0, 33, 0));
        const k2 = smooth(range(t, .9, 4.35)), ky = Math.sqrt(k2); const pos = p0.clone().lerp(p1, k2); pos.y = p0.y + (p1.y - p0.y) * ky;
        return [pos, H0.clone().setY(HY + .5).lerp(CEN, k2)]; } },
    // B alex am Steg
    { a: 4.4, b: 8.6, cut: true, f: t => { const k = smooth(range(t, 4.4, 8.6)); const o = DOCK_DIR; return [DOCK_TIP.clone().addScaledVector(DOCK_OUT, 4.8 - .5 * k).addScaledVector(o, 2.0 - .6 * k).add(V(0, 1.7, 0)), DOCK_TIP.clone().addScaledVector(DOCK_OUT, .3).add(V(0, .95, 0))]; } },
    // C ali an der Quelle
    { a: 8.6, b: 13.3, cut: true, f: t => { const k = smooth(range(t, 8.6, 13.3)); const p = A.ali.fig.position; const d = fromCam(FIRE.clone().sub(SPRING)), s = V(-d.z, 0, d.x); return [p.clone().addScaledVector(s, -4.3 + .3 * k).addScaledVector(d, 1.6).add(V(0, 1.8, 0)), p.clone().add(V(0, .6, 0))]; } },
    // D kaidann + Farm entsteht
    { a: 13.3, b: 19.45, cut: true, f: t => { const k = smooth(range(t, 13.3, 19.4)); const d = fromCam(FARM.clone().sub(FIRE)).negate(); return [at(FARM, d, 6.4 - 1.2 * k, -2.0 + 3.0 * k, 4.8 - 1.4 * k), FARM.clone().add(V(0, .6, 0))]; } },
    // E1 Castaway 1 im Wald
    { a: 19.45, b: 22.55, cut: true, f: t => { const k = smooth(range(t, 19.45, 22.55)); const d = fromCam(CHOP.clone().sub(PALM)); const y = face(CHOP, PALM), fw = V(Math.sin(y), 0, Math.cos(y)), rt = V(fw.z, 0, -fw.x); return [CHOP.clone().addScaledVector(fw, 3.1 - .2 * k).addScaledVector(rt, 2.25 + .3 * k).add(V(0, 1.5, 0)), CHOP.clone().addScaledVector(fw, .3).addScaledVector(rt, .3).add(V(0, .7, 0))]; } },
    // E2 Castaway 2 am Haus
    { a: 22.55, b: 26.1, cut: true, f: t => { const k = smooth(range(t, 22.55, 26.1)); const d = V(Math.sin(C2_FACE), 0, Math.cos(C2_FACE)); return [at(C2, d, 4.4 - .4 * k, -1.2 + .6 * k, 1.9), C2.clone().add(V(0, .6, 0))]; } },
    // F1 Holz: Farm + Stapel 5/12
    { a: 26.1, b: 30.1, cut: true, f: t => { const k = smooth(range(t, 26.1, 30.1)); const pile = V(2.9, 0, 0).applyAxisAngle(UP, farm.rotation.y).add(FARM); const d = fromCam(pile.clone().sub(FIRE)); return [at(pile, d, 4.6 - .8 * k, 2.5 - 1.5 * k, 2.6), pile.clone().lerp(FARM, .35).add(V(0, .5, 0))]; } },
    // F2 die Palme fällt
    { a: 30.1, b: 33.2, cut: true, f: t => { const k = smooth(range(t, 30.1, 33.2)); const side = V(Math.sin(FALL_DIR + Math.PI / 2), 0, Math.cos(FALL_DIR + Math.PI / 2)); const fd = V(Math.sin(FALL_DIR), 0, Math.cos(FALL_DIR)); return [PALM.clone().addScaledVector(side, 11 - 1.5 * k).addScaledVector(fd, 2.2).add(V(0, 3.2, 0)), PALM.clone().addScaledVector(fd, 1.6 + .6 * k).add(V(0, 2.2 - 1.2 * k, 0))]; } },
    // G Sturm: hinter dem Keeper aufs Meer nach Osten
    { a: 33.2, b: 37.2, cut: true, f: t => { const k = smooth(range(t, 33.2, 37.2)); return [SHORE.clone().addScaledVector(EAST, -6.8 + 1.0 * k).add(V(0, 2.6, 0)).add(V(-EAST.z, 0, EAST.x).multiplyScalar(.35)), SHORE.clone().addScaledVector(EAST, 10).setY(1.2 + .8 * k)]; } },
    // H CTA: vom Feuer hoch über die Insel, freier Bauplatz leuchtet
    { a: 37.2, b: 43.6, cut: true, f: t => { const k = smooth(range(t, 37.2, 42.8));
        const n = V(NEXT.x, 0, NEXT.z), o = n.clone().sub(CEN).setY(0).normalize(), sd = V(-o.z, 0, o.x);
        const p0 = n.clone().addScaledVector(o, 9).addScaledVector(sd, 2).add(V(0, 6, 0)), p1 = n.clone().addScaledVector(o, 17).addScaledVector(sd, -3).add(V(0, 24, 0));
        const pos = p0.lerp(p1, k); pos.y = 6 + (24 - 6) * Math.sqrt(k); return [pos, n.clone().add(V(0, .8, 0)).lerp(CEN, k * .5)]; } },
  ];
  function cam(t) {
    const s = SHOTS.find(s => t >= s.a && t < s.b) || SHOTS[SHOTS.length - 1];
    const [p, q] = s.f(Math.min(t, s.b));
    camera.position.copy(p); camera.lookAt(q);
    const fov = 40; if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    return q;
  }

  // ---------------- Licht/Wetter ----------------
  const ENV = [[0, 'golden', 'sun'], [32.6, 'golden', 'sun'], [33.6, 'dusk', 'rain'], [37.0, 'dusk', 'rain'], [39.0, 'dusk', 'clouds']];
  function envAt(t) {
    let i = 0; while (i < ENV.length - 1 && t >= ENV[i + 1][0]) i++;
    const a = ENV[i], b = ENV[Math.min(i + 1, ENV.length - 1)];
    env(a[1], b[1], b === a ? 0 : smooth((t - a[0]) / (b[0] - a[0])), a[2], b[2]);
  }

  const focus = V();
  const show = (o, on, p) => { o.visible = on; if (p) o.position.copy(p); };
  const pop = (o, t0, t) => { const k = range(t, t0, t0 + .35); o.element.style.transform = `scale(${Math.max(.001, backOut(k))})`; o.element.style.transformOrigin = 'center bottom'; };
  return {
    focus,
    update(t) {
      envAt(t);
      setFire(.95 + Math.sin(t * 13) * .05);
      figures(t);
      // Häuser stehen schon, Namen an den Häusern: Hook + Schluss
      for (let i = 0; i < labelsList.length; i++) { setHouse(i, null); labelsList[i].visible = (t < 4.4 && t > .15) || t > 37.6; }
      kaiHouse.element.className = t < 1.9 ? 'label vid' : 'label vidh';
      // Namensschilder über den Köpfen
      const head = a => a.fig.position.clone().add(V(0, 1.3, 0));
      show(T.alex, t > 4.7 && t < 8.6, A.alex.fig.position.clone().add(V(0, 1.0, 0))); pop(T.alex, 4.7, t);
      show(T.ali, t > 8.9 && t < 10.85, head(A.ali)); pop(T.ali, 8.9, t);
      show(T.kai, t > 13.5 && t < 19.45, head(A.kai)); pop(T.kai, 13.5, t);
      show(T.c1, t > 19.7 && t < 22.55, head(A.c1)); pop(T.c1, 19.7, t);
      show(T.c2, t > 22.8 && t < 26.1, head(A.c2)); pop(T.c2, 22.8, t);
      // Farm: Pflöcke + Seil + Sprossen tauchen auf (13.6–15.2), Schild 15.6
      stakes.forEach((s, i) => { const k = backOut(range(t, 13.7 + i * .2, 14.05 + i * .2)); s.scale.set(1, Math.max(.001, k), 1); s.position.y = .45 * Math.max(.001, k); });
      ropes.forEach((r, i) => { r.visible = t > 14.6 + i * .15; });
      sprouts.forEach((s, i) => { const k = backOut(range(t, 15.0 + i * .04, 15.35 + i * .04)); s.scale.setScalar(Math.max(.001, k)); });
      rows.forEach((r, i) => { r.scale.x = Math.max(.001, smooth(range(t, 13.5 + i * .12, 14.1 + i * .12))); });
      const fp = FARM.clone().add(V(0, 1.5, 1.2));
      show(farmLabel, false, fp); T.kai.element.textContent = '@kaidann1122 🌾'; pop(farmLabel, 15.6, t);
      // Holz: 5 Stämme liegen, nach dem Fall fliegen 2 dazu
      LOGS.forEach((l, i) => { const w = l.userData.home.clone(); if (i >= 5) { const k = range(t, 32.0 + (i - 5) * .35, 32.5 + (i - 5) * .35); w.y += Math.sin(k * Math.PI) * 1.2 + (1 - k) * 2.5; w.x += (1 - k) * 1.5; l.visible = k > 0; } else l.visible = true; l.position.copy(w); l.rotation.y = .05 * i; });
      const pile = V(2.4, 1.1, 0).applyAxisAngle(UP, farm.rotation.y).add(FARM);
      woodLabel.element.textContent = t < 32.4 ? '🪵 5 / 12 wood for the farm' : t < 32.75 ? '🪵 6 / 12 wood' : '🪵 7 / 12 wood';
      show(woodLabel, t > 26.6 && t < 30.1 || t > 32.2 && t < 33.2, t < 30.1 ? pile : PALM.clone().add(V(Math.sin(FALL_DIR) * 2.2, 1.9, Math.cos(FALL_DIR) * 2.2))); pop(woodLabel, t < 30.1 ? 26.6 : 32.2, t);
      // Palme: wackelt bei den Schlägen, fällt bei 31.3
      const fall = range(t, 31.3, 32.25), shake = t > 30.3 && t < 31.3 ? Math.sin(t * 40) * .025 : 0;
      palmG.rotation.set(0, FALL_DIR, 0); palmM.rotation.set(Math.pow(fall, 2.2) * 1.45 + shake, 0, 0);
      if (fall >= 1) palmM.rotation.x = 1.45 + Math.sin(range(t, 32.25, 32.7) * Math.PI) * .08;
      chips.forEach((c, i) => { const ph = ((t - 30.4) * 1.8 + i * .13) % 1, on = t > 30.4 && t < 31.6; const a = c.userData.a; c.position.copy(PALM).add(V(Math.cos(a) * ph * .9, .7 + Math.sin(ph * Math.PI) * .6 * c.userData.v, Math.sin(a) * ph * .9)); c.rotation.set(t * 9 + a, t * 7, 0); c.visible = on; });
      { const k = range(t, 32.2, 33.0); dust.position.copy(PALM).add(V(Math.sin(FALL_DIR) * 3.2, .2, Math.cos(FALL_DIR) * 3.2)); dust.scale.setScalar(1 + k * 3.5); dust.material.opacity = (1 - k) * .85; dust.visible = k > 0 && k < 1; }
      // Brot-Traum über ali
      { const k = range(t, 10.9, 11.3) * (1 - range(t, 12.9, 13.2)); bub.position.copy(A.ali.fig.position).add(V(0, 1.55, 0)); bub.scale.setScalar(.95 * Math.max(.001, backOut(k))); bub.visible = k > 0 && t < 13.3; }
      // freier Bauplatz
      const nk = range(t, 38.4, 38.8);
      show(nextLabel, t > 38.4); pop(nextLabel, 38.4, t);
      nextRing.visible = t > 37.2; nextRing.material.emissiveIntensity = 1.6 + Math.sin(t * 4) * .6; nextRing.scale.setScalar(1 + Math.sin(t * 3) * .04);
      focus.copy(cam(t)); focus.y = 0; if (focus.length() > 60) focus.setLength(60);
    },
  };
}
