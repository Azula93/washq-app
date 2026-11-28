/**
 * API Central de Licencias y Autolavados Kodiquett (Vercel + Supabase & Servidor Local)
 * Cero dependencias externas (usa fetch nativo de Node 18+ contra Supabase PostgREST).
 *
 * Variables de entorno para Supabase (en Vercel -> Settings -> Environment Variables):
 * - SUPABASE_URL:               URL de tu proyecto (ej: https://xxxx.supabase.co)
 * - SUPABASE_SERVICE_ROLE_KEY:  Clave service_role de Supabase (solo servidor, nunca en frontend)
 * - SUPABASE_LICENSES_TABLE:    (Opcional) Nombre de tabla, por defecto "washq_licenses"
 * - MASTER_ADMIN_KEY:           Clave maestra secreta para entrar a master.html en producción
 *
 * Si SUPABASE_URL no está configurada (ej. PC local offline), opera automáticamente
 * sobre data/licenses.json con escritura atómica.
 */

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(process.cwd(), 'data', 'licenses.json');
const MASTER_KEY_DEV_FALLBACK = 'kodi2026'; // Solo desarrollo local; en producción exige MASTER_ADMIN_KEY

// ============================================================================
// CAPA DE ALMACENAMIENTO LOCAL (FALLBACK OFFLINE / PC)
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
      lastLoadedMtimeMs = stat.mtimeMs;
      return memoryStore;
    }
  } catch (e) {
    console.warn('[Licenses API] Error leyendo data/licenses.json:', e.message);
    if (memoryStore) return memoryStore;
  }

  memoryStore = {
    tenants: {
      'CALI-01': {
        code: 'CALI-01',
        name: 'Autolavado Cali Express',
        city: 'Cali',
        ownerPhone: '315 555 1234',
        plan: 'elite',
        status: 'active',
        createdAt: '2026-11-15T00:00:00.000Z',
        history: [
          {
            date: '2026-11-15T00:00:00.000Z',
            action: 'created',
            plan: 'elite',
            note: 'Cupo de Lanzamiento Fundador (Sistema Completo Desbloqueado)'
          }
        ]
      }
    }
  };
  return memoryStore;
}

function saveLocalStore(data) {
  memoryStore = data;
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpFile = DATA_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpFile, DATA_FILE);
    lastLoadedMtimeMs = fs.statSync(DATA_FILE).mtimeMs;
  } catch (e) {
    console.warn('[Licenses API] Aviso: No se pudo persistir a disco:', e.message);
  }
}

// ============================================================================
// CAPA DE ALMACENAMIENTO SUPABASE (PostgREST REST API SIN DEPENDENCIAS)
// ============================================================================
function getSupabaseConfig() {
  const rawUrl = (process.env.SUPABASE_URL || process.env.supabase_url || '').trim();
  const url = rawUrl.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  const key = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.supabase_secret_key ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.supabase_service_role_key ||
    process.env.SUPABASE_KEY ||
    ''
  ).trim();
  const table = (process.env.SUPABASE_LICENSES_TABLE || 'washq_licenses').trim();
  if (!url || !key) return null;
  return { url, key, table };
}

function rowToTenant(row) {
  if (!row) return null;
  const rawWashType = row.wash_type || 'mixto';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(rawWashType) ? rawWashType : 'mixto';
  return {
    code: row.code,
    name: row.name,
    city: row.city || 'Cali',
    ownerPhone: row.owner_phone || '',
    plan: row.plan || 'express',
    status: row.status || 'active',
    adminPin: row.admin_pin || '1234',
    cajeroPin: row.cajero_pin || '0000',
    orgId: row.org_id || row.code,
    washType,
    createdAt: row.created_at || new Date().toISOString(),
    history: Array.isArray(row.history) ? row.history : []
  };
}

function tenantToRow(t) {
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(t.washType) ? t.washType : 'mixto';
  return {
    code: t.code,
    name: t.name,
    city: t.city || 'Cali',
    owner_phone: t.ownerPhone || '',
    plan: t.plan || 'express',
    status: t.status || 'active',
    admin_pin: t.adminPin || '1234',
    cajero_pin: t.cajeroPin || '0000',
    org_id: t.orgId || t.code,
    wash_type: washType,
    created_at: t.createdAt || new Date().toISOString(),
    history: Array.isArray(t.history) ? t.history : []
  };
}

