// Folge 1 "Day one": feste Zeitleiste, eine durchgehende Kamerafahrt. update(t) ist deterministisch (t in Sekunden).
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ZONES, ISL_S, ISLAND_R } from './layout.js';

const clamp01 = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const range = (t, a, b) => clamp01((t - a) / (b - a));
const backOut = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const bounce = x => { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + .75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + .9375; return n * (x -= 2.625 / d) * x + .984375; };

export async function setup(ctx) {
  const { THREE, scene, camera, models, kenneyMat, MAT, fire, fireLight, plots, houseInfo, setHouse, labelsList, life, env, setFire, loader } = ctx;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const ISL_ROT = .3;
  const isl = (x, y, z) => V(x, y, z).applyAxisAngle(V(0, 1, 0), ISL_ROT);   // Insel-lokal -> Welt
  const mk = (name, s = 1, mat) => { const m = new THREE.Mesh(models[name].geo, mat || models[name].mat || kenneyMat); m.scale.setScalar(s); m.castShadow = m.receiveShadow = true; return m; };

  // ---------------- Orte ----------------
  const BEACH = isl(ZONES.beach[0], 0, ZONES.beach[1]);                          // hier landet das Floß
  const OUT = V(BEACH.x, 0, BEACH.z).normalize();          // vom Strand aufs Meer
  const SIDE = V(-OUT.z, 0, OUT.x);
  const FIRE = fire.position.clone();
  const HOUSE = V(plots[0].x, 0, plots[0].z);
  const FAR = V(150, 0, -104);                             // die zweite Insel (Cliffhanger)
  const FAR_DIR = FAR.clone().normalize();
  const LOOK = V(FAR_DIR.x * 6.2 * ISL_S, 0, FAR_DIR.z * 6.2 * ISL_S);     // Stelle am Ufer, von der er rüberschaut

  // ---------------- Floß ----------------
  const raft = new THREE.Group();
  raft.add(mk('platform-planks', 1.05));
  const barrel = mk('barrel', .34); barrel.position.set(.55, .38, -.85); raft.add(barrel);
  const crate = mk('crate', .3); crate.position.set(-.55, .38, -.95); crate.rotation.y = .5; raft.add(crate);
  const mast = mk('mast', .26); mast.position.set(0, .38, -.5); mast.rotation.set(.12, .4, -.18); raft.add(mast);
  const post = mk('lanternPost', .7); post.position.set(.65, .38, .95); raft.add(post);
  const glow = mk('lanternGlow', .7); glow.position.copy(post.position); raft.add(glow);
  const raftLight = new THREE.PointLight('#ffad5c', 0, 14, 1.6); raftLight.position.set(.65, 1.5, .95); raft.add(raftLight);
  scene.add(raft);
  const raftYaw = Math.atan2(-OUT.x, -OUT.z);
  const RAFT_END = 9.3;
  function raftAt(t) {
    const k = clamp01(t / RAFT_END);
    const d = 46 * Math.pow(1 - k, 1.7);
    const p = BEACH.clone().addScaledVector(OUT, d + .4).addScaledVector(SIDE, Math.sin(k * 2.2) * 3 * (1 - k));
    const land = range(t, 8.7, RAFT_END);
    p.y = -.22 + Math.sin(t * 1.4) * .06 * (1 - land) + land * .12;
    return p;
  }

  // ---------------- Wrack: sinkt hinter dem Floß ----------------
  const wreck = life.wreck;
  const WRECK = BEACH.clone().addScaledVector(OUT, 95).addScaledVector(SIDE, -16);
  wreck.position.copy(WRECK); wreck.scale.setScalar(1.6);

  // ---------------- Treibgut ----------------
  const debris = [];
  for (let i = 0; i < 7; i++) {
    const m = mk(i % 3 ? 'platform-planks' : 'barrel', i % 3 ? .35 : .3);
    m.userData.o = BEACH.clone().addScaledVector(OUT, 30 + i * 6.5).addScaledVector(SIDE, (i % 2 ? 1 : -1) * (2.5 + i * .7));
    m.userData.ph = i * 1.9; scene.add(m); debris.push(m);
  }
  // Brett, das in der Lagune antreibt (Wunsch-Szene)
  const plank = mk('platform-planks', .5); scene.add(plank);

  // ---------------- Die zweite Insel + ihr Licht ----------------
  const farIsl = new THREE.Group();
  farIsl.add(mk('patch-sand-foliage', 2.6));
  const fr = mk('rocks-sand-b', 1.8); fr.position.set(2, 0, -2); farIsl.add(fr);
  const fp = mk('palm-detailed-bend', 1.6); fp.position.set(-3, .2, 1); farIsl.add(fp);
  farIsl.position.set(FAR.x, -.3, FAR.z); scene.add(farIsl);
  for (const g of life.far || []) g.visible = false;
  const farGlowMat = new THREE.SpriteMaterial({ map: glowTex(THREE), color: '#ffb060', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const farGlow = new THREE.Sprite(farGlowMat); farGlow.position.set(FAR.x - 1, 2.2, FAR.z + 1); farGlow.scale.setScalar(16); scene.add(farGlow);

  // ---------------- Fische springen am Riff ----------------
  const fishMat = new THREE.MeshStandardMaterial({ color: '#f0a040', roughness: .4, metalness: .2 });
  const fishGeo = new THREE.SphereGeometry(.22, 10, 8).scale(1.6, .6, .55);
  const tailGeo = new THREE.ConeGeometry(.16, .3, 4).rotateZ(Math.PI / 2).translate(-.42, 0, 0);
  const DD = isl(ZONES.dock[0], 0, ZONES.dock[1]).normalize(), DS = V(-DD.z, 0, DD.x);
  const fishes = [[14.5, -1.8, 0], [16.5, 1.6, .45], [13.2, .6, .8], [18, -.4, .25]].map(([r, sd, ph]) => {
    const g = new THREE.Group(); g.add(new THREE.Mesh(fishGeo, fishMat), new THREE.Mesh(tailGeo, fishMat));
    g.userData = { base: DD.clone().multiplyScalar(r).addScaledVector(DS, sd), ph }; scene.add(g); return g; });
  const fishSplash = fishes.map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(.2, .32, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false })); scene.add(m); return m; });

  // ---------------- Feuer ----------------
  const [logs, flame, stones] = fire.children;
  flame.material = flame.material.clone(); flame.material.emissiveIntensity = 1.1; flame.material.color.set('#ff9a3c');
  const sparks = [];
  const sparkMat = new THREE.SpriteMaterial({ map: glowTex(THREE), color: '#ffb35a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  for (let i = 0; i < 26; i++) { const s = new THREE.Sprite(sparkMat.clone()); s.scale.setScalar(.12); s.userData.ph = i / 26; s.userData.a = i * 2.39; scene.add(s); sparks.push(s); }
  const fireGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(THREE), color: '#ff8a3d', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  fireGlow.position.copy(FIRE).add(V(0, .7, 0)); fireGlow.scale.setScalar(3.2); scene.add(fireGlow);
  const woodPile = [];
  for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.CylinderGeometry(.07, .08, .9, 6).rotateZ(Math.PI / 2), MAT.darkwood); l.castShadow = true; scene.add(l); woodPile.push(l); }

  // ---------------- Der Keeper ----------------
  const gltf = await loader.loadAsync('assets/chars/character-male-b.glb');
  const keeper = cloneSkinned(gltf.scene);
  keeper.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const box = new THREE.Box3().setFromObject(keeper); const kH = box.max.y - box.min.y;
  keeper.scale.setScalar(1.2 / kH);
  scene.add(keeper);
  const mixer = new THREE.AnimationMixer(keeper);
  const acts = {};
  for (const c of gltf.animations) { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); acts[c.name] = a; }
  function pose(list) {   // list: [[name, time, weight], ...]
    for (const a of Object.values(acts)) a.setEffectiveWeight(0);
    for (const [n, tt, w] of list) { const a = acts[n]; a.setEffectiveWeight(w); a.time = tt % a.getClip().duration; }
    mixer.update(0);
  }
  const STAND = FIRE.clone().add(V(1.15, 0, .75));          // neben dem Feuer
  const STEP_OFF = BEACH.clone().addScaledVector(OUT, -1.3); // erster Schritt auf Sand
  const GROUND = .14;
  const faceTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
  function walkPath(t, a, b, t0, t1) { const k = smooth(range(t, t0, t1)); return a.clone().lerp(b, k); }

  function updateKeeper(t) {
    if (t < 9.9) {                       // sitzt auf dem Floß
      raft.updateMatrixWorld();
      keeper.position.set(-.15, .36, .15).applyMatrix4(raft.matrixWorld);
      keeper.rotation.set(0, raftYaw + Math.PI + .5, 0);
      pose([['sit', 0, 1]]);
      return;
    }
    let p, yaw, anim;
    if (t < 13.3) {                       // steigt ab, läuft zum Feuerplatz
      const a = t < 10.7 ? raftAt(9.9).setY(GROUND) : STEP_OFF;
      p = t < 10.7 ? walkPath(t, raftAt(9.9), STEP_OFF, 9.9, 10.7) : walkPath(t, STEP_OFF, STAND, 10.7, 13.3);
      yaw = faceTo(t < 10.7 ? raftAt(9.9) : STEP_OFF, t < 10.7 ? STEP_OFF : STAND);
      const s = range(t, 9.9, 10.3);
      anim = [['sit', 0, 1 - s], ['walk', t * 1.4, s]];
      if (t > 12.9) { const e = range(t, 12.9, 13.3); anim = [['walk', t, 1 - e], ['idle', t, e]]; }
      p.y = GROUND;
    } else if (t < 16.4) {                // schichtet Holz
      p = STAND.clone().setY(GROUND); yaw = faceTo(STAND, FIRE);
      const e = range(t, 13.3, 13.6);
      anim = [['idle', t, 1 - e], [t < 14.9 ? 'pick-up' : 'interact-right', (t - 13.3) * 1.1, e]];
    } else if (t < 33.4) {                // schaut ins Feuer
      p = STAND.clone().setY(GROUND); yaw = faceTo(STAND, FIRE) + .3;
      const e = range(t, 16.4, 16.8);
      anim = [['interact-right', (t - 13.3) * 1.1, 1 - e], ['idle', t, e]];
    } else {                              // geht ans Ufer, schaut zur zweiten Insel
      p = walkPath(t, STAND, LOOK, 33.4, 36.2).setY(GROUND);
      const w = range(t, 33.4, 33.8) * (1 - range(t, 35.8, 36.3));
      yaw = t < 36 ? faceTo(STAND, LOOK) : faceTo(LOOK, FAR) ;
      if (t > 35.6) yaw = faceTo(STAND, LOOK) + (faceTo(LOOK, FAR) - faceTo(STAND, LOOK)) * smooth(range(t, 35.6, 36.6));
      anim = [['idle', t, 1 - w], ['walk', t, w]];
    }
    keeper.position.copy(p); keeper.rotation.set(0, yaw, 0); pose(anim);
  }

  // ---------------- Haus ----------------
  const H_T = 24.0;   // Stelzen schlagen ein
  const label = labelsList[0];
  label.visible = false;
  const splashRing = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
  splashRing.position.set(HOUSE.x, .25, HOUSE.z); scene.add(splashRing);

  // ---------------- Kamera: Einstellungen ----------------
  const R = t => raftAt(t);
  const SHOTS = [
    { a: 0, b: 4.2, f: t => { const r = R(t); return [r.clone().addScaledVector(OUT, -6.8).addScaledVector(SIDE, 3.2 - t * .3).add(V(0, 2.6 + t * .15, 0)), r.clone().add(V(0, .7, 0))]; } },
    { a: 3.4, b: 7.6, f: t => { const r = R(t), k = smooth(range(t, 3.4, 7.6)); return [r.clone().addScaledVector(OUT, -9 - 6 * k).addScaledVector(SIDE, 4 + 4 * k).add(V(0, 3.5 + 4 * k, 0)), r.clone().lerp(WRECK, .12 + .06 * k).add(V(0, .5, 0))]; } },
    { a: 7.2, b: 10.4, f: t => { const k = smooth(range(t, 7.2, 10.4)); const c = BEACH.clone().addScaledVector(OUT, 6.5 - 2 * k).addScaledVector(SIDE, -10 + 1.5 * k).add(V(0, 4.2, 0)); return [c, R(Math.min(t, RAFT_END)).add(V(0, .6, 0))]; } },
    { a: 9.9, b: 10.6, f: t => { const k = smooth(range(t, 9.9, 10.6)); return [BEACH.clone().addScaledVector(OUT, 5 + k).addScaledVector(SIDE, -5).add(V(0, 3.5 + k, 0)), keeper.position.clone().add(V(0, .7, 0))]; } },
    // Drei Orte, drei Schnitte: Wasser, Holz, Fisch (Satz: "A spring. Palms for wood. Fish by the reef.")
    { a: 10.6, b: 11.65, cut: true, f: t => zoneShot('spring', t, 10.6, 8.5, 4.2, 1.2) },
    { a: 11.65, b: 12.75, cut: true, f: t => zoneShot('forest', t, 11.65, 13, 6.5, 2.2) },
    { a: 12.75, b: 13.95, cut: true, f: t => { const k = smooth(range(t, 12.75, 13.95)); const d = isl(ZONES.dock[0], 0, ZONES.dock[1]).normalize(), sd = V(-d.z, 0, d.x); return [d.clone().multiplyScalar(9 + 2 * k).addScaledVector(sd, 2.5 - 2 * k).add(V(0, 4.5, 0)), d.clone().multiplyScalar(17).add(V(0, -.3, 0))]; } },
    { a: 13.95, b: 17.6, f: t => fireShot(t) },
    { a: 17.3, b: 22.6, f: t => { const k = smooth(range(t, 17.3, 22.6)); const d = V(-.45, 0, 1).normalize(); return [FIRE.clone().addScaledVector(d, 4.2 + 30 * k).addScaledVector(V(-d.z, 0, d.x), .8 * (1 - k)).add(V(0, 1.6 + 52 * k, 0)), FIRE.clone().add(V(0, .6 * (1 - k), 0))]; } },
    { a: 22.2, b: 29.9, f: t => { const k = smooth(range(t, 22.2, 29.9)); const o = HOUSE.clone().normalize(), s = V(-o.z, 0, o.x); return [HOUSE.clone().addScaledVector(o, 15 - 2.5 * k).addScaledVector(s, 6 - 2 * k).add(V(0, 7.5 - 2 * k, 0)), HOUSE.clone().lerp(V(0, 0, 0), .2 * k).add(V(0, 1.4, 0))]; } },
    { a: 29.5, b: 33.6, until: 33.6, f: t => { const k = smooth(range(t, 29.5, 34.4)); const L = lagoon(); const s = V(-L.dir.z, 0, L.dir.x); return [L.p.clone().addScaledVector(L.dir, 9).addScaledVector(s, -6 + 8 * k).add(V(0, 2.2, 0)), L.p.clone().addScaledVector(s, -1 + 3 * k).add(V(0, .3, 0))]; } },
    { a: 33.6, b: 41.5, cut: true, f: t => {
        const back = FAR_DIR.clone().negate(), s = V(-FAR_DIR.z, 0, FAR_DIR.x);
        const start = STAND.clone().addScaledVector(back, 2.6).addScaledVector(s, .8).add(V(0, 1.9, 0));
        const end = LOOK.clone().addScaledVector(back, 6.2 - 1.2 * smooth(range(t, 37.5, 41))).addScaledVector(s, .7).add(V(0, 2.2, 0));
        const pos = start.lerp(end, smooth(range(t, 33.6, 37.6)));
        const t1 = keeper.position.clone().add(V(0, .8, 0)), t2 = LOOK.clone().addScaledVector(FAR_DIR, 90).setY(-4);
        return [pos, t1.lerp(t2, smooth(range(t, 35.4, 38.2)))]; } },
  ];
  function zoneShot(k, t, a, dist, h, side) {   // langsame Fahrt von außen auf einen Ort
    const Zw = isl(ZONES[k][0], 0, ZONES[k][1]), d = Zw.clone().normalize(), sd = V(-d.z, 0, d.x), u = smooth(range(t, a, a + 1.2));
    return [Zw.clone().addScaledVector(d, dist - 1.5 * u).addScaledVector(sd, side * (1 - u * .6)).add(V(0, h - .5 * u, 0)), Zw.clone().add(V(0, .8, 0))];
  }
  function fireShot(t) { const k = smooth(range(t, 14.0, 17.6)); const d = V(-.45, 0, 1).normalize(); return [FIRE.clone().addScaledVector(d, 5.6 - 1.4 * k).addScaledVector(V(-d.z, 0, d.x), .8).add(V(0, 2.0 - .4 * k, 0)), FIRE.clone().lerp(STAND, .45).add(V(0, .7, 0))]; }
  function lagoon() { const o = HOUSE.clone().normalize(), s = V(-o.z, 0, o.x); return { p: HOUSE.clone().addScaledVector(s, -9).addScaledVector(o, 2), dir: o }; }
  const BL = .9;
  function cam(t) {
    const pos = V(0, 0, 0), tgt = V(0, 0, 0); let W = 0; const q = new THREE.Quaternion(); let qW = 0; const M = new THREE.Matrix4(), qs = new THREE.Quaternion();
    const cutShot = SHOTS.find(s => s.cut && t >= s.a && t <= s.b);
    if (cutShot) { const [p, q2] = cutShot.f(t); camera.position.copy(p); camera.lookAt(q2); const fov = 38 - 16 * smooth(range(t, 38.2, 41)); if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); } return q2; }
    for (const s of SHOTS) {
      const w = Math.min(smooth((t - s.a) / BL + 1) , smooth((s.b - t) / BL + 1));
      if (t < s.a - BL || t > s.b + BL || w <= 0 || (s.cut && (t < s.a || t > s.b))) continue;
      const [p, q2] = s.f(Math.max(s.a, Math.min(s.b, t)));
      pos.addScaledVector(p, w); tgt.addScaledVector(q2, w); W += w;
      M.lookAt(p, q2, V(0, 1, 0)); qs.setFromRotationMatrix(M);
      if (qW === 0) q.copy(qs); else q.slerp(qs, w / (qW + w)); qW += w;
    }
    pos.divideScalar(W); tgt.divideScalar(W);
    if (pos.y < .8) pos.y = .8;
    camera.position.copy(pos); camera.lookAt(tgt);
    const fov = 38 - 16 * smooth(range(t, 38.2, 41));
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    return tgt;
  }

  // ---------------- Licht/Wetter-Zeitleiste ----------------
  const ENV = [[0, 'moon', 'sun'], [6.4, 'moon', 'sun'], [8.6, 'golden', 'sun'], [13.0, 'golden', 'sun'], [15.4, 'dusk', 'sun'], [18.2, 'moon', 'sun'], [32.8, 'moon', 'sun'], [36.5, 'moon', 'clouds']];
  function envAt(t) {
    let i = 0; while (i < ENV.length - 1 && t >= ENV[i + 1][0]) i++;
    const A = ENV[i], B = ENV[Math.min(i + 1, ENV.length - 1)];
    const s = B === A ? 0 : smooth((t - A[0]) / (B[0] - A[0]));
    env(A[1], B[1], s, A[2], B[2]);
  }

  const focus = V();
  return {
    focus,
    update(t) {
      envAt(t);
      // Floß
      const rp = raftAt(Math.min(t, RAFT_END));
      raft.position.copy(rp);
      const land = range(t, 8.7, RAFT_END);
      raft.rotation.set(Math.sin(t * 1.1) * .04 * (1 - land) + land * .05, raftYaw + Math.sin(t * .5) * .05, Math.sin(t * 1.3 + 1) * .05 * (1 - land) - land * .04);
      const night = t < 8 ? 1 : t > 16 ? 1 : 0;
      glow.visible = true;
      raftLight.intensity = (t < 8.5 ? 6 : t > 16 ? 2.5 : 0) * (.85 + Math.sin(t * 9) * .1 + Math.sin(t * 23) * .05);
      MAT.glow.emissiveIntensity = Math.max(MAT.glow.emissiveIntensity, night * 2);
      // Wrack sinkt
      const sk = smooth(range(t, 2.5, 9.5));
      wreck.position.set(WRECK.x, -1.6 - sk * 7, WRECK.z);
      wreck.rotation.set(.12 + sk * .35, 2.2, -.22 - sk * .25);
      // Treibgut
      for (const d of debris) { d.position.copy(d.userData.o).add(V(Math.sin(t * .3 + d.userData.ph) * .6, -.12 + Math.sin(t * 1.2 + d.userData.ph) * .05, 0)); d.rotation.set(Math.sin(t + d.userData.ph) * .08, d.userData.ph, 0); d.visible = t < 12; }
      // Feuer: Holz (14.0+), Flamme (15.9+)
      woodPile.forEach((l, i) => { const k = backOut(range(t, 13.9 + i * .45, 14.3 + i * .45)); l.position.copy(FIRE).add(V(0, .12 + i * .08, 0)); l.rotation.y = i * 1.05; l.scale.setScalar(Math.max(.001, k)); l.visible = k > 0; });
      logs.visible = t > 15.3; stones.visible = true;
      const ig = range(t, 15.9, 16.6);
      const fl = Math.max(.001, backOut(ig));
      flame.scale.set(fl * (1 + Math.sin(t * 17) * .08), fl * (1 + Math.sin(t * 11) * .18 + Math.sin(t * 6.3) * .1), fl);
      flame.visible = ig > 0;
      setFire(ig * (.88 + Math.sin(t * 13) * .08 + Math.sin(t * 29) * .04));
      fireLight.intensity = 9 * ig * (.88 + Math.sin(t * 13) * .08);
      fireGlow.material.opacity = ig * .55; fireGlow.scale.setScalar(3 + Math.sin(t * 7) * .2);
      sparks.forEach(s => { const ph = (t * .55 + s.userData.ph) % 1; s.position.copy(FIRE).add(V(Math.cos(s.userData.a + t) * .25 * ph, .6 + ph * 3.2, Math.sin(s.userData.a + t) * .25 * ph)); s.material.opacity = ig * (1 - ph) * .9; s.visible = ig > 0; });
      // Fische: Sprungbogen alle 1,1 s, versetzt
      fishes.forEach((f, i) => {
        const c = ((t / 1.1) + f.userData.ph) % 1, up = c < .5, k = c / .5;
        const pos = f.userData.base.clone().addScaledVector(DS, (k - .5) * 1.2);
        pos.y = up ? Math.sin(k * Math.PI) * 1.1 - .2 : -1; f.position.copy(pos);
        f.rotation.set(0, Math.atan2(DS.x, DS.z) - Math.PI / 2, -Math.cos(k * Math.PI) * .9); f.visible = up && t > 11 && t < 16;
        const sp = fishSplash[i], s2 = up ? 0 : (c - .5) / .5; sp.position.copy(f.userData.base).addScaledVector(DS, .6).setY(.05);
        sp.scale.setScalar(1 + s2 * 3); sp.material.opacity = (1 - s2) * .8; sp.visible = !up && t > 11 && t < 16;
      });
      // Keeper
      updateKeeper(t);
      // Haus
      const hs = t - H_T;
      setHouse(0, hs < -0.2 ? -1 : hs > 3 ? null : hs + .2);
      const sp = range(t, H_T + .25, H_T + 1.35);
      splashRing.visible = sp > 0 && sp < 1; splashRing.scale.setScalar(1 + sp * 2.4); splashRing.material.opacity = 1 - sp;
      const lk = range(t, 27.6, 28.1);
      label.visible = lk > 0;
      label.element.classList.add('hit');
      label.element.style.transform = `scale(${Math.max(.001, backOut(lk))})`;
      label.element.style.transformOrigin = 'center bottom';
      // Brett treibt in die Lagune
      const L = lagoon(); const pk = smooth(range(t, 28.5, 34.5));
      plank.position.copy(L.p).addScaledVector(L.dir, 14 - 10 * pk).add(V(0, -.12 + Math.sin(t * 1.3) * .04, 0)); plank.rotation.set(Math.sin(t) * .05, 1.1 + pk * .3, 0);
      plank.visible = t > 26;
      // Licht auf der zweiten Insel antwortet
      const fg = range(t, 37.6, 38.3) * (.75 + Math.sin(t * 5) * .15 + Math.sin(t * 13) * .1);
      farGlow.material.opacity = fg; farGlow.visible = fg > 0;
      farIsl.visible = t > 30;
      // Kamera
      focus.copy(cam(t));
      focus.y = 0;
      if (focus.length() > 60) focus.setLength(60);
    },
  };
}

function glowTex(THREE) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.3, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
