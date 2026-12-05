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
  admin_pin text not null default '1234',
  cajero_pin text not null default '0000',
  operario_pin text not null default '1111',
  org_id text not null default '',
  wash_type text not null default 'mixto' check (wash_type in ('mixto', 'solo_motos', 'solo_carros')),
  seq integer not null default 1,
  max_devices integer not null default 2,
  washers_config jsonb not null default '[]'::jsonb,
  allow_cajero_order_edit boolean not null default true,
  first_activated_at timestamptz,
  created_at timestamptz not null default now(),
  history jsonb not null default '[]'::jsonb
);

-- Migración segura si la tabla ya existía previamente:
alter table public.washq_licenses add column if not exists admin_pin text not null default '1234';
alter table public.washq_licenses add column if not exists cajero_pin text not null default '0000';
alter table public.washq_licenses add column if not exists operario_pin text default '1111';
alter table public.washq_licenses add column if not exists org_id text not null default '';
alter table public.washq_licenses add column if not exists wash_type text not null default 'mixto';
alter table public.washq_licenses add column if not exists seq integer not null default 1;
alter table public.washq_licenses add column if not exists max_devices integer not null default 2;
alter table public.washq_licenses add column if not exists washers_config jsonb not null default '[]'::jsonb;
alter table public.washq_licenses add column if not exists allow_cajero_order_edit boolean not null default true;
alter table public.washq_licenses add column if not exists first_activated_at timestamptz;

-- Tabla de dispositivos activados por sede (cupo: Básico 2, Turbo 3, Full 5)
create table if not exists public.washq_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_code text not null references public.washq_licenses(code) on delete cascade,
  device_id text not null,
  device_label text not null default 'Dispositivo',
  activated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique(tenant_code, device_id)
);

create index if not exists idx_washq_devices_tenant on public.washq_devices (tenant_code);

-- Activar Row Level Security sin políticas públicas:
-- Bloquea el acceso directo desde navegadores (anon key) y permite acceso
-- únicamente desde api/licenses.js usando SUPABASE_SECRET_KEY / SERVICE_ROLE_KEY en Vercel.
alter table public.washq_licenses enable row level security;
alter table public.washq_devices enable row level security;
grant all on table public.washq_licenses to service_role, postgres;
grant all on table public.washq_devices to service_role, postgres;

-- ============================================================================
-- Fase 4: Sincronización en Vivo Offline-First (Exclusivo Turbo y Full)
-- ============================================================================
create table if not exists public.washq_sync_meta (
  tenant_code text primary key references public.washq_licenses(code) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  client_updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now()
);

create table if not exists public.washq_sync_orders (
  tenant_code text not null references public.washq_licenses(code) on delete cascade,
  id text not null,
  payload jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  client_updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  primary key (tenant_code, id)
);

create index if not exists idx_washq_sync_orders_cursor_keyset
  on public.washq_sync_orders (tenant_code, server_updated_at, id);

create table if not exists public.washq_sync_expenses (
  tenant_code text not null references public.washq_licenses(code) on delete cascade,
  id text not null,
  payload jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  client_updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  primary key (tenant_code, id)
);

create index if not exists idx_washq_sync_expenses_cursor_keyset
  on public.washq_sync_expenses (tenant_code, server_updated_at, id);

alter table public.washq_sync_meta enable row level security;
alter table public.washq_sync_orders enable row level security;
alter table public.washq_sync_expenses enable row level security;

grant all on table public.washq_sync_meta to service_role, postgres;
grant all on table public.washq_sync_orders to service_role, postgres;
grant all on table public.washq_sync_expenses to service_role, postgres;

-- Normalización final de registros existentes (corre al final para asegurar consistencia)
update public.washq_licenses set org_id = code where org_id = '' or org_id is null;
update public.washq_licenses set wash_type = 'mixto' where wash_type is null or wash_type not in ('mixto', 'solo_motos', 'solo_carros');
update public.washq_licenses set max_devices = case plan when 'elite' then 5 when 'pro' then 3 else 2 end;

-- NOTA DE PRODUCCIÓN: La semilla demo CALI-01 ya no se inserta automáticamente
-- para evitar credenciales por defecto (PIN 1234) en entornos de clientes reales.
-- Si ya existía en una base previa y vas a entregar a producción, ejecuta:
--   update public.washq_licenses set status = 'inactive' where code = 'CALI-01';
