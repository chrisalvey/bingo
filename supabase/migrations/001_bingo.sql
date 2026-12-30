create table public.games (
  id text primary key, league text not null, event_id text not null, kickoff timestamptz not null,
  info jsonb not null, props jsonb not null,
  claimed_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  final boolean not null default false
);
create index games_active on public.games (kickoff) where not final;
create table public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 20), name_key text not null unique,
  created_at timestamptz not null default now()
);
create table public.cards (
  id bigint generated always as identity primary key,
  game_id text not null references public.games(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  squares jsonb not null, score int, joined_at timestamptz not null default now(),
  unique (game_id, person_id)
);
create index cards_person on public.cards (person_id);
-- Only the edge function (service role) touches these tables.
alter table public.games enable row level security;
alter table public.people enable row level security;
alter table public.cards enable row level security;
revoke all on public.games, public.people, public.cards from anon, authenticated;
grant all on public.games, public.people, public.cards to service_role;
