import { ProfixioError } from './profixio.js';
import { store, esc, today, logoImg, setMessage, playedMatches } from './common.js';
import { favorites, favButton } from './mina-lag.js';
import { teamData, onRefresh, refreshing } from './data.js';
import { norm, looseKey, numberCounts, matchPlayers, eachLimited, playerHref } from './matchstats.js';

// Player statistics for one Mina lag team over its played matches: stats.html?team=<id>&league=<id>.
// Each match's lineup and events take one request, so other teams get an offer to add them instead.
// Settled matches are kept on the device, so revisits only fetch newly played ones.

const $ = (id) => document.getElementById(id);
const els = {
  back: $('back'), fav: $('fav'), logo: $('team-logo'), name: $('team-name'), competition: $('team-competition'),
  summary: $('summary'), table: $('table'), navStats: $('nav-stats'),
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
  locked: false, // not in Mina lag: no statistics fetched
  sort: store.get('statsSort', { key: 'goals', dir: 'desc' }),
};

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
  if (state.locked) {
    // Not in Mina lag: one clear way in, instead of an instruction to find the small ☆.
    els.summary.innerHTML = '';
    els.table.innerHTML = `
      <div class="mt-6 rounded-2xl bg-slate-900 p-5 text-center ring-1 ring-slate-800">
        <p class="text-lg text-slate-300">Statistik visas för lagen i Mina lag.</p>
        <p class="mt-1 text-sm text-slate-500">Den hämtas match för match, så den finns bara för lagen du följer.</p>
        <button type="button" data-add class="btn-primary mt-4">☆ Lägg till i Mina lag</button>
      </div>`;
    return;
  }
  const loading = state.done < state.total;
  const parts = [];
  if (state.total) parts.push(loading ? `Hämtar matcher… ${state.done}/${state.total}` : `${state.total} spelade matcher`);
  if (state.noLineup) parts.push(`${state.noLineup} utan laguppställning`);
  if (refreshing()) parts.push('uppdaterar…');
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
  if (e.target.closest('[data-add]')) toggleFav();
});

// ---------- Mina lag ----------

const favTeam = () => ({ league: state.teamRef.league, team: state.teamRef.team, name: state.team.name, logo: state.team.logo, competition: state.team.competition });
function renderFav() {
  els.fav.innerHTML = favButton(favTeam(), 'size-9');
}
// Statistics are for Mina lag teams: adding the team loads them, removing it clears them.
function toggleFav() {
  favorites.toggle(favTeam());
  renderFav();
  run(state.teamRef.league, state.teamRef.team);
}
els.fav.addEventListener('click', (e) => { if (e.target.closest('[data-fav]')) toggleFav(); });

// ---------- loading ----------

// Drawn from the device cache first (completed matches), then again if Profixio has something new.
let runId = 0;

async function start() {
  const params = new URL(location.href).searchParams;
  const league = params.get('league');
  const teamId = Number(params.get('team'));
  if (!league || !teamId) {
    setMessage('Välj ett lag under Mina lag för att se statistik.');
    return;
  }
  els.navStats.href = location.href;
  els.back.href = favorites.has(league, teamId) ? 'team.html' : `team.html?team=${teamId}&league=${league}`;
  state.teamRef = { league, team: teamId };
  onRefresh(({ changed }) => (changed || !state.total ? run(league, teamId) : render()));
  await run(league, teamId);
}

async function run(league, teamId) {
  const id = ++runId;
  if (!state.team) setMessage('Hämtar lagets matcher…');
  let team;
  try {
    team = await teamData(league, teamId);
  } catch (err) {
    setMessage(err instanceof ProfixioError && err.status === 404 ? 'Hittade inte laget.' : `Kunde inte hämta laget: ${err.message}`, true);
    return;
  }
  if (id !== runId) return;
  state.team = team;
  els.name.textContent = team.name || `Lag ${teamId}`;
  els.competition.textContent = team.competition || '';
  renderFav();
  els.logo.innerHTML = logoImg(team.logo, 'size-12 sm:size-14');
  document.title = `${team.name || 'Lag'} – statistik`;

  state.locked = !favorites.has(league, teamId);
  if (state.locked) {
    Object.assign(state, { players: [], total: 0, done: 0, failed: 0, noLineup: 0 });
    setMessage('');
    return render();
  }

  const played = playedMatches(team);
  Object.assign(state, { total: played.length, done: 0, failed: 0, noLineup: 0 });
  if (!played.length) {
    state.players = [];
    render();
    if (refreshing()) return setMessage('Hämtar lagets matcher…'); // the cache may just be empty yet
    // Younger age groups' series often have neither results nor lineups registered in Profixio.
    const past = team.matches.some((m) => m.isoDate && m.isoDate < today());
    setMessage(past ? 'Profixio har inga resultat eller laguppställningar för den här serien (vanligt i yngre åldrar).' : 'Laget har inte spelat några matcher än.');
    return;
  }
  setMessage('');
  render();

  // A few at a time (stored ones are instant); totals are rebuilt in match order so each player's
  // latest name wins.
  const results = new Array(played.length);
  await eachLimited(played, CONCURRENCY, (m) => matchPlayers(m, teamId), (i, r) => {
    if (id !== runId) return;
    if (r instanceof Error) state.failed++;
    else if (!r?.length) state.noLineup++;
    results[i] = r instanceof Error ? null : r;
    state.done++;
    const totals = newTotals();
    for (const x of results) if (x) add(totals, x);
    state.players = totals.list;
    render();
  });
  if (id === runId && !state.players.length && state.done === state.total) setMessage('Inga laguppställningar registrerade i lagets matcher.');
}

start();
