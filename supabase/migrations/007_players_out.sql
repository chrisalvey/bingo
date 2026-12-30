-- ESPN lists no injuries for college games, so players known to be out are listed here by ESPN athlete id.
alter table public.games add column out jsonb not null default '[]' check (jsonb_typeof(out) = 'array');
