-- When a full card was completed. Breaks a tie between players who both filled their cards.
alter table public.cards add column full_at timestamptz;
create or replace function public.final_scores(since timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('game', g.id, 'kickoff', g.kickoff, 'name', p.name, 'key', p.name_key, 'score', c.score, 'full_at', c.full_at)), '[]'::jsonb)
  from public.cards c join public.games g on g.id = c.game_id join public.people p on p.id = c.person_id
  where g.final and c.score is not null and g.kickoff >= since and coalesce(g.info->>'called', 'false') <> 'true'
$$;
