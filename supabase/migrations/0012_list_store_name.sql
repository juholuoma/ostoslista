-- Kauppa, jossa lista ostettiin (tallennetaan ostosten päättyessä, muokattavissa jälkikäteen).
alter table public.lists add column if not exists store text check (store is null or char_length(store) <= 60);
alter table public.lists add constraint lists_name_len check (char_length(name) between 1 and 80);
