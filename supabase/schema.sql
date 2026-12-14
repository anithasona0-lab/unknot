-- =====================================================================
-- Unknot: Supabase schema
-- Paste this whole file into Supabase > SQL Editor > New query > Run.
-- Safe to run more than once.
-- =====================================================================

-- ---------- helpers ----------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------- profiles: one row per user ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  name        text        not null default '' check (char_length(name) <= 60),
  email       text,
  intentions  int[]       not null default '{}',
  onboarded   boolean     not null default false,
  plan        text        not null default '' check (plan in ('', 'monthly', 'yearly', 'lifetime')),
  plan_since  timestamptz,
  avatar_path text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- journal entries ----------
create table if not exists public.entries (
  user_id     uuid        not null references auth.users(id) on delete cascade,
  id          text        not null,                       -- client-made id, unique per user
  at          timestamptz not null,                       -- when the entry was written
  mood        text        not null check (mood in ('excited','happy','unsure','sad','overwhelmed','angry')),
  thought     text        not null default '' check (char_length(thought) <= 20000),
  html        text        check (html is null or char_length(html) <= 3000000), -- rich text, photos included
  sentence    text,                                       -- "the one sentence bothering you most"
  answers     jsonb,                                      -- { feelTrue, notFit }
  friend      text,                                       -- advice to a friend
  light       text,                                       -- what to remember (light moods)
  after_shift smallint    check (after_shift between 1 and 5), -- how it felt after sharing
  hidden      boolean     not null default false,         -- locked / hidden journals
  archived    boolean     not null default false,
  fav         boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists entries_user_at_idx on public.entries (user_id, at desc);

-- ---------- settings, reminders ----------
create table if not exists public.user_settings (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  settings    jsonb       not null default '{}'::jsonb,   -- theme, app lock, date format, backup prefs ...
  reminders   jsonb,                                      -- time, days, style, smart reminders
  reminder    text        not null default 'learn',
  reminder_on boolean     not null default true,
  updated_at  timestamptz not null default now()
);

-- ---------- end-to-end encryption ----------
-- Entry text is encrypted in the browser and stored in entries.enc; the plain columns above stay empty.
alter table public.entries add column if not exists enc text check (enc is null or char_length(enc) <= 8000000);

-- each person's data key, only ever stored wrapped (encrypted). The server never sees the key.
create table if not exists public.user_keys (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  wrapped_pw  text,                       -- wrapped with a key made from the password (null for Google sign-in)
  wrapped_rk  text not null,              -- wrapped with the recovery key shown once to the person
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- updated_at triggers ----------
drop trigger if exists profiles_updated on public.profiles;
create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();
drop trigger if exists entries_updated on public.entries;
create trigger entries_updated before update on public.entries
  for each row execute function public.set_updated_at();
drop trigger if exists user_keys_updated on public.user_keys;
create trigger user_keys_updated before update on public.user_keys
  for each row execute function public.set_updated_at();
drop trigger if exists settings_updated on public.user_settings;
create trigger settings_updated before update on public.user_settings
  for each row execute function public.set_updated_at();

-- ---------- a signed-up user gets a profile and settings row ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, email)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1), ''), 60),
    new.email
  )
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- people can't give themselves Premium ----------
-- Only the server (service role, e.g. a payment webhook) can change plan fields.
create or replace function public.protect_plan()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then
    new.plan := old.plan;
    new.plan_since := old.plan_since;
  end if;
  return new;
end $$;

drop trigger if exists profiles_protect_plan on public.profiles;
create trigger profiles_protect_plan before update on public.profiles
  for each row execute function public.protect_plan();

-- ---------- row level security: everyone sees only their own rows ----------
alter table public.profiles      enable row level security;
alter table public.entries       enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "profiles: read own"   on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: read own"   on public.profiles for select to authenticated using  ((select auth.uid()) = id);
create policy "profiles: update own" on public.profiles for update to authenticated using  ((select auth.uid()) = id)
                                                                              with check ((select auth.uid()) = id);

drop policy if exists "entries: read own"   on public.entries;
drop policy if exists "entries: insert own" on public.entries;
drop policy if exists "entries: update own" on public.entries;
drop policy if exists "entries: delete own" on public.entries;
create policy "entries: read own"   on public.entries for select to authenticated using  ((select auth.uid()) = user_id);
create policy "entries: insert own" on public.entries for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "entries: update own" on public.entries for update to authenticated using  ((select auth.uid()) = user_id)
                                                                              with check ((select auth.uid()) = user_id);
create policy "entries: delete own" on public.entries for delete to authenticated using  ((select auth.uid()) = user_id);

drop policy if exists "settings: read own"   on public.user_settings;
drop policy if exists "settings: insert own" on public.user_settings;
drop policy if exists "settings: update own" on public.user_settings;
create policy "settings: read own"   on public.user_settings for select to authenticated using  ((select auth.uid()) = user_id);
create policy "settings: insert own" on public.user_settings for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "settings: update own" on public.user_settings for update to authenticated using  ((select auth.uid()) = user_id)
                                                                              with check ((select auth.uid()) = user_id);

alter table public.user_keys enable row level security;
drop policy if exists "keys: read own" on public.user_keys;
drop policy if exists "keys: insert own" on public.user_keys;
drop policy if exists "keys: update own" on public.user_keys;
create policy "keys: read own"   on public.user_keys for select to authenticated using  ((select auth.uid()) = user_id);
create policy "keys: insert own" on public.user_keys for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "keys: update own" on public.user_keys for update to authenticated using  ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------- delete my account (Settings > Delete account) ----------
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();   -- cascades to profile, entries, settings
end $$;
-- Newer Supabase projects no longer give anon/authenticated access to new tables automatically.
-- Row level security (the policies above) still limits every person to their own rows.
grant usage on schema public to anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.entries to authenticated;
grant select, insert, update on public.user_settings to authenticated;
grant select, insert, update on public.user_keys to authenticated;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- private bucket for profile photos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp','application/octet-stream'])  -- photos are stored encrypted, as opaque bytes
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: read own"   on storage.objects;
drop policy if exists "avatars: insert own" on storage.objects;
drop policy if exists "avatars: update own" on storage.objects;
drop policy if exists "avatars: delete own" on storage.objects;
create policy "avatars: read own"   on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: update own" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- country of last sign-in (2-letter code from the edge; no IP stored), for aggregate analytics
alter table public.profiles add column if not exists country text check (country is null or length(country) = 2);
