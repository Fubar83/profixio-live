import { loadTeam, loadPlayer } from './profixio.js';
import { store, DAY, isPlayed, isSettled } from './common.js';
import { favorites, isMyTeam } from './mina-lag.js';

// Team schedules and player profiles for the statistics and player pages.
//
// A Mina lag team's settled matches (completed before today) are kept on the device: the page is
// drawn from them at once while Profixio is asked in the background, and when something new comes
// in the page is told to redraw (onRefresh). Today's, live and upcoming matches always come from
// Profixio. Everything else (other teams, player profiles) is fetched once per page visit and not
// kept. Per-match player summaries follow the same rule in matchstats.js.

const VERSION = 1;

const memory = new Map(); // key -> fresh data fetched during this page visit
const inflight = new Map(); // key -> promise of a fetch in progress
const listeners = new Set();
let changed = false;

// cb({ changed }) once background refreshes have settled; changed: something new came in.
export const onRefresh = (cb) => listeners.add(cb);
export const refreshing = () => inflight.size > 0;

function settle() {
  if (inflight.size) return;
  const c = changed;
  changed = false;
  for (const cb of listeners) cb({ changed: c });
}

// Fetched once per page visit (concurrent callers share the request).
function once(key, fetch) {
  if (memory.has(key)) return Promise.resolve(memory.get(key));
  if (!inflight.has(key)) {
    const p = fetch()
      .then((data) => { memory.set(key, data); return data; })
      .finally(() => { inflight.delete(key); setTimeout(settle); });
    inflight.set(key, p);
  }
  return inflight.get(key);
}

// ---------- teams ----------

const teamKey = (league, teamId) => `team:${league}/${teamId}`;
// A season whose last match is two weeks gone has nothing left to happen: kept whole, and only
// checked again after a week.
const seasonOver = (t) => t.matches.length > 0 && t.matches.every((m) => m.isoDate && Date.parse(m.isoDate) < Date.now() - 14 * DAY);
const toStore = (t) => ({ ...t, over: seasonOver(t), matches: seasonOver(t) ? t.matches : t.matches.filter(isSettled) });
const signature = (t) => `${t.name}|${t.matches.filter(isPlayed).map((m) => `${m.id}:${m.homeGoals}-${m.awayGoals}`).join(',')}`;

// What's kept of a Mina lag team (settled matches only), or null.
export function storedTeam(league, teamId) {
  const hit = store.get(teamKey(league, teamId), null);
  return hit?.v === VERSION ? hit.data : null;
}

// Every freshly loaded schedule passes here: a Mina lag team's settled matches are kept, and its
// saved name, logo and competition follow Profixio's.
export function rememberTeam(t) {
  if (!isMyTeam(t.teamId)) return;
  store.set(teamKey(t.league, t.teamId), { v: VERSION, at: Date.now(), data: toStore(t) });
  favorites.update({ league: t.league, team: t.teamId, name: t.name, logo: t.logo, competition: t.competition });
}

// A team's schedule (as loadTeam returns it). For a Mina lag team it may come from the device
// (settled matches only, which is all the statistics and player pages use) while the background
// refresh brings today's.
export function teamData(league, teamId) {
  const key = teamKey(league, teamId);
  const fetch = () => loadTeam(league, teamId).then((t) => { rememberTeam(t); return t; });
  if (memory.has(key) || inflight.has(key) || !isMyTeam(teamId)) return once(key, fetch);

  const hit = store.get(key, null);
  if (hit?.v !== VERSION) return once(key, fetch); // nothing usable kept: wait for Profixio
  if (hit.data.over && Date.now() - hit.at < 7 * DAY) {
    memory.set(key, hit.data);
  } else {
    once(key, fetch)
      .then((fresh) => { if (signature(fresh) !== signature(hit.data)) changed = true; })
      .catch(() => { /* keep showing the kept data */ });
  }
  return Promise.resolve(hit.data);
}

// ---------- players ----------

// Which teams a player is in, from their Profixio profile.
export const playerData = (club, pid) => once(`player:${club}/${pid}`, () => loadPlayer(club, pid));
