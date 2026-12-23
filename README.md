# DEAD SIGNAL — THE STATION IS LYING.

A 2–8 player, real-time, cooperative chaos game for browsers. Every player gets a
private console with different readings and controls; the crew has four minutes to
stabilise three critical systems. No fault can be diagnosed and no repair assembled
from a single console — communication is the mechanic.

Version 1.0.0 · fully cooperative, no mandatory traitor.

## Handshake AI submission

This project is presented as a Handshake AI submission. Its submission context is the
playable cooperative browser game described here: players coordinate across private
consoles to diagnose and repair station systems during a timed round.

---

## What is real here

This is a working multiplayer game, not a mockup:

- **Authoritative Node backend** (`server/`) owns every transition: rooms, phases,
  the 240 s timer (server timestamps), fault generation, action validation, integrity,
  scoring, anomalies, presence, host transfer and reconnection. Clients only send
  intents and render what the server returns.
- **Two transports**: WebSocket primary with automatic HTTP long-poll fallback, so the
  game works behind proxies that block WS upgrades. Both are tested.
- **Private state is enforced server-side** (`Engine.viewFor`). A player's payload never
  references another player's readings or any solution; tests assert this structurally.
- **Central rules config** (`shared/config.js`): every balance number, fault mode,
  manual row, console definition, action effect, cascade and award lives in one file.
- **Constraint-solved rounds** (`shared/plan.js`): every generated round is guaranteed to
  have exactly one matching fault per critical system, cross-console signatures and
  cross-console repair values. Verified over thousands of seeds.

## Gameplay demonstration

The repository includes `scripts/demogame.mjs` and a screenshot sequence from a played
three-browser-session demo. The acceptance ledger records one completed run: round HUF9P
ended with **STATION SAVED** in about 33 seconds, with a score of 4771, integrity 97/100,
efficiency 100%, and awards computed from the recorded game events. This is an example
run, not a promise of the same outcome in every game.

| Anomaly during play | A system change visible from another console | Demo result |
|---|---|---|
| ![Control-swap anomaly during the demo](docs/shots/21-demo-anomaly.png) | ![GRID LOAD HIGH effect visible to another player](docs/shots/23-demo-gridhigh-other.png) | ![Completed demo results](docs/shots/25-demo-results.png) |

## Run it

```bash
npm install
npm run build        # build the React client into client/dist
npm start            # serve client + /api + /ws on PORT (default 3000), HOST 0.0.0.0
```

Then open `http://localhost:3000` on 2–8 devices. Create a room on one, share the
5-character code, join from the others, and press **JOIN VOICE** in the in-game
voice channel. Voice uses browser WebRTC with the server relaying signaling only;
your microphone permission is requested when you opt in. For non-local deployments,
serve the game over HTTPS because browsers require a secure context for microphone
access.

Dev with hot reload (two terminals):

```bash
npm start            # backend on :3000
npm run dev:client   # Vite on :5173 proxying /api and /ws to :3000
```

Environment variables: see `.env.example`. Nothing is required to run locally.

## Test it

```bash
npm test             # 56 server tests: plan, rooms, game, anomalies, transport
npm run test:browser # 5 real two-browser-session tests (Playwright/Chromium)
```

The browser tests use two independent Chromium contexts (separate connections and
storage) and, where needed, a third mobile-viewport context. `chromium` must be
installed once via `npx playwright install chromium` (plus system deps on Linux).

## Architecture

```
shared/   config.js (all rules) · plan.js (round solver) · rng.js · ids.js
server/   engine.js (authoritative game) · rooms.js (presence/transport store)
          index.js (http + ws + long-poll + static)
client/   Vite + React. net.js (ws+poll), storeless App, pages/, components/, styles.css
tests/    plan · rooms · game · anomaly · transport (node:test) · browser (playwright)
supabase/ schema.sql — optional managed-Postgres port (see docs/BACKEND_OPTIONS.md)
```

### State machine
`WAITING_ROOM → BRIEFING → PLAYING → RESULTS → WAITING_ROOM`, every transition validated
server-side. Only the host starts; a round needs ≥2 connected-ready players; actions are
refused outside `PLAYING`; the timer is resolved on the server.

### Interconnected controls (real state transitions)
- GRID LOAD HIGH releases precise telemetry to LIFE/NAV, masks the carrier band on COM,
  adds global bleed. LOW reverses.
- SCRUBBER RATE shifts the reactor's required coolant flow (cascade).
- ATTITUDE gates the band reading and every NAVIGATION repair.
- SIGNAL LOCK broadcasts a hidden repair requirement to the whole crew.
- EMERGENCY ISOLATION suspends bleed but disables the same system's repair control.
- SHIELD BOOST / SEAL HULL trade integrity for a temporary control lock.

### Anomalies (all announced, all counterable, none can un-repair a system)
- SIGNAL GHOST — one reading corrupted and flagged to its owner; cross-check exposes it,
  COMMS/ENV purge restores it; it expires on its own.
- CONTROL SWAP — the server remaps two controls, warns the player and reports which logical
  control fired; TRACE MAPPING reveals the map; it restores on expiry.
- CASCADE FAILURE — forces a documented dependency live; CORRELATE reveals it; mitigating
  first avoids the damage.

A scheduler enforces cooldown, max-concurrency, one-instance-per-type and a no-new-anomaly
window in the final seconds.

## Deployment

Any Node 20 host works (Fly, Render, Railway, a VPS). Build, then `npm start`. Bind to
`0.0.0.0` behind a proxy and set `PORT`. No database is required. For a managed-Postgres
backend see `supabase/schema.sql` and `docs/BACKEND_OPTIONS.md` — note which tests remain
blocked without credentials (documented in `docs/ACCEPTANCE.md`).

## Honest status

See `docs/ACCEPTANCE.md` for a per-test pass/fail/blocked ledger. Everything marked PASS is
exercised by `npm test` / `npm run test:browser`. The only items marked BLOCKED are
managed-backend (Supabase) deployments, which require credentials not present in this
environment.
