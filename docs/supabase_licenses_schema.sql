-- ============================================================================
-- WashQ / Kodiquett — Esquema de Licencias en Supabase
-- Ejecuta este script una sola vez en Supabase -> SQL Editor -> New query
-- ============================================================================

create table if not exists public.washq_licenses (
  code text primary key,
  name text not null,
  city text not null default 'Cali',
  owner_phone text not null default '',
  plan text not null default 'express' check (plan in ('express', 'pro', 'elite')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  history jsonb not null default '[]'::jsonb
);

-- Activar Row Level Security sin políticas públicas:
-- Bloquea el acceso directo desde navegadores (anon key) y permite acceso
-- únicamente desde api/licenses.js usando SUPABASE_SERVICE_ROLE_KEY en Vercel.
alter table public.washq_licenses enable row level security;
grant all on table public.washq_licenses to service_role;

-- Semilla inicial de ejemplo (CALI-01)
insert into public.washq_licenses (code, name, city, owner_phone, plan, status, created_at, history)
values (
  'CALI-01',
  'Autolavado Cali Express',
  'Cali',
  '315 555 1234',
  'elite',
  'active',
  '2026-11-15T00:00:00.000Z',
  '[{"date":"2026-11-15T00:00:00.000Z","action":"created","plan":"elite","note":"Cupo de Lanzamiento Fundador (Sistema Completo Desbloqueado)"}]'::jsonb
)
on conflict (code) do nothing;
