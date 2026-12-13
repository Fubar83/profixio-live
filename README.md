# profixio-live

Helper screen for registering live handball events in Profixio, built mobile-first for a phone or tablet.
Shows both teams' rosters with shirt numbers, goals and suspensions, plus score and match clock, and
refreshes every 30 seconds while the match is on.

The main use: a coach tells you a name, you type a few letters and see the number.

## How it's built

- `public/` is a static front-end. It uses plain HTML/JS and Tailwind CSS, and reads Profixio's pages
  in the browser (`public/profixio.js`).
  - One script per page: `app.js` (match), `team.js` (Mina lag), `stats.js`, `player.js`.
  - Shared: `common.js` (helpers, match results), `mina-lag.js` (saved teams, ☆, what may stay on the
    device), `data.js` (team schedules and player profiles, device cache), `matchstats.js` (players
    per match), `realtime.js` (Profixio's live websocket).
- Profixio doesn't allow cross-site requests (no CORS headers), so the page talks to Profixio through
  a small same-origin relay at `/proxy/*` (`proxy.js`). The relay only allows the handful of Profixio
  paths the app needs.
- In production, a single **Cloudflare Worker** (`worker.js`, `wrangler.jsonc`) serves `public/` and
  runs the relay, on Cloudflare's free plan.
- Locally, `server.js` does the same thing with Node, so no Cloudflare account is needed for development.

## Deploy

Live at **https://profixio-live.fubar.workers.dev**.

### Automatically, from GitHub

Every push to `main` deploys through GitHub Actions (`.github/workflows/deploy.yml`). You can also run
it by hand: Actions → "Deploy to Cloudflare" → Run workflow. It needs two repository secrets
(Settings → Secrets and variables → Actions):

- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account id (shown in the dashboard URL and on the Workers overview page).
- `CLOUDFLARE_API_TOKEN`: create it in the Cloudflare dashboard → My Profile → API Tokens → Create Token
  → template **"Edit Cloudflare Workers"**.

Without the token the workflow still builds, but skips the deploy with a warning.

### By hand, from your computer

```bash
npm install
npx wrangler login
npm run deploy
```

`wrangler login` opens the browser to authorize your Cloudflare account. `npm run deploy` builds the
CSS and deploys.

## Run locally

```bash
npm start
```

Open http://localhost:5173 (or `http://<computer's IP>:5173` from a tablet on the same Wi-Fi).
Other scripts:

- `npm run dev` restarts the server on file changes.
- `npm run watch:css` rebuilds the CSS while you edit styles.
- `npm run dev:worker` runs the real Worker locally with Wrangler.

## Pages

**Mina lag** (`team.html`): your teams and their matches. Reached from the footer on every page.
- **Mina lag**: favourite teams, stored on the device (localStorage). One team is selected at a time:
  tap a team to show its matches. A newly added team becomes the selected one. × removes a team (with
  a confirmation in the chip); removing the selected team selects the first remaining one.
- **+ Lägg till lag**: search by team id (e.g. `1584383`) and league id (default `28119`, remembered), or
  paste the team's Profixio link. The team's matches are shown with **☆ Lägg till** to add it to Mina lag
  (★ again removes it). Recent searches are listed in the search panel. `team.html?team=<id>&league=<id>`
  opens a team directly.
- Matches are listed as **Kommande** (live, today's and future), **Spelade** (history, latest first) or
  **Alla**, with club logos and a HEMMA/BORTA tag.
- Today's and tomorrow's matches are labelled "Idag" / "Imorgon", and the next match is highlighted.
- Played matches show **VINST** / **OAVGJORT** / **FÖRLUST** for your team. Wins stand out (green frame,
  tint and score); losses stay low-key. Same in the player view.
- Today's matches get live score updates every 30 s (until they're finished). Tap a match to open it.
- Every match is listed under its date ("Idag" / "Imorgon" for today and tomorrow, with the date).
- **Spelarstatistik** opens the statistics page for the team being shown (Mina lag teams only).
- A saved team's name, logo and competition are updated from Profixio when its matches load (a team
  added from a match page gets its competition that way).

**Statistik** (`stats.html?team=<id>&league=<id>`): player statistics over the team's played matches.
- Per player: matches (M, in the lineup), goals, goals per match, 7-m goals, 2-minute suspensions
  (a 2×2 counts as two), yellow and red cards. Goals come from the lineup; the rest from the match events.
- Sort by tapping a column header; tapping it again flips the order. The choice is remembered.
- One request per played match (4 at a time). Each match's summary is cached in localStorage from the
  day after it was played (protocols are often corrected right after the match), so revisits only fetch
  new matches.
- A player is the same across matches by Profixio profile id, else by name, else by shirt number +
  first name (names are sometimes spelled differently between matches).
