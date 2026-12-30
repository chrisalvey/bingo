-- Star square, swap, chat, reactions, phone alerts and overall standings.
alter table public.cards add column star text, add column swapped boolean not null default false, add column notified jsonb not null default '[]';
create table public.messages (
  id bigint generated always as identity primary key,
  game_id text not null references public.games(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 140), created_at timestamptz not null default now()
);
create index messages_game on public.messages (game_id, id desc);
create index messages_person on public.messages (person_id);
create table public.reactions (
  game_id text not null references public.games(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  ref text not null check (char_length(ref) <= 160), emoji text not null, created_at timestamptz not null default now(),
  primary key (game_id, ref, person_id, emoji)
);
create index reactions_person on public.reactions (person_id);
create table public.pushes (
  endpoint text primary key, person_id uuid not null references public.people(id) on delete cascade,
  sub jsonb not null, created_at timestamptz not null default now()
);
create index pushes_person on public.pushes (person_id);
create table public.config (key text primary key, value jsonb not null);
alter table public.messages enable row level security;
alter table public.reactions enable row level security;
alter table public.pushes enable row level security;
alter table public.config enable row level security;
revoke all on public.messages, public.reactions, public.pushes, public.config from anon, authenticated;
grant all on public.messages, public.reactions, public.pushes, public.config to service_role;
-- Final scores for the overall standings, as one JSON value so no row limit applies.
create or replace function public.final_scores(since timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('game', g.id, 'kickoff', g.kickoff, 'name', p.name, 'key', p.name_key, 'score', c.score)), '[]'::jsonb)
  from public.cards c join public.games g on g.id = c.game_id join public.people p on p.id = c.person_id
  where g.final and c.score is not null and g.kickoff >= since and coalesce(g.info->>'called', 'false') <> 'true'
$$;
revoke all on function public.final_scores(timestamptz) from public, anon, authenticated;
grant execute on function public.final_scores(timestamptz) to service_role;
