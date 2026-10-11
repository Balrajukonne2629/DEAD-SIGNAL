# DEAD SIGNAL — Acceptance ledger (v1.0.0)

Everything below marked **PASS** is exercised by the automated suites:

- `npm test` → 56 tests (plan 8, rooms 14, game 19, anomaly 11, transport 4)
- `npm run test:browser` → 5 real two-browser-session tests (Playwright/Chromium)

**BLOCKED** items require managed-backend credentials that are not present in this
environment; they are documented honestly, not faked.

## Brief §14 acceptance criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Landing shows objective, rules, count, duration, anomalies, scoring, win/loss | PASS | `browser.test.js` #1 asserts every section, scoring and win/loss text, no console errors |
| 2 | Create Room → valid code | PASS | `rooms` "CREATE ROOM…"; `browser` #5 |
| 3 | Second device joins by code | PASS | `rooms` join; `browser` #3 (two Chromium contexts); `transport` cross-transport |
| 4 | Invalid / full codes handled | PASS | `rooms` invalid + NO_ROOM + ROOM_FULL |
| 5 | ≤8 players | PASS | `rooms` 8-player; 9th rejected; `game` 8-player round |
| 6 | Lobby roster + ready realtime | PASS | `rooms` realtime; `browser` #3 |
| 7 | Host-only valid start | PASS | `rooms` NOT_HOST / NOT_ENOUGH_*; host start |
| 8 | Same official countdown + shared status | PASS | `game` #1/#2; `browser` #4; `transport` full round |
| 9 | Correct private console info | PASS | `game` duties + isolation; `plan` duties |
| 10 | One player's action changes another's screen | PASS | `game` grid-load/cascade; `anomaly` cross-player |
| 11 | Integrity/repair consistent across clients | PASS | `game` #1; `browser` #4 |
| 12 | Each anomaly: real effect + resolution | PASS | `anomaly` #1–11 |
| 13 | Incorrect action consequences applied once | PASS | `game` wrong-diag/wrong-repair/idempotency |
| 14 | Win/loss incl. near-deadline | PASS | `game` win/loss×2/interlock; idempotency |
| 15 | Results/awards reflect events | PASS | `game` awards |
| 16 | Reconnect without duplicate | PASS | `rooms` reconnect; `transport` ws drop+rejoin |
| 17 | Fresh round resets + new config | PASS | `game` rematch (new seed, cleared state) |
| 18 | Mobile + desktop usable | PASS | `browser` #2 (390px, no overflow) + desktop shots |
| 19 | Backend authorization enforced | PASS | `rooms` token mismatch; `game` forbidden repair; isolation |
| 20 | No decorative CTA/control/lobby action | PASS | `browser` #3–5 (create/join/ready/start/controls wired) |

## Brief §15 phases

| Phase | Status | Notes |
|-------|--------|-------|
| 1 Inspect + plan | PASS | Empty repo confirmed; plan delivered before building |
| 2 Landing page | PASS | 8 sections; responsive; reduced-motion; verified in real browser |
| 3 Rooms/lobby/roster/ready/host | PASS | rooms suite + browser |
| 4 Authoritative state/timer/consoles/controls | PASS | game + transport suites |
| 5 Fault gen/interconnected/anomalies/integrity/scoring | PASS | plan + game + anomaly suites |
| 6 Results/awards/reconnect/host-transfer/replay | PASS | rooms + game + transport |
| 7 Acceptance tests + docs | PASS | this ledger + README + env + schema |

## Blocked (honest)

| Item | Why blocked | Provided anyway |
|------|-------------|-----------------|
| Managed Supabase/Postgres deployment | No `DATABASE_URL` / Supabase credentials in this environment; cannot provision a project I have no keys for | `supabase/schema.sql` (tables, RLS, realtime publication notes, security-definer stubs) + `docs/BACKEND_OPTIONS.md` |
| 8 real physical devices on separate networks | Sandbox has no physical devices | 8 concurrent in-process network clients + two real Chromium sessions + a third mobile context; cross-transport test |

Nothing that could not be verified is claimed as verified. The Node engine satisfies the
"server-authoritative, realtime" requirement and is what the suites exercise.

## Visual-first pass (2026-10-11)

The presentation layer was rebuilt so the station, instruments and physical
controls carry the information (engine + tests untouched, then re-verified).

- `client/src/components/StationScene.jsx` — layered procedural SVG station:
  rotating reactor rings, flowing power circuits, vent airflow, nav sweep,
  comms waves, shield lattice. Every effect is driven by authoritative state
  (fault/diagnosed/stabilised, GRID LOAD surge line, scrubber flow line,
  attitude lock, ghost static, swap arrows, cascade rings, integrity beacons).
- Landing: full-bleed cinematic hero on the live scene, looping visual demos
  (different realities / connected controls / anomalies), icon rules grid,
  scoring + award chips; all mandatory copy retained (browser #1 green).
- Game: countdown ring + segmented hull gauge overlaying the scene, system
  pods, instrument readings with lit segment meters, 3-position levers whose
  knob mirrors server control state (and moves when another player changes
  it), industrial buttons with ARM/CONFIRM guard replacing `window.confirm`.
- Results: victory/blackout scene behind the outcome; awards stay measured-only.
- Fixed while verifying: mobile console overflow (select intrinsic width) and a
  scroll-position bug that parked the HUD under the sticky top bar after lobby
  actions; `DS_*` env overrides were computed but never passed to the store
  (dead code) — now wired through `createStore({ overrides })`.

Verified after the pass: `npm test` 56/56, browser suite 5/5, plancheck clean,
mobile live overflow 0 px. Shots: `docs/shots/13`–`19` (hero, rules, live
desktop, live full, mobile landing, mobile live, results).

### Demo game (played, not simulated)

`scripts/demogame.mjs` drives three real Chromium sessions that read their own
screens and pool readings (the software equivalent of a voice call) — no
server-private state is read. Round HUF9P: all three faults diagnosed and
repaired in ~33 s → **STATION SAVED**, score 4771, integrity 97/100,
efficiency 100%, awards FASTEST RESPONDER + BEST COORDINATOR (RIPLEY),
MOST REPAIRS + STATION MVP (DALLAS) — all computed from real events.
Beats captured: `docs/shots/20`–`25` (live start, control-swap anomaly,
diagnosed pods, GRID LOAD HIGH seen from *another* player's console with the
amber surge line, stabilised systems, victory results).

### v4 visual-language pass (same day)

Text zones converted to the instrument language, per screenshot review:
role strip → glyph/LCD chips; Alerts panel → per-system lamp matrix + one-line
ticker; manual signatures → LCD chip pairs with "ears/hands" console glyphs;
crew chips → console glyphs; logs → faded tickers; bridge now flashes red on
integrity loss and green on stabilisation. Demo re-played to victory (31 s,
room NANAY) with the updated UI; shots 20–26 refreshed.