- Tap a player's name to open the player view.
- Players can wear several numbers (e.g. the goalkeeper's shirt): # is the most worn one, the others are
  listed after the name ("även #1"). A player listed twice in one match counts once, with both numbers.
- For a team not in Mina lag the page offers **☆ Lägg till i Mina lag** instead of fetching anything.

**Spelare** (`player.html?name=…&team=…&league=…[&club=…&pid=…]`): the matches a player has played.
- For players with a Profixio profile (`lx/clubs/<club>/player/<id>`), their teams that are in Mina lag
  are searched, e.g. their own age group and the one above; their other teams are listed with ☆.
  Profixio's profile page lists the player's teams' matches
  (only the 3 latest played), so it is used to find the teams. Each team's played matches are then
  checked: a match counts when the player is in its lineup.
- Without a profile, all Mina lag teams are searched by name (teams where they aren't found are hidden).
- A card per team with matches, goals, 7-m, 2 min and cards (plus "Alla lag"); tap one to show only
  that team's matches. Each match shows the shirt number worn and the player's goals/suspensions, and
  opens the match page. Shirt numbers are listed per team, with how many matches each was worn.
- ☆ on a team card adds the team to Mina lag.

**Mina lag only:** statistics (one request per played match) are only fetched for teams in Mina lag,
and only their data is cached. Other teams' statistics page offers ☆ instead, and the player view only
looks for a player's matches in Mina lag teams (their other teams are listed with ☆). Removing a team
from Mina lag deletes its cached data; on each page load, cached data of teams not in Mina lag is removed.

**Device cache** (`public/data.js`, `public/matchstats.js`, `public/mina-lag.js`, localStorage): only completed data is kept,
anything live comes from Profixio.
- Per team: its completed matches from before today. Statistik, Spelare and the Spelade tab draw from
  it at once; the fresh schedule is fetched in the background and the page redraws if something new
  came in (e.g. today's finished match). Kommande/Alla wait for Profixio, so live and upcoming matches
  are never shown from the cache. A season whose last match is two weeks gone is kept whole and not
  refetched for a week.
- Per match: each team's player summary, from the day after the match.
- Nothing else: other teams' schedules and player profiles are fetched once per page visit.
- Today's matches, live scores and the match page are always fetched live.

**Mina lag everywhere:** a ☆/★ next to a team's name on the team page (searched team), the match page
(both teams), the statistics page and the player view adds the team to (or removes it from) Mina lag.

**Match** (`index.html?match=<id>`): rosters for both teams. Mobile-first:
- On a phone one team is shown at a time. A short swipe (about 30 px) in either direction swaps to
  the other team; you can also tap the other team's name
  in the header. From tablet width up, both teams are side by side.
- A fixed header stays on top: both team names (the team in view is highlighted), result, the match
  clock with the current half, running 2-minute suspensions and timeouts per team as countdowns
  (`#13 1:42`, `TIMEOUT 0:45`).
- Tap the clock to switch between total match time (2nd half continues from 25:00) and time within the
  half (2nd half restarts at 0:00). The choice is remembered.
- Players are always sorted by name, with shirt number, goals (Mål) and suspensions (Utv.). Rows are
  compact on phones so a whole team fits on one screen.
- In the list: while the match is on, the last goal scorer is highlighted green with a **MÅL** badge;
  yellow/red cards show as
  small cards after the name, and a suspended player's row turns red with a countdown.
- Under each scorer's name: one icon per goal in match order. White dot = goal, green 7 = 7-m goal,
  red struck-through 7 = missed 7-m (only when Profixio registered the shooter; misses without a
  player are ignored).
- Above each team's roster: the team's name links to its matches (`team.html`), the chart icon to its
  statistics, and ☆ adds it to Mina lag.
- The screen is kept awake while a match is open (Screen Wake Lock: Chrome/Android, iOS Safari 16.4+;
  needs HTTPS, which the deployed Worker has).
- Rows flash green when a player's stats change.
- Live updates (footer button, on/off):
  - **Websocket first:** the browser connects directly to Profixio's own live push (Reverb/Pusher,
    channel `emp.<matchId>`). Every event (goal, card, suspension, correction) triggers a refetch, so
    changes show within a second or two. Green dot.
  - **live-state as backup:** `/app/api/matches/live-state` (~1 KB) is polled every 5 s while the
    websocket is down (amber dot) and every 30 s while it's up; the roster is only refetched when its
    `sequence` changes.
  - The dot turns red if updates keep failing. When the match is finished the button shows **Slut** and
    everything stops. **Av** turns live updates off.
- The match clock uses Profixio's own server time, so it matches Profixio even if the tablet's clock is off.

The scraping depends on Profixio's page markup. If they change it, `public/profixio.js` is the place to fix.
