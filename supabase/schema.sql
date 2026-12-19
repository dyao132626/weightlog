-- ============================================================================
-- WeightLog — Supabase Database Schema & Row Level Security (RLS)
-- Run this entire script in your Supabase Dashboard -> SQL Editor -> New Query
-- Safe to re-run (idempotent) if you are upgrading from an earlier version.
-- ============================================================================

-- 1. Body weight entries table
create table if not exists public.weight_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  weight_kg numeric(6, 2) not null check (weight_kg > 0 and weight_kg < 500),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_weight_entries_user_date
  on public.weight_entries (user_id, entry_date desc);

-- 2. Lifting / rep weight entries table
create table if not exists public.lift_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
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

create index if not exists idx_lift_entries_user_exercise
  on public.lift_entries (user_id, exercise_name, entry_date desc);

-- 3. User preferences table (preferred display unit, goal weight)
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  unit text not null default 'kg' check (unit in ('kg', 'lbs')),
  goal_weight_kg numeric(6, 2) check (goal_weight_kg is null or (goal_weight_kg > 0 and goal_weight_kg < 500)),
  updated_at timestamptz not null default now()
);

-- 4. Automatic updated_at trigger
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_weight_entries_updated_at on public.weight_entries;
create trigger set_weight_entries_updated_at
  before update on public.weight_entries
  for each row execute function public.handle_updated_at();

drop trigger if exists set_lift_entries_updated_at on public.lift_entries;
create trigger set_lift_entries_updated_at
  before update on public.lift_entries
  for each row execute function public.handle_updated_at();

drop trigger if exists set_user_preferences_updated_at on public.user_preferences;
create trigger set_user_preferences_updated_at
  before update on public.user_preferences
  for each row execute function public.handle_updated_at();

-- 5. Enable Row Level Security (RLS) so only you can access your own records
alter table public.weight_entries enable row level security;
alter table public.lift_entries enable row level security;
alter table public.user_preferences enable row level security;

-- Policies for weight_entries
drop policy if exists "Users can view own weight entries" on public.weight_entries;
create policy "Users can view own weight entries"
  on public.weight_entries for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own weight entries" on public.weight_entries;
create policy "Users can insert own weight entries"
  on public.weight_entries for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own weight entries" on public.weight_entries;
create policy "Users can update own weight entries"
  on public.weight_entries for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own weight entries" on public.weight_entries;
create policy "Users can delete own weight entries"
  on public.weight_entries for delete
  using (auth.uid() = user_id);

-- Policies for lift_entries
drop policy if exists "Users can view own lift entries" on public.lift_entries;
create policy "Users can view own lift entries"
  on public.lift_entries for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own lift entries" on public.lift_entries;
create policy "Users can insert own lift entries"
  on public.lift_entries for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own lift entries" on public.lift_entries;
create policy "Users can update own lift entries"
  on public.lift_entries for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own lift entries" on public.lift_entries;
create policy "Users can delete own lift entries"
  on public.lift_entries for delete
  using (auth.uid() = user_id);

-- Policies for user_preferences
drop policy if exists "Users can view own preferences" on public.user_preferences;
create policy "Users can view own preferences"
  on public.user_preferences for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own preferences" on public.user_preferences;
create policy "Users can insert own preferences"
  on public.user_preferences for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own preferences" on public.user_preferences;
create policy "Users can update own preferences"
  on public.user_preferences for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
