create extension if not exists pgcrypto;

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  business text,
  service text not null,
  message text not null,
  source text not null default 'website',
  status text not null default 'new' check (status in ('new', 'reviewing', 'contacted', 'qualified', 'closed')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.applications enable row level security;
revoke all on table public.applications from anon, authenticated;
grant select, insert, update, delete on table public.applications to service_role;

create index if not exists applications_created_at_idx on public.applications (created_at desc);
create index if not exists applications_status_idx on public.applications (status);

alter table public.applications add column if not exists external_id text;
create unique index if not exists applications_external_id_idx on public.applications (external_id) where external_id is not null;

create table if not exists public.integration_settings (
  id text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.integration_settings enable row level security;
revoke all on table public.integration_settings from anon, authenticated;
grant select, insert, update, delete on table public.integration_settings to service_role;