async function supabaseFetch(cfg, queryPath, options = {}) {
  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(cfg.table)}${queryPath}`;
  const isOpaqueSbKey = cfg.key.startsWith('sb_secret_') || cfg.key.startsWith('sb_publishable_');
  const headers = {
    'apikey': cfg.key,
    ...(isOpaqueSbKey ? {} : { 'Authorization': `Bearer ${cfg.key}` }),
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const resp = await fetch(endpoint, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await resp.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  }

  if (!resp.ok) {
    const msg = (json && (json.message || json.error || json.hint)) || `Supabase HTTP ${resp.status}`;
    const err = new Error(msg);
    err.status = resp.status;
    err.code = json && json.code;
    throw err;
  }
  return json;
}

// Repositorio unificado (Supabase si está configurado, sino archivo local)
function createRepository() {
  const sb = getSupabaseConfig();

  if (sb) {
    return {
      mode: 'supabase',

      async getTenant(code) {
        const rows = await supabaseFetch(sb, `?code=eq.${encodeURIComponent(code)}&select=*&limit=1`);
        return Array.isArray(rows) && rows.length > 0 ? rowToTenant(rows[0]) : null;
      },

      async getAllTenantsMap() {
        const rows = await supabaseFetch(sb, '?select=*&order=created_at.desc');
        const map = {};
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const t = rowToTenant(r);
          if (t && t.code) map[t.code] = t;
        });
        return map;
      },

      async insertTenant(tenant) {
        const rows = await supabaseFetch(sb, '', {
          method: 'POST',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async updateTenant(originalCode, tenant) {
        const rows = await supabaseFetch(sb, `?code=eq.${encodeURIComponent(originalCode)}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async deleteTenant(code) {
        await supabaseFetch(sb, `?code=eq.${encodeURIComponent(code)}`, {
          method: 'DELETE'
        });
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
      saveLocalStore(store);
    }
  };
}

// ============================================================================
// UTILIDADES DE AUTENTICACIÓN Y HANDLER HTTP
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

