// Small helpers shared by every page.

export const DAY = 86_400_000;

// JSON in localStorage; never throws (storage can be full or unavailable).
export const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/unavailable */ } },
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Dates as Profixio's schedules give them (isoDate), in the device's time zone.
export const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => localIso(new Date());
export const dayOffset = (days) => localIso(new Date(Date.now() + days * DAY));

export const byTime = (a, b) => `${a.isoDate} ${a.time}`.localeCompare(`${b.isoDate} ${b.time}`);

export const logoImg = (src, size) => src
  ? `<img src="${esc(src)}" alt="" class="${size} shrink-0 rounded-lg bg-white object-contain p-0.5" loading="lazy">`
  : `<span class="${size} shrink-0 rounded-lg bg-slate-800"></span>`;

// The page's status line (#message): grey, or red for errors; empty hides it.
export function setMessage(text, error = false) {
  const el = document.getElementById('message');
  el.textContent = text;
  el.classList.toggle('text-red-400', error);
  el.classList.toggle('text-slate-400', !error);
}

// ---------- match results ----------

// How a finished match went for one team: 'win' | 'draw' | 'loss', or null (not finished, no score,
// or the team didn't play). Wins stand out on match cards; losses stay quiet.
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

// Completed: has a result and isn't live. Settled: completed before today, so its result and lineup
// won't be corrected any more (what may be kept on the device).
export const isPlayed = (m) => m.hasResult && !m.live;
export const isSettled = (m) => isPlayed(m) && !!m.isoDate && m.isoDate < today();
export const playedMatches = (team) => team.matches.filter(isPlayed).sort(byTime);
