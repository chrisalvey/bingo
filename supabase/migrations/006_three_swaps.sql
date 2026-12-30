-- Three swaps per game replace the star square. The old star and swapped columns are no longer used.
alter table public.cards add column swaps int not null default 0 check (swaps between 0 and 3);
