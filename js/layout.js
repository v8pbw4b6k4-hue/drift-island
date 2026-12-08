// Stadtplan: Von der kleinen Insel wachsen Hauptstege aufs Wasser, zweigen in Gassen ab,
// zwischendurch entstehen Plätze. Häuser stehen links und rechts an den Stegen.
// Alles ist deterministisch (gleicher Seed = gleiche Stadt), damit Tag für Tag nur Neues dazukommt.

export function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export const STEP = 2.4;          // Länge eines Stegstücks
const TILE_R = 1.1, PLOT_R = 1.9, PLOT_OFF = 2.3, PLAZA_R = 5.0;
export const ISL_S = 2.0;         // Insel-Maßstab: groß genug für Wald, Quelle, Steg und Bauland
export const GROW = ISL_S / 1.75;  // alle festen Insel-Orte wachsen mit (Stand 1.75 = Day-1-Video)
export const ISLAND_R = 8.2 * ISL_S;
export const ISL_ROT = .3;
// Insel-lokale Orte (x, z) -> Welt. Alle Ressourcen haben einen festen Platz.
const Z0 = {
  forest: [-4.2, -7.2],   // Holz: Palmenwald mit Stümpfen und Holzstapel
  spring: [6.4, -5.2],    // Wasser: Quelle zwischen Felsen + Regentonnen
  dock: [-10.4, 3.4],     // Fisch: Steg ins Riff
  beach: [7.5, 7.7],      // Treibholzstrand: hier landen Flöße
  camp: [1.6, 2.2],       // Feuer + Hütte des Keepers (nah am Strand, wo er gelandet ist)
};
export const ZONES = Object.fromEntries(Object.entries(Z0).map(([k, [x, z]]) => [k, [x * GROW, z * GROW]]));
// Palmenwald: 17 Plätze (jeder 5. ist ein Stumpf), bleiben sicher auf dem Sand
export const FOREST = Array.from({ length: 17 }, (_, i) => {
  const a = i * 2.39996, r = 3.3 * Math.sqrt((i + .5) / 17);
  return [ZONES.forest[0] + Math.cos(a) * r * 1.25, ZONES.forest[1] + Math.sin(a) * r * .95, i % 5 === 4];
});
export function toWorld([x, z]) { const c = Math.cos(ISL_ROT), s = Math.sin(ISL_ROT); return [x * c + z * s, -x * s + z * c]; }
const DOCK_W = toWorld([ZONES.dock[0] * 1.7, ZONES.dock[1] * 1.7]);
export const DOCK_A = Math.atan2(DOCK_W[1], DOCK_W[0]);
// Feste Fundorte draußen auf dem Meer. Die Stadt wächst über die Tage auf sie zu,
// Stege weichen ihnen aus (planCity reserviert die Fläche).
const BEACH_A = (() => { const [x, z] = toWorld(ZONES.beach); return Math.atan2(z, x); })();
export const LANDMARKS = {
  wreck: { a: BEACH_A + .12, r: 95, rad: 13 },
  ruins: { a: .6, r: 140, rad: 14 },
  arch: { a: 5.4, r: 220, rad: 15 },
};
export const GHOST_R = 270;
export const lmPos = k => { const l = LANDMARKS[k]; return [Math.cos(l.a) * l.r, Math.sin(l.a) * l.r]; };

