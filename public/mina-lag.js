import { store, esc } from './common.js';

// "Mina lag": the teams saved on this device, and the one rule that follows from it: statistics are
// only fetched, and data only kept on the device, for these teams.
//
// localStorage 'favoriteTeams': [{ league, team, name, logo, competition }] (ids as strings), and
// 'selectedTeams': [key] — the team the Mina lag page lists (an array for older saved data).
// A team's key is "league/team".

export const teamKey = (t) => `${t.league}/${t.team}`;
const entry = (t) => ({ league: String(t.league), team: String(t.team), name: t.name, logo: t.logo, competition: t.competition || null });

export const favorites = {
  list: () => store.get('favoriteTeams', []),
  has: (league, team) => favorites.list().some((f) => f.league === String(league) && f.team === String(team)),

  // The listed team: the stored one if it's still in Mina lag, otherwise the first.
  selectedKey() {
    const list = favorites.list();
    const stored = store.get('selectedTeams', []);
    return stored.find((k) => list.some((f) => teamKey(f) === k)) ?? (list[0] ? teamKey(list[0]) : null);
  },
  select: (key) => store.set('selectedTeams', [key]),

  // A newly added team becomes the listed one.
  add(t) {
    const e = entry(t);
    store.set('favoriteTeams', [...favorites.list().filter((f) => teamKey(f) !== teamKey(e)), e]);
    favorites.select(teamKey(e));
  },
  // Its data on the device goes with it.
  remove(league, team) {
    const key = teamKey({ league, team });
    store.set('favoriteTeams', favorites.list().filter((f) => teamKey(f) !== key));
    if (store.get('selectedTeams', []).includes(key)) store.set('selectedTeams', []);
    forgetTeam(team);
  },
  // Adds or removes; returns whether the team is now in Mina lag.
  toggle(t) {
    if (favorites.has(t.league, t.team)) {
      favorites.remove(t.league, t.team);
      return false;
    }
    favorites.add(t);
    return true;
  },
  // Keeps a saved team's name, logo and competition up to date with what Profixio shows (a team
  // added from a match page has no competition until its schedule has been loaded).
  update(t) {
    const list = favorites.list();
    const i = list.findIndex((f) => teamKey(f) === teamKey(entry(t)));
    if (i < 0) return;
    const next = { ...list[i], ...Object.fromEntries(Object.entries(entry(t)).filter(([, v]) => v)) };
    if (JSON.stringify(next) === JSON.stringify(list[i])) return;
    list[i] = next;
    store.set('favoriteTeams', list);
  },
};

// The ☆/★ button next to a team's name (data-fav="league/team"); pages handle the click.
export function favButton(t, cls = '') {
  const on = favorites.has(t.league, t.team);
  return `<button type="button" data-fav="${esc(teamKey(t))}" aria-pressed="${on}" title="${on ? 'Ta bort från Mina lag' : 'Lägg till i Mina lag'}" aria-label="${on ? 'Ta bort från Mina lag' : 'Lägg till i Mina lag'}"
    class="flex shrink-0 items-center justify-center rounded-xl text-xl transition hover:bg-slate-800 active:scale-95 ${on ? 'text-away' : 'text-slate-500 hover:text-slate-200'} ${cls}">${on ? '★' : '☆'}</button>`;
}

// ---------- what's kept on the device ----------

// Device cache keys: 'team:<league>/<team>' (a team's settled matches, data.js) and
// 'stats:<match>:<team>' (a team's players in a settled match, matchstats.js).
export const isMyTeam = (teamId) => favorites.list().some((f) => f.team === String(teamId));
const cachedTeamOf = (key) => /^team:\d+\/(\d+)$/.exec(key)?.[1] ?? /^stats:\d+:(\d+)$/.exec(key)?.[1] ?? null;

function dropKeys(drop) {
  try {
    for (const key of Object.keys(localStorage)) if (drop(key)) localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
}

export const forgetTeam = (teamId) => dropKeys((key) => cachedTeamOf(key) === String(teamId));

// Once per page load: drops what isn't Mina lag's (removed on another page or device tab, or kept
// by older versions: player profiles and club team lists are no longer stored).
dropKeys((key) => {
  const team = cachedTeamOf(key);
  return (team && !isMyTeam(team)) || key.startsWith('player:') || key.startsWith('club:');
});
