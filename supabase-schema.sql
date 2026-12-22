-- UB Projects: database schema for a fresh Supabase project.
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- ids are text (not uuid) because the app uses ids like 'lead-1' and random uuid strings.

create table if not exists leads (
  id text primary key,
  name text, type text, venue text, contact text,
  currency text default 'GBP',
  value numeric default 0,
  stage text,
  source text,
  probability integer default 50,
  notes text,
  created_at timestamptz default now()
);

create table if not exists proposals (
  id text primary key,
  title text, client text, lead_id text, status text,
  intro text, investment_notes text,
  phases jsonb default '[]'::jsonb,
  sent_date date,
  created_at timestamptz default now()
);

create table if not exists clients (
  id text primary key,
  name text, type text, city text, country text, website text, notes text
);

create table if not exists contacts (
  id text primary key,
  company_id text,
  first text, last text, role text, email text, phone text, notes text
);

create table if not exists projects (
  id text primary key,
  proposal_id text,
  name text, type text, venue text, status text, client text,
  fee numeric,
  brief text,
  start_date date, end_date date,
  milestones jsonb default '[]'::jsonb,
  docs jsonb default '[]'::jsonb
);

create table if not exists ideas (
  id text primary key,
  name text, type text, venue text, notes text, source text,
  created_at timestamptz default now()
);

create table if not exists tasks (
  id text primary key,
  title text, type text, task_type text,
  due_date date, due_time text,
  linked_type text, linked_id text,
  status text default 'Pending',
  notes text,
  created_at timestamptz default now()
);

-- Row-level security ON for every table.
-- TEMPORARY: the app has no login yet, so these policies let anyone holding the
-- app's public key read and write. Replace with "authenticated only" policies
-- once sign-in is added (next step), before storing real commercial data.
do $$
declare t text;
begin
  foreach t in array array['leads','proposals','clients','contacts','projects','ideas','tasks'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "temp open access" on %I', t);
    execute format('create policy "temp open access" on %I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ── Venues (added Dec 2026) ─────────────────────────
create table if not exists venues (
  id text primary key,
  name text, city text, country text, kind text,
  capacity integer,
  suits jsonb default '[]'::jsonb,
  status text default 'Prospect',
  contact text, email text, phone text, website text, notes text,
  created_at timestamptz default now()
);
alter table venues enable row level security;
drop policy if exists "temp open access" on venues;
create policy "temp open access" on venues for all to anon, authenticated using (true) with check (true);

-- ── Images on leads and projects (added Dec 2026) ────
alter table leads add column if not exists image text;
alter table projects add column if not exists image text;

-- Lead next step + last-moved tracking
alter table leads add column if not exists next_step text;
alter table leads add column if not exists moved_at timestamptz;
notify pgrst, 'reload schema';
