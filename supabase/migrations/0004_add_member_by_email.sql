-- Add a member by e-mail, no invite link needed.
-- If the person already has an account they are added at once; otherwise the address is
-- stored and they join automatically the first time they sign in with that e-mail.
create table public.pending_members (
  household_id uuid not null references public.households on delete cascade,
  email        text not null check (email = lower(email) and char_length(email) between 3 and 254),
  created_at   timestamptz not null default now(),
  primary key (household_id, email)
);
alter table public.pending_members enable row level security;
create policy pending_select on public.pending_members for select using (public.is_member(household_id));
create policy pending_delete on public.pending_members for delete using (public.is_member(household_id));
-- no insert policy: rows are created only through add_member()

create or replace function public.add_member(p_household uuid, p_email text) returns text
language plpgsql security definer set search_path = public, auth as $$
declare e text := lower(trim(p_email)); uid uuid;
begin
  if auth.uid() is null or not public.is_member(p_household) then raise exception 'not a member'; end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then raise exception 'invalid email'; end if;
  select id into uid from auth.users where lower(email) = e limit 1;
  if uid is not null then
    insert into members (household_id, user_id) values (p_household, uid) on conflict do nothing;
    delete from pending_members where household_id = p_household and email = e;
  else
    insert into pending_members (household_id, email) values (p_household, e) on conflict do nothing;
  end if;
  return 'ok';  -- same answer either way, so account existence is not revealed
end $$;

create or replace function public.claim_pending_memberships() returns int
language plpgsql security definer set search_path = public, auth as $$
declare e text; n int;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into e from auth.users where id = auth.uid();
  if e is null then return 0; end if;
  with moved as (delete from pending_members where email = e returning household_id)
  insert into members (household_id, user_id) select household_id, auth.uid() from moved on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.add_member(uuid, text) from public, anon;
revoke all on function public.claim_pending_memberships() from public, anon;
grant execute on function public.add_member(uuid, text) to authenticated;
grant execute on function public.claim_pending_memberships() to authenticated;
