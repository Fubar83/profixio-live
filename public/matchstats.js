import { loadMatchReport } from './profixio.js';
import { store, isSettled } from './common.js';
import { isMyTeam } from './mina-lag.js';

// Per-player summaries of played matches, shared by the team statistics (stats.js) and the player
// view (player.js). Only for Mina lag teams: a settled match is fetched once and kept on the device.

const CACHE_VERSION = 3; // 2: players carry their Profixio profile (pid); 3: numbers[]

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

const todaysReports = new Map(); // match id -> report promise, for this page visit only
const cacheKey = (matchId, teamId) => `stats:${matchId}:${teamId}`;

// The players of one team in one played match (a schedule entry), or null when the team has no
// lineup there.
export async function matchPlayers(match, teamId) {
  // Goals and suspensions are often corrected for a while after the final whistle, so a match is
  // only kept from the day after it was played; until then it is fetched fresh on each visit.
  const final = isSettled(match);
  const hit = final && isMyTeam(teamId) && store.get(cacheKey(match.id, teamId), null);
  if (hit?.v === CACHE_VERSION) return hit.players;
  if (!final) {
    // Today's matches are fetched once per page visit (a redraw doesn't fetch them again).
    if (!todaysReports.has(match.id)) todaysReports.set(match.id, loadMatchReport(match.id).catch((err) => { todaysReports.delete(match.id); throw err; }));
    return summarize(await todaysReports.get(match.id), teamId);
  }
  const report = await loadMatchReport(match.id);
  // Kept for the teams in Mina lag (the opponent may be one too); an empty lineup isn't kept in
  // case it is registered later.
  for (const t of report.teams) {
    const players = t.id && isMyTeam(t.id) && summarize(report, t.id);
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

// Link to the player view; with a Profixio profile it can find the player in their other teams.
export function playerHref(p, team) {
  const q = new URLSearchParams({ name: p.name });
  if (team) { q.set('team', team.team); q.set('league', team.league); }
  if (p.pid && p.club) { q.set('club', p.club); q.set('pid', p.pid); }
  return `player.html?${q}`;
}
