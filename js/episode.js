// DRIFT Tagesfolge: liest data/episode.json (Beats mit Zeiten aus scripts/episode.py) und fährt die Kamera
// deterministisch über die echte Welt. update(t) hängt nur von t ab (Bild-für-Bild-Render).
import { ZONES, toWorld, ISLAND_R } from './layout.js';

const clamp01 = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const backOut = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

export async function setup(ctx) {
  const { THREE, camera, plots, setHouse, labelsList, residents, cityR, overview, state, EP } = ctx;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const zone = k => { const [x, z] = toWorld(ZONES[k]); return V(x, 0, z); };
  const beats = EP.beats;
  const T = EP.duration;

  // Neue Häuser: erst unsichtbar, ziehen in ihrem Beat nacheinander ein
  const arr = beats.find(b => b.kind === 'arrivals');
  const newIdx = (arr?.data?.names || []).map(n => residents.findIndex(r => r.handle.toLowerCase() === n.toLowerCase())).filter(i => i >= 0);
  const slot = new Map(newIdx.map((idx, k) => [idx, arr.t0 + .4 + k * Math.min(1.6, (arr.t1 - arr.t0 - 1.6) / Math.max(1, newIdx.length))]));

  // Wo spielt der Wunsch?
  const WHERE = { fish_trap: 'dock', dock: 'dock', market: 'dock', rain_barrel: 'spring', garden: 'forest', house: 'camp',
    watchtower: 'camp', tavern: 'camp', lighthouse: 'beach', raft: 'beach', rowboat: 'beach', ship: 'beach' };

  // ---------- Kamera-Stationen je Beat ----------
  const O = overview();
  const ovDir = O.pos.clone().normalize(), ovD = O.pos.length();
  const orbit = (c, r, h, a) => V(c.x + Math.cos(a) * r, h, c.z + Math.sin(a) * r);
  const base = Math.atan2(ovDir.z, ovDir.x);
  const keys = [];   // {t, p, q}
  const key = (t, p, q) => keys.push({ t, p, q });
  for (const b of beats) {
    const a = b.t0, z = b.t1, mid = (a + z) / 2;
    if (b.kind === 'hook') {
      const far = V(ovDir.x, 0, ovDir.z).normalize();
      key(a, V(far.x * (cityR * 3 + 40), 4, far.z * (cityR * 3 + 40)), V(0, 3, 0));
      key(z, V(far.x * (cityR * 1.35 + 10), 9 + cityR * .15, far.z * (cityR * 1.35 + 10)), V(0, 1.5, 0));
    } else if (b.kind === 'hud') {
      key(a, orbit(V(0, 0, 0), ovD * .62, ovD * .55, base - .25), V(0, 0, 0));
      key(z, orbit(V(0, 0, 0), ovD * .6, ovD * .52, base + .15), V(0, 0, 0));
    } else if (['built', 'goal', 'boat'].includes(b.kind)) {
      const c = zone(WHERE[b.data?.what] || 'camp');
      key(a, orbit(c, 30, 24, base + .7), c.clone().setY(1));
      key(z, orbit(c, 24, 17, base + 1.3), c.clone().setY(1));
    } else if (b.kind === 'voyage' || b.kind === 'voyage_back') {
      const c = zone('beach'), out = c.clone().normalize();
      key(a, c.clone().addScaledVector(out, 10).setY(5), c.clone().addScaledVector(out, 40).setY(0));
      key(z, c.clone().addScaledVector(out, -4).setY(9), c.clone().addScaledVector(out, 60).setY(0));
    } else if (b.kind === 'arrivals' && newIdx.length) {
      const pts = newIdx.map(i => V(plots[i].x, 0, plots[i].z));
      const c = pts.reduce((s, p) => s.add(p), V(0, 0, 0)).multiplyScalar(1 / pts.length);
      const spread = Math.max(8, ...pts.map(p => p.distanceTo(c)));
      const out = c.lengthSq() > 1 ? c.clone().normalize() : V(1, 0, 0), side = V(-out.z, 0, out.x);
      key(a, c.clone().addScaledVector(out, spread * 1.6 + 10).addScaledVector(side, -spread * .6).setY(spread * .8 + 6), c.clone().setY(1));
      key(z, c.clone().addScaledVector(out, spread * 1.5 + 9).addScaledVector(side, spread * .6).setY(spread * .7 + 5), c.clone().setY(1));
    } else if (b.kind === 'cliff') {
      const dir = V(-ovDir.x, 0, -ovDir.z).normalize();
      key(a, V(-dir.x * (ISLAND_R + 6), 5, -dir.z * (ISLAND_R + 6)), V(dir.x * 60, 4, dir.z * 60));
      key(z, V(-dir.x * (ISLAND_R + 2), 3.5, -dir.z * (ISLAND_R + 2)), V(dir.x * 120, 6, dir.z * 120));
    } else if (b.kind === 'cta') {
      key(a, orbit(V(0, 0, 0), ovD * .5, ovD * .4, base + .4), V(0, 0, 0));
      key(z, orbit(V(0, 0, 0), ovD * .7, ovD * .62, base + .7), V(0, 0, 0));
    }
  }
  keys.sort((x, y) => x.t - y.t);
  const P = V(0, 0, 0), Q = V(0, 0, 0), focus = V(0, 0, 0);
  function cam(t) {
    if (t <= keys[0].t) { P.copy(keys[0].p); Q.copy(keys[0].q); return; }
    for (let i = 0; i < keys.length - 1; i++) {
      const A = keys[i], B = keys[i + 1];
      if (t <= B.t) {
        // innerhalb eines Beats gleitet die Kamera langsam, zwischen zwei Beats fliegt sie in ~1 s rüber
        const k = B.t - A.t > 0 ? (t - A.t) / (B.t - A.t) : 1;
        const e = (B.t - A.t) < 1.2 ? smooth(k) : k * .15 + smooth(k) * .85;
        P.lerpVectors(A.p, B.p, e); Q.lerpVectors(A.q, B.q, e); return;
      }
    }
    P.copy(keys[keys.length - 1].p); Q.copy(keys[keys.length - 1].q);
  }
  // Beat-Wechsel: die neue Station wird in der ersten Sekunde des Beats angeflogen (kein Sprung)
  for (let i = 1; i < keys.length; i++) if (keys[i].t - keys[i - 1].t < .01) keys[i].t = keys[i - 1].t + Math.min(1.0, ((keys[i + 1]?.t ?? keys[i].t + 2) - keys[i].t) * .4);

  // Licht: Abendstimmung, zum Cliffhanger hin Nacht
  const cliff = beats.find(b => b.kind === 'cliff');
  state.tod = EP.tod || 'golden'; state.weather = EP.weather || 'sun';

  return {
    focus,
    update(t) {
      cam(Math.min(t, T));
      camera.position.copy(P); camera.lookAt(Q); focus.copy(Q);
      if (cliff) state.tod = t >= cliff.t0 - .5 ? 'night' : (EP.tod || 'golden');
      // Häuser + Namen
      for (let i = 0; i < labelsList.length; i++) {
        const st = slot.get(i);
        if (st === undefined) { labelsList[i].visible = camera.position.distanceTo(labelsList[i].position) < 45; continue; }
        const s = t - st;
        setHouse(i, s < 0 ? -1 : s > 2.8 ? null : s);
        labelsList[i].visible = s > 1.9;
        if (s > 1.9 && s < 2.4) labelsList[i].element.classList.add('hit'); else labelsList[i].element.classList.remove('hit');
      }
    },
  };
}
