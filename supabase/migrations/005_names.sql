-- First and last names. Only the short form ("Chris A") is ever sent to other players.
alter table public.people add column first text, add column last text;
alter table public.people drop constraint people_name_check;
alter table public.people add constraint people_name_check check (char_length(name) between 1 and 61);
-- After existing rows have been given a first and last name:
alter table public.people alter column first set not null, alter column last set not null;
