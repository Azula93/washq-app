/**
 * API Central de Licencias y Autolavados Kodiquett (Vercel + Supabase & Servidor Local)
 * Cero dependencias externas (usa fetch nativo de Node 18+ contra Supabase PostgREST).
 *
 * Variables de entorno en Vercel:
 * - SUPABASE_URL:                URL de tu proyecto (ej: https://xxxx.supabase.co)
 * - SUPABASE_SECRET_KEY:         Clave secreta / service_role de Supabase (solo servidor)
 * - MASTER_ADMIN_KEY:            Clave maestra secreta para entrar a master.html en producción
 * - LICENSE_SIGNING_PRIVATE_KEY: Clave privada PEM ECDSA P-256 para firmar tokens offline
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseFetch } = require('./_supabase');
const {
  MAX_TENANTS_BY_PLAN,
  MAX_WASHERS_BY_PLAN,
  signLicensePayloadAsync,
  verifyLicenseTokenAsync,
  hashPin,
  getMaxDevicesForPlan
} = require('./_crypto');

const DATA_FILE = path.join(process.cwd(), 'data', 'licenses.json');
const SAFE_DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{6,128}$/;
const SAFE_TENANT_CODE_RE = /^[A-Z0-9_-]{2,40}$/;

function verifyMasterKey(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(String(provided), 'utf8').digest();
  const b = crypto.createHash('sha256').update(String(expected), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

// ============================================================================
// CAPA DE ALMACENAMIENTO LOCAL (FALLBACK OFFLINE / PC / TESTS)
// ============================================================================
let memoryStore = null;
let lastLoadedMtimeMs = 0;

function loadLocalStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const stat = fs.statSync(DATA_FILE);
      if (memoryStore && stat.mtimeMs === lastLoadedMtimeMs) {
        return memoryStore;
      }
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      memoryStore = JSON.parse(raw);
      if (!memoryStore.devices) memoryStore.devices = {};
      lastLoadedMtimeMs = stat.mtimeMs;
      return memoryStore;
    }
  } catch (e) {
    console.warn('[Licenses API] Error leyendo data/licenses.json:', e.message);
    if (memoryStore) return memoryStore;
  }

  memoryStore = {
    tenants: {},
    devices: {}
  };
  return memoryStore;
}

function saveLocalStore(data) {
  memoryStore = data;
  const serialized = JSON.stringify(data, null, 2);
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpFile = DATA_FILE + '.tmp';
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    try {
      fs.renameSync(tmpFile, DATA_FILE);
    } catch (renameErr) {
      fs.writeFileSync(DATA_FILE, serialized, 'utf8');
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (e) {}
    }
    lastLoadedMtimeMs = fs.statSync(DATA_FILE).mtimeMs;
  } catch (e) {
    console.warn('[Licenses API] Aviso: No se pudo persistir a disco:', e.message);
  }
}

// ============================================================================
// MAPEO DE FILAS SUPABASE
// ============================================================================
function getEffectiveMaxDevices(tenant) {
  const plan = ['express', 'pro', 'elite'].includes(tenant && tenant.plan) ? tenant.plan : 'express';
  const planCap = getMaxDevicesForPlan(plan);
  const stored = Number(tenant && tenant.maxDevices);
  return Number.isFinite(stored) && stored > 0 ? Math.min(stored, planCap) : planCap;
}

function parseJsonField(val, fallback) {
  if (Array.isArray(val) || (val && typeof val === 'object')) return val;
  if (typeof val === 'string' && val.trim()) {
    try { return JSON.parse(val); } catch (e) {}
  }
  return fallback;
}

function rowToTenant(row) {
  if (!row) return null;
  const plan = ['express', 'pro', 'elite'].includes(row.plan) ? row.plan : 'express';
  const rawWashType = row.wash_type || 'mixto';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(rawWashType) ? rawWashType : 'mixto';
  const washersConfig = parseJsonField(row.washers_config, []);
  const history = parseJsonField(row.history, []);
  return {
    code: row.code,
    name: row.name,
    city: row.city || 'Cali',
    ownerPhone: row.owner_phone || '',
    plan,
    status: row.status || 'active',
    adminPin: String(row.admin_pin || '').trim(),
    cajeroPin: plan === 'express' ? '' : String(row.cajero_pin || '').trim(),
    orgId: row.org_id || row.code,
    washType,
    seq: Number(row.seq) || 1,
    maxDevices: getEffectiveMaxDevices({ plan, maxDevices: row.max_devices }),
    washersConfig: Array.isArray(washersConfig) ? washersConfig : [],
    allowCajeroOrderEdit: row.allow_cajero_order_edit !== false && row.allow_cajero_order_edit !== 0,
    firstActivatedAt: row.first_activated_at || null,
    createdAt: row.created_at || new Date().toISOString(),
    history: Array.isArray(history) ? history : []
  };
}

function tenantToRow(t) {
  const plan = ['express', 'pro', 'elite'].includes(t.plan) ? t.plan : 'express';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(t.washType) ? t.washType : 'mixto';
  return {
    code: t.code,
    name: t.name,
    city: t.city || 'Cali',
    owner_phone: t.ownerPhone || '',
    plan,
    status: t.status || 'active',
    admin_pin: String(t.adminPin || '').trim(),
    cajero_pin: plan === 'express' ? '' : String(t.cajeroPin || '').trim(),
    org_id: t.orgId || t.code,
    wash_type: washType,
    seq: Number(t.seq) || 1,
    max_devices: getEffectiveMaxDevices(t),
    allow_cajero_order_edit: t.allowCajeroOrderEdit !== false,
    washers_config: Array.isArray(t.washersConfig) ? t.washersConfig : [],
    first_activated_at: t.firstActivatedAt || null,
    created_at: t.createdAt || new Date().toISOString(),
    history: Array.isArray(t.history) ? t.history : []
  };
}

function normalizeWashersConfig(code, rawList, existingList = []) {
  if (!Array.isArray(rawList)) return { ok: true, washers: Array.isArray(existingList) ? existingList : [] };
  if (rawList.length > 3) {
    return { ok: false, error: 'El Plan Básico permite máximo 3 operarios configurados en Master.' };
  }
  const existingById = new Map((Array.isArray(existingList) ? existingList : []).map(w => [String(w.id), w]));
  const result = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim();
    if (!name) {
      return { ok: false, error: `El operario #${i + 1} debe tener un nombre válido.` };
    }
    const id = String(item.id || `w_${i + 1}`).trim();
    const phone = String(item.phone || '').trim();
    const active = item.active !== false;
    const rawPin = item.pin !== undefined && item.pin !== null ? String(item.pin).trim() : '';
    const prev = existingById.get(id);

    // En Plan Básico los operarios son solo registro nominal (sin login ni PIN obligatorio).
    // Si llega un PIN explícito o existía un pinHash previo, se conserva sin exigir PIN nuevo.
    let pinHash = '';
    if (rawPin) {
      if (!/^\d{4}$/.test(rawPin)) {
        return { ok: false, error: `El PIN del operario "${name}" debe tener exactamente 4 dígitos numéricos.` };
      }
      pinHash = hashPin(code, `${id}:${rawPin}`);
    } else if (prev && prev.pinHash) {
      pinHash = prev.pinHash;
    } else if (item.pinHash && typeof item.pinHash === 'string' && item.pinHash.length >= 32) {
      pinHash = item.pinHash;
    }

    const entry = { id, name, phone, active };
    if (pinHash) entry.pinHash = pinHash;
    result.push(entry);
  }
  return { ok: true, washers: result };
}

function rowToDevice(row) {
  return {
    id: row.id,
    tenantCode: row.tenant_code,
    deviceId: row.device_id,
    deviceLabel: row.device_label || 'Dispositivo',
    activatedAt: row.activated_at,
    lastSeenAt: row.last_seen_at || row.activated_at
  };
}

// ============================================================================
// REPOSITORIO UNIFICADO (CLOUDFLARE D1, SUPABASE O ARCHIVO LOCAL)
// ============================================================================
function createRepository(d1) {
  if (d1 && typeof d1.prepare === 'function') {
    return {
      mode: 'd1',

      async getTenant(code) {
        const row = await d1.prepare('SELECT * FROM washq_licenses WHERE code = ? LIMIT 1').bind(code).first();
        return row ? rowToTenant(row) : null;
      },

      async getAllTenantsMap() {
        const res = await d1.prepare('SELECT * FROM washq_licenses ORDER BY created_at DESC').all();
        const rows = (res && Array.isArray(res.results)) ? res.results : [];
        const map = {};
        rows.forEach(r => {
          const t = rowToTenant(r);
          if (t && t.code) map[t.code] = t;
        });
        return map;
      },

      async getTenantsByOrgId(orgId) {
        const res = await d1.prepare('SELECT * FROM washq_licenses WHERE org_id = ? AND status = ?').bind(orgId, 'active').all();
        const rows = (res && Array.isArray(res.results)) ? res.results : [];
        return rows.map(rowToTenant);
      },

      async insertTenant(tenant) {
        const r = tenantToRow(tenant);
        await d1.prepare(
          `INSERT INTO washq_licenses
            (code, name, city, owner_phone, plan, status, admin_pin, cajero_pin, org_id, wash_type, seq, max_devices, allow_cajero_order_edit, washers_config, first_activated_at, created_at, history)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          r.code, r.name, r.city, r.owner_phone, r.plan, r.status,
          r.admin_pin, r.cajero_pin, r.org_id, r.wash_type, r.seq, r.max_devices,
          r.allow_cajero_order_edit ? 1 : 0,
          JSON.stringify(r.washers_config || []),
          r.first_activated_at, r.created_at,
          JSON.stringify(r.history || [])
        ).run();
        const saved = await this.getTenant(r.code);
        return saved || tenant;
      },

      async updateTenant(originalCode, tenant) {
        const r = tenantToRow(tenant);
        await d1.prepare(
          `UPDATE washq_licenses
             SET code = ?, name = ?, city = ?, owner_phone = ?, plan = ?, status = ?,
                 admin_pin = ?, cajero_pin = ?, org_id = ?, wash_type = ?, seq = ?,
                 max_devices = ?, allow_cajero_order_edit = ?, washers_config = ?,
                 first_activated_at = ?, history = ?
           WHERE code = ?`
        ).bind(
          r.code, r.name, r.city, r.owner_phone, r.plan, r.status,
          r.admin_pin, r.cajero_pin, r.org_id, r.wash_type, r.seq,
          r.max_devices, r.allow_cajero_order_edit ? 1 : 0,
          JSON.stringify(r.washers_config || []),
          r.first_activated_at,
          JSON.stringify(r.history || []),
          originalCode
        ).run();
        const saved = await this.getTenant(r.code);
        return saved || tenant;
      },

      async deleteTenant(code) {
        await d1.prepare('DELETE FROM washq_devices WHERE tenant_code = ?').bind(code).run();
        await d1.prepare('DELETE FROM washq_licenses WHERE code = ?').bind(code).run();
      },

      async listDevices(code) {
        const res = await d1.prepare('SELECT * FROM washq_devices WHERE tenant_code = ? ORDER BY activated_at ASC').bind(code).all();
        const rows = (res && Array.isArray(res.results)) ? res.results : [];
        return rows.map(rowToDevice);
      },

      async listAllDeviceCounts() {
        const res = await d1.prepare('SELECT tenant_code, COUNT(*) AS cnt FROM washq_devices GROUP BY tenant_code').all();
        const rows = (res && Array.isArray(res.results)) ? res.results : [];
        const counts = {};
        rows.forEach(r => {
          if (r && r.tenant_code) counts[r.tenant_code] = Number(r.cnt) || 0;
        });
        return counts;
      },

      async upsertDevice(code, deviceId, deviceLabel) {
        const now = new Date().toISOString();
        const newId = typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${code}_${deviceId}_${Date.now()}`;
        await d1.prepare(
          `INSERT INTO washq_devices (id, tenant_code, device_id, device_label, activated_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_code, device_id) DO UPDATE SET
             device_label = excluded.device_label,
             last_seen_at = excluded.last_seen_at`
        ).bind(newId, code, deviceId, deviceLabel, now, now).run();
      },

      async revokeDevice(code, deviceId) {
        await d1.prepare('DELETE FROM washq_devices WHERE tenant_code = ? AND device_id = ?').bind(code, deviceId).run();
      },

      async hasSyncData(code) {
        const [m, o, e] = await Promise.all([
          d1.prepare('SELECT 1 AS ok FROM washq_sync_meta WHERE tenant_code = ? LIMIT 1').bind(code).first(),
          d1.prepare('SELECT 1 AS ok FROM washq_sync_orders WHERE tenant_code = ? LIMIT 1').bind(code).first(),
          d1.prepare('SELECT 1 AS ok FROM washq_sync_expenses WHERE tenant_code = ? LIMIT 1').bind(code).first()
        ]);
        return Boolean(m || o || e);
      }
    };
  }

  const sb = getSupabaseConfig();

  if (sb) {
    return {
      mode: 'supabase',

      async getTenant(code) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(code)}&select=*&limit=1`);
        return Array.isArray(rows) && rows.length > 0 ? rowToTenant(rows[0]) : null;
      },

      async getAllTenantsMap() {
        const rows = await supabaseFetch(sb, sb.licensesTable, '?select=*&order=created_at.desc');
        const map = {};
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const t = rowToTenant(r);
          if (t && t.code) map[t.code] = t;
        });
        return map;
      },

      async getTenantsByOrgId(orgId) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?org_id=eq.${encodeURIComponent(orgId)}&status=eq.active&select=*`);
        return (Array.isArray(rows) ? rows : []).map(rowToTenant);
      },

      async insertTenant(tenant) {
        const rows = await supabaseFetch(sb, sb.licensesTable, '', {
          method: 'POST',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async updateTenant(originalCode, tenant) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(originalCode)}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async deleteTenant(code) {
        await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(code)}`, {
          method: 'DELETE'
        });
      },

      async listDevices(code) {
        const rows = await supabaseFetch(sb, 'washq_devices', `?tenant_code=eq.${encodeURIComponent(code)}&select=*&order=activated_at.asc`);
        return (Array.isArray(rows) ? rows : []).map(rowToDevice);
      },

      async listAllDeviceCounts() {
        try {
          const rows = await supabaseFetch(sb, 'washq_devices', '?select=tenant_code');
          const counts = {};
          (Array.isArray(rows) ? rows : []).forEach(r => {
            if (r && r.tenant_code) {
              counts[r.tenant_code] = (counts[r.tenant_code] || 0) + 1;
            }
          });
          return counts;
        } catch (e) {
          if (e && (e.status === 404 || /washq_devices/i.test(e.message))) return {};
          throw e;
        }
      },

      async upsertDevice(code, deviceId, deviceLabel) {
        const now = new Date().toISOString();
        const existing = await supabaseFetch(
          sb,
          'washq_devices',
          `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=*&limit=1`
        );
        if (Array.isArray(existing) && existing.length > 0) {
          await supabaseFetch(
            sb,
            'washq_devices',
            `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}`,
            {
              method: 'PATCH',
              body: { device_label: deviceLabel, last_seen_at: now }
            }
          );
          return { isNew: false };
        }
        await supabaseFetch(sb, 'washq_devices', '', {
          method: 'POST',
          body: {
            tenant_code: code,
            device_id: deviceId,
            device_label: deviceLabel,
            activated_at: now,
            last_seen_at: now
          }
        });
        return { isNew: true };
      },

      async revokeDevice(code, deviceId) {
        await supabaseFetch(
          sb,
          'washq_devices',
          `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}`,
          { method: 'DELETE' }
        );
      },

      async hasSyncData(code) {
        try {
          const rows = await supabaseFetch(
            sb,
            'washq_sync_meta',
            `?tenant_code=eq.${encodeURIComponent(code)}&select=tenant_code&limit=1`
          );
          return Array.isArray(rows) && rows.length > 0;
        } catch (e) {
          return false;
        }
      }
    };
  }

  return {
    mode: 'local_file',

    async getTenant(code) {
      const store = loadLocalStore();
      return store.tenants[code] || null;
    },

    async getAllTenantsMap() {
      const store = loadLocalStore();
      return store.tenants || {};
    },

    async getTenantsByOrgId(orgId) {
      const store = loadLocalStore();
      return Object.values(store.tenants || {}).filter(
        t => (t.orgId || t.code) === orgId && (t.status || 'active') === 'active'
      );
    },

    async insertTenant(tenant) {
      const store = loadLocalStore();
      store.tenants[tenant.code] = tenant;
      saveLocalStore(store);
      return tenant;
    },

    async updateTenant(originalCode, tenant) {
      const store = loadLocalStore();
      if (tenant.code !== originalCode) {
        delete store.tenants[originalCode];
      }
      store.tenants[tenant.code] = tenant;
      saveLocalStore(store);
      return tenant;
    },

    async deleteTenant(code) {
      const store = loadLocalStore();
      delete store.tenants[code];
      if (store.devices) delete store.devices[code];
      saveLocalStore(store);
    },

    async listDevices(code) {
      const store = loadLocalStore();
      const list = (store.devices && store.devices[code]) ? store.devices[code] : [];
      return list;
    },

    async listAllDeviceCounts() {
      const store = loadLocalStore();
      const counts = {};
      Object.entries(store.devices || {}).forEach(([code, arr]) => {
        counts[code] = Array.isArray(arr) ? arr.length : 0;
      });
      return counts;
    },

    async upsertDevice(code, deviceId, deviceLabel) {
      const store = loadLocalStore();
      if (!store.devices) store.devices = {};
      if (!Array.isArray(store.devices[code])) store.devices[code] = [];
      const now = new Date().toISOString();
      const found = store.devices[code].find(d => d.deviceId === deviceId);
      if (found) {
        found.deviceLabel = deviceLabel;
        found.lastSeenAt = now;
        saveLocalStore(store);
        return { isNew: false };
      }
      store.devices[code].push({
        id: 'dev_' + Date.now(),
        tenantCode: code,
        deviceId,
        deviceLabel,
        activatedAt: now,
        lastSeenAt: now
      });
      saveLocalStore(store);
      return { isNew: true };
    },

    async revokeDevice(code, deviceId) {
      const store = loadLocalStore();
      if (store.devices && Array.isArray(store.devices[code])) {
        store.devices[code] = store.devices[code].filter(d => d.deviceId !== deviceId);
        saveLocalStore(store);
      }
    },

    async hasSyncData(code) {
      try {
        const syncFile = path.join(process.cwd(), 'data', 'sync_store.json');
        if (!fs.existsSync(syncFile)) return false;
        const s = JSON.parse(fs.readFileSync(syncFile, 'utf8'));
        return Boolean(
          (s.meta && s.meta[code]) ||
          (s.orders && s.orders[code] && Object.keys(s.orders[code]).length > 0) ||
          (s.expenses && s.expenses[code] && Object.keys(s.expenses[code]).length > 0)
        );
      } catch (e) {
        return false;
      }
    }
  };
}

// ============================================================================
// UTILIDADES DE AUTENTICACIÓN Y RESPUESTA PÚBLICA
// ============================================================================
function extractMasterKey(req, body) {
  const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (body && typeof body.masterKey === 'string') {
    return body.masterKey.trim();
  }
  return '';
}

function extractLicenseHeader(req) {
  return (req.headers && (req.headers['x-washq-license'] || req.headers['X-WashQ-License'])) || '';
}

function buildPublicTenantPayload(tenant, activeDevicesCount, { includeWashers = false, includePinHashes = false } = {}) {
  const plan = ['express', 'pro', 'elite'].includes(tenant.plan) ? tenant.plan : 'express';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(tenant.washType) ? tenant.washType : 'mixto';
  const maxDevices = getEffectiveMaxDevices(tenant);
  const out = {
    code: tenant.code,
    name: tenant.name,
    city: tenant.city,
    plan,
    maxTenants: MAX_TENANTS_BY_PLAN[plan] || 1,
    maxWashers: MAX_WASHERS_BY_PLAN[plan] || 3,
    maxDevices,
    activeDevicesCount: Number(activeDevicesCount) || 0,
    status: tenant.status || 'active',
    orgId: tenant.orgId || tenant.code,
    washType,
    allowCajeroOrderEdit: tenant.allowCajeroOrderEdit !== false,
    seq: Number(tenant.seq) || 1
  };
  if (includePinHashes) {
    const cleanAdminPin = String(tenant.adminPin || '').trim();
    if (/^\d{4}$/.test(cleanAdminPin)) {
      out.adminPinHash = hashPin(tenant.code, cleanAdminPin);
    }
    const cleanCajeroPin = String(tenant.cajeroPin || '').trim();
    if (plan !== 'express' && /^\d{4}$/.test(cleanCajeroPin)) {
      out.cajeroPinHash = hashPin(tenant.code, cleanCajeroPin);
    }
  }
  if (includeWashers && plan === 'express') {
    const list = Array.isArray(tenant.washersConfig) ? tenant.washersConfig : [];
    out.washers = list.map(w => {
      const entry = {
        id: w.id,
        name: w.name,
        phone: w.phone || '',
        active: w.active !== false
      };
      if (w.pinHash) entry.pinHash = w.pinHash;
      return entry;
    });
  }
  return out;
}

const PIN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PIN_RATE_LIMIT_MAX_ATTEMPTS = 5;
const pinAttemptTracker = new Map();

function getClientIp(req) {
  const cfIp = req.headers && (req.headers['cf-connecting-ip'] || req.headers['CF-Connecting-IP']);
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  const xff = req.headers && (req.headers['x-forwarded-for'] || req.headers['X-Forwarded-For']);
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'local';
}

function checkPinRateLimit(rateKey) {
  const now = Date.now();
  const rec = pinAttemptTracker.get(rateKey);
  if (!rec) return { blocked: false };
  if (now - rec.windowStart > PIN_RATE_LIMIT_WINDOW_MS) {
    pinAttemptTracker.delete(rateKey);
    return { blocked: false };
  }
  if (rec.count >= PIN_RATE_LIMIT_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((PIN_RATE_LIMIT_WINDOW_MS - (now - rec.windowStart)) / 1000));
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false };
}

function recordPinFailure(rateKey) {
  const now = Date.now();
  const rec = pinAttemptTracker.get(rateKey);
  if (!rec || now - rec.windowStart > PIN_RATE_LIMIT_WINDOW_MS) {
    pinAttemptTracker.set(rateKey, { count: 1, windowStart: now });
  } else {
    rec.count += 1;
  }
  if (pinAttemptTracker.size > 500) {
    for (const [k, v] of pinAttemptTracker.entries()) {
      if (now - v.windowStart > PIN_RATE_LIMIT_WINDOW_MS) pinAttemptTracker.delete(k);
    }
  }
}

function clearPinFailures(rateKey) {
  pinAttemptTracker.delete(rateKey);
}

module.exports = async (req, res) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '';
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-WashQ-License');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req._isCloudflareWorker && !req._d1) {
    return res.status(503).json({
      ok: false,
      errorCode: 'DATABASE_NOT_CONFIGURED',
      error: 'Base de datos D1 (DB) no vinculada en el Worker de Cloudflare.'
    });
  }
  const repo = createRepository(req._d1);
  const masterSecret = (process.env.MASTER_ADMIN_KEY || process.env.master_admin_key || '').trim();

  try {
    // 1A. CONSULTA AUTENTICADA DE SEDES HERMANAS DEL MISMO orgId (GET ?action=listOrgTenants)
    if (req.method === 'GET' && req.query && req.query.action === 'listOrgTenants') {
      const token = extractLicenseHeader(req);
      const verified = await verifyLicenseTokenAsync(token);
      if (!verified.valid) {
        return res.status(401).json({ ok: false, errorCode: verified.error, error: 'Token de licencia inválido' });
      }
      const tokenCode = String(verified.payload.code || '').trim().toUpperCase();
      const tokenDeviceId = String(verified.payload.deviceId || '').trim();
      if (!tokenDeviceId) {
        return res.status(403).json({ ok: false, errorCode: 'DEVICE_REVOKED', error: 'Token sin identificador de dispositivo.' });
      }
      const callerTenant = await repo.getTenant(tokenCode);
      if (!callerTenant || (callerTenant.status || 'active') !== 'active') {
        return res.status(403).json({ ok: false, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' });
      }
      const callerDevices = await repo.listDevices(callerTenant.code);
      if (!callerDevices.some(d => d.deviceId === tokenDeviceId)) {
        return res.status(403).json({ ok: false, errorCode: 'DEVICE_REVOKED', error: 'Este equipo fue liberado desde la Consola Master.' });
      }
      const orgId = callerTenant.orgId || callerTenant.code;
      const siblings = await repo.getTenantsByOrgId(orgId);
      return res.status(200).json({
        ok: true,
        orgId,
        tenants: siblings.map(t => ({
          code: t.code,
          name: t.name,
          city: t.city,
          plan: t.plan,
          washType: t.washType || 'mixto',
          orgId: t.orgId || t.code
        }))
      });
    }

    // 1B. CONSULTA PÚBLICA / CLIENTE: Consulta de estado por código de sede (sin PINs en texto plano)
    if (req.method === 'GET' && req.query && req.query.tenant) {
      const tenantCode = String(req.query.tenant).trim().toUpperCase();
      const tenant = await repo.getTenant(tenantCode);

      if (!tenant) {
        return res.status(200).json({
          ok: true,
          found: false,
          code: tenantCode,
          plan: 'express',
          maxTenants: 1,
          maxWashers: 3,
          maxDevices: getMaxDevicesForPlan('express'),
          activeDevicesCount: 0,
          status: 'unregistered',
          note: 'Sede no registrada en base central de Kodiquett.'
        });
      }

      const devices = await repo.listDevices(tenant.code);
      return res.status(200).json({
        ok: true,
        found: true,
        ...buildPublicTenantPayload(tenant, devices.length),
        verifiedAt: new Date().toISOString()
      });
    }

    // 2. CONSULTA PRIVADA MASTER: Ver todos los autolavados, estadísticas y conteo de dispositivos
    if (req.method === 'GET') {
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      const masterRateKey = `master:${getClientIp(req)}`;
      const masterRate = checkPinRateLimit(masterRateKey);
      if (masterRate.blocked) {
        res.setHeader('Retry-After', String(masterRate.retryAfterSec));
        return res.status(429).json({
          ok: false,
          errorCode: 'TOO_MANY_ATTEMPTS',
          retryAfterSec: masterRate.retryAfterSec,
          error: 'Demasiados intentos fallidos de clave maestra. Espera unos minutos.'
        });
      }
      const providedKey = extractMasterKey(req, null);
      if (!verifyMasterKey(providedKey, masterSecret)) {
        recordPinFailure(masterRateKey);
        return res.status(403).json({ ok: false, error: 'Clave maestra inválida' });
      }
      clearPinFailures(masterRateKey);

      const [tenantsMap, deviceCounts] = await Promise.all([
        repo.getAllTenantsMap(),
        repo.listAllDeviceCounts()
      ]);

      const enrichedMap = {};
      Object.entries(tenantsMap).forEach(([code, t]) => {
        enrichedMap[code] = {
          ...t,
          maxDevices: getEffectiveMaxDevices(t),
          deviceCount: deviceCounts[code] || 0
        };
      });

      const list = Object.values(enrichedMap);
      const stats = {
        total: list.length,
        elite: list.filter(t => t.plan === 'elite').length,
        pro: list.filter(t => t.plan === 'pro').length,
        express: list.filter(t => t.plan === 'express').length
      };

      return res.status(200).json({
        ok: true,
        storageMode: repo.mode,
        tenants: enrichedMap,
        stats,
        serverTime: new Date().toISOString()
      });
    }

    // 3. OPERACIONES POST (Primero acción pública activateDevice; luego acciones Master)
    if (req.method === 'POST') {
      let body = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) {}
      }

      const action = body.action;

      // 3A. ACCIÓN PÚBLICA: ACTIVAR DISPOSITIVO Y EMITIR TOKEN ECDSA P-256 FIRMADO
      if (action === 'activateDevice') {
        const code = String(body.code || '').trim().toUpperCase();
        const deviceId = String(body.deviceId || '').trim();
        const deviceLabel = String(body.deviceLabel || 'Dispositivo').trim().slice(0, 60);

        if (!code || !SAFE_TENANT_CODE_RE.test(code) || !deviceId || !SAFE_DEVICE_ID_RE.test(deviceId)) {
          return res.status(400).json({
            ok: false,
            errorCode: 'INVALID_REQUEST',
            error: 'Código de sede y deviceId válidos son obligatorios.'
          });
        }

        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({
            ok: false,
            errorCode: 'TENANT_NOT_FOUND',
            error: `La sede "${code}" no existe en el registro de Kodiquett.`
          });
        }

        if ((tenant.status || 'active') !== 'active') {
          return res.status(403).json({
            ok: false,
            errorCode: 'TENANT_INACTIVE',
            error: `La sede "${code}" se encuentra suspendida o inactiva. Contacta a Kodiquett.`
          });
        }

        const plan = ['express', 'pro', 'elite'].includes(tenant.plan) ? tenant.plan : 'express';
        const maxDevices = getEffectiveMaxDevices(tenant);
        const devices = await repo.listDevices(tenant.code);
        const alreadyRegistered = devices.some(d => d.deviceId === deviceId);

        // Verificar autorización del equipo:
        // - Equipo ya registrado con token ECDSA vigente para (code, deviceId) -> re-sync sin pedir PIN
        // - Equipo nuevo o sin token válido -> exige PIN de Administrador de la sede
        const existingToken = extractLicenseHeader(req);
        const verifiedExisting = existingToken ? await verifyLicenseTokenAsync(existingToken) : { valid: false };
        const tokenMatchesTenantDevice = Boolean(
          verifiedExisting.valid &&
          String(verifiedExisting.payload.code || '').trim().toUpperCase() === tenant.code &&
          String(verifiedExisting.payload.deviceId || '').trim() === deviceId
        );
        const providedAdminPin = String(body.adminPin || '').trim();

        if (!(alreadyRegistered && tokenMatchesTenantDevice)) {
          const pinRateKey = `${tenant.code}:${getClientIp(req)}`;
          const rateCheck = checkPinRateLimit(pinRateKey);
          if (rateCheck.blocked) {
            res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
            return res.status(429).json({
              ok: false,
              errorCode: 'TOO_MANY_ATTEMPTS',
              retryAfterSec: rateCheck.retryAfterSec,
              error: `Demasiados intentos fallidos de PIN. Espera ${Math.ceil(rateCheck.retryAfterSec / 60)} min e intenta de nuevo.`
            });
          }

          if (!providedAdminPin) {
            if (tokenMatchesTenantDevice && !alreadyRegistered) {
              return res.status(403).json({
                ok: false,
                errorCode: 'DEVICE_REVOKED',
                error: 'Este equipo fue liberado desde la Consola Master. Ingresa el PIN de Administrador para reactivarlo.'
              });
            }
            return res.status(401).json({
              ok: false,
              errorCode: 'ADMIN_PIN_REQUIRED',
              error: 'Para autorizar este equipo ingresa el PIN de Administrador de la sede.'
            });
          }
          const expectedAdminPin = String(tenant.adminPin || '').trim();
          if (!/^\d{4}$/.test(expectedAdminPin)) {
            return res.status(403).json({
              ok: false,
              errorCode: 'ADMIN_PIN_NOT_CONFIGURED',
              error: 'Esta sede no tiene un PIN de Administrador válido configurado. Contacta a Kodiquett.'
            });
          }
          if (!verifyMasterKey(providedAdminPin, expectedAdminPin)) {
            recordPinFailure(pinRateKey);
            return res.status(403).json({
              ok: false,
              errorCode: 'INVALID_ADMIN_PIN',
              error: 'PIN de Administrador incorrecto para esta sede.'
            });
          }
          clearPinFailures(pinRateKey);
        }

        if (!alreadyRegistered && devices.length >= maxDevices) {
          return res.status(403).json({
            ok: false,
            errorCode: 'MAX_DEVICES_REACHED',
            maxDevices,
            activeDevicesCount: devices.length,
            error: `Esta sede alcanzó el límite de ${maxDevices} dispositivo(s) activado(s) para su plan. Solicita liberar un equipo a Kodiquett.`
          });
        }

        await repo.upsertDevice(tenant.code, deviceId, deviceLabel);
        let activeCount = alreadyRegistered ? devices.length : devices.length + 1;
        if (!alreadyRegistered) {
          const postDevices = await repo.listDevices(tenant.code);
          if (postDevices.length > maxDevices) {
            await repo.revokeDevice(tenant.code, deviceId);
            return res.status(403).json({
              ok: false,
              errorCode: 'MAX_DEVICES_REACHED',
              maxDevices,
              activeDevicesCount: postDevices.length - 1,
              error: `Esta sede alcanzó el límite de ${maxDevices} dispositivo(s) activado(s) para su plan. Solicita liberar un equipo a Kodiquett.`
            });
          }
          activeCount = postDevices.length;
        }

        if (!tenant.firstActivatedAt) {
          tenant.firstActivatedAt = new Date().toISOString();
          await repo.updateTenant(tenant.code, tenant);
        }

        const tokenPayload = {
          v: 1,
          code: tenant.code,
          orgId: tenant.orgId || tenant.code,
          plan,
          washType: ['mixto', 'solo_motos', 'solo_carros'].includes(tenant.washType) ? tenant.washType : 'mixto',
          name: tenant.name,
          deviceId,
          maxDevices,
          maxTenants: MAX_TENANTS_BY_PLAN[plan] || 1,
          seq: Number(tenant.seq) || 1,
          issuedAt: new Date().toISOString()
        };

        let signedToken = null;
        try {
          signedToken = await signLicensePayloadAsync(tokenPayload, req._signingKey);
        } catch (signErr) {
          console.error('[Licenses API] Error firmando licencia:', signErr);
          return res.status(503).json({
            ok: false,
            errorCode: 'SIGNING_KEY_MISSING',
            error: 'Clave de firma de licencias no configurada en el servidor.'
          });
        }

        return res.status(200).json({
          ok: true,
          found: true,
          signedToken,
          ...buildPublicTenantPayload(tenant, activeCount, { includeWashers: true, includePinHashes: true }),
          verifiedAt: new Date().toISOString()
        });
      }

      // 3B. ACCIONES PRIVADAS MASTER (requieren MASTER_ADMIN_KEY)
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      const masterPostRateKey = `master:${getClientIp(req)}`;
      const masterPostRate = checkPinRateLimit(masterPostRateKey);
      if (masterPostRate.blocked) {
        res.setHeader('Retry-After', String(masterPostRate.retryAfterSec));
        return res.status(429).json({
          ok: false,
          errorCode: 'TOO_MANY_ATTEMPTS',
          retryAfterSec: masterPostRate.retryAfterSec,
          error: 'Demasiados intentos fallidos de clave maestra. Espera unos minutos.'
        });
      }
      const providedKey = extractMasterKey(req, body);
      if (!verifyMasterKey(providedKey, masterSecret)) {
        recordPinFailure(masterPostRateKey);
        return res.status(403).json({ ok: false, error: 'Acceso no autorizado: clave maestra inválida' });
      }
      clearPinFailures(masterPostRateKey);

      // A) CREAR NUEVO AUTOLAVADO
      if (action === 'createTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const name = String(body.name || '').trim();
        const city = String(body.city || 'Cali').trim();
        const ownerPhone = String(body.ownerPhone || '').trim();
        const plan = ['express', 'pro', 'elite'].includes(body.plan) ? body.plan : 'pro';
        const rawAdminPin = String(body.adminPin || '').trim();
        if (!/^\d{4}$/.test(rawAdminPin)) {
          return res.status(400).json({
            ok: false,
            errorCode: 'INVALID_PIN',
            error: 'El PIN de Administrador es obligatorio y debe tener exactamente 4 dígitos numéricos.'
          });
        }
        const adminPin = rawAdminPin;
        const rawCajeroPin = String(body.cajeroPin || '').trim();
        if (plan !== 'express' && rawCajeroPin && !/^\d{4}$/.test(rawCajeroPin)) {
          return res.status(400).json({
            ok: false,
            errorCode: 'INVALID_PIN',
            error: 'El PIN de Cajero debe tener exactamente 4 dígitos numéricos.'
          });
        }
        const cajeroPin = plan === 'express' ? '' : (/^\d{4}$/.test(rawCajeroPin) ? rawCajeroPin : '');
        const orgId = String(body.orgId || '').trim().toUpperCase() || code;
        const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : 'mixto';

        if (!code || !name) {
          return res.status(400).json({ ok: false, error: 'Código de sede y nombre de autolavado son obligatorios' });
        }
        if (!SAFE_TENANT_CODE_RE.test(code)) {
          return res.status(400).json({ ok: false, error: 'Código de sede inválido. Usa solo letras, números, guiones o guion bajo (2-40 caracteres).' });
        }

        const existing = await repo.getTenant(code);
        if (existing) {
          return res.status(400).json({ ok: false, error: `Ya existe un autolavado con el código "${code}"` });
        }

        const siblings = await repo.getTenantsByOrgId(orgId);
        const maxTenants = MAX_TENANTS_BY_PLAN[plan] || 1;
        if (siblings.length >= maxTenants) {
          return res.status(403).json({
            ok: false,
            errorCode: 'MAX_TENANTS_REACHED',
            error: `El negocio "${orgId}" ya alcanzó el límite de ${maxTenants} sede(s) para su plan.`
          });
        }

        let washersConfig = [];
        if (plan === 'express' && Array.isArray(body.washersConfig)) {
          const norm = normalizeWashersConfig(code, body.washersConfig, []);
          if (!norm.ok) {
            return res.status(400).json({ ok: false, errorCode: 'INVALID_WASHERS_CONFIG', error: norm.error });
          }
          washersConfig = norm.washers;
        }

        const allowCajeroOrderEdit = body.allowCajeroOrderEdit !== undefined ? Boolean(body.allowCajeroOrderEdit) : true;
        const now = new Date().toISOString();
        const newTenant = {
          code,
          name,
          city,
          ownerPhone,
          plan,
          status: 'active',
          adminPin,
          cajeroPin,
          orgId,
          washType,
          allowCajeroOrderEdit,
          seq: 1,
          maxDevices: getMaxDevicesForPlan(plan),
          washersConfig,
          firstActivatedAt: null,
          createdAt: now,
          history: [
            {
              date: now,
              action: 'created',
              plan,
              note: body.note || 'Registro inicial por Kodiquett Master'
            }
          ]
        };

        const saved = await repo.insertTenant(newTenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // B) CAMBIAR PLAN DE UN AUTOLAVADO (BIDIRECCIONAL DESDE MASTER)
      if (action === 'updatePlan') {
        const code = String(body.code || '').trim().toUpperCase();
        const newPlan = body.newPlan;
        const note = body.note || 'Actualización de plan por Kodiquett';

        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe en el registro` });
        }

        if (!['express', 'pro', 'elite'].includes(newPlan)) {
          return res.status(400).json({ ok: false, error: 'Plan inválido. Debe ser express, pro o elite' });
        }

        const prevPlan = tenant.plan;
        tenant.plan = newPlan;
        const newMaxDev = getMaxDevicesForPlan(newPlan);
        tenant.maxDevices = newMaxDev;
        tenant.seq = (Number(tenant.seq) || 1) + 1;
        // Si hubo downgrade de cupo de dispositivos, revocar equipos excedentes conservando los más recientes
        const currentDevices = await repo.listDevices(code);
        if (currentDevices.length > newMaxDev) {
          const sorted = [...currentDevices].sort((a, b) =>
            String(b.lastSeenAt || b.activatedAt || '').localeCompare(String(a.lastSeenAt || a.activatedAt || ''))
          );
          const toRevoke = sorted.slice(newMaxDev);
          for (const d of toRevoke) {
            await repo.revokeDevice(code, d.deviceId);
          }
        }
        if (!Array.isArray(tenant.history)) tenant.history = [];

        tenant.history.unshift({
          date: new Date().toISOString(),
          action: 'plan_change',
          from: prevPlan,
          to: newPlan,
          note
        });

        const saved = await repo.updateTenant(code, tenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // C) EDITAR DATOS DEL AUTOLAVADO
      if (action === 'editTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe en el registro` });
        }

        const newName = body.name ? String(body.name).trim() : tenant.name;
        const newCity = body.city ? String(body.city).trim() : tenant.city;
        const newPhone = body.ownerPhone !== undefined ? String(body.ownerPhone).trim() : tenant.ownerPhone;
        const newStatus = ['active', 'inactive'].includes(body.status) ? body.status : (tenant.status || 'active');
        const newPlan = body.plan && ['express', 'pro', 'elite'].includes(body.plan) ? body.plan : tenant.plan;
        const newCode = body.newCode ? String(body.newCode).trim().toUpperCase() : null;
        const newAdminPin = /^\d{4}$/.test(String(body.adminPin || '').trim()) ? String(body.adminPin).trim() : String(tenant.adminPin || '').trim();
        const newCajeroPin = newPlan === 'express'
          ? ''
          : (/^\d{4}$/.test(String(body.cajeroPin || '').trim()) ? String(body.cajeroPin).trim() : String(tenant.cajeroPin || '').trim());
        const rawOrgId = body.orgId !== undefined ? String(body.orgId).trim().toUpperCase() : (tenant.orgId || code);
        const newWashType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : (tenant.washType || 'mixto');

        if (newCode && newCode !== code) {
          if (!SAFE_TENANT_CODE_RE.test(newCode)) {
            return res.status(400).json({ ok: false, error: 'Nuevo código de sede inválido. Usa solo letras, números, guiones o guion bajo (2-40 caracteres).' });
          }
          const [activeDevs, hasSync] = await Promise.all([
            repo.listDevices(code),
            repo.hasSyncData(code)
          ]);
          if ((activeDevs && activeDevs.length > 0) || hasSync) {
            return res.status(409).json({
              ok: false,
              errorCode: 'CODE_LOCKED_AFTER_ACTIVATION',
              error: `No se puede renombrar el código "${code}" porque ya tiene dispositivos activados o datos sincronizados.`
            });
          }
          const conflict = await repo.getTenant(newCode);
          if (conflict) {
            return res.status(400).json({ ok: false, error: `El código "${newCode}" ya está en uso por otro autolavado` });
          }
          tenant.code = newCode;
        }

        const targetOrgId = rawOrgId || tenant.code;
        if (targetOrgId !== (tenant.orgId || code)) {
          const orgSiblings = await repo.getTenantsByOrgId(targetOrgId);
          const otherSiblings = orgSiblings.filter(s => s.code !== code && s.code !== tenant.code);
          const maxTenants = MAX_TENANTS_BY_PLAN[newPlan] || 1;
          if (otherSiblings.length >= maxTenants) {
            return res.status(403).json({
              ok: false,
              errorCode: 'MAX_TENANTS_REACHED',
              error: `El negocio "${targetOrgId}" ya alcanzó el límite de ${maxTenants} sede(s) para su plan.`
            });
          }
        }

        if (body.washersConfig !== undefined) {
          const norm = normalizeWashersConfig(tenant.code, body.washersConfig, tenant.washersConfig);
          if (!norm.ok) {
            return res.status(400).json({ ok: false, errorCode: 'INVALID_WASHERS_CONFIG', error: norm.error });
          }
          tenant.washersConfig = norm.washers;
        }

        tenant.name = newName;
        tenant.city = newCity;
        tenant.ownerPhone = newPhone;
        tenant.status = newStatus;
        tenant.plan = newPlan;
        const newMaxDev = getMaxDevicesForPlan(newPlan);
        tenant.maxDevices = newMaxDev;
        tenant.adminPin = newAdminPin;
        tenant.cajeroPin = newCajeroPin;
        tenant.orgId = targetOrgId;
        tenant.washType = newWashType;
        if (body.allowCajeroOrderEdit !== undefined) {
          tenant.allowCajeroOrderEdit = Boolean(body.allowCajeroOrderEdit);
        }
        tenant.seq = (Number(tenant.seq) || 1) + 1;

        // Si hubo downgrade de cupo de dispositivos desde editTenant, revocar equipos excedentes conservando los más recientes
        const currentDevices = await repo.listDevices(code);
        if (currentDevices.length > newMaxDev) {
          const sorted = [...currentDevices].sort((a, b) =>
            String(b.lastSeenAt || b.activatedAt || '').localeCompare(String(a.lastSeenAt || a.activatedAt || ''))
          );
          for (const d of sorted.slice(newMaxDev)) {
            await repo.revokeDevice(code, d.deviceId);
          }
        }

        if (!Array.isArray(tenant.history)) tenant.history = [];
        tenant.history.unshift({
          date: new Date().toISOString(),
          action: 'edited',
          note: body.note || 'Datos corregidos en Consola Master'
        });

        const saved = await repo.updateTenant(code, tenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // D) LISTAR DISPOSITIVOS ACTIVADOS DE UNA SEDE
      if (action === 'listDevices') {
        const code = String(body.code || '').trim().toUpperCase();
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }
        const devices = await repo.listDevices(code);
        const maxDevices = getEffectiveMaxDevices(tenant);
        return res.status(200).json({ ok: true, code, maxDevices, devices });
      }

      // E) LIBERAR / REVOCAR UN DISPOSITIVO
      if (action === 'revokeDevice') {
        const code = String(body.code || '').trim().toUpperCase();
        const deviceId = String(body.deviceId || '').trim();
        if (!code || !deviceId) {
          return res.status(400).json({ ok: false, error: 'Código de sede y deviceId son obligatorios.' });
        }
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }
        await repo.revokeDevice(code, deviceId);
        tenant.seq = (Number(tenant.seq) || 1) + 1;
        await repo.updateTenant(code, tenant);
        const remaining = await repo.listDevices(code);
        return res.status(200).json({ ok: true, code, devices: remaining });
      }

      // F) ELIMINAR AUTOLAVADO
      if (action === 'deleteTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const existing = await repo.getTenant(code);
        if (!existing) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }

        await repo.deleteTenant(code);
        return res.status(200).json({ ok: true, message: `Autolavado ${code} eliminado con éxito` });
      }

      return res.status(400).json({ ok: false, error: 'Acción no reconocida' });
    }

    return res.status(405).json({ ok: false, error: 'Método no permitido' });
  } catch (err) {
    console.error('[Licenses API] Error:', err);
    return res.status(500).json({
      ok: false,
      error: 'Error interno procesando la solicitud.'
    });
  }
};
