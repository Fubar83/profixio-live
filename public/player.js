import { esc, today, dayOffset, byTime, logoImg, setMessage, outcome, OUTCOME_STYLE, playedMatches } from './common.js';
import { favorites, favButton, teamKey } from './mina-lag.js';
import { teamData, playerData, onRefresh, refreshing } from './data.js';
import { norm, looseKey, numberCounts, matchPlayers, eachLimited } from './matchstats.js';

// One player's matches: player.html?name=<name>&team=<id>&league=<id>[&club=<id>&pid=<id>].
// A match counts when the player is in its lineup. Only Mina lag teams' matches are searched:
// with a Profixio profile (club + pid), those of the player's teams that are in Mina lag (their other
// teams are listed with ☆); without one, every Mina lag team, by name.

const $ = (id) => document.getElementById(id);
const els = {
  back: $('back'), number: $('number'), name: $('player-name'), club: $('player-club'), link: $('profixio-link'),
  teams: $('teams'), summary: $('summary'), matches: $('matches'), navStats: $('nav-stats'),
};

const CONCURRENCY = 4;
const params = new URL(location.href).searchParams;
const ctx = {
  name: params.get('name') || '',
  team: Number(params.get('team')) || null,
  league: params.get('league'),
  club: params.get('club'),
  pid: params.get('pid'),
};

const state = {
  teams: [], // Mina lag teams searched: { key, league, team, name, logo, competition, byName }
  others: [], // the player's other teams (profile), not in Mina lag: listed, nothing fetched
  rows: [], // played matches the player was in: { match, teamKey, stats }
  done: 0,
  total: 0,
  failed: 0,
  filter: null, // a team key, or null for all
};

const isPlayer = (p) => (ctx.pid && p.pid ? String(p.pid) === String(ctx.pid) : norm(p.name) === norm(ctx.name));

// The player in each match: by profile id or name; where neither finds them (the name spelled
// differently and no profile link), by shirt number + first name as seen in their other matches
// for the same team.
function findRows(played, results) {
  const exact = played.map((x, i) => results[i]?.find(isPlayer) ?? null);
  const keys = (p, teamKey) => (p.numbers ?? [p.number]).map((n) => `${teamKey}|${looseKey({ name: p.name, number: n })}`);
  const known = new Set(exact.flatMap((p, i) => (p ? keys(p, played[i].teamKey) : [])));
  return played.map((x, i) => {
    const stats = exact[i] ?? results[i]?.find((p) => (!ctx.pid || !p.pid) && keys(p, x.teamKey).some((k) => known.has(k)));
    return stats ? { match: x.match, teamKey: x.teamKey, stats } : null;
  }).filter(Boolean); // keeps match order
}

function totals(rows) {
  const t = { games: rows.length, goals: 0, pen: 0, twoMin: 0, yellow: 0, red: 0 };
  for (const r of rows) for (const k of ['goals', 'pen', 'twoMin', 'yellow', 'red']) t[k] += r.stats[k];
  return t;
}

const statLine = (t, withGames) => [
  withGames ? `<b class="text-slate-100">${t.games}</b> ${t.games === 1 ? 'match' : 'matcher'}` : '',
  `<b class="text-slate-100">${t.goals}</b> mål${t.pen ? ` <span class="text-slate-500">(${t.pen} 7-m)</span>` : ''}`,
  t.twoMin ? `<b class="text-slate-100">${t.twoMin}</b>×2 min` : '',
  t.yellow ? `<span class="inline-block h-3.5 w-2.5 rounded-[2px] bg-yellow-400 align-[-1px]"></span>${t.yellow > 1 ? ` ${t.yellow}` : ''}` : '',
  t.red ? `<span class="inline-block h-3.5 w-2.5 rounded-[2px] bg-red-500 align-[-1px]"></span>${t.red > 1 ? ` ${t.red}` : ''}` : '',
].filter(Boolean).join(' · ');

// ---------- rendering ----------

