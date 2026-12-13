import { loadTeam, loadClubTeams, ProfixioError } from './profixio.js';
import { store, esc, norm, looseKey, numberCounts, logoImg, matchPlayers, eachLimited, playedMatches, playerHref, favorites, favButton } from './matchstats.js';

// Player statistics for one team over its played matches: stats.html?team=<id>&league=<id>.
// Each finished match's lineup + events is fetched once and its per-player summary is cached on the
// device (a finished match doesn't change), so revisits only fetch newly played matches.

const $ = (id) => document.getElementById(id);
const els = {
  back: $('back'), fav: $('fav'), seasons: $('seasons'), logo: $('team-logo'), name: $('team-name'), competition: $('team-competition'),
  summary: $('summary'), message: $('message'), table: $('table'), navStats: $('nav-stats'),
};

const CONCURRENCY = 4;

// Columns: key, header, long label (tooltip), value, how it's shown.
const COLUMNS = [
  { key: 'games', head: 'M', label: 'Matcher', value: (p) => p.games },
  { key: 'goals', head: 'Mål', label: 'Mål', value: (p) => p.goals },
  { key: 'avg', head: 'Snitt', label: 'Mål/match', value: (p) => (p.games ? p.goals / p.games : 0), show: (v) => v.toFixed(1).replace('.', ',') },
  { key: 'pen', head: '7-m', label: '7-m-mål', value: (p) => p.pen },
  { key: 'twoMin', head: '2 min', label: '2 min', value: (p) => p.twoMin },
  { key: 'yellow', head: 'Gult', label: 'Gula kort', value: (p) => p.yellow },
  { key: 'red', head: 'Rött', label: 'Röda kort', value: (p) => p.red },
];

const state = {
  team: null,
  teamRef: null,
  players: [],
  done: 0,
  total: 0,
  failed: 0,
  noLineup: 0,
  sort: store.get('statsSort', { key: 'goals', dir: 'desc' }),
};

function setMessage(text, error = false) {
  els.message.textContent = text;
  els.message.classList.toggle('text-red-400', error);
  els.message.classList.toggle('text-slate-400', !error);
}

// ---------- totals ----------

// A player is the same across matches by their Profixio profile id when they have one (the name is
// sometimes spelled differently, and the profile link is sometimes missing), otherwise by name, and
// last by shirt number + first name.
const newTotals = () => ({ list: [], byPid: new Map(), byName: new Map(), byLoose: new Map() });

function add(totals, matchList) {
  for (const p of matchList) {
    const pid = p.pid ? String(p.pid) : null;
    const nums = p.numbers ?? [p.number];
    let t = (pid && totals.byPid.get(pid)) || totals.byName.get(norm(p.name))
      || nums.map((n) => totals.byLoose.get(looseKey({ name: p.name, number: n }))).find(Boolean);
    if (t && pid && t.pid && String(t.pid) !== pid) t = null; // same name, another player
    if (!t) totals.list.push(t = { tags: [], pid: null, club: null, matches: [], games: 0, goals: 0, pen: 0, twoMin: 0, yellow: 0, red: 0 });
    if (pid) { Object.assign(t, { pid, club: p.club }); totals.byPid.set(pid, t); }
    totals.byName.set(norm(p.name), t);
    for (const n of nums) totals.byLoose.set(looseKey({ name: p.name, number: n }), t);
    t.name = p.name; // matches are added oldest first, so this ends as the latest spelling
    // Players can wear several numbers (e.g. the goalkeeper's shirt now and then): the most worn
    // one is "their" number, the others are listed after the name.
    t.matches.push({ numbers: nums });
    t.numbers = numberCounts(t.matches).map(([n]) => n);
    t.number = t.numbers[0];
    t.tags = [...new Set([...t.tags, ...p.tags.filter((x) => x === 'GK' || x === 'MV')])];
    t.games++;
    for (const k of ['goals', 'pen', 'twoMin', 'yellow', 'red']) t[k] += p[k];
  }
}

// ---------- rendering ----------

function compare(a, b) {
  const { key, dir } = state.sort;
  const sign = dir === 'asc' ? 1 : -1;
  if (key === 'name') return sign * a.name.localeCompare(b.name, 'sv');
  if (key === 'number') return sign * ((Number(a.number) || 0) - (Number(b.number) || 0));
  const col = COLUMNS.find((c) => c.key === key);
  return sign * (col.value(a) - col.value(b))
    || b.goals - a.goals || b.games - a.games || a.name.localeCompare(b.name, 'sv');
}

