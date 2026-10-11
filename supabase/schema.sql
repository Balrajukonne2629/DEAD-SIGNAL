-- ============================================================================
-- DEAD SIGNAL — managed-Postgres (Supabase) port of the room/session layer.
-- ----------------------------------------------------------------------------
-- The in-repo Node engine (server/) is the default, fully-authoritative
-- backend and needs nothing from this file. This schema is provided for teams
-- that prefer a managed realtime backend. It mirrors the engine's data model
-- so the same client protocol can be served from Supabase Realtime with
-- Postgres-backed state and Row-Level Security enforcing private data.
--
-- IMPORTANT: private diagnostic data must never be published on a broadcast
-- channel. The `private_player_state` table is readable only by its owner via
-- RLS; clients fetch their own state over REST and receive shared deltas via
-- Realtime on the `shared_room_state` / `room_events` tables.
-- ============================================================================

create extension if not exists pgcrypto;

-- Rooms and membership.
create table if not exists rooms (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,           -- 5-char unambiguous code
  phase         text not null default 'WAITING_ROOM'
                check (phase in ('WAITING_ROOM','BRIEFING','PLAYING','RESULTS')),
  host_id       uuid,
  round_number  int  not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists players (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references rooms(id) on delete cascade,
  name          text not null,
  token         text not null,                  -- server-issued session secret
  seat          int  not null,
  is_host       boolean not null default false,
  connected     boolean not null default true,
  ready         boolean not null default false,
  consoles      jsonb not null default '[]',    -- console ids this seat staffs
  joined_at     timestamptz not null default now(),
  last_seen     timestamptz not null default now(),
  unique (room_id, seat)
);

-- Shared, broadcast-safe state (integrity, timer, systems, alerts).
create table if not exists shared_room_state (
  room_id       uuid primary key references rooms(id) on delete cascade,
  started_at    timestamptz,
  ends_at       timestamptz,
  integrity     numeric not null default 100,
  critical_ids  jsonb not null default '[]',
  systems       jsonb not null default '[]',    -- public status only, NO solutions
  controls      jsonb not null default '{}',
  alerts        jsonb not null default '[]',
  updated_at    timestamptz not null default now()
);

-- Private, per-player state. NEVER broadcast; owner-only via RLS.
create table if not exists private_player_state (
  player_id     uuid primary key references players(id) on delete cascade,
  readings      jsonb not null default '[]',    -- evidence + requirements only for this seat
  requirements  jsonb not null default '[]',
  actions       jsonb not null default '[]',
  anomalies     jsonb not null default '[]',
  stats         jsonb not null default '{}',
  updated_at    timestamptz not null default now()
);

-- Append-only event log used to drive Realtime and the station log.
create table if not exists room_events (
  id            bigint generated always as identity primary key,
  room_id       uuid not null references rooms(id) on delete cascade,
  player_id     uuid,                            -- null for shared/system events
  kind          text not null,
  level         text not null default 'info',
  text          text not null,
  payload       jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists room_events_room_idx on room_events (room_id, id);

-- Round outcomes / score breakdown.
create table if not exists round_results (
  id            bigint generated always as identity primary key,
  room_id       uuid not null references rooms(id) on delete cascade,
  round_number  int not null,
  outcome       text not null,
  end_reason    text not null,
  score         int not null,
  breakdown     jsonb not null,
  awards        jsonb not null default '[]',
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row-Level Security: private state is owner-only; everything shared is
-- readable by room members; mutations go through authenticated functions.
-- ---------------------------------------------------------------------------
alter table players enable row level security;
alter table private_player_state enable row level security;
alter table shared_room_state enable row level security;
alter table room_events enable row level security;
alter table round_results enable row level security;

-- A player row is visible to itself and to members of the same room.
create policy players_self_or_room on players for select
  using (auth.uid()::text = token or exists (
    select 1 from players me where me.token = auth.uid()::text and me.room_id = players.room_id));

-- Private state is strictly owner-only.
create policy private_owner on private_player_state for select
  using (exists (select 1 from players p where p.id = player_id and p.token = auth.uid()::text));

-- Shared state and events are visible to any member of the room.
create policy shared_member on shared_room_state for select
  using (exists (select 1 from players p where p.room_id = shared_room_state.room_id and p.token = auth.uid()::text));
create policy events_member on room_events for select
  using (exists (select 1 from players p where p.room_id = room_events.room_id and p.token = auth.uid()::text));
create policy results_member on round_results for select
  using (exists (select 1 from players p where p.room_id = round_results.room_id and p.token = auth.uid()::text));

-- ---------------------------------------------------------------------------
-- Realtime: expose only shared tables to authenticated clients.
-- ---------------------------------------------------------------------------
-- In the Supabase dashboard (or via SQL) enable realtime for:
--   shared_room_state, room_events, round_results, players
-- but NOT private_player_state. Example:
--   alter publication supabase_realtime add table shared_room_state;
--   alter publication supabase_realtime add table room_events;
--   alter publication supabase_realtime add table round_results;
--   alter publication supabase_realtime add table players;

-- ---------------------------------------------------------------------------
-- Server-side authority. All phase transitions / actions / scoring run in
-- SECURITY DEFINER functions so clients can never write state directly.
-- (Stubs: the reference implementations live in server/engine.js.)
-- ---------------------------------------------------------------------------
create or replace function api_start_round(p_room uuid)
returns void language plpgsql security definer as $$
begin
  -- host-only, WAITING_ROOM only, >= min ready players. Enforced in the
  -- corresponding server-side service that owns the rules config.
  raise notice 'start_round for %', p_room;
end $$;

create or replace function api_submit_action(p_player uuid, p_action text, p_payload jsonb, p_uid text)
returns jsonb language plpgsql security definer as $$
begin
  -- Idempotent by p_uid; validates, applies the state transition, returns the
  -- authoritative result. See server/engine.js submitAction for the rules.
  raise notice 'action % for %', p_action, p_player;
  return jsonb_build_object('ok', true);
end $$;
