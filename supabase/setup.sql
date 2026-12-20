-- הגדרת הענן לאפליקציית "ביקורי גנים".
-- להריץ פעם אחת: Supabase → SQL Editor → New query → להדביק את כל הקובץ → Run.

-- 1. טבלה אחת לכל סוגי הנתונים (גנים, ביקורים, משימות, פרטי תמונות)
create table if not exists public.records (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('gardens', 'visits', 'tasks', 'photos')),
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);
create index if not exists records_user_ts on public.records (user_id, server_ts);

-- 2. השינוי המאוחר מנצח + חותמת זמן שרת לסנכרון
create or replace function public.records_before_write() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    if new.updated_at < old.updated_at then
      new.kind := old.kind;
      new.data := old.data;
      new.updated_at := old.updated_at;
      new.deleted := old.deleted;
    end if;
  end if;
  new.server_ts := clock_timestamp();
  return new;
end $$;

drop trigger if exists records_before_write on public.records;
create trigger records_before_write
  before insert or update on public.records
  for each row execute function public.records_before_write();

-- 3. כל משתמשת רואה ועורכת רק את הנתונים שלה
alter table public.records enable row level security;
drop policy if exists "own records" on public.records;
create policy "own records" on public.records
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
grant select, insert, update on public.records to authenticated;

-- 4. אחסון תמונות (פרטי – לא ציבורי)
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "own photos read" on storage.objects;
drop policy if exists "own photos insert" on storage.objects;
drop policy if exists "own photos update" on storage.objects;
drop policy if exists "own photos delete" on storage.objects;

create policy "own photos read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos update" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
