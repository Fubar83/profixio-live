import { loadMatchReport } from './profixio.js';

// Per-player summaries of finished matches, shared by the team statistics (stats.js) and the
// player view (player.js). Each match is fetched once and cached on the device per team, since a
// finished match doesn't change.

const CACHE_VERSION = 3; // 2: players carry their Profixio profile (pid); 3: numbers[]

export const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/unavailable */ } },
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
// Same shirt number and first name: the fallback for a name spelled differently between matches
// ("Benjamin Wetterling" / "Benjamin Samuelsson Wetterling", "Lundquist" / "Lundqvist").
export const looseKey = (p) => `${String(p.number).trim()}|${norm(p.name).split(' ')[0]}`;

// Shirt numbers by how often they were worn (most first): [[number, matches], …]
export function numberCounts(list) {
  const counts = new Map();
  for (const p of list) for (const n of p.numbers ?? [p.number]) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));
}
export const logoImg = (src, size) => src
  ? `<img src="${esc(src)}" alt="" class="${size} shrink-0 rounded-lg bg-white object-contain p-0.5" loading="lazy">`
  : `<span class="${size} shrink-0 rounded-lg bg-slate-800"></span>`;

// Per player of one team in one match: goals (from the lineup's Mål column, which is the official
// figure), plus 7-m goals, 2-minute suspensions and cards from the events. A player listed twice
// (e.g. in the goalkeeper's shirt for part of the match) is one player with both numbers.
function summarize(report, teamId) {
  const team = report.teams.find((t) => t.id === teamId);
  if (!team) return null;
  const side = report.homeWebid === teamId ? 'home' : report.awayWebid === teamId ? 'away'
    : report.teams.indexOf(team) === 0 ? 'home' : 'away';
  const goalCol = team.columns.indexOf('Mål');

  const players = [];
  const byName = new Map();
  const byNumber = new Map();
  for (const row of team.players) {
    const pid = row.profile?.id ?? null;
    let p = (pid && players.find((x) => x.pid === pid)) || byName.get(norm(row.name));
    if (!p) {
      players.push(p = { name: row.name, number: row.number, numbers: [], tags: [], pid, club: row.profile?.club ?? null, goals: 0, pen: 0, twoMin: 0, yellow: 0, red: 0 });
      byName.set(norm(row.name), p);
    }
    if (!p.numbers.includes(row.number)) p.numbers.push(row.number);
    p.tags = [...new Set([...p.tags, ...row.tags])];
    p.goals += Number(row.stats[goalCol]) || 0;
    byNumber.set(String(row.number), p);
  }
  for (const e of report.events) {
    if (e.side !== side || (!e.playerName && !e.playerNo)) continue;
    const p = byName.get(norm(e.playerName)) ?? byNumber.get(String(e.playerNo ?? ''));
    if (!p) continue;
    if (e.isGoal && e.isPenalty && !e.isShootoutRound) p.pen++;
    if (e.isYellow) p.yellow++;
    if (e.isRed || e.isFullTimeExpulsion) p.red++;
    // "Utvisning x 2" is one event of 4 minutes: count it as two 2-minute suspensions.
    else if (e.cls === 'expulsion') p.twoMin += Math.max(1, Math.round((e.expulsionMinutes || 2) / 2));
  }
  return players;
}

const cacheKey = (matchId, teamId) => `stats:${matchId}:${teamId}`;
const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The players of one team in one finished match (a schedule entry), or null when the team has no
// lineup there.
export async function matchPlayers(match, teamId) {
  // Goals and suspensions are often corrected for a while after the final whistle, so a match is
  // only cached from the day after it was played; until then it is fetched fresh every time.
  const final = match.isoDate && match.isoDate < localIso(new Date());
  const hit = final && store.get(cacheKey(match.id, teamId), null);
  if (hit?.v === CACHE_VERSION) return hit.players;
  const report = await loadMatchReport(match.id);
  if (!final) return summarize(report, teamId);
  // Cache both teams (the opponent may be another of "Mina lag"); an empty lineup isn't cached in
  // case it is registered later.
  for (const t of report.teams) {
    const players = t.id && summarize(report, t.id);
    if (players?.length) store.set(cacheKey(match.id, t.id), { v: CACHE_VERSION, players });
  }
  return summarize(report, teamId);
}