function setSort(key) {
  const same = state.sort.key === key;
  // Numbers start high-to-low, names A–Ö; tapping the active sort again flips it.
  const first = key === 'name' || key === 'number' ? 'asc' : 'desc';
  state.sort = { key, dir: same ? (state.sort.dir === 'asc' ? 'desc' : 'asc') : first };
  store.set('statsSort', state.sort);
  render();
}

const arrow = (key) => (state.sort.key === key ? (state.sort.dir === 'asc' ? ' ▲' : ' ▼') : '');

function render() {
  const loading = state.done < state.total;
  const parts = [];
  if (state.total) parts.push(loading ? `Hämtar matcher… ${state.done}/${state.total}` : `${state.total} spelade matcher`);
  if (state.noLineup) parts.push(`${state.noLineup} utan laguppställning`);
  if (state.failed) parts.push(`<span class="text-red-400">${state.failed} kunde inte hämtas</span>`);
  els.summary.innerHTML = parts.join(' · ');

  if (!state.players.length) {
    els.table.innerHTML = '';
    return;
  }

  const rows = [...state.players].sort(compare);
  const th = (key, label, title, cls = '') => `<th scope="col" class="p-0 ${cls}" aria-sort="${state.sort.key === key ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
      <button type="button" data-sort="${key}" title="${esc(title)}" class="h-11 w-full px-2 font-bold whitespace-nowrap ${state.sort.key === key ? 'text-slate-50' : 'text-slate-400 hover:text-slate-200'}">${esc(label)}${arrow(key)}</button></th>`;
  const cell = (col, p) => {
    const v = col.value(p);
    const active = state.sort.key === col.key;
    return `<td class="px-2 py-2 text-center tabular-nums ${active ? 'font-black text-slate-50' : v ? 'text-slate-200' : 'text-slate-600'}">${esc(col.show ? col.show(v) : v)}</td>`;
  };
  const sticky = 'sticky left-0 z-10 bg-slate-900';

  // Re-rendering replaces the table: keep its sideways scroll so a tapped column stays in view.
  const scrollLeft = els.table.firstElementChild?.scrollLeft ?? 0;
  els.table.innerHTML = `
    <div class="mt-3 overflow-x-auto rounded-2xl bg-slate-900 ring-1 ring-slate-800">
      <table class="w-full min-w-[34rem] border-collapse text-base">
        <thead class="border-b border-slate-800 text-sm">
          <tr>
            ${th('number', '#', 'Nummer', `${sticky} w-10 text-left`)}
            ${th('name', 'Spelare', 'Namn', `${sticky} left-10 text-left [&>button]:text-left`)}
            ${COLUMNS.map((c) => th(c.key, c.head, c.label, 'text-center')).join('')}
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/70">
          ${rows.map((p) => `<tr>
            <td class="${sticky} px-2 py-2 text-right font-bold text-slate-400 tabular-nums">${esc(p.number)}</td>
            <td class="${sticky} left-10 max-w-40 truncate px-2 py-2 font-semibold sm:max-w-none"><a href="${esc(playerHref(p, state.teamRef))}" class="underline decoration-slate-600 underline-offset-4 hover:decoration-home">${esc(p.name)}</a>${p.tags.length ? ` <span class="rounded bg-slate-800 px-1 text-xs font-bold text-slate-400">${esc(p.tags[0])}</span>` : ''}${p.numbers.length > 1 ? ` <span class="text-xs font-normal text-slate-500" title="Har också spelat med ${esc(p.numbers.slice(1).join(', '))}">även ${esc(p.numbers.slice(1).map((n) => `#${n}`).join(' '))}</span>` : ''}</td>
            ${COLUMNS.map((c) => cell(c, p)).join('')}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="mt-3 text-sm text-slate-500">M = matcher i laguppställningen. 7-m och utvisningar räknas från matchhändelserna; en dubbel utvisning (2×2) räknas som två.</p>`;
  els.table.firstElementChild.scrollLeft = scrollLeft;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]');
  if (b) setSort(b.dataset.sort);
});

// ---------- Mina lag ----------

const favTeam = () => ({ league: state.teamRef.league, team: state.teamRef.team, name: state.team.name, logo: state.team.logo, competition: state.team.competition });
function renderFav() {
  els.fav.innerHTML = favButton(favTeam(), 'size-9');
}
els.fav.addEventListener('click', (e) => {
  if (!e.target.closest('[data-fav]')) return;
  favorites.toggle(favTeam());
  renderFav();
});

// ---------- last season ----------

// "Pojkar - P12 Syd" / "P11 Syd (Pojkar)" -> { kind: 'P', age: 12 }
const ageGroup = (s) => {
  const m = String(s ?? '').match(/\b([PF])(\d{1,2})\b/);
  return m && { kind: m[1], age: Number(m[2]) };
};

// The club's teams one age group younger, from the club page (which lists last season's teams).
// Shown only when they really are from an earlier season than this team.
async function showLastSeason(team) {
  const group = ageGroup(team.competition);
  if (!team.club || !group) return;
  try {
    const candidates = (await loadClubTeams(team.club)).filter((t) => {
      const g = ageGroup(t.competition);
      return g && g.kind === group.kind && g.age === group.age - 1;
    });
    if (!candidates.length) return;
    const probe = await loadTeam(candidates[0].league, candidates[0].team);
    if (!probe.season || !team.season || probe.season >= team.season) return;
    els.seasons.innerHTML = `<span class="text-slate-400">Säsong ${esc(probe.season)}:</span>` + candidates.map((t) => `
      <a href="stats.html?team=${t.team}&league=${t.league}" class="flex h-9 items-center gap-1 rounded-full bg-slate-900 px-3 font-semibold ring-1 ring-slate-700 transition hover:ring-home">
        ${esc(t.name)} <span class="font-normal text-slate-400">${esc(t.level || t.competition || '')}</span> ›</a>`).join('');
  } catch { /* nice to have */ }
}

// ---------- loading ----------

async function start() {
  const params = new URL(location.href).searchParams;
  const league = params.get('league');
  const teamId = Number(params.get('team'));
  if (!league || !teamId) {
    setMessage('Välj ett lag under Mina lag för att se statistik.');
    return;
  }
  els.navStats.href = location.href;
  const isFav = store.get('favoriteTeams', []).some((f) => f.league === league && Number(f.team) === teamId);
  els.back.href = isFav ? 'team.html' : `team.html?team=${teamId}&league=${league}`;

  setMessage('Hämtar lagets matcher…');
  let team;
  try {
    team = await loadTeam(league, teamId);
  } catch (err) {
    setMessage(err instanceof ProfixioError && err.status === 404 ? 'Hittade inte laget.' : `Kunde inte hämta laget: ${err.message}`, true);
    return;
  }
  state.team = team;
  state.teamRef = { league, team: teamId };
  els.name.textContent = team.name || `Lag ${teamId}`;
  els.competition.textContent = [team.competition, team.season && `säsong ${team.season}`].filter(Boolean).join(' · ');
  renderFav();
  showLastSeason(team);
  els.logo.innerHTML = logoImg(team.logo, 'size-12 sm:size-14');
  document.title = `${team.name || 'Lag'} – statistik`;

  const played = playedMatches(team);
  state.total = played.length;
  if (!played.length) {
    // Younger age groups' series often have neither results nor lineups registered in Profixio.
    const past = team.matches.some((m) => m.isoDate && m.isoDate < new Date().toISOString().slice(0, 10));
    setMessage(past ? 'Profixio har inga resultat eller laguppställningar för den här serien (vanligt i yngre åldrar).' : 'Laget har inte spelat några matcher än.');
    return;
  }
  setMessage('');
  render();

  // Fetch a few at a time; totals are rebuilt in match order so each player's latest name wins.
  const results = new Array(played.length);
  await eachLimited(played, CONCURRENCY, (m) => matchPlayers(m, teamId), (i, r) => {
    if (r instanceof Error) state.failed++;
    else if (!r?.length) state.noLineup++;
    results[i] = r instanceof Error ? null : r;
    state.done++;
    const totals = newTotals();
    for (const x of results) if (x) add(totals, x);
    state.players = totals.list;
    render();
  });
  if (!state.players.length) setMessage('Inga laguppställningar registrerade i lagets matcher.');
}

start();
