-- Brings an existing database up to date, whichever earlier version of setup.sql you ran.
-- Keeps all data and is safe to run more than once. New project? Run setup.sql instead.
begin;

-- ---------- Users added by a Boyar, and the names shown in the app ----------
-- Set for accounts a Boyar creates: the person must pick their own password at first sign-in.
alter table public.profiles add column if not exists must_change_password boolean not null default false;
grant update (must_change_password) on public.profiles to authenticated;

create or replace function public.password_changed() returns void
language sql security definer set search_path = '' as
$$ update public.profiles set must_change_password = false where id = auth.uid() $$;
revoke all on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated;

create table if not exists public.app_settings (
  id boolean primary key default true check (id),
  app_name text not null default 'Obshchak' check (length(trim(app_name)) between 1 and 40),
  faction text not null default 'Bay City Brigade' check (length(faction) <= 60),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.app_settings default values on conflict do nothing;
create or replace trigger stamp before insert or update on public.app_settings for each row execute function private.stamp_update();
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;
-- The sign-in page shows these two names, so they are readable without an account.
grant select (id, app_name, faction) on public.app_settings to anon, authenticated;
grant update (app_name, faction) on public.app_settings to authenticated;
drop policy if exists names_read on public.app_settings;
create policy names_read on public.app_settings for select to anon, authenticated using (true);
drop policy if exists boyar_edit on public.app_settings;
create policy boyar_edit on public.app_settings for update to authenticated
  using ((select private.is_boyar())) with check ((select private.is_boyar()));

-- ---------- Disciplinary log ----------
-- taken_by is who carried it out; recorded_by is who typed it in, and comes from the login.
create table if not exists public.discipline_log (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  action text not null check (length(trim(action)) between 1 and 80),
  taken_on date not null,
  taken_by uuid references public.profiles(id) on delete set null,
  notes text not null default '' check (length(notes) <= 2000),
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles(id) on delete set null,
  void_reason text not null default '' check (length(void_reason) <= 500)
);
create index if not exists discipline_member on public.discipline_log (member_id, taken_on);
create or replace trigger stamp_entry before insert on public.discipline_log
  for each row execute function private.stamp_payment();

-- Like payments: never edited or deleted, only voided. Collectors: their own, within 24 hours. Boyars: any.
create or replace function public.void_discipline(entry_id uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  update public.discipline_log d
     set voided_at = now(), voided_by = auth.uid(), void_reason = left(coalesce(reason, ''), 500)
   where d.id = entry_id and d.voided_at is null
     and (private.is_boyar() or (d.recorded_by = auth.uid() and d.created_at > now() - interval '24 hours'));
  if not found then
    raise exception 'You can only void your own entries, within 24 hours. Ask a Boyar.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.void_discipline(uuid, text) from public, anon;
grant execute on function public.void_discipline(uuid, text) to authenticated;

alter table public.discipline_log enable row level security;
revoke all on public.discipline_log from public, anon, authenticated;
grant select, insert on public.discipline_log to authenticated;
drop policy if exists staff_read on public.discipline_log;
create policy staff_read on public.discipline_log for select to authenticated using ((select private.is_staff()));
drop policy if exists staff_add on public.discipline_log;
create policy staff_add on public.discipline_log for insert to authenticated with check ((select private.is_staff()));

-- ---------- Member details ----------
alter table public.members add column if not exists burner text not null default '' check (length(burner) <= 40);
alter table public.members add column if not exists address text not null default '' check (length(address) <= 200);
alter table public.members add column if not exists business text not null default '' check (length(business) <= 100);
alter table public.members add column if not exists job_rank text not null default '' check (length(job_rank) <= 60);
alter table public.members add column if not exists specialties text[] not null default '{}'
  check (cardinality(specialties) <= 20 and length(array_to_string(specialties, ',')) <= 1000);
-- Older versions had "Discord" and "Where to find them". Keep what was typed there: the place becomes
-- the address, the Discord name moves to the notes.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'discord') then
    execute $q$ update public.members set
      address = case when address = '' then location else address end,
      notes = case when discord = '' then notes else left(trim(both E'\n' from notes || E'\n' || 'Discord: ' || discord), 2000) end $q$;
    alter table public.members drop column discord, drop column location;
  end if;
end $$;

-- ---------- Compromised accounts ----------
-- While this is set, every access rule below treats the account as nobody: no reading, no writing.
-- All it can get is its own profile row and the list of nicknames.
alter table public.profiles add column if not exists compromised boolean not null default false;

create or replace function private.role_of_caller() returns text
language sql stable security definer set search_path = '' as
$$ select role from public.profiles where id = (select auth.uid()) and not compromised $$;

create or replace function private.keep_one_boyar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727001);
  if old.role = 'boyar' and not old.compromised and (new.role <> 'boyar' or new.compromised)
     and not exists (select 1 from public.profiles where role = 'boyar' and not compromised and id <> old.id) then
    raise exception 'There must be at least one Boyar with full access.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Who marked or restored whom. Only Boyars can read it, so a seized account never sees the reason.