export function planCity(target, seed = 11) {
  const rnd = mulberry32(seed);
  const CELL = 6, grid = new Map();
  const key = (x, z) => Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
  const add = (x, z, r, tag) => { const it = { x, z, r, tag }; const k = key(x, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(it); return it; };
  const free = (x, z, r, ignore) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const a = grid.get((cx + i) + ',' + (cz + j)); if (!a) continue;
      for (const it of a) { if (it === ignore) continue; if (Math.hypot(it.x - x, it.z - z) < r + it.r) return false; }
    }
    return true;
  };
  add(0, 0, ISLAND_R, 'island');
  add(DOCK_W[0], DOCK_W[1], 6.5, 'dock');
  for (const k of Object.keys(LANDMARKS)) { const [x, z] = lmPos(k); add(x, z, LANDMARKS[k].rad, k); }   // Steg + Riff bleiben frei
  const angD = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  const streets = [], tiles = [], plots = [], plazas = [];
  const heap = [];
  const push = s => { heap.push(s); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].cost <= heap[i].cost) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l].cost < heap[m].cost) m = l; if (r < heap.length && heap[r].cost < heap[m].cost) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };

  const ARMS = 5;
  const armA = Array.from({ length: ARMS }, (_, k) => k / ARMS * Math.PI * 2 + (rnd() - .5) * .6)
    .map(a => angD(a, DOCK_A) < .55 ? DOCK_A + (Math.sin(a - DOCK_A) >= 0 ? .55 : -.55) : a);
  // Zuerst entstehen Pfahlhäuser direkt am Strand rund um die Insel (Lücken dort, wo später die Stege rausgehen)
  const SHORE_R = ISLAND_R + .9;
  const nShore = Math.floor(2 * Math.PI * SHORE_R / 4.6);
  for (let k = 0; k < nShore; k++) {
    const a = k / nShore * Math.PI * 2 + .2;
    if (armA.some(b => angD(a, b) < .38 * 8.2 / (ISLAND_R)) || angD(a, DOCK_A) < .32) continue;
    const r = SHORE_R + (rnd() - .5) * .5, x = Math.cos(a) * r, z = Math.sin(a) * r;
    add(x, z, PLOT_R, 'plot');
    plots.push({ x, z, rot: Math.atan2(-x, -z), cost: 1.2 + ((k * 7) % nShore) * 2.1 + rnd(), street: -1, shore: true });
  }
  for (let k = 0; k < ARMS; k++) {
    const a = armA[k];
    const s = { id: streets.length, x: Math.cos(a) * (ISLAND_R - 1.2), z: Math.sin(a) * (ISLAND_R - 1.2), a, curve: (rnd() - .5) * .04,
      depth: 0, n: 0, cost: rnd() * 4, last: null, maxN: Infinity, side: rnd() < .5 ? 1 : -1,
      nextBranch: 5 + (rnd() * 4 | 0), nextPlaza: 6 + (rnd() * 4 | 0), blocked: 0 };
    streets.push(s); push(s);
  }

  let guard = 0;
  while (heap.length && plots.length < target && guard++ < 200000) {
    const s = pop();
    s.curve = Math.max(-.06, Math.min(.06, s.curve + (rnd() - .5) * .018));
    s.a += s.curve;
    const dx = Math.cos(s.a), dz = Math.sin(s.a);

    // Platz auf Hauptstegen
    if (s.depth === 0 && s.n >= s.nextPlaza) {
      const cx = s.x + dx * (PLAZA_R + .3), cz = s.z + dz * (PLAZA_R + .3);
      if (free(cx, cz, PLAZA_R, s.last)) {
        const it = add(cx, cz, PLAZA_R, 'plaza');
        plazas.push({ x: cx, z: cz, rot: Math.atan2(dx, dz), cost: s.cost, street: s.id });
        s.x = cx + dx * PLAZA_R; s.z = cz + dz * PLAZA_R; s.last = it;
        s.cost += 2 * PLAZA_R; s.nextPlaza = s.n + 12 + (rnd() * 8 | 0);
        push(s); continue;
      }
      s.nextPlaza += 2;
    }

    const x = s.x + dx * STEP, z = s.z + dz * STEP;
    if (!free(x, z, TILE_R, s.last)) {
      if (++s.blocked > 3) continue;           // Steg endet
      s.a += (rnd() < .5 ? 1 : -1) * .45; s.cost += 1; push(s); continue;
    }
    s.blocked = 0;
    const tile = add(x, z, TILE_R, 'tile');
    tiles.push({ x, z, rot: Math.atan2(dx, dz), cost: s.cost, street: s.id, n: s.n });
    s.x = x; s.z = z; s.n++; s.cost += STEP; s.last = tile;

    // Abzweigung
    let branchSide = 0;
    if (s.n >= s.nextBranch && s.depth < 3 && rnd() < .8) {
      branchSide = s.side; s.side *= -1;
      const ba = s.a + branchSide * (Math.PI / 2 + (rnd() - .5) * .35);
      const c = { id: streets.length, parent: s.id, start: s.cost, x, z, a: ba, curve: (rnd() - .5) * .05, depth: s.depth + 1, n: 0,
        cost: s.cost + 3 + s.depth * 4, last: tile, maxN: (s.depth === 0 ? 14 : 8) + (rnd() * 10 | 0), side: rnd() < .5 ? 1 : -1,
        nextBranch: 4 + (rnd() * 4 | 0), nextPlaza: Infinity, blocked: 0 };
      streets.push(c); push(c);
      s.nextBranch = s.n + 4 + (rnd() * 5 | 0);
    }
    // Häuser links und rechts
    if (s.n % 2 === 0) {
      for (const side of [-1, 1]) {
        if (side === branchSide) continue;
        const nx = -dz * side, nz = dx * side;
        const px = x + nx * PLOT_OFF, pz = z + nz * PLOT_OFF;
        if (free(px, pz, PLOT_R, tile)) {
          add(px, pz, PLOT_R, 'plot');
          plots.push({ x: px, z: pz, rot: Math.atan2(-nx, -nz), cost: s.cost + rnd() * 1.5, street: s.id });
        }
      }
    }
    if (s.n < s.maxN) push(s);
  }
  plots.sort((a, b) => a.cost - b.cost);
  return { plots, tiles, plazas, streets };
}
