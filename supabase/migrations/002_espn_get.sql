create extension if not exists http with schema extensions;
-- ESPN refuses the edge function's servers, so the database makes the request instead.
-- Only football paths, and only the edge function (service role) may call it.
create or replace function public.espn_get(path text) returns text
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response;
begin
  if path !~ '^(nfl|college-football)/[a-z0-9/]+(\?[a-z0-9=&]+)?$' then raise exception 'bad path'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '7000');
  r := extensions.http_get('https://site.api.espn.com/apis/site/v2/sports/football/' || path);
  if r.status <> 200 then raise exception 'ESPN %', r.status; end if;
  return r.content;
end $$;
revoke all on function public.espn_get(text) from public, anon, authenticated;
grant execute on function public.espn_get(text) to service_role;
