// Leben auf der Insel: Bewohner als kleine Figuren bei ihrer Arbeit, das Boot,
// die Expedition auf See und die Flöße der Wartenden. Wird NACH dem ersten Bild geladen (schneller Start).
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ZONES, FOREST } from './layout.js';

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
  // Arbeitsplätze: Wald (Holz), Steg (Fisch), Quelle (Wasser)
  const F = ZONES.forest, Dk = ZONES.dock, W = ZONES.spring;
  const palms = FOREST.filter(f => !f[2]).map(([x, z]) => isl(x, 0, z));
  const dockSpots = (() => { const n = Math.hypot(Dk[0], Dk[1]), u = [Dk[0] / n, Dk[1] / n], sd = [-u[1], u[0]], o = [];
    for (let i = 0; i < 8; i++) { const r = n + 3.0 + (i >> 1) * 2.2, side = i % 2 ? 1 : -1; o.push({ p: isl(u[0] * r + sd[0] * side * .78, 0, u[1] * r + sd[1] * side * .78), out: isl(sd[0] * side, 0, sd[1] * side) }); }
    return o; })();
  const springSpots = Array.from({ length: 10 }, (_, i) => { const a = i * 2.2 + .5, r = 2.1 + (i % 3) * .5; return isl(W[0] + Math.cos(a) * r * 1.3, 0, W[1] + Math.sin(a) * r); });
  let fishN = 0, waterN = 0;

  let woodN = 0;
  for (const idx of order) {
    const r = residents[idx], p = r.p;
    if (p.s === 'expedition' && !out.ship) continue;
    const g = gltfs[r.h % CHARS.length];
    const fig = cloneSkinned(g.scene);
    fig.scale.setScalar(SCALE);
    fig.traverse(o => { if (o.isMesh) { o.castShadow = true; o.userData.fig = idx; } });
    const plot = plots[idx];
    const outward = V(plot.x, 0, plot.z).normalize();
    let pos, yaw, anim = JOB_ANIM[p.j] || 'idle';
    if (p.s === 'expedition') {
      const k = out.figures.filter(f => f.exp).length;
      pos = out.ship.position.clone().add(V((k % 2 ? .35 : -.35), out.ship.position.y + .5, (k >> 1) * .5 - .6).applyAxisAngle(UP, out.ship.rotation.y));
      yaw = out.ship.rotation.y; anim = 'sit';
    } else if (p.j === 'woodcutter' && woodN < 26) {
      const palm = palms[woodN % palms.length], a = (woodN / palms.length | 0) * 3.1 + woodN;
      pos = palm.clone().add(V(Math.cos(a) * 1.1, .14, Math.sin(a) * 1.1)); yaw = Math.atan2(palm.x - pos.x, palm.z - pos.z); woodN++;
    } else if (p.j === 'fisher' && p.s === 'home' && fishN < dockSpots.length) {
      const d = dockSpots[fishN++]; pos = d.p.clone().setY(.45); yaw = Math.atan2(d.out.x, d.out.z);
    } else if (p.j === 'gatherer' && p.s === 'home' && waterN < springSpots.length) {
      pos = springSpots[waterN++].clone().setY(.14); const c = isl(W[0], 0, W[1]); yaw = Math.atan2(c.x - pos.x, c.z - pos.z);
    } else if (p.j === 'fisher') {
      pos = V(plot.x, .45, plot.z).addScaledVector(outward, 1.05); yaw = Math.atan2(outward.x, outward.z);
    } else {
      const side = V(-outward.z, 0, outward.x);
      pos = V(plot.x, .45, plot.z).addScaledVector(side, .95).addScaledVector(outward, .6); yaw = Math.atan2(-side.x, -side.z);
    }
    fig.position.copy(pos); fig.rotation.y = yaw;
    scene.add(fig);
    const mixer = new THREE.AnimationMixer(fig);
    const clip = g.animations.find(c => c.name === anim) || g.animations.find(c => c.name === 'idle');
    const act = mixer.clipAction(clip); act.play(); act.time = (r.h % 1000) / 1000 * clip.duration;
    if (anim === 'sit') { act.timeScale = 0; act.time = clip.duration * .99; }
    out.mixers.push(mixer);
    // Angel für Fischer
    if (p.j === 'fisher' && p.s === 'home') {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(.012, .018, 1.6, 4), new THREE.MeshStandardMaterial({ color: '#5b3a22' }));
      rod.position.set(0, .55 / SCALE, .55 / SCALE); rod.rotation.x = 1.0; rod.scale.setScalar(1 / SCALE);
      fig.add(rod);
    }
    out.figures.push({ fig, idx, exp: p.s === 'expedition' });
    out.byHandle.set(r.handle, fig);
  }

  out.update = (t, dt) => {
    for (const m of out.mixers) m.update(dt);
    for (const b of out.bob) { b.o.position.y = b.y + Math.sin(t * 1.2 + b.ph) * b.amp; b.o.rotation.z = Math.sin(t * .9 + b.ph) * .03; }
    for (const f of out.figures) if (f.exp && out.ship) {
      // Crew schaukelt mit
    }
  };
  out.pickables = () => out.figures.map(f => f.fig);
  return out;
}
