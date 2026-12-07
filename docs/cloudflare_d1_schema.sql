-- ============================================================================
-- WashQ / Kodiquett — Esquema de Licencias y Sincronización en Cloudflare D1 (SQLite)
-- Pega y ejecuta este script una sola vez en:
--   Cloudflare -> Almacenamiento y bases de datos -> D1 -> washq-licenses-db -> Consola
-- ============================================================================

CREATE TABLE IF NOT EXISTS washq_licenses (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Cali',
  owner_phone TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'express' CHECK (plan IN ('express', 'pro', 'elite')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  admin_pin TEXT NOT NULL DEFAULT '',
  cajero_pin TEXT NOT NULL DEFAULT '',
  org_id TEXT NOT NULL DEFAULT '',
  wash_type TEXT NOT NULL DEFAULT 'mixto' CHECK (wash_type IN ('mixto', 'solo_motos', 'solo_carros')),
  seq INTEGER NOT NULL DEFAULT 1,
  max_devices INTEGER NOT NULL DEFAULT 1,
  washers_config TEXT NOT NULL DEFAULT '[]',
  allow_cajero_order_edit INTEGER NOT NULL DEFAULT 1,
  first_activated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  history TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_washq_licenses_org
  ON washq_licenses (org_id);

-- Tabla de dispositivos activados por sede (cupo: Básico 1, Turbo 3, Full 5)
CREATE TABLE IF NOT EXISTS washq_devices (
  id TEXT PRIMARY KEY,
  tenant_code TEXT NOT NULL REFERENCES washq_licenses(code) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT 'Dispositivo',
  activated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tenant_code, device_id)
);

CREATE INDEX IF NOT EXISTS idx_washq_devices_tenant
  ON washq_devices (tenant_code);

-- Sincronización en Vivo Offline-First (Exclusivo Turbo y Full)
CREATE TABLE IF NOT EXISTS washq_sync_meta (
  tenant_code TEXT PRIMARY KEY REFERENCES washq_licenses(code) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  client_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  server_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS washq_sync_orders (
  tenant_code TEXT NOT NULL REFERENCES washq_licenses(code) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  deleted INTEGER NOT NULL DEFAULT 0,
  client_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  server_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_code, id)
);

CREATE INDEX IF NOT EXISTS idx_washq_sync_orders_cursor
  ON washq_sync_orders (tenant_code, server_updated_at, id);

CREATE TABLE IF NOT EXISTS washq_sync_expenses (
  tenant_code TEXT NOT NULL REFERENCES washq_licenses(code) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  deleted INTEGER NOT NULL DEFAULT 0,
  client_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  server_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_code, id)
);

CREATE INDEX IF NOT EXISTS idx_washq_sync_expenses_cursor
  ON washq_sync_expenses (tenant_code, server_updated_at, id);
