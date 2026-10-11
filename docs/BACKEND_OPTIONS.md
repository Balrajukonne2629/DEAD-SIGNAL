# Backend options for DEAD SIGNAL

## Default: the in-repo Node engine (used and tested here)

`server/` is a self-contained, authoritative backend: one process serves the built client,
`/api` and `/ws`, and owns every rule. It needs **no database** and **no credentials**.

- Authoritative state machine, timer (server timestamps), validation, scoring, anomalies.
- Private state filtered per player in `Engine.viewFor` — never sent to other clients.
- Presence, heartbeat, reconnection (token), deterministic host transfer, round reset.
- Transport: WebSocket primary + HTTP long-poll fallback (works through restrictive proxies).

Deploy: `npm run build && npm start` on any Node 20 host, `HOST=0.0.0.0`, `PORT=<...>`.

## Alternative: Supabase / managed Postgres

Provided as `supabase/schema.sql`. Use it if you want a managed realtime backend. The client
protocol maps onto it: shared deltas via Realtime on `shared_room_state`, `room_events`,
`players`, `round_results`; private data only via owner-scoped REST on `private_player_state`
(RLS prevents broadcast of any player's diagnostics).

### What this means for testing

The suites in this repo run against the Node engine (and two real browsers). The Supabase
port was **not** exercised here because provisioning a Supabase project requires credentials
that are intentionally absent from this environment. Therefore:

- BLOCKED in this environment: end-to-end tests of the managed backend (Realtime fan-out,
  RLS enforcement under a live project, edge-function latency).
- NOT blocked: everything else. The schema mirrors the tested engine's data model, so porting
  the rules is mechanical; `server/engine.js` remains the reference implementation.

### If you deploy the Supabase port

1. Apply `supabase/schema.sql` and enable the listed Realtime publications.
2. Set `DATABASE_URL` / `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` **server-side only**.
3. Keep `shared/config.js` as the single rules source; run the same rule functions in your
   edge functions so the client never computes truth.
4. Re-run `npm test` (engine) plus `npm run test:browser` pointed at your deployment to
   confirm behaviour parity.
