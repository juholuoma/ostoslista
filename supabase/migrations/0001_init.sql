-- Ostoslista: multi-tenant schema. Tenant = household (ruokakunta).
create extension if not exists pgcrypto;

create table public.households (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  invite_code  text not null unique default encode(gen_random_bytes(5), 'hex'),
  inbox_token  text not null unique default encode(gen_random_bytes(8), 'hex'),
  created_at   timestamptz not null default now()
);

create table public.members (
  household_id uuid not null references public.households on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index on public.members (user_id);

create or replace function public.is_member(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where household_id = h and user_id = auth.uid())
$$;

create table public.lists (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name         text not null default 'Ostoslista',
  status       text not null default 'active' check (status in ('active', 'archived')),
  created_at   timestamptz not null default now(),
  archived_at  timestamptz
);
create unique index one_active_list_per_household on public.lists (household_id) where status = 'active';
create index on public.lists (household_id, archived_at desc);

create table public.items (
  id           uuid primary key default gen_random_uuid(),
  list_id      uuid not null references public.lists on delete cascade,
  household_id uuid not null references public.households on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  emoji        text,            -- null = automatic
  category     text,            -- null = automatic
  done         boolean not null default false,
  done_at      timestamptz,
  source       text not null default 'app',   -- 'app' | 'email'
  created_at   timestamptz not null default now()
);
create index on public.items (list_id);

-- Everything ever put on a list is remembered (the "Aiemmin ostetut" panel on the right)
-- and keeps the household's per-item emoji / category choices.
create table public.item_memory (
  household_id uuid not null references public.households on delete cascade,
  name_key     text not null,
  name         text not null,
  emoji        text,
  category     text,
  times        int  not null default 0,
  last_used    timestamptz not null default now(),
  primary key (household_id, name_key)
);

-- Store layouts: the order in which the categories are met in a given store.
create table public.layouts (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name         text not null,
  categories   text[] not null,
  created_at   timestamptz not null default now()
);

-- ---------- Row level security ----------
alter table public.households  enable row level security;
alter table public.members     enable row level security;
alter table public.lists       enable row level security;
alter table public.items       enable row level security;
alter table public.item_memory enable row level security;
alter table public.layouts     enable row level security;

create policy households_select on public.households for select using (public.is_member(id));
create policy households_update on public.households for update using (public.is_member(id)) with check (public.is_member(id));

create policy members_select on public.members for select using (public.is_member(household_id));
create policy members_leave  on public.members for delete using (user_id = auth.uid());

create policy lists_all       on public.lists       for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy items_all       on public.items       for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy item_memory_all on public.item_memory for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy layouts_all     on public.layouts     for all using (public.is_member(household_id)) with check (public.is_member(household_id));

-- ---------- Onboarding RPCs (the only way to create / join a tenant) ----------
create or replace function public.create_household(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into households (name) values (coalesce(nullif(trim(p_name), ''), 'Meidän ruokakunta')) returning id into hid;
  insert into members (household_id, user_id) values (hid, auth.uid());
  insert into lists (household_id) values (hid);
  insert into layouts (household_id, name, categories) values
    (hid, 'Oletusjärjestys',
     array['hedelmat','leipa','maito','liha','valmis','pakaste','kuiva','juomat','herkut','koti','muu']);
  return hid;
end $$;

create or replace function public.join_household(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into hid from households where invite_code = lower(trim(p_code));
  if hid is null then raise exception 'invalid invite code'; end if;
  insert into members (household_id, user_id) values (hid, auth.uid()) on conflict do nothing;
  return hid;
end $$;

revoke all on function public.create_household(text) from public, anon;
revoke all on function public.join_household(text)   from public, anon;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.join_household(text)   to authenticated;
grant execute on function public.is_member(uuid)         to authenticated;

-- ---------- Realtime (household members see each other's changes live) ----------
alter table public.items       replica identity full;
alter table public.lists       replica identity full;
alter table public.item_memory replica identity full;
alter table public.layouts     replica identity full;
alter publication supabase_realtime add table public.items, public.lists, public.item_memory, public.layouts;