create table if not exists public.security_log (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  compromised boolean not null,
  notes text not null default '' check (length(notes) <= 1000),
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.security_log enable row level security;
revoke all on public.security_log from public, anon, authenticated;
grant select on public.security_log to authenticated;
drop policy if exists boyar_read on public.security_log;
create policy boyar_read on public.security_log for select to authenticated using ((select private.is_boyar()));

create or replace function public.set_compromised(target uuid, value boolean, reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_boyar() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  update public.profiles set compromised = value where id = target and compromised <> value;
  if not found then raise exception 'That account already has this status.' using errcode = 'P0001'; end if;
  insert into public.security_log (profile_id, compromised, notes, recorded_by)
  values (target, value, left(coalesce(reason, ''), 1000), auth.uid());
end $$;
revoke all on function public.set_compromised(uuid, boolean, text) from public, anon;
grant execute on function public.set_compromised(uuid, boolean, text) to authenticated;

create or replace function public.restricted_nicknames() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.nickname from public.members m
  where (m.dues_to is null or m.dues_to >= current_date)
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.compromised and p.role in ('collector', 'boyar'))
  order by lower(m.nickname)
$$;
revoke all on function public.restricted_nicknames() from public, anon;
grant execute on function public.restricted_nicknames() to authenticated;

-- A seized login must not be able to change its own password or email either.
-- (You still can, from the SQL Editor.)
create or replace function private.freeze_login() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if session_user = 'supabase_auth_admin'
     and (new.encrypted_password, new.email, new.email_change, new.phone) is distinct from (old.encrypted_password, old.email, old.email_change, old.phone)
     and exists (select 1 from public.profiles where id = old.id and compromised) then
    raise exception 'This account is restricted.' using errcode = '42501';
  end if;
  return new;
end $$;
create or replace trigger obshchak_freeze_login before update on auth.users
  for each row execute function private.freeze_login();

-- ---------- Who pays dues ----------
-- Dated changes, oldest first: [{"week": "2027-01-04", "pays": false}, ...]. Each applies from its week
-- onward, so a promotion never charges for the time before it. Empty means the member has always paid.
alter table public.members add column if not exists pays_history jsonb not null default '[]'
  check (jsonb_typeof(pays_history) = 'array' and length(pays_history::text) <= 10000);

-- ---------- Photos, green lights and the Shooter role ----------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('pending','collector','boyar','shooter','disabled'));

-- A Collector or Boyar can be a Shooter as well. Role 'shooter' is somebody who is only a Shooter.
alter table public.profiles add column if not exists shooter boolean not null default false;
grant update (shooter) on public.profiles to authenticated;

create or replace function private.is_shooter() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and not compromised
    and (role = 'shooter' or (shooter and role in ('collector', 'boyar'))))
$$;
revoke all on function private.is_shooter() from public;

-- One small JPEG per member, kept in the database so the same access rules protect it.
create table if not exists public.member_photos (
  member_id uuid primary key references public.members(id) on delete cascade,
  image text not null check (length(image) <= 200000 and image ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create or replace trigger stamp before insert or update on public.member_photos for each row execute function private.stamp_update();
alter table public.member_photos enable row level security;
revoke all on public.member_photos from public, anon, authenticated;
grant select, insert, update, delete on public.member_photos to authenticated;
drop policy if exists staff_read on public.member_photos;
create policy staff_read on public.member_photos for select to authenticated using ((select private.is_staff()));
drop policy if exists boyar_all on public.member_photos;
create policy boyar_all on public.member_photos for all to authenticated using ((select private.is_boyar())) with check ((select private.is_boyar()));

-- Kept apart from the members table on purpose: Collectors can read members, but must not see this.
create table if not exists public.green_lights (
  member_id uuid primary key references public.members(id) on delete cascade,
  notes text not null default '' check (length(notes) <= 1000),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.green_lights add column if not exists payout integer check (payout between 1 and 1000000000);
create or replace trigger stamp before insert or update on public.green_lights for each row execute function private.stamp_update();
alter table public.green_lights enable row level security;
revoke all on public.green_lights from public, anon, authenticated;
grant select, insert, update, delete on public.green_lights to authenticated;
drop policy if exists boyar_all on public.green_lights;
create policy boyar_all on public.green_lights for all to authenticated using ((select private.is_boyar())) with check ((select private.is_boyar()));

-- The only two things being a Shooter lets someone read: greenlit members, without anything about dues, and their photos.
drop function if exists public.targets();   -- its list of columns has changed between versions
create function public.targets() returns table (id uuid, nickname text, full_name text, phone text, burner text,
  address text, business text, job_rank text, specialties text[], notes text, orders text, payout integer, photo_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.nickname, m.full_name, m.phone, m.burner, m.address, m.business, m.job_rank, m.specialties, m.notes, g.notes, g.payout, p.updated_at
  from public.green_lights g join public.members m on m.id = g.member_id left join public.member_photos p on p.member_id = m.id
  where private.is_shooter()
  order by lower(m.nickname)
$$;
create or replace function public.target_photo(target uuid) returns text
language sql stable security definer set search_path = '' as $$
  select p.image from public.member_photos p join public.green_lights g on g.member_id = p.member_id
  where p.member_id = target and private.is_shooter()
$$;
revoke all on function public.targets(), public.target_photo(uuid) from public, anon;
grant execute on function public.targets(), public.target_photo(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
