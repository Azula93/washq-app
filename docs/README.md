# Docs & Database Schemas (`docs/`)

## Overview
Holds WashQ's database DDL schema for Supabase licensing (`supabase_licenses_schema.sql`) and system design documentation under `designs/` (such as `./designs/washq-system-spec.md`).

## Interface
- Table `public.washq_licenses` `[supabase_licenses_schema.sql:public.washq_licenses]` with columns:
  - `code` (`text primary key`) `[supabase_licenses_schema.sql:code]`
  - `name` (`text not null`) `[supabase_licenses_schema.sql:name]`
  - `city` (`text not null default 'Cali'`) `[supabase_licenses_schema.sql:city]`
  - `owner_phone` (`text not null default ''`) `[supabase_licenses_schema.sql:owner_phone]`
  - `plan` (`text not null default 'express'`) `[supabase_licenses_schema.sql:plan]`
  - `status` (`text not null default 'active'`) `[supabase_licenses_schema.sql:status]`
  - `admin_pin` (`text not null default '1234'`) `[supabase_licenses_schema.sql:admin_pin]`
  - `cajero_pin` (`text not null default '0000'`) `[supabase_licenses_schema.sql:cajero_pin]`
  - `org_id` (`text not null default ''`) `[supabase_licenses_schema.sql:org_id]`
  - `created_at` (`timestamptz not null default now()`) `[supabase_licenses_schema.sql:created_at]`
  - `history` (`jsonb not null default '[]'::jsonb`) `[supabase_licenses_schema.sql:history]`
- Design documents: `./designs/washq-system-spec.md` (WashQ system technical specification).

## Invariants
- `code` is the unique, non-null primary key on `public.washq_licenses` `[supabase_licenses_schema.sql:code]`.
- All non-PK columns enforce `NOT NULL` `[supabase_licenses_schema.sql:public.washq_licenses]`.
- `plan` is constrained to `('express', 'pro', 'elite')` `[supabase_licenses_schema.sql:plan]`.
- `status` is constrained to `('active', 'inactive')` `[supabase_licenses_schema.sql:status]`.
- Row Level Security is enabled on `public.washq_licenses` with no public policies (blocks direct `anon` browser access by default) `[supabase_licenses_schema.sql:enable row level security]`.
- Full table privileges are granted exclusively to `service_role` `[supabase_licenses_schema.sql:grant all]`.

## Side Effects
- Creates `public.washq_licenses` if missing and idempotently adds `admin_pin`, `cajero_pin`, and `org_id` via `alter table ... add column if not exists` `[supabase_licenses_schema.sql:create table if not exists]` `[supabase_licenses_schema.sql:add column if not exists]`.
- Backfills `org_id = code` on existing rows where `org_id` is empty or null `[supabase_licenses_schema.sql:update public.washq_licenses]`.
- Enables RLS, grants `ALL` to `service_role`, and inserts the seed row `CALI-01` with `on conflict (code) do nothing` `[supabase_licenses_schema.sql:insert into public.washq_licenses]`.

## Verification
- Run: Execute `docs/supabase_licenses_schema.sql` in Supabase SQL Editor and confirm `public.washq_licenses` exists with RLS enabled.
