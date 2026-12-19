-- ============================================================================
-- WeightLog — Simple Personal Cloud Sync Schema (Name-based)
-- Run this in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Body weight entries
create table if not exists public.personal_weight_entries (
  id uuid primary key,
  profile_name text not null,
  entry_date date not null,
  weight_kg numeric(6, 2) not null check (weight_kg > 0 and weight_kg < 500),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_personal_weight_profile_date
  on public.personal_weight_entries (profile_name, entry_date desc);

-- 2. Lifting / rep weight entries
create table if not exists public.personal_lift_entries (
  id uuid primary key,
  profile_name text not null,
  exercise_name text not null,
  category text not null default 'Other',
  weight numeric(7, 2) not null check (weight >= 0 and weight < 2000),
  unit text not null default 'kg' check (unit in ('kg', 'lbs', 'level')),
  reps_sets text not null default '',
  entry_date date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_personal_lift_profile_exercise
  on public.personal_lift_entries (profile_name, exercise_name, entry_date desc);

-- 3. User preferences (unit + goal weight)
create table if not exists public.personal_preferences (
  profile_name text primary key,
  unit text not null default 'kg' check (unit in ('kg', 'lbs')),
  goal_weight_kg numeric(6, 2) check (goal_weight_kg is null or (goal_weight_kg > 0 and goal_weight_kg < 500)),
  updated_at timestamptz not null default now()
);

-- 4. Grant table permissions for authenticated users
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.personal_weight_entries to authenticated;
grant select, insert, update, delete on table public.personal_lift_entries to authenticated;
grant select, insert, update, delete on table public.personal_preferences to authenticated;

-- 5. Enable RLS: only the signed-in Google account can read/write its own rows
alter table public.personal_weight_entries enable row level security;
alter table public.personal_lift_entries enable row level security;
alter table public.personal_preferences enable row level security;

drop policy if exists "Allow personal weight sync" on public.personal_weight_entries;
create policy "Allow personal weight sync"
  on public.personal_weight_entries for all
  to authenticated
  using (profile_name = lower(auth.jwt() ->> 'email'))
  with check (profile_name = lower(auth.jwt() ->> 'email'));

drop policy if exists "Allow personal lift sync" on public.personal_lift_entries;
create policy "Allow personal lift sync"
  on public.personal_lift_entries for all
  to authenticated
  using (profile_name = lower(auth.jwt() ->> 'email'))
  with check (profile_name = lower(auth.jwt() ->> 'email'));

drop policy if exists "Allow personal preferences sync" on public.personal_preferences;
create policy "Allow personal preferences sync"
  on public.personal_preferences for all
  to authenticated
  using (profile_name = lower(auth.jwt() ->> 'email'))
  with check (profile_name = lower(auth.jwt() ->> 'email'));
