-- Jäsenen poistaminen ruokakunnasta (tai itse poistuminen). Kaikki jäsenet ovat tasavertaisia, joten kuka tahansa
-- jäsen voi poistaa toisen. Viimeistä jäsentä ei voi poistaa. p_rotate_code vaihtaa kutsukoodin, jotta poistettu ei
-- voi liittyä takaisin vanhalla koodilla. Vierastili, jolle ei jää yhtään ruokakuntaa, poistetaan kokonaan.
create or replace function public.remove_member(p_household uuid, p_user uuid, p_rotate_code boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_member(p_household) then
    raise exception 'not a member';
  end if;
  if not exists (select 1 from members where household_id = p_household and user_id = p_user) then
    raise exception 'no such member';
  end if;
  if (select count(*) from members where household_id = p_household) <= 1 then
    raise exception 'last member';
  end if;

  delete from members where household_id = p_household and user_id = p_user;

  if p_rotate_code then
    update households set invite_code = encode(extensions.gen_random_bytes(5), 'hex') where id = p_household;
  end if;

  delete from auth.users u
   where u.id = p_user
     and u.email like '%@guest.ostoslista.invalid'
     and not exists (select 1 from members m where m.user_id = p_user);
end $$;

revoke all on function public.remove_member(uuid, uuid, boolean) from public, anon;
grant execute on function public.remove_member(uuid, uuid, boolean) to authenticated;