module.exports = async (req, res) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '';
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const repo = createRepository();
  const isProduction = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  const envMasterKey = (process.env.MASTER_ADMIN_KEY || process.env.master_admin_key || '').trim();
  const masterSecret = envMasterKey || (isProduction ? '' : MASTER_KEY_DEV_FALLBACK);

  try {
    // 1. CONSULTA PÚBLICA / CLIENTE: Consulta de plan por código de sede (ej: ?tenant=CALI-01)
    if (req.method === 'GET' && req.query.tenant) {
      const tenantCode = String(req.query.tenant).trim().toUpperCase();
      const tenant = await repo.getTenant(tenantCode);

      if (!tenant) {
        return res.status(200).json({
          ok: true,
          found: false,
          code: tenantCode,
          plan: 'express',
          maxTenants: 1,
          maxWashers: 5,
          status: 'unregistered',
          note: 'Sede no registrada en base central de Kodiquett.'
        });
      }

      const maxTenants = tenant.plan === 'elite' ? 999 : (tenant.plan === 'pro' ? 3 : 1);
      const maxWashers = tenant.plan === 'elite' ? 999 : (tenant.plan === 'pro' ? 8 : 5);
      const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(tenant.washType) ? tenant.washType : 'mixto';

      return res.status(200).json({
        ok: true,
        found: true,
        code: tenant.code,
        name: tenant.name,
        city: tenant.city,
        plan: tenant.plan,
        maxTenants,
        maxWashers,
        status: tenant.status || 'active',
        adminPin: tenant.adminPin || '1234',
        cajeroPin: tenant.cajeroPin || '0000',
        orgId: tenant.orgId || tenant.code,
        washType,
        verifiedAt: new Date().toISOString()
      });
    }

    // 2. CONSULTA PRIVADA MASTER: Ver todos los autolavados y estadísticas (Authorization: Bearer)
    if (req.method === 'GET') {
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      const providedKey = extractMasterKey(req, null);
      if (!providedKey || providedKey !== masterSecret) {
        return res.status(403).json({ ok: false, error: 'Clave maestra inválida' });
      }

      const tenantsMap = await repo.getAllTenantsMap();
      const list = Object.values(tenantsMap);
      const stats = {
        total: list.length,
        elite: list.filter(t => t.plan === 'elite').length,
        pro: list.filter(t => t.plan === 'pro').length,
        express: list.filter(t => t.plan === 'express').length
      };

      return res.status(200).json({
        ok: true,
        storageMode: repo.mode,
        tenants: tenantsMap,
        stats,
        serverTime: new Date().toISOString()
      });
    }

    // 3. OPERACIONES MASTER: Registrar autolavado, editar, cambiar plan o eliminar
    if (req.method === 'POST') {
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      let body = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) {}
      }

      const providedKey = extractMasterKey(req, body);
      if (!providedKey || providedKey !== masterSecret) {
        return res.status(403).json({ ok: false, error: 'Acceso no autorizado: clave maestra inválida' });
      }

      const action = body.action;

      // A) CREAR NUEVO AUTOLAVADO
      if (action === 'createTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const name = String(body.name || '').trim();
        const city = String(body.city || 'Cali').trim();
        const ownerPhone = String(body.ownerPhone || '').trim();
        const plan = ['express', 'pro', 'elite'].includes(body.plan) ? body.plan : 'elite';
        const adminPin = /^\d{4}$/.test(String(body.adminPin || '').trim()) ? String(body.adminPin).trim() : '1234';
        const cajeroPin = /^\d{4}$/.test(String(body.cajeroPin || '').trim()) ? String(body.cajeroPin).trim() : '0000';
        const orgId = String(body.orgId || '').trim().toUpperCase() || code;
        const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : 'mixto';

        if (!code || !name) {
          return res.status(400).json({ ok: false, error: 'Código de sede y nombre de autolavado son obligatorios' });
        }

        const existing = await repo.getTenant(code);
        if (existing) {
          return res.status(400).json({ ok: false, error: `Ya existe un autolavado con el código "${code}"` });
        }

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

      // B) CAMBIAR PLAN DE UN AUTOLAVADO (UPGRADE / DOWNGRADE)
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

      // C) EDITAR DATOS DEL AUTOLAVADO (CORREGIR ERRORES)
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
        const newAdminPin = /^\d{4}$/.test(String(body.adminPin || '').trim()) ? String(body.adminPin).trim() : (tenant.adminPin || '1234');
        const newCajeroPin = /^\d{4}$/.test(String(body.cajeroPin || '').trim()) ? String(body.cajeroPin).trim() : (tenant.cajeroPin || '0000');
        const rawOrgId = body.orgId !== undefined ? String(body.orgId).trim().toUpperCase() : (tenant.orgId || code);
        const newWashType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : (tenant.washType || 'mixto');

        if (newCode && newCode !== code) {
          const conflict = await repo.getTenant(newCode);
          if (conflict) {
            return res.status(400).json({ ok: false, error: `El código "${newCode}" ya está en uso por otro autolavado` });
          }
          tenant.code = newCode;
        }

        tenant.name = newName;
        tenant.city = newCity;
        tenant.ownerPhone = newPhone;
        tenant.status = newStatus;
        tenant.plan = newPlan;
        tenant.adminPin = newAdminPin;
        tenant.cajeroPin = newCajeroPin;
        tenant.orgId = rawOrgId || tenant.code;
        tenant.washType = newWashType;

        if (!Array.isArray(tenant.history)) tenant.history = [];
        tenant.history.unshift({
          date: new Date().toISOString(),
          action: 'edited',
          note: body.note || 'Datos corregidos en Consola Master'
        });

        const saved = await repo.updateTenant(code, tenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // D) ELIMINAR AUTOLAVADO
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
      error: `Error en base de datos (${repo.mode}): ${err.message || 'fallo interno'}`
    });
  }
};
