// Leben auf der Insel: Bewohner als kleine Figuren bei ihrer Arbeit, das Boot,
// die Expedition auf See und die Flöße der Wartenden. Wird NACH dem ersten Bild geladen (schneller Start).
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ZONES, FOREST, ISLAND_R } from './layout.js';

const CHARS = ['male-a', 'female-a', 'male-b', 'female-b', 'male-c', 'female-c'];
const MAX_FIGS = 90;
const JOB_ANIM = { woodcutter: 'attack-melee-right', fisher: 'sit', gatherer: 'pick-up', builder: 'interact-right' };

export async function setupPeople(ctx) {
  const { THREE, scene, loader, models, kenneyMat, residents, plots, DATA, cityR, ISL_ROT = .3, hash, fire } = ctx;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const UP = V(0, 1, 0);
  const isl = (x, y, z) => V(x, y, z).applyAxisAngle(UP, ISL_ROT);
  const mk = (name, s) => { const m = new THREE.Mesh(models[name].geo, kenneyMat); m.scale.setScalar(s); m.castShadow = m.receiveShadow = true; return m; };
  const out = { figures: [], mixers: [], bob: [], update() {}, byHandle: new Map(), ship: null };

  // ---------- Boot / Expedition ----------
  const boat = DATA?.boat?.have;
  const exp = DATA?.expedition;
  if (boat) {
    const kind = boat === 'raft' ? 'platform-planks' : boat === 'rowboat' ? 'boat-row-large' : 'ship-small';
    const s = boat === 'raft' ? .9 : boat === 'rowboat' ? .85 : .75;
    const m = mk(kind, s);
    if (exp) {
      // unterwegs: Richtung ferne Insel, je nach Reisetag
      const far = V(260, 0, -180), k = Math.min(.85, Math.max(.15, (DATA.day - exp.left + .5) / Math.max(1, exp.back - exp.left)));
      const from = V(far.x, 0, far.z).normalize().multiplyScalar(cityR + 4);
      m.position.copy(from.lerp(far, k * .55)); m.position.y = boat === 'ship' ? -.1 : 0;
      m.rotation.y = Math.atan2(far.x, far.z) + (boat === 'ship' ? Math.PI : 0);
    } else {
      m.position.copy(isl(ZONES.beach[0] + 4.2, 0, ZONES.beach[1] - 1.5)); m.rotation.y = 1.9;
    }
    scene.add(m); out.ship = m;
    out.bob.push({ o: m, y: m.position.y, ph: 1.3, amp: .08 });
  }

  // ---------- Flöße der Wartenden ----------
  const waiting = (DATA?.people || []).filter(p => p.s === 'waiting');
  const nRafts = Math.min(40, waiting.length);
  for (let i = 0; i < nRafts; i++) {
    const a = i / Math.max(nRafts, 1) * Math.PI * 1.2 - .4 + (hash(waiting[i].n) % 100) / 400;
    const r = cityR + 9 + (i % 3) * 2.5;
    const m = mk('platform-planks', .55);
    m.position.set(Math.cos(a) * r, -.05, Math.sin(a) * r); m.rotation.y = a * 3;
    scene.add(m); out.bob.push({ o: m, y: -.05, ph: i, amp: .1 });
  }
  out.raftCenter = nRafts ? V(Math.cos(.2) * (cityR + 11), 2.5, Math.sin(.2) * (cityR + 11)) : null;
  out.raftCount = waiting.length;

  // ---------- Figuren (lädt im Hintergrund) ----------
  // Nur die Figuren laden, die gebraucht werden (Keeper = male-b, immer)
  const order = residents.map((r, i) => i).sort((a, b) => (residents[b].p.sc || 0) - (residents[a].p.sc || 0)).slice(0, MAX_FIGS);
  const need = new Set([2, ...order.map(i => residents[i].h % CHARS.length)]);
  const gl = {};
  await Promise.all([...need].map(async k => { gl[k] = await loader.loadAsync(`assets/chars/character-${CHARS[k]}.json`); }));
  const gltfs = CHARS.map((_, k) => gl[k]);
  const H0 = (() => { const b = new THREE.Box3().setFromObject(gltfs[2].scene); return b.max.y - b.min.y; })();
  const SCALE = .95 / H0;
  // Der Keeper sitzt am Feuer, immer
  if (fire) {
    const k = cloneSkinned(gltfs[2].scene); k.scale.setScalar(SCALE * 1.12);
    k.traverse(o => { if (o.isMesh) o.castShadow = true; });
    k.position.copy(fire).add(V(1.05, 0, .7)); k.position.y = .44;
    if (models.stump) { const st = new THREE.Mesh(models.stump.geo, models.stump.mat); st.position.copy(k.position).setY(.12); st.castShadow = st.receiveShadow = true; scene.add(st); } k.rotation.y = Math.atan2(fire.x - k.position.x, fire.z - k.position.z);
    scene.add(k);
    const mx = new THREE.AnimationMixer(k), clip = gltfs[2].animations.find(c => c.name === 'sit');
    const a = mx.clipAction(clip); a.play(); a.timeScale = 0; a.time = clip.duration * .99; out.mixers.push(mx); out.keeper = k;
  }
  // ---------- Tagesablauf: jeder Bewohner läuft, arbeitet, bringt Vorräte ins Lager, trifft andere ----------
  // Deterministisch (eigener Zufall je Bewohner, Zeit nur aus dt), damit die Folgen-Renders gleich bleiben.
  const F = ZONES.forest, Dk = ZONES.dock, W = ZONES.spring, C = ZONES.camp;
  const GROUND = .14, DECK = .45, SPEED = 1.05;
  const palms = FOREST.filter(f => !f[2]).map(([x, z]) => isl(x, GROUND, z));
  const dockLen = Math.hypot(Dk[0], Dk[1]), du = [Dk[0] / dockLen, Dk[1] / dockLen], dside = [-du[1], du[0]];
  const dockRoot = isl(du[0] * (dockLen - 1.2), GROUND, du[1] * (dockLen - 1.2));
  const dockSpots = Array.from({ length: 8 }, (_, i) => { const r = dockLen + 3.0 + (i >> 1) * 2.2, side = i % 2 ? 1 : -1;
    return { p: isl(du[0] * r + dside[0] * side * .78, DECK, du[1] * r + dside[1] * side * .78), mid: isl(du[0] * r, DECK, du[1] * r), out: isl(dside[0] * side, 0, dside[1] * side) }; });
  const springC = isl(W[0], GROUND, W[1]);
  const springSpots = Array.from({ length: 10 }, (_, i) => { const a = i * 2.2 + .5, r = 2.1 + (i % 3) * .5; return isl(W[0] + Math.cos(a) * r * 1.3, GROUND, W[1] + Math.sin(a) * r); });
  const store = isl(C[0] - .45, GROUND, C[1] - 3.6);   // vor der Kiste, weg von der Hütte
  const fireP = fire ? fire.clone().setY(GROUND) : isl(C[0], GROUND, C[1]);
  const hut = isl(C[0] - 2.4, GROUND, C[1] - 1.6);
  const crate = isl(C[0] - 1.0, GROUND, C[1] - 3.0);
  const storeSpots = Array.from({ length: 14 }, (_, i) => { const a = i / 14 * Math.PI * 2, r = 1.1 + (i % 3) * .55; return crate.clone().add(V(Math.cos(a) * r, 0, Math.sin(a) * r)); })
    .filter(q => q.distanceTo(hut) > 2.4);
  const OBST = [{ c: hut, r: 2.1 }, { c: fireP, r: 1.1 }];
  const chatSpots = Array.from({ length: 16 }, (_, i) => { const a = i / 16 * Math.PI * 2 + .4, r = 2.0 + (i % 2) * .45; return fireP.clone().add(V(Math.cos(a) * r, 0, Math.sin(a) * r)); })
    .filter(q => q.distanceTo(hut) > 2.4).slice(0, 10);
  const meet = [isl(C[0] + 4.5, GROUND, C[1] - 1.5), isl(F[0] + 4.0, GROUND, F[1] + 4.0), isl(W[0] - 3.5, GROUND, W[1] + 3.0), isl(C[0] - 4.0, GROUND, C[1] + 3.5)];

  // Weg vom Haus zur Insel: Strandhaus direkt, Steg-Haus über die Stegkette (auch über Abzweige) bis zum Ufer
  const plan = ctx.plan, tilesBy = new Map();
  if (plan) for (const t of plan.tiles) { if (!tilesBy.has(t.street)) tilesBy.set(t.street, []); tilesBy.get(t.street).push(t); }
  const inward = (x, z, r) => { const n = Math.hypot(x, z) || 1; return V(x / n * r, GROUND, z / n * r); };
  function homeRoute(idx) {
    const p = plots[idx], toC = V(-p.x, 0, -p.z).normalize();
    if (p.street == null || p.street < 0 || !plan) {
      const door = V(p.x, DECK, p.z).addScaledVector(toC, 1.05);
      return { door, face: Math.atan2(-toC.x, -toC.z), path: [door, inward(p.x, p.z, ISLAND_R - 1.6)] };
    }
    const pts = []; let st = plan.streets[p.street], maxCost = p.cost + .01, first = true;
    while (st) {
      const ts = (tilesBy.get(st.id) || []).filter(t => t.cost <= maxCost).sort((a, b) => b.cost - a.cost);
      if (first && ts.length) { // Tür = Stegstück neben dem Haus
        let best = ts[0]; for (const t of ts) if (Math.hypot(t.x - p.x, t.z - p.z) < Math.hypot(best.x - p.x, best.z - p.z)) best = t;
        const i0 = ts.indexOf(best); ts.splice(0, i0);
      }
      for (const t of ts) pts.push(V(t.x, DECK, t.z));
      first = false;
      if (st.parent === undefined) break;
      maxCost = st.start + .01; st = plan.streets[st.parent];
    }
    const last = pts[pts.length - 1] || V(p.x, DECK, p.z);
    pts.push(inward(last.x, last.z, ISLAND_R - 1.4), inward(last.x, last.z, ISLAND_R - 2.6));
    const door = V(p.x, DECK, p.z).lerp(pts[0], .55);
    return { door, face: Math.atan2(pts[0].x - p.x, pts[0].z - p.z), path: [door, ...pts] };
  }

  // Requisiten in der Hand
  const propMat = c => new THREE.MeshStandardMaterial({ color: c, roughness: .8 });
  const PROPS = {
    log: () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(.07, .07, .62, 7), propMat('#7a4a26')); m.rotation.z = Math.PI / 2; return m; },
    fish: () => { const m = new THREE.Mesh(new THREE.ConeGeometry(.08, .34, 6), propMat('#8fb6c9')); m.rotation.z = Math.PI / 2; return m; },
    water: () => new THREE.Mesh(new THREE.CylinderGeometry(.1, .08, .2, 9), propMat('#5a7d9a')),
  };

  // Sprechblasen (eine Textur je Symbol)
  const bubbleTex = {};
  const bubble = sym => {
    if (!bubbleTex[sym]) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
      x.fillStyle = 'rgba(255,248,232,.96)'; x.strokeStyle = 'rgba(60,35,15,.5)'; x.lineWidth = 4;
      x.beginPath(); x.roundRect(10, 10, 108, 84, 30); x.moveTo(50, 92); x.lineTo(44, 118); x.lineTo(72, 92); x.fill(); x.stroke();
      x.font = '54px "Apple Color Emoji","Segoe UI Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#3a2312';
      x.fillText(sym, 64, 54);
      bubbleTex[sym] = new THREE.CanvasTexture(cv); bubbleTex[sym].colorSpace = THREE.SRGBColorSpace;
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTex[sym], depthWrite: false, transparent: true }));
    s.scale.setScalar(.62); s.renderOrder = 5; return s;
  };
  const TALK = ['…', '😂', '🐟', '🌴', '🔥', '⛵', '🪵', '👋', '❓', '💧', '😮', '👍'];

  const agents = [];
  const freeSpot = { dock: dockSpots.map(() => null), spring: springSpots.map(() => null), chat: chatSpots.map(() => null) };
  const take = (kind, a, rnd) => { const arr = freeSpot[kind]; let i = arr.findIndex(x => x === null);
    if (i < 0) i = (rnd() * arr.length) | 0; arr[i] = a; return i; };
  const release = a => { for (const k in freeSpot) freeSpot[k] = freeSpot[k].map(x => (x === a ? null : x)); };

  for (const idx of order) {
    const r = residents[idx], p = r.p;
    if (p.s === 'expedition' && !out.ship) continue;
    const g = gltfs[r.h % CHARS.length];
    const fig = cloneSkinned(g.scene);
    fig.scale.setScalar(SCALE);
    fig.traverse(o => { if (o.isMesh) { o.castShadow = true; o.userData.fig = idx; } });
    scene.add(fig);
    const mixer = new THREE.AnimationMixer(fig); out.mixers.push(mixer);
    out.figures.push({ fig, idx, exp: p.s === 'expedition' }); out.byHandle.set(r.handle, fig);
    if (p.s === 'expedition') {   // Crew sitzt im Boot
      const k = out.figures.filter(f => f.exp).length - 1;
      fig.position.copy(out.ship.position.clone().add(V((k % 2 ? .35 : -.35), out.ship.position.y + .5, (k >> 1) * .5 - .6).applyAxisAngle(UP, out.ship.rotation.y)));
      fig.rotation.y = out.ship.rotation.y;
      const clip = g.animations.find(c => c.name === 'sit'), a = mixer.clipAction(clip); a.play(); a.timeScale = 0; a.time = clip.duration * .99;
      continue;
    }
    const rnd = mulberry(r.h * 7919 + idx);
    const actions = {}; const act = name => actions[name] || (actions[name] = mixer.clipAction(g.animations.find(c => c.name === name) || g.animations.find(c => c.name === 'idle')));
    const hand = new THREE.Group(); hand.position.set(0, .62 / SCALE * .95, .26 / SCALE * .95); hand.scale.setScalar(1 / SCALE); fig.add(hand);
    const home = homeRoute(idx);
    const a = { idx, fig, mixer, act, cur: null, steps: [], step: null, t: 0, loc: 'home', job: p.j || 'builder', rnd, hand, home,
      pos: home.door.clone(), yaw: home.face, partner: null, bub: null, bubT: 0, tired: 0 };
    fig.position.copy(a.pos); fig.rotation.y = a.yaw;
    agents.push(a);
  }

  function mulberry(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const pick = (a, arr) => arr[(a.rnd() * arr.length) | 0];
  const jitter = (a, v, s = .5) => v.clone().add(V((a.rnd() - .5) * s, 0, (a.rnd() - .5) * s));

  function play(a, name, fade = .25, speed = 1) {
    const n = a.act(name);
    if (a.cur === n) { n.timeScale = speed; return; }
    n.reset(); n.timeScale = speed; n.setEffectiveWeight(1); n.play();
    if (a.cur) n.crossFadeFrom(a.cur, fade, false); else n.fadeIn(fade);
    a.cur = n;
  }
  function carry(a, what) { a.hand.clear(); if (what) a.hand.add(PROPS[what]()); }

  // Weg von a.loc zu einem Ziel (Insel-Punkt, Haus oder Steg)
  function routeTo(a, target, kind = 'island') {
    let pts = [];
    if (a.loc === 'home') pts.push(...a.home.path.slice(1));
    if (a.loc === 'dock') pts.push(dockSpots[a.dockI].mid, dockRoot);
    if (kind === 'home') pts.push(...[...a.home.path].reverse());
    else if (kind === 'dock') pts.push(dockRoot, dockSpots[a.dockI].mid, target);
    else pts.push(target);
    // Hindernisse (Hütte, Feuer) umgehen: Ausweichpunkt seitlich, wenn ein Wegstück zu nah vorbeigeht
    const from = [a.pos.clone(), ...pts];
    const outPts = [];
    for (let i = 1; i < from.length; i++) {
      const A = from[i - 1], B = from[i];
      for (const o of OBST) {
        const ab = V(B.x - A.x, 0, B.z - A.z), L = ab.length(); if (L < .01) continue;
        const k = Math.max(0, Math.min(1, ((o.c.x - A.x) * ab.x + (o.c.z - A.z) * ab.z) / (L * L)));
        const q = V(A.x + ab.x * k, 0, A.z + ab.z * k), d = Math.hypot(q.x - o.c.x, q.z - o.c.z);
        if (d < o.r && k > .02 && k < .98) {
          const n = d > .01 ? V(q.x - o.c.x, 0, q.z - o.c.z).normalize() : V(-ab.z, 0, ab.x).normalize();
          outPts.push(V(o.c.x + n.x * (o.r + .4), A.y + (B.y - A.y) * k, o.c.z + n.z * (o.r + .4)));
        }
      }
      outPts.push(B);
    }
    pts = outPts;
    a.loc = kind;
    return { go: pts };
  }

  // Nächster Abschnitt des Tages
  function plan_(a) {
    const r = a.rnd(); const S = [];
    if (a.tired > 2 && r < .45) {           // Pause: zum Feuer, sitzen und reden, oder heim
      a.tired = 0;
      if (a.rnd() < .7) { const i = take('chat', a, a.rnd); S.push(routeTo(a, chatSpots[i]), { do: 'sit', dur: 8 + a.rnd() * 10, face: fireP, talk: true, sitting: true }, { release: true }); }
      else S.push(routeTo(a, null, 'home'), { do: 'idle', dur: 6 + a.rnd() * 6, face: null }, { do: 'interact-right', dur: 2.5 });
      return S;
    }
    if (r < .22 && agents.length > 1) {      // jemanden treffen und reden
      const b = pick(a, agents.filter(x => x !== a && !x.partner));
      if (b) {
        const m = jitter(a, pick(a, meet), 2.5), off = V(.55, 0, .2);
        a.partner = b; b.partner = a;
        S.push(routeTo(a, m.clone().add(off)), { talk: b, dur: 9 + a.rnd() * 7, face: b }, { unpair: true });
        b.steps = [routeTo(b, m.clone().sub(off)), { talk: a, dur: 9 + a.rnd() * 7, face: a }, { unpair: true }];
        b.step = null;
        return S;
      }
    }
    a.tired++;
    if (a.job === 'woodcutter') {
      const palm = pick(a, palms), ang = a.rnd() * 6.28, spot = palm.clone().add(V(Math.cos(ang) * 1.05, 0, Math.sin(ang) * 1.05));
      S.push(routeTo(a, spot), { do: 'attack-melee-right', dur: 5 + a.rnd() * 4, face: palm }, { carry: 'log' }, routeTo(a, jitter(a, pick(a, storeSpots), .4)),
        { do: 'pick-up', dur: 1.2, face: crate }, { carry: null });
    } else if (a.job === 'fisher') {
      a.dockI = take('dock', a, a.rnd); const d = dockSpots[a.dockI];
      S.push(routeTo(a, d.p, 'dock'), { do: 'sit', dur: 12 + a.rnd() * 12, face: d.p.clone().add(d.out), sitting: true, rod: true },
        { do: 'pick-up', dur: 1.2, face: d.p.clone().add(d.out) }, { carry: 'fish' }, { release: true },
        routeTo(a, jitter(a, pick(a, storeSpots), .4)), { do: 'pick-up', dur: 1.2, face: crate }, { carry: null });
    } else if (a.job === 'gatherer') {
      const i = take('spring', a, a.rnd);
      S.push(routeTo(a, springSpots[i]), { do: 'pick-up', dur: 2.6, face: springC }, { do: 'idle', dur: 1.5, face: springC }, { carry: 'water' }, { release: true },
        routeTo(a, jitter(a, pick(a, storeSpots), .4)), { do: 'pick-up', dur: 1.2, face: crate }, { carry: null });
    } else {                                    // Bauarbeiter: Holz holen, am eigenen Haus werkeln, dann am Lager
      S.push(routeTo(a, jitter(a, pick(a, storeSpots), .4)), { do: 'pick-up', dur: 1.2, face: crate }, { carry: 'log' },
        routeTo(a, null, 'home'), { carry: null }, { do: 'interact-right', dur: 4 + a.rnd() * 3, face: null },
        { do: 'idle', dur: 2 + a.rnd() * 2, face: null });
    }
    return S;
  }

  const tmp = V(0, 0, 0);
  function faceTo(a, v, dt) {
    const want = Math.atan2(v.x - a.pos.x, v.z - a.pos.z);
    let d = Math.atan2(Math.sin(want - a.yaw), Math.cos(want - a.yaw));
    a.yaw += d * Math.min(1, dt * 8);
  }
  function startStep(a) {
    a.step = a.steps.shift() || null;
    if (!a.step) { a.steps = plan_(a); a.step = a.steps.shift(); }
    const s = a.step; a.t = 0;
    if (s.go) { s.i = 0; play(a, 'walk', .2, 1.0); }
    else if (s.do) { play(a, s.do, .25); if (s.rod && !a.rod) { a.rod = new THREE.Mesh(new THREE.CylinderGeometry(.012, .018, 1.6, 4), propMat('#5b3a22')); a.rod.position.set(0, .55 / SCALE, .55 / SCALE); a.rod.rotation.x = 1.0; a.rod.scale.setScalar(1 / SCALE); a.fig.add(a.rod); } }
    else if (s.talk) { play(a, 'idle', .3); s.met = false; s.wait = 0; }
  }
  function endStep(a) {
    const s = a.step;
    if (s.rod && a.rod) { a.fig.remove(a.rod); a.rod = null; }
    if (s.sitting) a.pos.y = a.baseY ?? a.pos.y;
    a.step = null;
  }
  function setBubble(a, sym) {
    if (a.bub) { a.fig.remove(a.bub); a.bub = null; }
    if (!sym) return;
    a.bub = bubble(sym); a.bub.position.set(0, 1.35 / SCALE, 0); a.bub.scale.setScalar(.62 / SCALE); a.fig.add(a.bub);
  }

  out.update = (t, dt) => {
    for (const m of out.mixers) m.update(dt);
    for (const b of out.bob) { b.o.position.y = b.y + Math.sin(t * 1.2 + b.ph) * b.amp; b.o.rotation.z = Math.sin(t * .9 + b.ph) * .03; }
    dt = Math.min(dt, .1);
    for (const a of agents) {
      if (!a.step) startStep(a);
      const s = a.step;
      if (!s) continue;
      if (s.go) {
        let left = SPEED * dt;
        while (left > 0 && s.i < s.go.length) {
          const tg = s.go[s.i]; tmp.subVectors(tg, a.pos); const flat = Math.hypot(tmp.x, tmp.z);
          if (flat < 1e-3) { a.pos.y = tg.y; s.i++; continue; }
          const k = Math.min(1, left / flat); faceTo(a, tg, dt);
          a.pos.x += tmp.x * k; a.pos.z += tmp.z * k; a.pos.y += tmp.y * k; left -= flat * k;
          if (k >= 1) s.i++; else break;   // Rest dieses Bildes verbraucht (sonst Endlosschleife bei Rundungsresten)
        }
        if (s.i >= s.go.length) endStep(a);
      } else if (s.carry !== undefined) { carry(a, s.carry); endStep(a); }
      else if (s.release) { release(a); endStep(a); }
      else if (s.unpair) { if (a.partner && a.partner.partner === a) a.partner.partner = null; a.partner = null; setBubble(a, null); endStep(a); }
      else if (s.do) {
        a.t += dt;
        const f = s.face === null ? null : s.face; if (f) faceTo(a, f, dt);
        if (s.do === 'sit' && !s.sat) { s.sat = true; a.baseY = a.pos.y; }
        if (s.talk) { a.bubT -= dt; if (a.bubT <= 0) { a.bubT = 1.6 + a.rnd() * 1.6; setBubble(a, a.rnd() < .45 ? pick(a, TALK) : null); } }
        if (a.t >= s.dur) { if (s.talk) setBubble(a, null); endStep(a); }
      } else if (s.talk) {
        const b = s.talk; faceTo(a, b.pos, dt);
        const near = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) < 1.6;
        if (!s.met) { s.wait += dt; if (near) s.met = true; else if (s.wait > 25) { endStep(a); continue; } }
        else {
          a.t += dt; a.bubT -= dt;
          if (a.bubT <= 0) {
            const mine = ((a.t / 2.2) | 0) % 2 === (a.idx % 2);
            a.bubT = 1.1 + a.rnd() * .9;
            setBubble(a, mine ? pick(a, TALK) : null);
            play(a, mine ? pick(a, ['emote-yes', 'interact-left', 'idle', 'emote-no']) : 'idle', .3);
          }
          if (a.t >= s.dur) { setBubble(a, null); endStep(a); }
        }
      }
      a.fig.position.copy(a.pos); a.fig.rotation.y = a.yaw;
    }
  };
  out.pickables = () => out.figures.map(f => f.fig);
  return out;
}
