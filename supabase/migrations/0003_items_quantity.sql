alter table public.items add column quantity integer not null default 1 check (quantity between 1 and 999);
