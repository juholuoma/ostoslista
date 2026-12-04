-- Product groups (tuoteryhmät). The built-in groups live in the app (dict.js); this table holds
-- a household's own groups (key "c_...") and overrides of built-in ones (rename / re-emoji / hide via deleted = true).
create table public.categories (
  household_id uuid not null references public.households on delete cascade,
  key          text not null check (key ~ '^[a-z0-9_]{1,40}$'),
  label        text not null check (char_length(label) between 1 and 40),
  emoji        text not null check (char_length(emoji) between 1 and 16),
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  primary key (household_id, key)
);
alter table public.categories enable row level security;
create policy categories_all on public.categories for all
  using (public.is_member(household_id)) with check (public.is_member(household_id));

alter table public.categories replica identity full;
alter publication supabase_realtime add table public.categories;