// Runs fn over items, a few at a time; onEach(i, result | Error) after each one.
export async function eachLimited(items, limit, fn, onEach) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      let result;
      try { result = await fn(items[i], i); } catch (err) { result = err instanceof Error ? err : new Error(String(err)); }
      onEach(i, result);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

export const playedMatches = (team) => team.matches
  .filter((m) => m.hasResult && !m.live)
  .sort((a, b) => `${a.isoDate} ${a.time}`.localeCompare(`${b.isoDate} ${b.time}`));

// Link to the player view. With a Profixio profile it covers all the player's teams.
export function playerHref(p, team) {
  const q = new URLSearchParams({ name: p.name });
  if (team) { q.set('team', team.team); q.set('league', team.league); }
  if (p.pid && p.club) { q.set('club', p.club); q.set('pid', p.pid); }
  return `player.html?${q}`;
}

// "Mina lag" (same storage as team.js): [{ league, team, name, logo, competition }] in
// localStorage 'favoriteTeams', plus the selected one in 'selectedTeams'.
const favKey = (league, team) => `${league}/${team}`;
export const favorites = {
  list: () => store.get('favoriteTeams', []),
  has: (league, team) => favorites.list().some((f) => favKey(f.league, f.team) === favKey(league, team)),
  // Adds or removes; returns whether the team is now in Mina lag. A newly added team becomes the
  // selected one, as when it's added on the Mina lag page.
  toggle(t) {
    const key = favKey(t.league, t.team);
    const rest = favorites.list().filter((f) => favKey(f.league, f.team) !== key);
    if (favorites.has(t.league, t.team)) {
      store.set('favoriteTeams', rest);
      if (store.get('selectedTeams', []).includes(key)) store.set('selectedTeams', []);
      return false;
    }
    store.set('favoriteTeams', [...rest, { league: String(t.league), team: String(t.team), name: t.name, logo: t.logo, competition: t.competition }]);
    store.set('selectedTeams', [key]);
    return true;
  },
};

// A ☆/★ button for adding a team to Mina lag (data-fav="league/team").
export const favButton = (t, cls = '') => {
  const on = favorites.has(t.league, t.team);
  return `<button type="button" data-fav="${esc(favKey(t.league, t.team))}" aria-pressed="${on}" title="${on ? 'Ta bort från Mina lag' : 'Lägg till i Mina lag'}"
    class="flex shrink-0 items-center justify-center rounded-xl text-xl transition hover:bg-slate-800 active:scale-95 ${on ? 'text-away' : 'text-slate-500 hover:text-slate-200'} ${cls}">${on ? '★' : '☆'}</button>`;
};

// How a finished match went for one team: 'win' | 'draw' | 'loss', or null (not finished, no score,
// or the team didn't play). Wins are made to stand out on match cards; losses stay quiet.
export function outcome(m, teamId) {
  if (!m.hasResult || m.live || m.homeGoals == null || m.awayGoals == null) return null;
  const diff = Number(m.homeGoals) - Number(m.awayGoals);
  const ours = m.home.id === teamId ? diff : m.away.id === teamId ? -diff : null;
  if (ours == null || Number.isNaN(ours)) return null;
  return ours > 0 ? 'win' : ours < 0 ? 'loss' : 'draw';
}

export const OUTCOME_STYLE = {
  win: {
    badge: '<span class="rounded-full bg-emerald-500 px-2.5 py-0.5 text-xs font-black text-slate-950">VINST</span>',
    ring: 'ring-2 ring-emerald-500/70 bg-emerald-950/60!',
    score: 'text-emerald-300',
  },
  draw: { badge: '<span class="rounded-full bg-slate-700 px-2.5 py-0.5 text-xs font-bold text-slate-200">OAVGJORT</span>', ring: '', score: '' },
  loss: { badge: '<span class="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-bold text-slate-500">FÖRLUST</span>', ring: '', score: '' },
};
