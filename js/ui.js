// Oberfläche: HUD, Intro, Seitenleiste (Leaderboard, People, Voyage, Logbook), Hauskarte.
const esc = s => String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const fmt = n => Number(n || 0).toLocaleString('en-US');
const STATUS = { home: '🏠 On the island', expedition: '⛵ At sea', waiting: '🛶 Waiting offshore' };
const JOBS = { fisher: '🎣 Fisher', woodcutter: '🪓 Woodcutter', gatherer: '💧 Water carrier', builder: '🔨 Builder' };

export function setupUI({ DATA, residents, RANK, onFocus, onOverview }) {
  const people = DATA?.people || [];
  const S = DATA?.stock || { wood: 0, food: 0, water: 0 };
  const living = people.filter(p => p.s === 'home' || p.s === 'expedition').length;
  const waiting = people.filter(p => p.s === 'waiting').length;
  const day = DATA?.day ?? 0;
  const idxOf = new Map(residents.map((r, i) => [r.handle, i]));

  // HUD
  document.getElementById('hud').insertAdjacentHTML('beforeend', [
    ['⚓', `Day ${day}`, ''], ['🪵', fmt(S.wood), 'wood'], ['🐟', fmt(S.food), 'food'], ['💧', fmt(S.water), 'water'],
    ['👤', fmt(living + 1), 'people'], ...(waiting ? [['🛶', fmt(waiting), 'waiting']] : []),
  ].map(([i, v, l]) => `<div class="res" title="${l}">${i} ${v} <small>${l}</small></div>`).join(''));

  // Intro-Text
  document.getElementById('introLive').innerHTML = day
    ? `Day <b>${day}</b> · <b>${fmt(living + 1)}</b> people live here${waiting ? ` · <b>${fmt(waiting)}</b> waiting at sea` : ''}${DATA?.expedition ? ' · a crew is out at sea' : ''}`
    : `Day <b>1</b> is about to begin. Be the first to wash up here.`;

  // Seitenleiste
  const drawer = document.getElementById('drawer'), body = document.getElementById('dBody'), title = document.getElementById('dTitle');
  let tab = null, filter = 'all', q = '';
  const tabBtns = [...document.querySelectorAll('[data-tab]')];
  const close = () => { drawer.classList.remove('open'); tab = null; tabBtns.forEach(b => b.classList.remove('on')); };
  document.getElementById('dClose').onclick = close;
  tabBtns.forEach(b => b.onclick = () => (tab === b.dataset.tab ? close() : open(b.dataset.tab)));

  function row(p, rank) {
    const cls = rank <= 3 ? ` medal${rank}` : '';
    const rk = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank ?? '·';
    return `<div class="row${cls}" data-h="${esc(p.n)}"><div class="rk">${rk}</div><div><div class="nm">${p.n.startsWith('#') ? 'Castaway ' + esc(p.n) : '@' + esc(p.n)}</div><div class="sub">${esc(p.a)}</div></div><div class="sc">${fmt(p.sc)}<small>points</small></div></div>`;
  }
  function bind() {
    body.querySelectorAll('[data-h]').forEach(el => el.onclick = () => {
      const i = idxOf.get(el.dataset.h);
      if (i !== undefined) { onFocus(i); if (innerWidth < 700) close(); }
    });
  }
  function open(t) {
    tab = t; drawer.classList.add('open');
    tabBtns.forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    render();
  }
  function render() {
    if (tab === 'board') {
      title.textContent = '🏆 Leaderboard';
      const top = [...people].filter(p => p.s !== 'waiting').sort((a, b) => b.sc - a.sc).slice(0, 100);
      body.innerHTML = `<p class="muted" style="padding:0 6px">Points: 1 per day on the island, 2 per comment, 1 per like, 25 per wish that got built, 15 per voyage.</p>`
        + (top.length ? top.map((p, i) => row(p, i + 1)).join('') : `<p class="muted" style="padding:6px">Nobody here yet. The first follower takes the top spot.</p>`);
    } else if (tab === 'people') {
      title.textContent = '👥 People';
      const counts = { all: people.length, home: 0, expedition: 0, waiting: 0, fisher: 0, woodcutter: 0, gatherer: 0 };
      for (const p of people) { counts[p.s] = (counts[p.s] || 0) + 1; if (p.s === 'home' && p.j) counts[p.j] = (counts[p.j] || 0) + 1; }
      const F = [['all', 'All'], ['home', '🏠 Island'], ['expedition', '⛵ At sea'], ['waiting', '🛶 Offshore'], ['fisher', '🎣 Fishing'], ['woodcutter', '🪓 Wood'], ['gatherer', '💧 Water']];
      const list = people.filter(p => (filter === 'all' || p.s === filter || (p.s === 'home' && p.j === filter)) && (!q || p.n.includes(q)));
      body.innerHTML = `<input class="search" id="pq" placeholder="Search @name" value="${esc(q)}">
        <div class="filters">${F.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${l} ${fmt(counts[k] || 0)}</button>`).join('')}</div>`
        + (list.length ? list.slice(0, 300).map(p => row(p, RANK.get(p.n))).join('') : `<p class="muted" style="padding:6px">Nobody matches.</p>`);
      const inp = body.querySelector('#pq');
      inp.oninput = () => { q = inp.value.trim().replace(/^@/, '').toLowerCase(); const pos = inp.selectionStart; render(); const n = body.querySelector('#pq'); n.focus(); n.setSelectionRange(pos, pos); };
      body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; render(); });
    } else if (tab === 'voyage') {
      title.textContent = '⛵ The Odyssey';
      const b = DATA?.boat || {}, e = DATA?.expedition, g = DATA?.goal;
      let h = '';
      if (e) h += `<div class="box"><h3>At sea: ${esc(e.to)}</h3><p>The ${esc(e.boat)} left on Day ${e.left}. Back on Day ${e.back}.</p><div class="bar"><i style="width:${Math.min(100, (day - e.left) / Math.max(1, e.back - e.left) * 100)}%"></i></div>
        <div class="crew">${e.crew.map(n => `<span data-h="${esc(n)}">@${esc(n)}</span>`).join('')}</div></div>`;
      h += `<div class="box"><h3>${b.have ? `Our boat: the ${esc(b.have)}` : 'No boat yet'}</h3>`
        + (b.next ? `<p>Next: the <b>${esc(b.next)}</b>. ${fmt(b.progress)} of ${fmt(b.cost)} wood.</p><div class="bar"><i style="width:${Math.min(100, b.progress / Math.max(1, b.cost) * 100)}%"></i></div>` : '<p>The ship is finished. The whole sea is open.</p>')
        + `<p class="muted" style="margin-top:8px">Comment <b>crew</b> under a post to join the next voyage. Next stop: ${esc(DATA?.voyages_next || 'unknown')}.</p></div>`;
      if (g) h += `<div class="box"><h3>Wish in progress</h3><p>“${esc(g.text)}” by @${esc(g.by)} (${fmt(g.likes)} ♥)</p><div class="bar"><i style="width:${Math.min(100, S.wood / Math.max(1, g.cost) * 100)}%"></i></div><p class="muted">${fmt(S.wood)} of ${fmt(g.cost)} wood</p></div>`;
      if (DATA?.unlocks?.length) h += `<div class="box"><h3>Found at sea</h3><p>${DATA.unlocks.map(esc).join(' · ')}</p></div>`;
      body.innerHTML = h;
    } else if (tab === 'log') {
      title.textContent = '📜 Logbook';
      const L = [...(DATA?.log || [])].reverse();
      body.innerHTML = (L.length ? L.map(l => `<div class="log"><b>Day ${l.day}</b>${esc(l.text)}</div>`).join('') : '<p class="muted" style="padding:6px">Day one has not started yet.</p>')
        + (DATA?.wishes?.length ? `<h3 style="font:700 16px Fraunces,serif;margin:14px 6px 4px">Wishes built</h3>` + [...DATA.wishes].reverse().map(w => `<div class="log"><b>Day ${w.day}</b>${esc(w.title)} · wished by @${esc(w.by)} (${fmt(w.likes)} ♥)</div>`).join('') : '');
    }
    bind();
  }

  // Hauskarte
  const card = document.getElementById('card');
  function showCard(idx, highlight) {
    const r = residents[idx], p = r.p;
    const tiers = ['Raft hut', 'Cabin', 'Two-story house'], need = [0, 40, 120];
    const nt = need[r.tier + 1];
    card.innerHTML = `<button class="x" aria-label="Close">×</button><h2>${r.handle.startsWith('#') ? 'Castaway ' + esc(r.handle) : '@' + esc(r.handle)}</h2>${r.handle.startsWith('#') ? '<p class="sub">A follower without a name yet. Comment under the latest post of @drift.island_ to put your name on this home.</p>' : ''}
      <p class="sub">${STATUS[p.s] || ''}${p.s === 'home' && JOBS[p.j] ? ' · ' + JOBS[p.j] : ''} · arrived on Day ${p.d}</p>
      <p>Right now: <b>${esc(p.a)}</b></p>
      <div class="stats"><div>#${RANK.get(p.n) ?? '–'}<small>rank</small></div><div>${fmt(p.sc)}<small>points</small></div><div>${fmt(p.w)}<small>wishes</small></div><div>${fmt(p.v)}<small>voyages</small></div></div>
      <p style="margin-top:10px">${tiers[r.tier]}${nt ? ` · ${fmt(nt - p.sc)} more points for a <b>${tiers[r.tier + 1]}</b>` : ' · top house'}</p>
      ${nt ? `<div class="bar"><i style="width:${Math.min(100, p.sc / nt * 100)}%"></i></div>` : ''}
      <p class="tip">Comment under any post to earn points. Comment <b>crew</b> to sail on the next voyage.</p>`;
    card.querySelector('.x').onclick = () => { card.style.display = 'none'; highlight(null); };
    card.style.display = 'block';
  }
  function notHere(q) {
    const w = people.find(p => p.n === q && p.s === 'waiting');
    card.innerHTML = `<button class="x" aria-label="Close">×</button>` + (w
      ? `<h2>@${esc(q)} is on a raft</h2><p>You are waiting offshore. A home rises for you as soon as there is enough wood. Comment under the latest post to help.</p>`
      : `<h2>@${esc(q)} isn't here yet</h2><p>Follow <b>@drift.island_</b> and a raft brings you here. New neighbours wash up once a day.</p>`);
    card.querySelector('.x').onclick = () => { card.style.display = 'none'; };
    card.style.display = 'block';
  }
  return { showCard, notHere, close };
}
