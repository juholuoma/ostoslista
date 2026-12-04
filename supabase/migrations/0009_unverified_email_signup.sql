-- Accounts created through the sign-up edge function skip e-mail confirmation, so their address is
-- marked unverified (raw_app_meta_data.email_unverified = true; only the service role can set it).
-- Unverified accounts cannot claim pending e-mail invitations or be added by e-mail, until the owner
-- proves the mailbox by signing in with an e-mailed code (JWT amr method "otp").

create or replace function public.signup_recent_count(p_minutes int) returns int
language sql stable security definer set search_path = public, auth as $$
  select count(*)::int from auth.users
  where raw_app_meta_data->>'email_unverified' = 'true'
    and created_at > now() - make_interval(mins => p_minutes)
$$;
revoke all on function public.signup_recent_count(int) from public, anon, authenticated;
grant execute on function public.signup_recent_count(int) to service_role;

create or replace function public.confirm_email_via_otp() returns boolean
language plpgsql security definer set search_path = public, auth as $$
declare via_otp boolean;
begin
  if auth.uid() is null then return false; end if;
  select exists (
    select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
    where a ->> 'method' in ('otp', 'magiclink', 'email/signup')
  ) into via_otp;
  if not via_otp then return false; end if;
  update auth.users set raw_app_meta_data = raw_app_meta_data - 'email_unverified'
  where id = auth.uid() and raw_app_meta_data ? 'email_unverified'
    and email not like '%@guest.ostoslista.invalid';
  return true;
end $$;
revoke all on function public.confirm_email_via_otp() from public, anon;
grant execute on function public.confirm_email_via_otp() to authenticated;

create or replace function public.add_member(p_household uuid, p_email text) returns text
language plpgsql security definer set search_path = public, auth as $$
declare e text := lower(trim(p_email)); uid uuid;
begin
  if auth.uid() is null or not public.is_member(p_household) then raise exception 'not a member'; end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then raise exception 'invalid email'; end if;
  select id into uid from auth.users
  where lower(email) = e and email_confirmed_at is not null
    and coalesce(raw_app_meta_data->>'email_unverified', '') <> 'true'
  limit 1;
  if uid is not null then
    insert into members (household_id, user_id) values (p_household, uid) on conflict do nothing;
    delete from pending_members where household_id = p_household and email = e;
  else
    insert into pending_members (household_id, email) values (p_household, e) on conflict do nothing;
  end if;
  return 'ok';
end $$;

create or replace function public.claim_pending_memberships() returns int
language plpgsql security definer set search_path = public, auth as $$
declare e text; n int;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into e from auth.users
  where id = auth.uid() and email_confirmed_at is not null
    and coalesce(raw_app_meta_data->>'email_unverified', '') <> 'true';
  if e is null then return 0; end if;
  with moved as (delete from pending_members where email = e returning household_id)
  insert into members (household_id, user_id) select household_id, auth.uid() from moved on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
