-- Support for signing in with an invite code (guest accounts created by the join-with-code edge function).

-- How many guest members a household has (used by the edge function to cap abuse). Service role only.
create or replace function public.guest_member_count(p_household uuid) returns int
language sql stable security definer set search_path = public, auth as $$
  select count(*)::int
  from public.members m join auth.users u on u.id = m.user_id
  where m.household_id = p_household and u.email like '%@guest.ostoslista.invalid'
$$;
revoke all on function public.guest_member_count(uuid) from public, anon, authenticated;
grant execute on function public.guest_member_count(uuid) to service_role;

-- Show guests by their chosen name instead of the synthetic e-mail.
create or replace function public.household_members(p_household uuid)
returns table (user_id uuid, email text, joined_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if auth.uid() is null or not public.is_member(p_household) then
    raise exception 'not a member';
  end if;
  return query
    select m.user_id,
           case when u.email like '%@guest.ostoslista.invalid'
                then coalesce(nullif(u.raw_user_meta_data->>'name', ''), 'Vieras') || ' (kutsukoodilla)'
                else u.email::text end,
           m.created_at
    from public.members m
    join auth.users u on u.id = m.user_id
    where m.household_id = p_household
    order by m.created_at;
end $$;
