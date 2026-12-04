-- Returns the members of a household (with e-mail) to other members of the same household only.
create or replace function public.household_members(p_household uuid)
returns table (user_id uuid, email text, joined_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if auth.uid() is null or not public.is_member(p_household) then
    raise exception 'not a member';
  end if;
  return query
    select m.user_id, u.email::text, m.created_at
    from public.members m
    join auth.users u on u.id = m.user_id
    where m.household_id = p_household
    order by m.created_at;
end $$;

revoke all on function public.household_members(uuid) from public, anon;
grant execute on function public.household_members(uuid) to authenticated;
