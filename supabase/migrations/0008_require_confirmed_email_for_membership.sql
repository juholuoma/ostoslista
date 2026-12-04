-- Only a confirmed e-mail address may claim a pending membership or be added directly,
-- so nobody can take over an invitation by signing up with someone else's address.
create or replace function public.add_member(p_household uuid, p_email text) returns text
language plpgsql security definer set search_path = public, auth as $$
declare e text := lower(trim(p_email)); uid uuid;
begin
  if auth.uid() is null or not public.is_member(p_household) then raise exception 'not a member'; end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then raise exception 'invalid email'; end if;
  select id into uid from auth.users where lower(email) = e and email_confirmed_at is not null limit 1;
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
  select lower(email) into e from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if e is null then return 0; end if;
  with moved as (delete from pending_members where email = e returning household_id)
  insert into members (household_id, user_id) select household_id, auth.uid() from moved on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
