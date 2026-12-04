-- Number of guest accounts created in the last N minutes (global abuse cap in the edge function). Service role only.
create or replace function public.guest_recent_count(p_minutes int) returns int
language sql stable security definer set search_path = public, auth as $$
  select count(*)::int from auth.users
  where email like '%@guest.ostoslista.invalid'
    and created_at > now() - make_interval(mins => p_minutes)
$$;
revoke all on function public.guest_recent_count(int) from public, anon, authenticated;
grant execute on function public.guest_recent_count(int) to service_role;