function render() {
  // Header: name and the most worn shirt number (all of them on the team cards).
  const latest = state.rows.at(-1)?.stats;
  if (latest) {
    els.name.textContent = latest.name;
    els.number.textContent = numberCounts(state.rows.map((r) => r.stats))[0]?.[0] ?? '';
    document.title = `${latest.name} – matcher`;
  }
  els.number.hidden = !latest; // no matches found (yet): no number to show

  // Team cards (with totals); with more than one team, a card for all of them first.
  // Teams only searched by name are shown once the player turns up in them.
  const loading = state.done < state.total;
  const cards = state.teams
    .map((t) => ({ key: t.key, title: t.name, sub: t.competition, logo: t.logo, byName: t.byName, rows: state.rows.filter((r) => r.teamKey === t.key) }))
    .filter((c) => !c.byName || c.rows.length);
  if (loading && state.filter && !cards.some((c) => c.key === state.filter)) state.filter = null;
  if (cards.length > 1) cards.unshift({ key: null, title: 'Alla lag', sub: `${cards.length} lag`, logo: null, rows: state.rows });
  const numbers = (rows) => numberCounts(rows.map((r) => r.stats)).map(([n, count]) => `#${n}${count < rows.length ? ` (${count})` : ''}`).join(' ');
  els.teams.innerHTML = state.rows.length || state.done >= state.total
    ? cards.map((c) => {
      const on = state.filter === c.key || cards.length === 1;
      const team = c.key && state.teams.find((t) => t.key === c.key);
      return `<div class="flex items-center gap-1 rounded-2xl pr-1.5 transition ${on ? 'bg-home/10 ring-2 ring-home' : 'bg-slate-900 ring-1 ring-slate-800 hover:bg-slate-800'}">
        <button type="button" data-team="${esc(c.key ?? '')}" aria-pressed="${on}" ${cards.length === 1 ? 'disabled' : ''} class="flex min-w-0 flex-1 items-center gap-3 p-3 text-left">
          ${c.logo ? logoImg(c.logo, 'size-10') : '<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-lg">∑</span>'}
          <span class="min-w-0 flex-1">
            <span class="block truncate font-bold">${esc(c.title)}</span>
            <span class="block truncate text-xs text-slate-400">${esc(c.sub || '')}</span>
            <span class="mt-1 block text-sm text-slate-300">${statLine(totals(c.rows), true)}</span>
            ${c.rows.length ? `<span class="mt-0.5 block truncate text-xs text-slate-500 tabular-nums">${esc(numbers(c.rows))}</span>` : ''}
          </span>
        </button>
        ${team ? favButton(team, 'size-11') : ''}
      </div>`;
    }).join('')
    : '';

  // The player's other teams: matches are only looked up in Mina lag teams, so these offer ☆.
  els.teams.innerHTML += state.others.map((t) => `
    <div class="flex items-center gap-1 rounded-2xl bg-slate-900/60 pr-1.5 ring-1 ring-slate-800 ring-dashed">
      <div class="flex min-w-0 flex-1 items-center gap-3 p-3 opacity-70">
        ${logoImg(t.logo, 'size-10')}
        <span class="min-w-0 flex-1">
          <span class="block truncate font-bold">${esc(t.name)}</span>
          <span class="mt-1 block text-xs text-slate-400">Lägg till i Mina lag för att se matcherna</span>
        </span>
      </div>
      ${favButton(t, 'size-11')}
    </div>`).join('');

  const parts = [];
  if (state.done < state.total) parts.push(`Letar i lagens matcher… ${state.done}/${state.total}`);
  if (refreshing()) parts.push('uppdaterar…');
  if (state.failed) parts.push(`<span class="text-red-400">${state.failed} matcher kunde inte hämtas</span>`);
  els.summary.innerHTML = parts.join(' · ');

  const shown = state.rows.filter((r) => state.filter == null || r.teamKey === state.filter).reverse(); // latest first
  if (!shown.length) {
    els.matches.innerHTML = state.done >= state.total && state.total
      ? '<div class="py-10 text-center text-lg text-slate-400">Inga spelade matcher hittades.</div>' : '';
    return;
  }
  const multi = new Set(state.rows.map((r) => r.teamKey)).size > 1;
  const yesterday = dayOffset(-1);
  let html = '';
  let lastDate = null;
  for (const r of shown) {
    const m = r.match;
    if (m.date !== lastDate) {
      const label = m.isoDate === today() ? 'Idag' : m.isoDate === yesterday ? 'Igår' : null;
      html += `<h2 class="mt-6 mb-2 text-sm font-bold tracking-wide text-slate-400 uppercase">${esc(label ?? m.date ?? '')}${label ? ` <span class="font-normal normal-case text-slate-500">${esc(m.date)}</span>` : ''}</h2>`;
      lastDate = m.date;
    }
    const ourId = Number(r.teamKey.split('/')[1]);
    const style = OUTCOME_STYLE[outcome(m, ourId)] ?? null;
    const line = (t, goals) => `
      <span class="flex items-center gap-2.5">
        ${logoImg(t.logo, 'size-7')}
        <span class="min-w-0 flex-1 truncate ${t.id === ourId ? 'font-extrabold text-slate-50' : 'font-medium text-slate-300'}">${esc(t.name)}</span>
        <span class="w-8 shrink-0 text-right text-xl font-black tabular-nums ${t.id === ourId && style ? style.score : ''}">${esc(goals ?? '')}</span>
      </span>`;
    const team = state.teams.find((t) => t.key === r.teamKey);
    html += `<a class="mb-3 flex items-center gap-3 rounded-2xl bg-slate-900 p-3 ${style?.ring || 'ring-1 ring-slate-800'} transition hover:bg-slate-800 active:scale-[0.99] sm:gap-4 sm:p-4" href="index.html?match=${m.id}">
      <span class="w-14 shrink-0 self-start pt-0.5 text-xl font-bold tabular-nums sm:w-16 sm:text-2xl">${esc(m.time || '')}</span>
      <span class="min-w-0 flex-1 space-y-1.5 text-lg">
        ${line(m.home, m.homeGoals)}
        ${line(m.away, m.awayGoals)}
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-sm text-slate-400">
          ${style ? style.badge : ''}
          <span class="rounded-full bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-300 tabular-nums">${esc((r.stats.numbers ?? [r.stats.number]).map((n) => `#${n}`).join(' / '))}</span>
          <span>${statLine(r.stats, false)}</span>
          ${multi ? `<span class="min-w-0 truncate text-slate-500">${esc(team?.competition || team?.name || '')}</span>` : ''}
        </span>
      </span>
      <svg class="size-6 shrink-0 text-slate-600" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m9 5 7 7-7 7"/></svg>
    </a>`;
  }
  els.matches.innerHTML = html;
}

els.teams.addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) {
    const t = [...state.teams, ...state.others].find((x) => x.key === fav.dataset.fav);
    if (!t) return;
    favorites.toggle(t);
    return run(); // the team's matches are searched (or dropped) according to Mina lag
  }
  const b = e.target.closest('[data-team]');
  if (!b) return;
  state.filter = b.dataset.team || null;
  render();
});

// ---------- loading ----------

async function start() {
  els.name.textContent = ctx.name || 'Spelare';
  if (ctx.team && ctx.league) {
    const stats = `stats.html?team=${ctx.team}&league=${encodeURIComponent(ctx.league)}`;
    els.back.href = stats;
    els.navStats.href = stats;
    els.navStats.hidden = false;
  } else {
    els.back.textContent = '← Mina lag';
  }
  if (!ctx.name && !ctx.pid) return setMessage('Ingen spelare vald.');
  // Drawn from the device cache first (completed matches), then again if Profixio has something new.
  onRefresh(({ changed }) => (changed || !state.total ? run() : render()));
  await run();
}

let runId = 0;

async function run() {
  const id = ++runId;
  // Which teams: the player's matches are only looked up in Mina lag teams. With a profile, those
  // of their teams (the profile lists them) that are in Mina lag; without, every Mina lag team, by
  // name. Plus the team the link came from when it's in Mina lag.
  if (!state.teams.length) setMessage('Hämtar spelarens lag…');
  let teams = [];
  if (ctx.club && ctx.pid) {
    try {
      const p = await playerData(ctx.club, ctx.pid);
      if (p.name) els.name.textContent = p.name;
      if (p.name && !ctx.name) ctx.name = p.name;
      els.club.textContent = p.club || '';
      els.link.href = p.url;
      els.link.hidden = false;
      teams = p.teams;
    } catch { /* fall back to the team the link came from */ }
  }
  const same = (a, b) => teamKey(a) === teamKey(b);
  const from = ctx.team && { league: ctx.league, team: ctx.team }; // the team the link came from
  const mine = favorites.list().map((f) => ({ league: f.league, team: Number(f.team), name: f.name, logo: f.logo }));
  state.others = teams.filter((t) => !mine.some((f) => same(f, t))).map((t) => ({ ...t, key: teamKey(t) }));
  teams = ctx.pid
    ? mine.filter((f) => teams.some((t) => same(t, f)) || (from && same(f, from)))
    : mine.map((f) => ({ ...f, byName: !(from && same(f, from)) }));
  if (!teams.length) {
    Object.assign(state, { teams: [], rows: [], total: 0, done: 0, failed: 0 });
    render();
    return setMessage(state.others.length ? '' : 'Spelarens matcher visas för lagen i Mina lag.');
  }

  const loaded = await Promise.allSettled(teams.map((t) => teamData(t.league, t.team)));
  if (id !== runId) return;
  const played = [];
  const found = [];
  loaded.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    const t = r.value;
    const key = teamKey({ league: t.league, team: t.teamId });
    found.push({ key, league: t.league, team: t.teamId, name: t.name || teams[i].name, logo: t.logo || teams[i].logo, competition: t.competition, byName: !!teams[i].byName });
    for (const m of playedMatches(t)) played.push({ match: m, teamKey: key, teamId: t.teamId });
  });
  if (!found.length) return setMessage('Kunde inte hämta spelarens lag.', true);
  state.teams = found;
  // The team the link came from first, then by competition name.
  state.teams.sort((a, b) => (b.team === ctx.team) - (a.team === ctx.team) || (a.competition || '').localeCompare(b.competition || '', 'sv'));
  played.sort((a, b) => byTime(a.match, b.match));

  Object.assign(state, { total: played.length, done: 0, failed: 0 });
  setMessage(played.length || refreshing() ? '' : 'Lagen har inte spelat några matcher än.');
  render();

  const results = new Array(played.length);
  await eachLimited(played, CONCURRENCY, (x) => matchPlayers(x.match, x.teamId), (i, r) => {
    if (id !== runId) return;
    if (r instanceof Error) state.failed++;
    else results[i] = r;
    state.done++;
    state.rows = findRows(played, results);
    render();
  });
}

start();
