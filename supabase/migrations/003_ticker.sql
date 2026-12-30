create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
-- Every 20 seconds, but only calls the server when a joined game is on (or every 10 minutes the day before).
-- Replace PROJECT and ANON_KEY when setting up a new project.
select cron.schedule('bingo-tick', '20 seconds', $$
  select net.http_post(
    url := 'https://PROJECT.supabase.co/functions/v1/bingo',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer ANON_KEY"}'::jsonb,
    body := '{"action":"tick"}'::jsonb, timeout_milliseconds := 15000)
  where exists (select 1 from public.games g where not final and exists (select 1 from public.cards c where c.game_id = g.id) and (kickoff < now() + interval '10 minutes'
    or (kickoff < now() + interval '1 day' and extract(minute from now())::int % 10 = 0 and extract(second from now()) < 20)));
$$);
select cron.schedule('bingo-cleanup', '17 9 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '2 days' $$);
